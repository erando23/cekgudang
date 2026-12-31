function storageLocations() {
  return state.locations.filter((location) => location.type === "STORAGE");
}

function destinationLocations() {
  return state.locations.filter((location) => location.type === "DESTINATION");
}

function productById(id) {
  return state.products.find((product) => product.id === Number(id));
}

function groupTransactionItemsByLocation(items) {
  return items.reduce((groups, item) => {
    const locationId = Number(item.locationId || item.sourceId || productById(item.productId)?.locationId || 0);
    if (!groups.has(locationId)) groups.set(locationId, []);
    groups.get(locationId).push(item);
    return groups;
  }, new Map());
}


function locationById(id) {
  return state.locations.find((location) => location.id === Number(id));
}

function stockFor(productId, locationId) {
  const row = state.productStocks.find(
    (stock) =>
      stock.productId === Number(productId) &&
      stock.locationId === Number(locationId),
  );
  return row ? Number(row.quantity) : 0;
}

function totalStock(productId) {
  return state.productStocks
    .filter((stock) => stock.productId === Number(productId))
    .reduce((sum, stock) => sum + Number(stock.quantity), 0);
}


function productLocation(productId) {
  const product = productById(productId);
  return product ? locationById(product.locationId) : null;
}

function activeProducts() {
  return state.products.filter((product) => product.active !== false && !state.blindLocationIds?.includes(product.locationId));
}

function renderWarehouse() {
  const locations = storageLocations();
  const totalUnits = state.productStocks.reduce((sum, stock) => sum + Number(stock.quantity), 0) || 1;
  return `
    <div class="page-head compact-head motion-fade">
      <div>
        <span class="eyebrow">Warehouse management</span>
        <h2>Lokasi penyimpanan</h2>
        <p>Monitor sebaran stok, risiko low stock, dan kesiapan gudang dalam satu layar.</p>
      </div>
      <div class="actions">
        <button class="btn" data-route="inbound">Catat Masuk</button>
        <button class="btn ghost" data-route="outbound">Catat Keluar</button>
      </div>
    </div>
    <section class="warehouse-grid">
      ${locations
        .map((location) => {
          const products = productsForLocation(location.id);
          const units = locationStockTotal(location.id);
          const low = lowProductsForLocation(location.id);
          const percent = Math.max(8, Math.round((units / totalUnits) * 100));
          return `
            <article class="warehouse-card">
              <div class="warehouse-head">
                <div><span class="warehouse-icon">${icons.warehouse}</span></div>
                <div><h3>${escapeAttribute(location.name)}</h3><p>${products.length} SKU aktif</p></div>
                <span class="badge ${low.length ? "warn" : ""}">${low.length ? `${low.length} low` : "Stabil"}</span>
              </div>
              <div class="capacity-bar"><span style="width: ${percent}%"></span></div>
              <div class="warehouse-metrics">
                <div><span>Total unit</span><strong>${units}</strong></div>
                <div><span>Min. alert</span><strong>${low.length}</strong></div>
              </div>
              <div class="mini-stock-list">
                ${products.slice(0, 4).map((product) => `<button data-detail-product="${product.id}"><span>${escapeAttribute(product.name)}</span><strong>${stockFor(product.id, location.id)} ${escapeAttribute(product.unit)}</strong></button>`).join("") || `<div class="muted">Belum ada barang.</div>`}
              </div>
            </article>
          `;
        })
        .join("")}
    </section>
    ${productDetailId ? renderProductDetailModal(productDetailId) : ""}
  `;
}

function masterVisibleProducts() {
  const query = masterSearchQuery.trim().toLowerCase();
  return state.products.filter(product=>masterLowOnly==="archived"?!product.active:product.active).filter((product) => {
    const locationName = productLocation(product.id)?.name || "";
    const matchesSearch = query
      ? `${product.name} ${locationName}`.toLowerCase().includes(query)
      : true;
    return (
      !state.blindLocationIds?.includes(product.locationId) &&
      matchesSearch &&
      (!masterLocation || String(product.locationId)===masterLocation) &&
      matchesStatus(product)
    );
  });
}

