function renderHistory() {
  return `
    <div class="page-head motion-fade">
      <div>
        <h1>Riwayat Transaksi</h1>
        <p>Telusuri transaksi atau pergerakan barang berdasarkan tanggal.</p>
      </div>
    </div>
    <div class="tabs">
      <button class="${historyTab === "transaction" ? "active" : ""}" data-history-tab="transaction">Per Transaksi</button>
      <button class="${historyTab === "item" ? "active" : ""}" data-history-tab="item">Per Barang</button>
    </div>
    <div class="range-bar">
      ${Object.entries(rangeLabels).map(([value,label])=>`<button data-range="${value}" aria-pressed="${value===historyRange}">${label}</button>`).join("")}
      <input aria-label="Tanggal transaksi" type="date" id="history-date" value="${historyRange in rangeLabels ? "" : historyRange}">
      <select aria-label="Jenis transaksi" id="history-kind">
        <option value="">Semua jenis</option>
        <option value="INBOUND" ${historyKind==="INBOUND"?"selected":""}>Masuk</option>
        <option value="OUTBOUND" ${historyKind==="OUTBOUND"?"selected":""}>Keluar</option>
      </select>
    </div>
    ${historyTab === "transaction" ? renderTransactionHistory() : renderItemHistory()}
  `;
}

function renderTransactionHistory() {
  const rows = [...state.transactions].reverse();
  const page = {rows,page:historyPage,pageCount:state.pageCount||1};
  historyPage = page.page;
  return `
    <section class="transaction-history-list">
      ${rows.length ? page.rows.map(renderTransactionCard).join("") : `<div class="panel muted">Belum ada transaksi.</div>`}
    </section>
    ${historyControls(page)}
  `;
}

function historyControls(page) {
  if (page.pageCount <= 1) return "";
  return `
      <nav class="history-pagination" aria-label="Pagination riwayat transaksi">
        <button class="btn secondary small" data-history-page="${page.page - 1}" ${page.page === 1 ? "disabled" : ""}>← Sebelumnya</button>
        <span>Halaman ${page.page} dari ${page.pageCount}</span>
        <button class="btn secondary small" data-history-page="${page.page + 1}" ${page.page === page.pageCount ? "disabled" : ""}>Berikutnya →</button>
      </nav>
  `;
}

function renderTransactionCard(trx) {
  const user = state.users.find((item) => item.id === trx.userId);
  const items = state.transactionItems.filter(
    (item) => item.transactionId === trx.id,
  );
  const groups = [...groupTransactionItemsByLocation(items)];
  let visibleRemaining = 5;
  const visibleGroups = [];
  const hiddenGroups = [];
  groups.forEach(([locationId, groupItems]) => {
    const visibleItems = groupItems.slice(0, visibleRemaining);
    visibleRemaining -= visibleItems.length;
    if (visibleItems.length) visibleGroups.push([locationId, visibleItems]);
    if (visibleItems.length < groupItems.length) hiddenGroups.push([locationId, groupItems.slice(visibleItems.length)]);
  });
  const renderGroups = (groupList, showLocation = true) => groupList.map(([locationId, groupItems]) => `
    <section class="transaction-location-group">
      ${showLocation ? `<div class="transaction-location-title">${trx.type === "INBOUND" ? "Penyimpanan" : "Asal"}: ${escapeAttribute(groupItems[0]?.historicalLocation || locationById(locationId)?.name || "-")}</div>` : ""}
      <div class="transaction-location-items">
        ${groupItems.map((item) => {
          const product = historicalProduct(item);
          return `<div><span>${escapeAttribute(product ? product.name : "Barang tidak ditemukan")}</span><strong>${item.quantity} ${escapeAttribute(product ? product.unit : "")}</strong></div>`;
        }).join("")}
      </div>
    </section>
  `).join("");
  const dest = locationById(trx.destLocationId);
  const locationText = trx.type === "INBOUND"
    ? groups.length === 1 ? groups[0][1][0].historicalLocation || locationById(groups[0][0])?.name || "-" : `${groups.length} lokasi penyimpanan`
    : `${groups.length === 1 ? groups[0][1][0].historicalLocation || locationById(groups[0][0])?.name || "-" : `${groups.length} lokasi asal`} -> ${dest?.name || "-"}`;
  return `
    <article class="card transaction-card">
      <div class="transaction-card-head">
        <div class="transaction-card-title">
          <strong>${escapeAttribute(trx.id)}</strong>
          <span class="badge ${trx.type === "OUTBOUND" ? "warn" : ""}">${trx.type === "INBOUND" ? "Masuk" : "Keluar"}</span>
        </div>
        <button class="btn secondary small" data-share-trx="${escapeAttribute(trx.id)}">Bagikan via WA</button>
      </div>
      <div class="transaction-card-meta">
        <span>${formatDate(trx.createdAt)}</span>
        <span>${user ? escapeAttribute(user.name) : "-"}</span>
        <span>${escapeAttribute(trx.reason?"Opname · "+trx.reason:locationText)}</span>
      </div>
      <div class="transaction-card-items">
        ${renderGroups(visibleGroups)}
        ${hiddenGroups.length ? `
          <details class="transaction-card-detail">
            <summary>Lihat selengkapnya (${items.length - 5} item lain)</summary>
            <div class="transaction-card-extra">${renderGroups(hiddenGroups, groups.length > 1)}</div>
          </details>
        ` : ""}
      </div>
    </article>
  `;
}

