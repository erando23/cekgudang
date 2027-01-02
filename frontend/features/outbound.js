function renderOutbound() {
  const defaultSourceId = storageLocations()[0]?.id || "";
  const destinationId = outboundCart[0]?.destId || destinationLocations()[0]?.id || "";
  return `
    <div class="page-head motion-fade">
      <div>
        <h1>${pageSymbol("outbound")}Barang Keluar</h1>
        <p>Kirim stok ke dapur atau cabang.</p>
      </div>
    </div>
    <section class="grid cols-2">
      <div class="panel">
        <h2 class="section-title">Rincian pengiriman</h2>
        <form id="outbound-add" class="grid">
          <div class="form-grid">
            <div class="field">
              <label>Lokasi asal</label>
              <select name="sourceId">${optionHtml(storageLocations())}</select>
            </div>
            <div class="field">
              <label>Tujuan</label>
              <select name="destId" ${outboundCart.length ? "disabled" : ""}>${optionHtml(destinationLocations(), destinationId)}</select>
              ${outboundCart.length ? `<input name="destId" type="hidden" value="${escapeAttribute(destinationId)}" /><small class="muted">Tujuan dikunci sampai daftar dikosongkan.</small>` : ""}
            </div>
          </div>
          <div class="form-grid">
            <div class="field">
              <label>Barang</label>
              ${productPickerHtml({ id: "outbound-product-options", locationId: defaultSourceId })}
            </div>
            <div class="field">
              <label>Jumlah</label>
              <input name="quantity" type="number" min="1" value="1" required aria-describedby="outbound-stock" />
              <output id="outbound-stock" aria-live="polite"></output>
            </div>
          </div>
          <button class="btn" type="submit">Tambah ke Daftar</button>
        </form>
      </div>
      <div class="panel">
        <h2 class="section-title">Daftar keluar</h2>
        ${renderCart(outboundCart, "outbound")}
        <div class="actions" style="margin-top: 12px;">
          <button class="btn" data-action="submit-outbound">Simpan Barang Keluar</button>
          <button class="btn ghost" data-action="clear-outbound">Kosongkan</button>
        </div>
      </div>
    </section>
  `;
}

function validateOutbound() {
  const form=document.getElementById("outbound-add");
  if (!form) return;
  const id=Number(form.productId.value);
  const left=Math.max(0,available(id,Number(form.sourceId.value)));
  const amount=form.quantity.valueAsNumber;
  const invalid=id && amount>left;
  const control=form.quantity.closest(".quantity-control");
  control.firstElementChild.disabled=amount<=1;
  control.lastElementChild.disabled=Boolean(id && (left===0 || amount>=left));
  form.quantity.setCustomValidity(invalid ? "Stok tidak cukup." : "");
  form.querySelector("output").textContent=id ?
    (invalid ? "Stok tidak cukup. " : "")+"Sisa setelah keranjang "+left+" "+productById(id).unit : "";
  form.querySelector("[type=submit]").disabled=!!invalid;
}

function bindOutbound() {
  const formElement = document.getElementById("outbound-add");
  bindProductSearch(formElement, "sourceId");
  formElement.sourceId.addEventListener("change", () =>
    updateProductSelectForLocation(formElement, "sourceId"),
  );
  formElement.addEventListener("submit", (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const sourceId = Number(form.get("sourceId"));
    const destId = Number(form.get("destId"));
    const productId = Number(form.get("productId"));
    const product = productById(productId);
    const quantity = Number(form.get("quantity"));
    const alreadyInCart = outboundCart
      .filter(
        (item) => item.sourceId === sourceId && item.productId === productId,
      )
      .reduce((sum, item) => sum + item.quantity, 0);
    if (quantity <= 0) return toast("Jumlah harus lebih dari 0.");
    if (!product)
      return toast("Tidak ada barang yang bisa dipilih di lokasi ini.");
    if (product.locationId !== sourceId) {
      return toast(
        `Barang ${product.name} hanya tersedia dari ${productLocation(product.id).name}.`,
      );
    }
    if (outboundCart.length && outboundCart[0].destId !== destId) {
      return toast("Satu transaksi barang keluar hanya boleh memakai satu tujuan.");
    }
    if (stockFor(productId, sourceId) < quantity + alreadyInCart) {
      return toast("Stok lokasi tidak cukup untuk barang tersebut.");
    }
    delete draftFields["outbound-add"];
    outboundCart.push({unit:product.unit,
      productId,
      sourceId,
      destId,
      quantity,
    });
    render();
  });
  document
    .querySelector('[data-action="submit-outbound"]')
    .addEventListener("click", submitOutbound);
  document
    .querySelector('[data-action="clear-outbound"]')
    .addEventListener("click", async () => {
      if (!await confirmAction("Kosongkan daftar dan hapus draft di halaman ini?", "Kosongkan")) return;
      delete draftFields["outbound-add"];
      outboundCart = [];
      render();
    });
}

async function submitOutbound() {
  if (!pendingWrite && cartIssue(route)) return toast(cartIssue(route));
  if (saving) return;
  if (!outboundCart.length) return toast("Daftar barang keluar masih kosong.");
  for (const item of outboundCart) {
    if (stockFor(item.productId, item.sourceId) < item.quantity) {
      return toast("Ada stok yang tidak cukup. Periksa daftar keluar.");
    }
  }
  if (
    !(await confirmAction(
      (reviews.has(route) ? "Data berubah. Sudah meninjau draft dengan stok terbaru? " : "") + `Simpan ${outboundCart.length} item barang keluar sebagai satu transaksi?`,
    ))
  )
    return;
  const id = trxId();
  const first = outboundCart[0];
  const locations = new Set(outboundCart.map((item) => item.sourceId));
  const transaction = {
    id,
    type: "OUTBOUND",
    userId: currentUser().id,
    sourceLocationId: locations.size === 1 ? first.sourceId : null,
    destLocationId: first.destId,
    createdAt: new Date().toISOString(),
  };
  const items = outboundCart.map(item=>({productId:item.productId, locationId:item.sourceId, quantity:item.quantity}));
  if (!(await saveState("transactions",{transaction,items}))) return;
  outboundCart = [];
  delete draftFields["outbound-add"];
  toast("Transaksi tersimpan.");
  route = canAccessRoute("history")?"history":"outbound";
  historyTab = "transaction";
  historyRange = "all";
  historyKind = "";
  historyPage = 1;
  render();
}