function renderMaster() {
  const products = masterVisibleProducts();
  const emptyColspan = isAdmin() ? 7 : 5;
  return `
    <div class="page-head motion-fade">
      <div>
        <h1>${pageSymbol("warehouse")}Stok barang</h1>

      </div>
      <div class="actions">
        <button class="btn" data-action="open-product-modal">${icons.plus}Tambah</button>
        <button type="button" class="more-button" aria-label="Opsi stok" popovertarget="stock-tools">•••</button>
        <div popover id="stock-tools" class="action-sheet"><strong>Opsi stok</strong>
        <button class="btn secondary" data-action="toggle-low">${masterLowOnly ? "Tampilkan Semua" : "Stok menipis"}</button>
        <button class="btn secondary" popovertarget="stock-tools" popovertargetaction="hide" data-action="share-stock">Bagikan via WA</button></div>
      </div>
    </div>
    <section class="panel data-panel">
      <div class="data-toolbar">
        <div class="master-search-block">
          <form id="master-search-form" class="master-search" role="search">
            <input name="query" type="search" aria-label="Cari stok" value="${escapeAttribute(masterSearchQuery)}" placeholder="Cari barang atau lokasi" autocomplete="off" />
            <select aria-label="Lokasi gudang" name="location">
              <option value="">Lokasi</option>
              ${optionHtml(storageLocations(),masterLocation)}
            </select>
            <select name="status" aria-label="Status stok">
              ${Object.entries(statuses).map(([key,label])=>`<option value="${key}" ${key===(masterLowOnly===true?"alert":masterLowOnly||"all")?"selected":""}>${key==="all"?"Status":label}</option>`).join("")}
            </select>
            <button type="button" data-action="clear-master-search">Reset</button>
          </form>
        </div>
      </div>
      <div class="stock-utilities"><small aria-live="polite" class="stock-count">${products.length} barang</small>
      <button type="button" class="btn secondary small" data-mass-opname>Stok Opname</button>
      ${canUseBulkImport() ? `<details class="import-tools"><summary>Impor dari Excel</summary>${renderImportBox()}</details>` : ""}</div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Barang</th>
                <th>Jumlah</th>
                <th>Min Stok</th>
                <th>Lokasi</th>
                ${isAdmin() ? "<th>Harga Beli Terakhir</th>" : ""}
                <th>Status</th>
                ${isAdmin() ? "<th>Aksi</th>" : ""}
              </tr>
            </thead>
            <tbody>
              ${products.map(renderProductRow).join("") || `<tr><td colspan="${emptyColspan}" class="muted">Tidak ada data.</td></tr>`}
            </tbody>
          </table>
        </div>
        ${stockTime()}
    </section>
    ${masterModalOpen ? renderProductModal() : ""}
    ${productDetailId ? renderProductDetailModal(productDetailId) : ""}
    ${csvImportPreview ? renderImportPreviewModal() : ""}
  `;
}

