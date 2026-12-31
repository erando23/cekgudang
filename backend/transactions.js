module.exports = function transactions({db,inventory,crypto,stateError,assertStateRevision,purchaseChanges,productChanges}) {
async function writeOperation(input, user, version) {
  // Staff writes are limited to assigned opname sessions, handled separately.
  if (!["ADMIN","AKUNTAN"].includes(user.role)) throw stateError("Akses ditolak.");
  const transaction = await db.transaction("write");
  try {

    const {requestId,operation,revision,userId} = input;
    if (userId !== user.id || typeof requestId !== "string" || !/^[a-zA-Z0-9-]{16,80}$/.test(requestId) || !Number.isInteger(revision)) throw stateError("Periksa akun dan muat ulang halaman.");

    const digest = crypto.createHash("sha256").update(JSON.stringify(input)).digest("hex");
    const current=await inventory.context(transaction,input,[
      {sql:"SELECT role FROM users WHERE id=? AND active=1 AND session_version=?",args:[user.id,version]},
      {sql:"SELECT digest FROM receipts WHERE actor=? AND token=?",args:[user.id,requestId]},
      "SELECT location_id FROM opname_locks"
    ]);
    const [actor,receipt,locks]=current.checks;
    if (actor.rows[0]?.role !== user.role) throw stateError("Sesi dicabut.","SESSION_REVOKED");
    if (receipt.rows.length) {
      if (receipt.rows[0].digest !== digest) throw stateError("ID permintaan sudah digunakan.");
      await transaction.rollback();
      return {revision:current.revision};
    }
    if (locks.rows.length && operation!=="purchase") {
      const locked=new Set(locks.rows.map(r=>r.location_id));
      const targets=operation==="transactions"?current.products:operation==="import"?input.rows:
        [input.product,current.products.find(p=>p.id===input.product?.id)];
      if (Array.isArray(targets) && targets.some(p=>locked.has(p?.locationId)))
        throw stateError("Gudang sedang dikunci untuk stok opname. Transaksi belum disimpan.");
    }
    // Rebase only within an uninterrupted sequence of tracked stock movements.
    if (!(operation==="transactions" && revision<current.revision && current.disjoint))
      assertStateRevision(revision, current.revision);
    const statements = operation === "transactions" ? stockChangesFor(current,input,user)
      : operation === "purchase" ? purchaseChanges(current,input,user) : productChanges(current,input,user);
    const domains=operation==="purchase"?["purchase"]:operation==="transactions"?["stock","transaction"]:
      operation==="product-adjust"?["transaction","stock"]:["product","stock"];
    if(operation==="transactions") {
      statements.push({sql:"INSERT OR REPLACE INTO app_meta(key,value) VALUES ('movement:base',?)",
        args:[current.movementBase]});
      statements.push({sql:"INSERT OR REPLACE INTO app_meta(key,value) SELECT 'movement:'||value,? FROM json_each(?)",
        args:[current.revision+1,JSON.stringify(["latest",...current.products.map(p=>p.id)])]});
    }
    for (const domain of domains) statements.push({sql:"INSERT OR REPLACE INTO sync_versions VALUES (?,?)",args:[domain,current.revision+1]});
    if (operation.startsWith("product-") && input.product?.id) statements.push({
      sql:"INSERT INTO product_events(actor,product_id,operation,details,created_at) VALUES (?,?,?,?,?)",
      args:[user.id,input.product.id,operation,JSON.stringify({before:current.products.find(p=>p.id===input.product.id),stock:current.productStocks,after:input.product,factor:input.factor,reason:input.reason||null}),new Date().toISOString()]
    });
    statements.push({sql:"INSERT INTO receipts VALUES (?,?,?)",args:[user.id,requestId,digest]},
      {sql:"UPDATE app_meta SET value=? WHERE key='state_revision'",args:[current.revision+1]});
    for (let i=0;i<statements.length;i+=100) await transaction.batch(statements.slice(i,i+100));
    await transaction.commit();
    return {revision:current.revision+1};
  } catch (error) { await transaction.rollback().catch(()=>{}); throw error; }
  finally { transaction.close(); }
}

function stockChangesFor(current,input,user) {
    const type = String(input?.transaction?.type || "");
    const operation = type.toLowerCase();
    if (!["inbound", "outbound"].includes(operation)) throw stateError("Jenis transaksi tidak valid.");
    const record = input.transaction;
    const items = Array.isArray(input.items) ? input.items : [];
    if (typeof record.id !== "string" || !record.id.trim() || record.type !== operation.toUpperCase() || !items.length) throw stateError("Transaksi tidak valid.");
    if (current.transactions.some((row) => String(row.id) === String(record.id))) throw stateError("Transaksi sudah tersimpan.");
    const locations = new Set();
    const stockChanges = new Map();
    for (const item of items) {
      const product = current.products.find((row) => row.id === Number(item.productId));
      const locationId = operation === "inbound" ? Number(product?.locationId) : Number(item.locationId);
      const location = current.locations.find((row) => row.id === locationId);
      const quantity = item.quantity;
      if (!Number.isSafeInteger(quantity) || quantity <= 0 || !product?.active || item.locationId !== product.locationId || location?.type !== "STORAGE" || (operation === "outbound" && Number(product.locationId) !== locationId)) throw stateError("Item transaksi tidak valid.");
      locations.add(locationId);
      const key = `${product.id}:${locationId}`;
      const currentStock = current.productStocks.find((row) => row.productId === product.id && row.locationId === locationId);
      if (!currentStock) throw stateError("Baris stok produk tidak ditemukan.");
      const existingChange = stockChanges.get(key);
      const nextQuantity = Number(existingChange?.quantity ?? currentStock?.quantity ?? 0) + (operation === "inbound" ? quantity : -quantity);
      if (!Number.isSafeInteger(nextQuantity) || nextQuantity < 0) throw stateError("Stok lokasi tidak cukup.");
      stockChanges.set(key, { productId: product.id, locationId, quantity: nextQuantity });
    }
    if (operation === "inbound" && record.destLocationId != null) throw stateError("Tujuan inbound harus kosong.");
    if (operation === "outbound" && current.locations.find((row) => row.id === Number(record.destLocationId))?.type !== "DESTINATION") throw stateError("Tujuan transaksi tidak valid.");
    const source = record.sourceLocationId == null ? null : Number(record.sourceLocationId);
    if (source !== null && !Number.isInteger(source)) throw stateError("Lokasi asal transaksi tidak valid.");
    const destinationId = record.destLocationId == null ? null : Number(record.destLocationId);
    if (destinationId !== null && !Number.isInteger(destinationId)) throw stateError("Tujuan transaksi tidak valid.");
    if (source !== (locations.size === 1 ? [...locations][0] : null)) throw stateError("Lokasi asal transaksi tidak valid.");
    const statements = [
      { sql: "INSERT INTO transactions (id, type, user_id, source_location_id, dest_location_id, created_at) VALUES (?, ?, ?, ?, ?, ?)", args: [record.id, type, user.id, source, destinationId, new Date().toISOString()] },
      ...items.map(item => ({ sql: "INSERT INTO transaction_items (transaction_id, product_id, location_id, quantity) VALUES (?, ?, ?, ?)", args: [record.id, item.productId, operation === "inbound" ? current.products.find((row) => row.id === Number(item.productId)).locationId : item.locationId, item.quantity] })),
      ...[...stockChanges.values()].map((stock) => ({ sql: "UPDATE product_stocks SET quantity = ? WHERE product_id = ? AND location_id = ?", args: [stock.quantity, stock.productId, stock.locationId] })),
    ];
    return statements;
}

  return {writeOperation};
};
