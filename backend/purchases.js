module.exports = function purchases({stateError}) {
function purchaseChanges(current, {record,items}, user) {
  if (!["ADMIN","AKUNTAN"].includes(user.role) || !record || !Array.isArray(items) || !items.length ||
      !["PURCHASE","ADJUSTMENT"].includes(record.type) || typeof record.id !== "string" || !record.id.trim() ||
      current.purchaseRecords.some(r=>r.id===record.id) || !current.locations.some(l=>l.type==="DESTINATION" && l.id===record.outletLocationId) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(record.date) || !Number.isFinite(Date.parse(record.date)) ||
      new Date(record.date).toISOString().slice(0,10)!==record.date || typeof (record.note??"")!=="string") throw stateError("Belanja tidak valid.");
  const statements = [{sql:"INSERT INTO purchase_records(id,outlet_location_id,user_id,date,note,type,created_at) VALUES (?,?,?,?,?,?,?)",
    args:[record.id,record.outletLocationId,user.id,record.date,record.note||"",record.type,new Date().toISOString()]}];
  for (const {productId,freeName,quantity,unit,unitPrice} of items) {
    if (!Number.isFinite(quantity) || !quantity || !Number.isFinite(unitPrice) || !Number.isFinite(quantity*unitPrice) ||
        (record.type==="PURCHASE" && (quantity<0 || unitPrice<0)) || typeof unit!=="string" || !unit.trim() ||
        (productId==null ? typeof freeName!=="string" || !freeName.trim() : !current.products.some(p=>p.active && p.id===productId))) throw stateError("Item belanja tidak valid.");
    statements.push({sql:"INSERT INTO purchase_items(purchase_id,product_id,free_name,quantity,unit,unit_price,subtotal) VALUES (?,?,?,?,?,?,?)",
      args:[record.id,productId??null,productId==null?freeName.trim():null,quantity,unit,unitPrice,quantity*unitPrice]});
  }
  // Capture only new receipts, never infer names while importing legacy data.
  statements.push({sql:`INSERT INTO bill_names(line_id,name)
    SELECT i.id,p.name FROM purchase_items i JOIN products p ON p.id=i.product_id
    WHERE i.purchase_id=?`,args:[record.id]});
  return statements;
}

  return {purchaseChanges};
};