function renderProductDetailModal(productId) {
  const product = productById(productId);
  if (!product) return "";
  const location = productLocation(product.id);
  const quantity = stockFor(product.id, product.locationId);
  const low = quantity <= Number(product.minStock);
  const lastPurchase = isAdmin() ? lastPurchaseInfo(product.id) : null;
  const detail=state.detailHistory||state;
  const itemRows = detail.transactionItems
    .map((item) => ({ item, trx: detail.transactions.find((trx) => trx.id === item.transactionId) }))
    .filter((row) => row.trx && row.item.productId === product.id)
    .slice(-5)
    .reverse();
  return `
    <dialog class="modal-backdrop product-dialog" aria-labelledby="detail-modal-title" data-action="close-product-detail">
      <section class="modal detail-modal">
        <div class="modal-head">
          <div>
            <span class="eyebrow">Detail barang</span>
            <h2 id="detail-modal-title">${escapeAttribute(product.name)}</h2>
            <p class="muted">${escapeAttribute(location ? location.name : "-")} - satuan ${escapeAttribute(product.unit)}</p>
          </div>
          <button class="icon-btn" type="button" data-action="close-product-detail" aria-label="Tutup">×</button>
        </div>
        <div class="detail-body" tabindex="0" aria-label="Stok dan aktivitas">
        <div class="detail-grid">
          <div class="detail-stat"><span>Stok saat ini</span><strong>${quantity} ${escapeAttribute(product.unit)}</strong></div>
          <div class="detail-stat"><span>Minimum stok</span><strong>${product.minStock} ${escapeAttribute(product.unit)}</strong></div>
          ${isAdmin() ? `<div class="detail-stat"><span>Harga beli terakhir</span><strong>${lastPurchase ? formatCurrency(lastPurchase.item.unitPrice) : "-"}</strong></div>` : ""}
          <div class="detail-stat"><span>Status</span><strong class="${low ? "text-danger" : "text-success"}">${quantity===0 ? "Habis" : low ? "Menipis" : "Aman"}</strong></div>
        </div>
        <div class="panel inner-panel">
          <h3 class="section-title">Aktivitas terbaru</h3>
          <div class="detail-activity">
            ${itemRows.length ? itemRows.map((row) => `<div><span class="badge ${row.trx.type === "OUTBOUND" ? "warn" : ""}">${row.trx.type === "INBOUND" ? "Masuk" : "Keluar"}</span><strong>${row.item.quantity} ${escapeAttribute(historicalProduct(row.item).unit)}</strong><small>${formatDate(row.trx.createdAt)}</small></div>`).join("") : emptyState("Belum ada aktivitas", "Riwayat produk ini akan muncul setelah transaksi pertama.")}
          </div>
        </div>
        </div>
        <div class="detail-actions">
          <button class="btn" data-route="inbound">Barang masuk</button>
          <button class="btn ghost" data-route="outbound">Barang keluar</button>
        </div>
      </section>
    </dialog>
  `;
}

function renderProductModal() {
  const editingProduct = masterEditingProductId
    ? productById(masterEditingProductId)
    : null;
  const title = editingProduct ? "Edit Barang" : "Tambah Barang";
  const submitLabel = editingProduct ? "Simpan Perubahan" : "Simpan Barang";
  return `
    <dialog class="modal-backdrop product-dialog editor" data-action="close-product-modal">
      <section class="modal"  aria-labelledby="product-modal-title">
        <div class="modal-head">
          <div>
            <h2 id="product-modal-title">${title}</h2>
            <p class="muted">${editingProduct ? "Simpan edit master sebelum memulai konversi atau opname." : "Single item baru akan dibuat dengan stok awal 0 di satu lokasi penyimpanan."}</p>
          </div>
          <button class="btn ghost small" type="button" data-action="close-product-modal">Tutup</button>
        </div>
        <form id="product-form" class="grid">
          <div class="field">
            <label>Nama barang</label>
            <input name="name" placeholder="Contoh: Saus Tare" value="${editingProduct ? escapeAttribute(editingProduct.name) : ""}" required autofocus />
          </div>
          <div class="form-grid">
            <div class="field">
              <label>Satuan</label>
              <input name="unit" ${editingProduct?"readonly":""} placeholder="kg / pcs / pack" value="${editingProduct ? escapeAttribute(editingProduct.unit) : ""}" required />
            </div>
            <div class="field">
              <label>Minimum stok</label>
              <input name="minStock" type="number" min="0" value="${editingProduct ? editingProduct.minStock : 0}" ${isAdmin() ? "" : "readonly"} />
            </div>
          </div>
          <div class="field">
            <label>Lokasi penyimpanan</label>
            <select name="locationId">${optionHtml(storageLocations(), editingProduct ? editingProduct.locationId : "")}</select>
          </div>
          ${editingProduct?`<div class="actions">
            <button type="button" class="btn secondary" data-task="conversion">Konversi satuan</button>
            <button type="button" class="btn secondary" data-task="opname">Sesuaikan stok fisik</button>
          </div>`:""}
          ${isAdmin() ? "" : `<p class="muted">Untuk Staff, minimum stok otomatis 0 dan dapat dirapikan Admin nanti.</p>`}
          <div class="actions">
            <button class="btn" type="submit">${submitLabel}</button>
            <button class="btn ghost" type="button" data-action="close-product-modal">Batal</button>
          </div>
        </form>
        ${editingProduct?["conversion","opname"].map(task=>`
          <form id="${task}" hidden>
            <p data-source></p>
            ${task==="conversion"?`
              <label class="field">Satuan baru<input name="unit" required></label>
              <label class="field"><span data-factor></span><input type="number" step="any" name="factor" min="0" required></label>
              <label class="field">Minimum dalam satuan baru<input type="number" name="minStock" min="0" required></label>
              <label class="field">Alasan konversi<input name="reason" required maxlength="300"></label>`:`
              <label class="field">Hasil hitung fisik<input name="physical" type="number" min="0" required></label>
              <label class="field">Alasan selisih<input name="adjustReason" required maxlength="300"></label>`}
            <p aria-live="polite" data-result></p>
            <button class="btn" type="submit">${task==="conversion"?"Konfirmasi konversi":"Catat penyesuaian"}</button>
            <button class="btn ghost" type="button" data-back>Kembali</button>
          </form>`).join(""):""}
      </section>
    </dialog>
  `;
}

