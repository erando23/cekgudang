function renderInbound() {
  return `
    <div class="page-head motion-fade">
      <div>
        <h1>${pageSymbol("inbound")}Barang Masuk</h1>
        <p>Catat barang yang diterima gudang.</p>
      </div>
    </div>
    <section class="grid cols-2">
      <div class="panel">
        <h2 class="section-title">Barang diterima</h2>
        <form id="inbound-add" class="grid">
          <div class="form-grid">
            <div class="field">
              <label>Barang</label>
              ${productPickerHtml({ id: "inbound-product-options" })}
              <small class="muted">Lokasi mengikuti data barang.</small>
            </div>
            <div class="field">
              <label>Jumlah</label>
              <input name="quantity" type="number" min="1" value="1" required />
            </div>
          </div>

          <button class="btn" type="submit">Tambah ke Daftar</button>
        </form>
      </div>
      <div class="panel">
        <h2 class="section-title">Daftar masuk</h2>
        ${renderCart(inboundCart, "inbound")}
        <div class="actions" style="margin-top: 12px;">
          <button class="btn" data-action="submit-inbound">Simpan Barang Masuk</button>
          <button class="btn ghost" data-action="clear-inbound">Kosongkan</button>
        </div>
      </div>
    </section>
  `;
}

function bindInbound() {
  const formElement = document.getElementById("inbound-add");
  bindProductSearch(formElement);
  formElement.addEventListener("submit", (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const quantity = Number(form.get("quantity"));
    const productId = Number(form.get("productId"));
    const product = productById(productId);
    if (quantity <= 0) return toast("Jumlah harus lebih dari 0.");
    if (!product)
      return toast("Pilih barang dari daftar yang tersedia.");
    delete draftFields["inbound-add"];
    inboundCart.push({unit:product.unit,
      productId,
      locationId: product.locationId,
      quantity,
    });
    render();
  });
  document
    .querySelector('[data-action="submit-inbound"]')
    .addEventListener("click", submitInbound);
  document
    .querySelector('[data-action="clear-inbound"]')
    .addEventListener("click", async () => {
      if (!await confirmAction("Kosongkan daftar dan hapus draft di halaman ini?", "Kosongkan")) return;
      delete draftFields["inbound-add"];
      inboundCart = [];
      render();
    });
}

async function submitInbound() {
  if (!pendingWrite && cartIssue(route)) return toast(cartIssue(route));
  if (saving) return;
  if (!inboundCart.length) return toast("Daftar barang masuk masih kosong.");
  if (
    !(await confirmAction(
      (reviews.has(route) ? "Data berubah. Sudah meninjau draft dengan stok terbaru? " : "") + `Simpan ${inboundCart.length} item barang masuk sebagai satu transaksi?`,
    ))
  )
    return;
  const id = trxId();
  const locations = new Set(inboundCart.map((item) => productById(item.productId)?.locationId));
  const transaction = {
    id,
    type: "INBOUND",
    userId: currentUser().id,
    sourceLocationId: locations.size === 1 ? [...locations][0] : null,
    destLocationId: null,
    createdAt: new Date().toISOString(),
  };
  const items = inboundCart.map(item=>({productId:item.productId, locationId:item.locationId, quantity:item.quantity}));
  if (!(await saveState("transactions",{transaction,items}))) return;
  inboundCart = [];
  delete draftFields["inbound-add"];
  toast("Transaksi tersimpan.");
  route = canAccessRoute("history")?"history":"inbound";
  historyTab = "transaction";
  historyRange = "all";
  historyKind = "";
  historyPage = 1;
  render();
}