function renderItemHistory() {

  const selectedProductId = Number(itemHistoryProductId);
  const selectedProduct = selectedProductId
    ? productById(selectedProductId)
    : null;
  const rows = state.transactionItems
    .map((item) => ({
      item,
      trx: state.transactions.find((trx) => trx.id === item.transactionId),
    }))
    .filter(
      (row) =>
        row.trx &&

        selectedProductId &&
        row.item.productId === selectedProductId,
    )
    .reverse();
  const inboundTotal = rows
    .filter((row) => row.trx.type === "INBOUND")
    .reduce((sum, row) => sum + row.item.quantity, 0);
  const outboundTotal = rows
    .filter((row) => row.trx.type === "OUTBOUND")
    .reduce((sum, row) => sum + row.item.quantity, 0);
  const selectedStock = selectedProduct
    ? stockFor(selectedProduct.id, selectedProduct.locationId)
    : 0;
  return `
    <section class="panel" style="margin-bottom: 16px;">
      <h2 class="section-title">Cari Barang</h2>
      <p class="muted">Pilih barang untuk melihat stok dan pergerakan pada periode terpilih.</p>
      <div class="field" style="margin-top: 14px;">
        <label for="history-search">Nama barang, termasuk arsip</label>
        <input id="history-search" type="search" list="history-options" placeholder="Ketik nama barang" autocomplete="off"
          value="${escapeAttribute(selectedProduct?historyLabel(selectedProduct):"")}">
        <datalist id="history-options">${state.products.map(p=>`<option value="${escapeAttribute(historyLabel(p))}"></option>`).join("")}</datalist>
      </div>
    </section>
    ${
      selectedProduct
        ? `
      <section class="stock-focus-card" style="margin-bottom: 16px;">
        <div class="stock-display">
          <span>Jumlah Sisa / Stok</span>
          <strong>${selectedStock} ${escapeAttribute(selectedProduct.unit)}</strong>
          <small>${escapeAttribute(selectedProduct.name)} - ${escapeAttribute(productLocation(selectedProduct.id)?.name || "-")}</small>
        </div>
      </section>

    `
        : ""
    }
    <section class="panel">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Tanggal</th>
              <th>Barang</th>
              <th>Tipe</th>
              <th>Jumlah</th>
              <th>Lokasi / Tujuan</th>
              <th>Dicatat oleh</th>
            </tr>
          </thead>
          <tbody>
            ${selectedProduct ? (rows.length ? rows.map(renderItemHistoryRow).join("") : `<tr><td colspan="6" class="muted">Belum ada histori untuk barang ini pada periode ini.</td></tr>`) : `<tr><td colspan="6" class="muted">Pilih barang terlebih dahulu.</td></tr>`}
          </tbody>
        </table>
      </div>
    </section>
    ${selectedProduct ? historyControls({page:historyPage,pageCount:state.pageCount}) : ""}
  `;
}

function renderItemHistoryRow(row) {
  const product = historicalProduct(row.item);
  const source = locationById(row.item.locationId || product?.locationId);
  const dest = locationById(row.trx.destLocationId);
  const user = state.users.find((item) => item.id === row.trx.userId);
  return `
    <tr>
      <td>${formatDate(row.trx.createdAt)}</td>
      <td>${escapeAttribute(product.name)}</td>
      <td><span class="badge ${row.trx.type === "OUTBOUND" ? "warn" : ""}">${row.trx.type === "INBOUND" ? "Masuk" : "Keluar"}</span></td>
      <td>${row.item.quantity} ${escapeAttribute(product.unit)}</td>
      <td>${escapeAttribute(row.item.historicalLocation || source?.name || "-")}${row.trx.reason?" · "+escapeAttribute(row.trx.reason):row.trx.type === "OUTBOUND" ? ` -> ${escapeAttribute(dest?.name || "-")}` : ""}</td>
      <td>${user ? escapeAttribute(user.name) : "-"}</td>
    </tr>
  `;
}

function bindHistory() {
  document.querySelectorAll("[data-range]").forEach(button=>{
    button.onclick=()=>showHistory(1,historyTab,itemHistoryProductId,button.dataset.range);
  });
  document.querySelector("#history-date").onchange=e=>{
    if (e.target.validity.valid) showHistory(1,historyTab,itemHistoryProductId,e.target.value || "all");
  };
  document.querySelector("#history-kind").onchange=e=>showHistory(1,historyTab,itemHistoryProductId,historyRange,e.target.value);
  document.querySelectorAll("[data-history-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      showHistory(1,button.dataset.historyTab);
    });
  });
  document.querySelectorAll("[data-history-page]").forEach((button) => {
    button.addEventListener("click", () => {
      showHistory(Number(button.dataset.historyPage));
    });
  });
  const search=document.getElementById("history-search");
  if (!search) return;
  search.onfocus=()=>search.select();
  search.oninput=()=>{
    const match=state.products.find(p=>historyLabel(p)===search.value);
    if(match || !search.value) {search.setCustomValidity("");showHistory(1,"item",match?String(match.id):"")}
    else {
      viewRequest++;
      search.setCustomValidity("Pilih barang dari daftar.");
    }
  };
  search.onkeydown=e=>{
    if(e.key==="Escape"){e.preventDefault();search.blur()}
    if(e.key==="Enter"){
      const found=state.products.find(p=>p.name.toLowerCase()===search.value.trim().toLowerCase());
      if(found) showHistory(1,"item",String(found.id));
      else search.reportValidity();
    }
  };
  search.onblur=()=>{const p=productById(itemHistoryProductId);search.value=p?historyLabel(p):"";search.setCustomValidity("")};
}

function historyLabel(p){return productSearchLabel(p)+(p.active?"":" · Arsip")}
function historicalProduct(item){
  const product=productById(item.productId);
  return {name:item.productName||product?.name||"Barang lama",
    unit:item.historicalUnit||"(satuan lama tidak tercatat)"};
}