function renderImportBox() {
  const templateUrl = "/template-master-barang.xlsx";
  return `
    <div class="actions">
      <a class="btn secondary" href="${templateUrl}" download="template-master-barang.xlsx">Download Template</a>
      <label class="btn secondary file-btn">
        Import Excel
        <input id="excel-import" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" />
      </label>
    </div>
  `;
}

function renderImportPreviewModal() {
  const rows = csvImportPreview.rows;
  const validCount = rows.filter((row) => row.valid).length;
  const invalidCount = rows.length - validCount;
  return `
    <dialog class="modal-backdrop product-dialog editor" data-action="cancel-import-preview">
      <section class="modal wide-modal"  aria-labelledby="import-preview-title">
        <div class="modal-head">
          <div>
            <h2 id="import-preview-title">Preview Import Excel</h2>
            <p class="muted">${validCount} valid, ${invalidCount} perlu diperbaiki. Data baru disimpan setelah tombol import ditekan.</p>
          </div>
          <button class="btn ghost small" type="button" data-action="cancel-import-preview">Tutup</button>
        </div>
        <div class="table-wrap import-preview-table">
          <table>
            <thead>
              <tr>
                <th>Nama</th>
                <th>Satuan</th>
                <th>Min Stok</th>
                <th>Stok Saat Ini</th>
                <th>Lokasi</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${rows
                .map(
                  (row) => `
                    <tr>
                      <td>${escapeAttribute(row.name || "-")}</td>
                      <td>${escapeAttribute(row.unit || "-")}</td>
                      <td>${row.minStock}</td>
                      <td>${row.quantity || 0}</td>
                      <td>${escapeAttribute(row.locationName || "Gudang Utama")}</td>
                      <td><span class="badge ${row.valid ? "" : "danger"}">${escapeAttribute(row.valid ? "Siap" : row.error)}</span></td>
                    </tr>
                  `,
                )
                .join("")}
            </tbody>
          </table>
        </div>
        <div class="actions" style="margin-top: 14px;">
          <button class="btn" data-action="confirm-import-preview" ${validCount ? "" : "disabled"}>Import ${validCount} Barang</button>
          <button class="btn ghost" data-action="cancel-import-preview">Batal</button>
        </div>
      </section>
    </dialog>
  `;
}

function renderProductRow(product) {
  const location = productLocation(product.id);
  const quantity = stockFor(product.id, product.locationId);
  const low = quantity <= Number(product.minStock);
  const lastPurchase = isAdmin() ? lastPurchaseInfo(product.id) : null;
  return `
    <tr>
      <td><button class="product-link" data-detail-product="${product.id}">${escapeAttribute(product.name)}</button><div class="muted">${escapeAttribute(product.unit)}</div></td>
      <td>${quantity} ${escapeAttribute(product.unit)}${stockProgress(product,quantity)}</td>
      <td>${product.minStock} ${escapeAttribute(product.unit)}</td>
      <td>${escapeAttribute(location ? location.name : "-")}</td>
      ${isAdmin() ? `<td class="${lastPurchase ? "" : "no-price"}">${lastPurchase ? `<strong>${formatCurrency(lastPurchase.item.unitPrice)}</strong><div class="muted">${formatShortDate(lastPurchase.record.date)}</div>` : `<span class="muted">-</span>`}</td>` : ""}
      <td><span class="badge ${quantity===0 ? "danger" : low ? "warn" : ""}">${!product.active?"Arsip":quantity===0 ? "Habis" : low ? "Menipis" : "Aman"}</span></td>
      ${isAdmin() ? `<td><div class="table-actions">${!product.active?`<button class="btn secondary" data-activate="${product.id}">Aktifkan</button>`:`<button class="icon-btn soft" title="Detail" data-detail-product="${product.id}">${icons.eye}</button><button class="icon-btn soft" title="Edit" data-edit-product="${product.id}">${icons.edit}</button><button class="icon-btn danger" title="Nonaktifkan" data-delete-product="${product.id}">${icons.trash}</button>`}</div></td>` : ""}
    </tr>
  `;
}

function bindStockRows(panel) {
  panel.querySelector("tbody").onclick=event=>{
    const button=event.target.closest("button");
    if (!button) return;
    if (button.dataset.detailProduct) openProductDetail(Number(button.dataset.detailProduct));
    if (button.dataset.activate) restoreProduct(Number(button.dataset.activate));
    if (button.dataset.deleteProduct) deleteProduct(Number(button.dataset.deleteProduct));
    if (button.dataset.editProduct) {
      masterEditingProductId=Number(button.dataset.editProduct);
      masterModalOpen=true;
      render();
    }
  };
}

function bindMaster() {
  document.querySelector("[data-mass-opname]").onclick=openMassOpname;
  const productForm = document.getElementById("product-form");
  if (productForm) {
    if(masterEditingProductId){
      productForm.base={...productById(masterEditingProductId)};
      bindStockTasks(productForm);
    }
    productForm.addEventListener("submit", (event) => {
      event.preventDefault();
      saveProduct(forms.productDraft(productForm,masterEditingProductId,isAdmin()));
    });
  }
  document
    .querySelector('[data-action="open-product-modal"]')
    .addEventListener("click", () => {
      masterModalOpen = true;
      masterEditingProductId = null;
      render();
    });
  document
    .querySelector('[data-action="toggle-low"]')
    .addEventListener("click", () => {
      masterLowOnly = masterLowOnly?false:"low";
      render();
    });
  const masterSearchForm = document.getElementById("master-search-form");
  if (masterSearchForm) {
    const {query,location}=masterSearchForm.elements;
    const panel=masterSearchForm.closest(".data-panel");
    const update=()=>{
      masterSearchQuery=query.value;
      masterLocation=location.value;
      const rows=masterVisibleProducts();
      panel.querySelector("tbody").innerHTML=rows.map(renderProductRow).join("") ||
        '<tr><td colspan="7">Tidak ada barang yang cocok.</td></tr>';
      panel.querySelector(".stock-count").textContent=rows.length+" barang";
      if (panel.getBoundingClientRect().top<0) panel.scrollIntoView({block:"start"});
    };
    query.oninput=update;
    location.onchange=update;
    masterSearchForm.elements.status.onchange=e=>{masterLowOnly=e.target.value==="all"?false:e.target.value;update();};
    masterSearchForm.onsubmit=event=>{event.preventDefault();update();};
  }
  const clearMasterSearch = document.querySelector(
    '[data-action="clear-master-search"]',
  );
  if (clearMasterSearch) {
    clearMasterSearch.addEventListener("click", () => {
      masterSearchQuery = masterLocation = "";
      masterLowOnly = false;
      render();
    });
  }
  bindStockRows(document.querySelector(".data-panel"));
  const excelInput = document.getElementById("excel-import");
  if (excelInput) excelInput.addEventListener("change", importExcel);
  const confirmImport = document.querySelector(
    '[data-action="confirm-import-preview"]',
  );
  if (confirmImport) confirmImport.addEventListener("click", confirmExcelImport);
}

async function saveProduct(input) {
  if (saving) return;
  const name = String(input.name || "").trim();
  const unit = String(input.unit || "").trim();
  const minStock = Number(input.minStock || 0);
  const locationId = Number(input.locationId || 0);
  if (!name || !unit) return toast("Nama barang dan satuan wajib diisi.");
  if (minStock < 0) return toast("Minimum stok tidak boleh negatif.");
  if (!locationById(locationId))
    return toast("Lokasi penyimpanan wajib dipilih.");
  const duplicate = state.products.find(
    (product) =>
      product.id !== input.id &&
      product.name.trim().toLowerCase() === name.toLowerCase(),
  );
  if (duplicate) return toast(duplicate.active === false ? "Nama sudah dipakai barang nonaktif. Hubungi Admin." : "Nama barang sudah ada.");

  if (input.id) {
    if (!isAdmin()) return toast("Hanya Admin yang bisa mengedit barang.");
    const product = productById(input.id);
    if (!product) return toast("Barang tidak ditemukan.");
    if (unit!==input.base.unit) {
      if (!input.factor) return toast("Gunakan konversi satuan.");
      const converted=totalStock(input.id)*input.factor;
      if (!input.reason?.trim() || !(input.factor>0) || !Number.isSafeInteger(converted)) return toast("Isi alasan dan faktor konversi yang menghasilkan stok bulat.");
      if (!window.confirm(`Ubah ${totalStock(input.id)} ${input.base.unit} menjadi ${converted} ${unit}? Minimum baru ${minStock} ${unit}.`)) return;
    }
    const data={base:input.base,product:{id:input.id,name,unit,minStock,locationId}};
    if(input.factor) Object.assign(data,{factor:input.factor,reason:input.reason});
    if (!(await saveState("product-update",data))) return;
    masterModalOpen = false;
    masterEditingProductId = null;
    toast("Barang berhasil diperbarui.");
    render();
    return;
  }

  const product = {name,unit,minStock,locationId};
  if (!(await saveState("product-create",{product}))) return;
  masterLowOnly = false;
  masterLocation = "";
  masterSearchQuery = name;
  masterModalOpen = false;
  masterEditingProductId = null;
  toast("Barang berhasil ditambahkan.");
  render();
}

async function restoreProduct(id){
  if(await confirmAction("Aktifkan kembali "+productById(id).name+"?","Aktifkan") && await saveState("product-activate",{product:{id}})) render();
}

function bindStockTasks(master){
  const title=document.querySelector("#product-modal-title"),original=title.textContent;
  for(const button of master.querySelectorAll("[data-task]")){
    const form=document.getElementById(button.dataset.task);
    const conversion=form.id==="conversion", fields=form.elements;
    button.onclick=()=>{
      if(["name","minStock","locationId"].some(k=>master.elements[k].value!==String(master.base[k])))
        return toast("Simpan atau batalkan perubahan master dahulu.");
      if(master.querySelector(".merge-choice")) return toast("Selesaikan konflik edit terlebih dahulu.");
      const p=form.base={...master.base,stock:totalStock(master.base.id)};
      form.reset();
      title.textContent=button.textContent;
      master.hidden=true;
      form.hidden=false;
      form.querySelector("[data-source]").textContent=
        `#${p.id} ${p.name} / ${locationById(p.locationId).name} / Stok ${p.stock} ${p.unit} / ${currentUser().name}`;
      if(conversion) form.querySelector("[data-factor]").textContent="Jumlah satuan baru per 1 "+p.unit;
      form.oninput=()=>{
        const result=conversion?p.stock*fields.factor.valueAsNumber:fields.physical.valueAsNumber-p.stock;
        form.querySelector("[data-result]").textContent=!Number.isFinite(result)?"":conversion?
          `Hasil ${result} ${fields.unit.value}`:`Selisih ${result>0?"+":""}${result} ${p.unit}`;
      };
      form.oninput();
      form.querySelector("input").focus();
    };
    form.querySelector("[data-back]").onclick=()=>{
      form.reset();form.hidden=true;master.hidden=false;title.textContent=original;button.focus();
    };
    form.onsubmit=e=>{
      e.preventDefault();
      if(!conversion) return adjustStock(form);
      const unit=fields.unit.value.trim(),factor=fields.factor.valueAsNumber;
      if(unit===form.base.unit || !(factor>0)) return toast("Periksa satuan tujuan dan faktor.");
      saveProduct({...form.base,base:form.base,unit,factor,reason:fields.reason.value,minStock:fields.minStock.valueAsNumber});
    };
  }
}

async function adjustStock(form){
  const product=form.base, quantity=form.elements.physical.valueAsNumber,reason=form.elements.adjustReason.value.trim();
  if (!Number.isSafeInteger(quantity)||quantity<0||!reason || quantity===product.stock) return toast("Isi jumlah fisik dan alasan selisih.");
  if (!window.confirm(`Catat opname ${product.name} dari ${totalStock(product.id)} menjadi ${quantity} ${product.unit}? Selisih ${quantity-product.stock} ${product.unit}. Alasan ${reason}.`)) return;
  if(await saveState("product-adjust",{product:{id:product.id,quantity},base:product,reason})){
    masterModalOpen=false;
    masterEditingProductId=null;
    render();
    toast("Penyesuaian tersimpan.");
  }
}

function reconcileEditor(data){
  const form=document.getElementById("product-form"),latest=productById(data.product.id);
  if (!form || !latest?.active || !data.base) return toast("Barang berubah. Tutup dan buka ulang formulir.",0);
  const {merged,conflicts}=policy.mergeProduct(data.base,data.product,latest);
  const labels={name:"Nama",unit:"Satuan",minStock:"Minimum",locationId:"Lokasi"};
  for (const key of Object.keys(merged)) form.elements[key].value=merged[key];
  form.base={...latest};

  form.querySelectorAll(".merge-choice").forEach(el=>el.remove());
  for(const key of conflicts){
    const label=document.createElement("label");
    label.className="merge-choice";
    label.textContent=labels[key]+" diubah bersamaan";
    const select=document.createElement("select");
    select.required=true;
    select.add(new Option("Pilih nilai yang dipakai",""));
    for(const [who,value] of [["Terbaru",latest[key]],["Saya",data.product[key]]]){
      select.add(new Option(who+" · "+(key==="locationId"?locationById(value)?.name:value),String(value)));
    }
    select.onchange=()=>{if(select.value){form.elements[key].value=select.value}};
    label.append(select);form.prepend(label);
  }
  toast(conflicts.length?"Pilih nilai untuk kolom yang berubah bersamaan.":"Perubahan terbaru digabungkan. Tinjau sebelum menyimpan ulang.",0);
}

async function deleteProduct(productId) {
  if (saving) return;
  const product = productById(productId);
  if (!product || !isAdmin()) return;
  if (totalStock(productId)>0) return toast("Stok masih ada. Catat pengeluaran atau sesuaikan stok fisik lewat Edit.");
  if (!(await confirmAction("Nonaktifkan "+product.name+"? Riwayat transaksi tetap tersimpan.","Nonaktifkan"))) return;
  if (!(await saveState("product-deactivate",{product:{id:productId}}))) return;
  toast("Barang dinonaktifkan.");
  render();
}

async function importExcel(event) {
  const file = event.target.files[0];
  if (!file || !canUseBulkImport()) return;
  if (!file.name.toLowerCase().endsWith(".xlsx")) {
    toast("Gunakan file Excel .xlsx dari template.");
    event.target.value = "";
    return;
  }

  const generation = stateGeneration;
  try {
    const response = await fetch(`${API_BASE || "/api"}/import-preview`, {
      method: "POST",
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
      body: await file.arrayBuffer(),
    });
    if (generation !== stateGeneration) return;
    if (response.status === 401) return expireSession();
    if (!response.ok) {
      const message = await response.text();
      throw new Error(message || "Preview import gagal");
    }
    const preview = await response.json();
    if (generation !== stateGeneration) return;
    csvImportPreview = preview;
    render();
  } catch (error) {
    toast("File Excel tidak bisa dibaca. Pastikan memakai template .xlsx.");
  } finally {
    event.target.value = "";
  }
}

async function confirmExcelImport() {
  if (saving) return;
  if (!csvImportPreview || !canUseBulkImport()) return;
  const validRows = csvImportPreview.rows.filter((row) => row.valid);
  if (!(await saveState("import",{rows:validRows}))) return;
  csvImportPreview = null;
  toast(`${validRows.length} barang berhasil diimport.`);
  render();
}

