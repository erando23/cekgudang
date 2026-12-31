let purchasePage=1;
function purchasePath(listOnly=false){
  const dashboard=purchaseMode==="dashboard";
  const params=new URLSearchParams({
    mode:purchaseMode,page:purchasePage,date:dashboard?purchaseFilterDate:todayInputValue(),
    month:dashboard?purchaseFilterMonth:todayInputValue().slice(0,7),
    dashboard:purchaseDashboardPeriod,period:purchaseRecordPeriod,
    outlet:purchaseRecordOutletFilter==="all"?0:purchaseRecordOutletFilter,q:purchaseRecordSearch
  });
  if(listOnly) params.set("listOnly","1");
  return "purchases?"+params;
}
function billStatus(status){
  state.billStatus=status;
  const box=document.querySelector("[data-bill-status]");
  if(!box) return;
  const main=box.closest("main");
  const searching=status==="searching";
  main.classList.toggle("searching-bills",searching);
  main.classList.toggle("stale-bills",Boolean(status) && !searching);
  box.hidden=!status || searching;
  box.replaceChildren();
  if(!status) return;
  const params=new URLSearchParams(purchasePath().split("?")[1]);
  box.textContent=(status!=="failed"?"Memuat":"Data lama disembunyikan. Gagal memuat")+
    " Belanja "+params.get("date")+" / "+params.get("month")+" ";
  if(status==="failed"){
    const retry=document.createElement("button");
    retry.className="btn secondary";
    retry.textContent="Coba lagi";
    retry.onclick=()=>loadBills(purchasePage);
    box.append(retry);
  }
}
function applyBills(data){
  purchasePage=data.billing.page;
  state.loadedBills=purchasePath();
  billStatus("");
  state.syncedAt=new Date().toISOString();
  state.billing=data.billing;
  state.purchaseRecords=data.purchaseRecords;
  state.purchaseItems=[];
  if(data.analytics) state.analytics=data.analytics;
}
function loadBills(page=1,listOnly=false){
  clearTimeout(purchaseSearchDebounce);
  // Search and pagination leave the dashboard aggregates unchanged.
  const loaded=new URLSearchParams(state.loadedBills?.split("?")[1]);
  const next=new URLSearchParams(purchasePath().split("?")[1]);
  listOnly=listOnly && (!state.billStatus || state.billStatus==="searching") && purchaseMode==="dashboard" && Boolean(state.analytics) &&
    ["mode","date","month","dashboard","outlet","period"].every(key=>loaded.get(key)===next.get(key));
  purchasePage=page;
  billStatus(listOnly?"searching":"loading");
  return readView(purchasePath(listOnly),applyBills,true,listOnly);
}
function billList(){
  const {pages,page}=state.billing;
  return (state.purchaseRecords.map(renderPurchaseRecordCard).join("") ||
    emptyState("Belum ada belanja","Tidak ada catatan yang cocok dengan filter ini."))+
    (pages<=1?"":`<nav class="history-pagination" aria-label="Halaman nota">
      <button class="btn secondary" type="button" data-bill-page="${page-1}" ${page===1?"disabled":""}>← Sebelumnya</button>
      <span>${page} / ${pages}</span>
      <button class="btn secondary" type="button" data-bill-page="${page+1}" ${page===pages?"disabled":""}>Berikutnya →</button></nav>`);
}
function updateBills(){
  document.querySelector(".purchase-record-list").innerHTML=billList();
  const count=document.querySelector("[data-bill-count]");
  if(count) count.textContent=state.billing.total;
  bindBillDetails();
}
function bindBillDetails(){
  document.querySelectorAll("[data-bill-page]").forEach(button=>button.onclick=async()=>{
    await loadBills(Number(button.dataset.billPage),purchaseMode==="dashboard");
    document.querySelector(".purchase-history-panel")?.scrollIntoView({block:"start"});
  });
  document.querySelectorAll("details[data-bill]").forEach(detail=>detail.ontoggle=async()=>{
    if (!detail.open || detail.dataset.loaded) return;
    const body=detail.querySelector("div");
    detail.dataset.loaded="1";
    try {
      const data=await getData("purchases?detail="+encodeURIComponent(detail.dataset.bill));
      if (!detail.isConnected) return;
      body.innerHTML=data.items.map(i=>`<div><span>${escapeAttribute(i.name)} · ${i.quantity} ${escapeAttribute(i.unit)} × ${formatCurrency(i.unitPrice)}</span><strong>${formatCurrency(i.subtotal)}</strong></div>`).join("");
    } catch(error) {
      if (error.status===401) return expireSession();
      delete detail.dataset.loaded;
      body.textContent="Tutup dan buka lagi untuk mencoba ulang.";
    }
  });
}

function parseCurrencyInput(value) {
  const normalized = String(value || "").replace(/[^0-9-]/g, "");
  return normalized ? Number(normalized) : 0;
}

function formatNumber(value) {
  return new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(value || 0));
}

function lastPurchaseInfo(productId) {
  if (state.prices) return state.prices[productId] || null;
  return state.purchaseItems
    .filter((item) => Number(item.productId) === Number(productId) && Number(item.unitPrice) > 0)
    .map((item) => ({ item, record: state.purchaseRecords.find(r=>r.id===item.purchaseId) }))
    .filter((row) => row.record && row.record.type === "PURCHASE")
    .sort((a, b) => {
      const aTime = new Date(a.record.createdAt || a.record.date).getTime();
      const bTime = new Date(b.record.createdAt || b.record.date).getTime();
      return bTime - aTime || Number(b.item.id) - Number(a.item.id);
    })[0] || null;
}


function updatePurchaseUnitLock(formElement) {
  const product = findProductFromSearch(formElement.itemName.value);
  const hint = formElement.querySelector("[data-unit-hint]");
  const priceHint = formElement.querySelector("[data-price-preview]");
  const priceInput = formElement.unitPrice;
  const previousAutoProduct = priceInput.dataset.autofilledProduct || "";
  formElement.productId.value = product ? product.id : "";
  formElement.unit.readOnly = Boolean(product);
  formElement.unit.classList.toggle("locked-input", Boolean(product));
  if (product) {
    formElement.unit.value = product.unit;
    const lastPurchase = lastPurchaseInfo(product.id);
    const shouldAutofillPrice = !parseCurrencyInput(priceInput.value) || (previousAutoProduct && previousAutoProduct !== String(product.id));
    if (lastPurchase && shouldAutofillPrice) {
      priceInput.value = formatNumber(lastPurchase.item.unitPrice);
      priceInput.dataset.autofilledProduct = String(product.id);
    } else if (!lastPurchase && previousAutoProduct) {
      priceInput.value = "";
      delete priceInput.dataset.autofilledProduct;
    }
  }
  if (!product && !formElement.itemName.value.trim()) formElement.unit.value = "";
  if (hint) {
    hint.textContent = product
      ? `Satuan terkunci dari master barang: ${product.unit}.`
      : "Item bebas bisa isi satuan manual.";
  }
  if (priceHint) updatePurchasePriceInput(formElement);
}

function updatePurchasePriceInput(formElement) {
  const input = formElement.unitPrice;
  const preview = formElement.querySelector("[data-price-preview]");
  const price = parseCurrencyInput(input.value);
  input.value = price ? formatNumber(price) : "";
  if (preview) preview.textContent = formatCurrency(price);
}

function canUsePurchaseCartHeader(header) {
  if (!header.outletLocationId) return toast("Outlet wajib dipilih."), false;
  if (!header.date) return toast("Pilih tanggal nota."),false;
  return true;
}

function purchaseCartItemFromInput(header, { name, quantity, unit, unitPrice }) {
  const product = findProductFromSearch(name) || findProductByName(name);
  const itemName = String(name || "").trim();
  const qty = Number(quantity);
  const price = Number(unitPrice);
  const itemUnit = product ? product.unit : String(unit || "").trim();
  if (!itemName || !itemUnit || !Number.isFinite(qty) || !Number.isFinite(price)) return null;
  if (header.type === "PURCHASE" && (qty <= 0 || price < 0)) return null;
  if (header.type === "ADJUSTMENT" && qty === 0) return null;
  return {
    productId: product ? product.id : null,
    freeName: product ? null : itemName,
    name: product ? product.name : itemName,
    quantity: qty,
    unit: itemUnit,
    unitPrice: price,
    subtotal: qty * price,
  };
}

function parseCsvLine(line, delimiter) {
  // ponytail: one record per line; use a CSV library if multiline quoted fields become necessary.
  const fields = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"' && quoted && line[index + 1] === '"') {
      value += '"';
      index += 1;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === delimiter && !quoted) {
      fields.push(value.trim());
      value = "";
    } else {
      value += character;
    }
  }
  if (quoted) throw new Error("CSV memiliki tanda kutip yang tidak lengkap.");
  fields.push(value.trim());
  return fields;
}

function normalizeCsvHeader(value) {
  return String(value || "").replace(/^\uFEFF/, "").trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
}

function parsePurchaseCsv(text) {
  const lines = String(text || "").split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) throw new Error("CSV harus memiliki header dan minimal satu item.");
  const delimiter = lines[0].split(";").length > lines[0].split(",").length ? ";" : ",";
  const headers = parseCsvLine(lines[0], delimiter).map(normalizeCsvHeader);
  const column = (names) => headers.findIndex((header) => names.includes(header));
  const nameIndex = column(["nama", "nama barang", "item", "barang", "name"]);
  const quantityIndex = column(["qty", "jumlah", "quantity", "kuantitas"]);
  const unitIndex = column(["satuan", "unit"]);
  const priceIndex = column(["harga", "harga satuan", "unit price", "unitprice"]);
  if ([nameIndex, quantityIndex, unitIndex, priceIndex].includes(-1)) {
    throw new Error("Header CSV wajib: nama, qty, satuan, harga.");
  }
  return lines.slice(1).map((line) => {
    const fields = parseCsvLine(line, delimiter);
    return {
      name: fields[nameIndex],
      quantity: Number(String(fields[quantityIndex] || "").replace(",", ".")),
      unit: fields[unitIndex],
      unitPrice: parseCurrencyInput(fields[priceIndex]),
    };
  });
}

function purchaseCsvParserSelfCheck() {
  const rows = parsePurchaseCsv('nama barang;qty;satuan;harga satuan\n"Susu UHT";2;liter;20.000\nNori;3;pack;105000');
  console.assert(
    rows.length === 2 && rows[0].name === "Susu UHT" && rows[0].unitPrice === 20000 && rows[1].quantity === 3,
    "Parser CSV belanja gagal mengenali format dasar.",
  );
}

purchaseCsvParserSelfCheck();

async function importPurchaseCsv(event, formElement) {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  if (!file.name.toLowerCase().endsWith(".csv")) return toast("Gunakan file CSV.");
  if (file.size > 2 * 1024 * 1024) return toast("Ukuran CSV maksimal 2 MB.");
  const header = forms.purchaseCartHeaderFromForm(formElement);
  if (!canUsePurchaseCartHeader(header)) return;
  const generation = stateGeneration;
  try {
    const rows = parsePurchaseCsv(await file.text());
    if (generation !== stateGeneration || saving || !formElement.isConnected) return;
    const items = rows.map((row) => purchaseCartItemFromInput(header, row)).filter(Boolean);
    if (!items.length) return toast("Tidak ada item CSV yang valid.");
    draftFields["purchase-add"]=header;
    purchaseCart.push(...items);
    toast(`${items.length} item masuk ke daftar sementara${items.length < rows.length ? `, ${rows.length - items.length} dilewati` : ""}.`);
    render();
  } catch (error) {
    toast(error.message || "CSV tidak bisa dibaca.");
  }
}

function renderPurchase() {
  if (!canAccessRoute("purchase")) return renderAccessDenied();
  if (!canViewPurchaseDashboard() && purchaseMode === "dashboard") purchaseMode = "input";
  const draft = {
    date: todayInputValue(),
    outletLocationId: destinationLocations()[0]?.id || "",
    type: "PURCHASE",
    note: "",
    ...purchaseCart[0], // Read a header from older saved carts only.
    ...draftFields["purchase-add"]
  };
  return `
    <div class="page-head motion-fade">
      <div>
        <h1>${pageSymbol("purchase")}Belanja Harian</h1>
        <p>Belanja tidak mengubah stok gudang.</p>
      </div>
      ${canViewPurchaseDashboard() ? `<span class="badge">Admin</span>` : `<span class="badge warn">Input ${roleLabel()}</span>`}
    </div>
    <div class="panel" data-bill-status role="status" hidden></div>
    ${purchaseMode==="input" ? `<details class="bill-overview"><summary>${icons.purchase}Ringkasan pengeluaran</summary><section class="expense-overview">
      <div>${isAdmin()?"Hari ini":"Catatan saya hari ini"}<strong>${formatCurrency(policy.totals(state.analytics.day).total)}</strong></div>
      <div>${isAdmin()?"Bulan ini":"Catatan saya bulan ini"}<strong>${formatCurrency(policy.totals(state.analytics.month).total)}</strong></div>
    </section></details>` : ""}
    ${canViewPurchaseDashboard() ? renderPurchaseModeTabs() : `<section class="panel staff-note"><strong>Mode input ${roleLabel()}</strong><span class="muted">Anda bisa mencatat belanja dan melihat catatan belanja. Dashboard belanja hanya tampil untuk Admin.</span></section>`}
    ${canViewPurchaseDashboard() && purchaseMode === "dashboard" ? renderPurchaseDashboardPage() : renderPurchaseInputPage(draft)}
  `;
}

function renderPurchaseModeTabs() {
  return `
    <div class="tabs purchase-mode-tabs">
      <button class="${purchaseMode === "input" ? "active" : ""}" data-purchase-mode="input">Input Belanja</button>
      <button class="${purchaseMode === "dashboard" ? "active" : ""}" data-purchase-mode="dashboard">Dashboard</button>
    </div>
  `;
}

function renderPurchaseInputPage(draft) {

  return `
    <form id="purchase-add" class="purchase-input-form">
      <section class="panel purchase-entry-card">
        <div class="purchase-card-head">
          <div>
            <h2 class="section-title"><span class="step-no">1</span>Rincian nota</h2>

          </div>
        </div>
          <div class="purchase-header-grid">
            <div class="field">
              <label>Tanggal</label>
              <div class="local-date"><input name="date" type="date" value="${escapeAttribute(draft.date)}" required /><span aria-hidden="true"></span></div>
            </div>
            <div class="field">
              <label>Outlet</label>
              <select name="outletLocationId" required>${optionHtml(destinationLocations(), draft.outletLocationId)}</select>
            </div>
            <div class="field">
              <label>Jenis catatan</label>
              <select name="type">
                <option value="PURCHASE" ${draft.type === "PURCHASE" ? "selected" : ""}>Belanja normal</option>
                <option value="ADJUSTMENT" ${draft.type === "ADJUSTMENT" ? "selected" : ""}>Koreksi / penyesuaian</option>
              </select>
            </div>
            <div class="field">
              <label>Catatan</label>
              <input name="note" placeholder="Opsional" value="${escapeAttribute(draft.note || "")}" />
            </div>
          </div>
      </section>
      <section class="purchase-workspace">
        <div class="panel purchase-entry-card">
          <div class="purchase-card-head">
            <div>
              <h2 class="section-title"><span class="step-no">2</span>Item nota <span class="badge">${purchaseCart.length} item</span></h2>

            </div>
            <button type="button" class="more-button csv-trigger" popovertarget="csv-tools">CSV ▾</button>
            <div popover id="csv-tools" class="action-sheet"><strong>Nota dari CSV</strong>
              <a class="btn ghost small" href="/template-nota-belanja.csv" download="template-nota-belanja.csv" title="Nama, qty, satuan, harga">Templat CSV</a>
              <label class="btn secondary small file-btn">Unggah CSV<input id="purchase-csv-upload" type="file" accept=".csv,text/csv" /></label>

            </div>
          </div>
          <div class="purchase-item-grid quick-purchase-grid">
            <div class="field">
              <label>Nama item</label>
              <input name="itemName" list="purchase-product-options" placeholder="Nama barang / biaya" autocomplete="off" required />
              <input name="productId" type="hidden" value="" />
              <datalist id="purchase-product-options">${productOptionHtml()}</datalist>
            </div>
            <div class="field">
              <label>Satuan</label>
              <input name="unit" placeholder="pcs" required />
            </div>
            <div class="field">
              <label>Jumlah</label>
              <input name="quantity" type="number" step="1" value="1" required />
            </div>
            <div class="field">
              <label>Harga satuan</label>
              <input name="unitPrice" type="text" inputmode="numeric" placeholder="Rp" value="" autocomplete="off" required />
            </div>
            <button class="btn purchase-add-btn" type="submit">Tambah Item</button>
          </div>
        </div>
        <div class="panel purchase-entry-card">
          <div class="purchase-card-head">
            <div>
              <h2 class="section-title"><span class="step-no">3</span>Daftar sementara</h2>
              ${purchaseCart.length ? '<p class="muted">Periksa item sebelum menyimpan nota.</p>' : ""}
            </div>
          </div>
        ${renderPurchaseCart()}
        <p data-bill-summary class="muted"></p>
        <div class="purchase-total"><span>Total sementara</span><strong>${formatCurrency(purchaseCart.reduce((sum, item) => sum + item.subtotal, 0))}</strong></div>
        <div class="actions" style="margin-top: 12px;">
          <button class="btn" type="button" data-action="submit-purchase">Simpan Belanja</button>
          <button class="btn ghost" type="button" data-action="clear-purchase">Kosongkan</button>
        </div>
      </div>
    </section>
    </form>
    <section class="panel data-panel purchase-history-panel">
      <div class="data-toolbar">
        <div>
          <h2 class="section-title">Catatan Belanja Terbaru</h2>
          <p class="muted">${isAdmin() ? "Semua pengguna · 9 nota per halaman." : "Nota Anda · 9 per halaman."}</p>
        </div>
      </div>
      <div class="purchase-record-list">
        ${billList()}
      </div>
    </section>
  `;
}

function renderPurchaseDashboardPage() {
  const recordPeriodLabel = purchaseRecordPeriod === "month" ? purchaseFilterMonth : formatShortDate(purchaseFilterDate);
  const outletLabel = purchaseRecordOutletFilter === "all"
    ? "Semua outlet"
    : locationById(purchaseRecordOutletFilter)?.name || "Outlet dipilih";
  return `
    ${renderPurchaseDashboard()}
    <section class="panel data-panel purchase-history-panel">
      <div class="data-toolbar">
        <div>
          <h2 class="section-title">Catatan Belanja</h2>
          <p class="muted">${escapeAttribute(outletLabel)} - ${escapeAttribute(recordPeriodLabel)}.</p>
        </div>
        <form id="purchase-record-filter-form" class="purchase-record-filter">
          <select name="recordOutlet" aria-label="Outlet catatan">
            <option value="all" ${purchaseRecordOutletFilter === "all" ? "selected" : ""}>Global</option>
            ${destinationLocations().map((location) => `<option value="${location.id}" ${Number(purchaseRecordOutletFilter) === location.id ? "selected" : ""}>${escapeAttribute(location.name)}</option>`).join("")}
          </select>
          <select name="recordPeriod" aria-label="Periode catatan">
            <option value="day" ${purchaseRecordPeriod === "day" ? "selected" : ""}>Per hari</option>
            <option value="month" ${purchaseRecordPeriod === "month" ? "selected" : ""}>Per bulan</option>
          </select>
          <input name="recordSearch" aria-label="Cari nota" type="search" placeholder="Cari ID, item, catatan" value="${escapeAttribute(purchaseRecordSearch)}" />
        </form>
      </div>
      <div class="purchase-record-list">
        ${billList()}
      </div>
    </section>
  `;
}

function renderPurchaseDashboard() {
  const analytics=state.analytics;
  const outlets=rows=>rows.map(row=>({...row,location:locationById(row.outlet)||{name:"Outlet lama"}}));
  const dateTotal=policy.totals(analytics.day).total;
  const monthTotal=policy.totals(analytics.month).total;
  const selectedOutletTotals=outlets(analytics[purchaseDashboardPeriod]);
  const selected=policy.totals(selectedOutletTotals);
  const selectedTotal=selected.total;
  const monthOutletTotals=outlets(analytics.month);
  const itemTotals=analytics.top,trendRows=analytics.trend;
  const periodTitle = purchaseDashboardPeriod === "month" ? `Bulan ${purchaseFilterMonth}` : formatShortDate(purchaseFilterDate);
  return `
    <section class="panel purchase-filter-panel purchase-dashboard-controls">
      <form id="purchase-filter-form" class="purchase-filter-grid compact-purchase-filter">
        <div class="field purchase-period-control">
          <label>Dashboard</label>
          <div class="segmented-control">
            <button type="button" class="${purchaseDashboardPeriod === "day" ? "active" : ""}" data-purchase-period="day">Hari</button>
            <button type="button" class="${purchaseDashboardPeriod === "month" ? "active" : ""}" data-purchase-period="month">Bulan</button>
          </div>
        </div>
        <div class="field ${purchaseDashboardPeriod === "day" ? "" : "is-muted"}">
          <label>Tanggal</label>
          <input name="filterDate" type="date" value="${escapeAttribute(purchaseFilterDate)}" />
        </div>
        <div class="field ${purchaseDashboardPeriod === "month" ? "" : "is-muted"}">
          <label>Bulan</label>
          <input name="filterMonth" type="month" value="${escapeAttribute(purchaseFilterMonth)}" />
        </div>
        <button class="btn ghost" type="button" data-action="reset-purchase-filter">Hari Ini</button>
      </form>
    </section>
    <section class="grid cols-4 analytics-grid purchase-dashboard">
      <div class="stat"><span>Total terpilih</span><strong>${formatCurrency(selectedTotal)}</strong><small>${escapeAttribute(periodTitle)}</small></div>
      <div class="stat"><span>Bulan dipilih</span><strong>${formatCurrency(monthTotal)}</strong><small>${purchaseFilterMonth}</small></div>
      <div class="stat accent"><span>Catatan terpilih</span><strong>${selected.records}</strong><small>${purchaseDashboardPeriod === "month" ? "Catatan bulan ini" : "Catatan hari ini"}</small></div>
      <div class="stat"><span>Item terpilih</span><strong>${selected.items}</strong><small>Rincian item dalam periode</small></div>
    </section>
    <section class="grid cols-2 purchase-chart-grid">
      <div class="panel">
        <h2 class="section-title">Grafik Harian - ${purchaseFilterMonth}</h2>
        ${renderPurchaseTrendChart(trendRows)}
      </div>
      <div class="panel">
        <h2 class="section-title">Grafik Outlet - ${escapeAttribute(periodTitle)}</h2>
        ${renderPurchaseOutletChart(selectedOutletTotals)}
      </div>
    </section>
    <section class="grid cols-2 purchase-summary-grid">
      <div class="panel">
        <h2 class="section-title">Belanja per Outlet - ${escapeAttribute(periodTitle)}</h2>
        ${renderPurchaseOutletBreakdown(selectedOutletTotals, "Belum ada belanja di periode ini.")}
      </div>
      <div class="panel">
        <h2 class="section-title">Ringkasan Outlet Bulanan</h2>
        <div class="rank-list">${monthOutletTotals.some((row) => row.total !== 0) ? monthOutletTotals.filter((row) => row.total !== 0).slice(0, 5).map((row) => `<div><span>${escapeAttribute(row.location.name)}<small>${row.records} catatan, ${row.items} item</small></span><strong>${formatCurrency(row.total)}</strong></div>`).join("") : `<div class="muted">Belum ada data outlet.</div>`}</div>
      </div>
    </section>
    <section class="grid cols-2 purchase-summary-grid">
      <div class="panel">
        <h2 class="section-title">Top Item</h2>
        <div class="rank-list">${itemTotals.length ? itemTotals.map((row) => `<div><span>${escapeAttribute(row.name)}</span><strong>${formatCurrency(row.total)}</strong></div>`).join("") : `<div class="muted">Belum ada data item.</div>`}</div>
      </div>
      <div class="panel purchase-kpi-note">
        <h2 class="section-title">Catatan Filter</h2>
        <div class="purchase-insight-list">
          <div><span>Total hari</span><strong>${formatCurrency(dateTotal)}</strong></div>
          <div><span>Total bulan</span><strong>${formatCurrency(monthTotal)}</strong></div>
          <div><span>Catatan tampil</span><strong data-bill-count>${state.billing.total}</strong></div>
        </div>
      </div>
    </section>
  `;
}

function renderPurchaseOutletBreakdown(rows, emptyText) {
  const hasData = rows.some((row) => row.total !== 0 || row.records > 0);
  if (!hasData) return `<div class="muted">${emptyText}</div>`;
  return `
    <div class="outlet-spend-list">
      ${rows.map((row) => {
        const maxTotal = Math.max(...rows.map((item) => Math.abs(item.total)), 1);
        const percent = row.total ? Math.max(8, Math.round((Math.abs(row.total) / maxTotal) * 100)) : 0;
        return `
          <div class="outlet-spend-row ${row.total === 0 ? "is-empty" : ""}">
            <div class="outlet-spend-head">
              <span>${escapeAttribute(row.location.name)}</span>
              <strong>${formatCurrency(row.total)}</strong>
            </div>
            <div class="outlet-spend-bar"><span style="width: ${percent}%"></span></div>
            <small>${row.records} catatan, ${row.items} item</small>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

function renderPurchaseTrendChart(rows) {
  if (!rows.length) return emptyState("Belum ada grafik", "Belum ada belanja di bulan ini.");
  const maxTotal = Math.max(...rows.map((row) => Math.abs(row.total)), 1);
  return `
    <div class="purchase-chart purchase-trend-chart">
      ${rows.map((row) => {
        const height = Math.max(10, Math.round((Math.abs(row.total) / maxTotal) * 100));
        return `
          <div class="trend-column" title="${formatShortDate(row.date)} - ${formatCurrency(row.total)}">
            <div class="trend-bar"><span style="height: ${height}%"></span></div>
            <small>${row.date.slice(8, 10)}</small>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

function renderPurchaseOutletChart(rows) {
  const activeRows = rows.filter((row) => row.total !== 0).slice(0, 6);
  if (!activeRows.length) return emptyState("Belum ada grafik", "Belum ada belanja di periode ini.");
  const maxTotal = Math.max(...activeRows.map((row) => Math.abs(row.total)), 1);
  return `
    <div class="purchase-chart outlet-chart">
      ${activeRows.map((row) => {
        const percent = Math.max(8, Math.round((Math.abs(row.total) / maxTotal) * 100));
        return `
          <div class="outlet-chart-row">
            <div><strong>${escapeAttribute(row.location.name)}</strong><small>${row.records} catatan, ${row.items} item</small></div>
            <div class="outlet-chart-track"><span style="width: ${percent}%"></span></div>
            <strong>${formatCurrency(row.total)}</strong>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

function renderPurchaseCart() {
  if (!purchaseCart.length) return `<div class="empty-bill">Belum ada item di nota ini.</div>`;
  return `
    <div class="table-wrap compact-purchase-table">
      <table>
        <thead>
          <tr>
            <th>Item</th>
            <th>Qty</th>
            <th>Harga</th>
            <th>Total</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          ${purchaseCart.map((item, index) => `
            <tr>
              <td>
                <input class="purchase-cart-input" data-purchase-cart-field="name" data-index="${index}" list="purchase-product-options" value="${escapeAttribute(item.name)}" />
                <div class="muted">${item.productId ? "Master barang" : "Item bebas"}</div>
              </td>
              <td class="purchase-cart-qty">
                <input class="purchase-cart-input" data-purchase-cart-field="quantity" data-index="${index}" type="number" step="1" value="${item.quantity}" />
                <input class="purchase-cart-input" data-purchase-cart-field="unit" data-index="${index}" value="${escapeAttribute(item.unit)}" ${item.productId ? "readonly" : ""} />
              </td>
              <td><input class="purchase-cart-input" data-purchase-cart-field="unitPrice" data-index="${index}" inputmode="numeric" value="${formatNumber(item.unitPrice)}" /></td>
              <td><strong>${formatCurrency(item.subtotal)}</strong></td>
              <td><button class="btn small danger" data-remove-cart="purchase" data-index="${index}">Hapus</button></td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderPurchaseRecordCard(record) {
  const outlet = locationById(record.outletLocationId);
  const user = state.users.find((item) => item.id === record.userId);
  return `
    <article class="card purchase-card">
      <div class="transaction-card-head">
        <div class="transaction-card-title">
          <span class="badge ${record.type === "ADJUSTMENT" ? "warn" : ""}">${record.type === "ADJUSTMENT" ? "Koreksi" : "Belanja"}</span>
          <strong>${escapeAttribute(record.id)}</strong>
        </div>
        <strong>${formatCurrency(record.total)}</strong>
      </div>
      <div class="transaction-card-meta">
        <span>${formatShortDate(record.date)}</span>
        <span>${escapeAttribute(outlet ? outlet.name : "-")}</span>
        <span>${user ? escapeAttribute(user.name) : "-"}</span>
      </div>
      ${record.note ? `<div class="muted">${escapeAttribute(record.note)}</div>` : ""}
      <details data-bill="${escapeAttribute(record.id)}"><summary>Lihat ${record.itemCount} item</summary>
        <div class="transaction-card-items">Memuat rincian…</div></details>
    </article>
  `;
}

function bindPurchase() {
  billStatus(state.billStatus || (state.loadedBills!==purchasePath()?"failed":""));
  bindBillDetails();
  document.querySelectorAll("[data-purchase-mode]").forEach((button) => {
    button.addEventListener("click", () => {
      purchaseMode = button.dataset.purchaseMode;
      loadBills();
    });
  });
  document.querySelectorAll("[data-purchase-period]").forEach((button) => {
    button.addEventListener("click", () => {
      purchaseDashboardPeriod = button.dataset.purchasePeriod;
      purchaseRecordPeriod = purchaseDashboardPeriod;
      loadBills();
    });
  });
  const filterForm = document.getElementById("purchase-filter-form");
  if (filterForm) {
    filterForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      purchaseFilterDate = String(form.get("filterDate") || todayInputValue());
      purchaseFilterMonth = String(form.get("filterMonth") || purchaseFilterDate.slice(0, 7));
      loadBills();
    });
    filterForm.filterDate.addEventListener("change", () => {
      purchaseFilterDate = filterForm.filterDate.value || todayInputValue();
      if (purchaseDashboardPeriod === "day") purchaseRecordPeriod = "day";
      loadBills();
    });
    filterForm.filterMonth.addEventListener("change", () => {
      purchaseFilterMonth = filterForm.filterMonth.value || todayInputValue().slice(0, 7);
      if (purchaseDashboardPeriod === "month") purchaseRecordPeriod = "month";
      loadBills();
    });
  }
  const recordFilterForm = document.getElementById("purchase-record-filter-form");
  if (recordFilterForm) {
    const applyRecordFilter = () => {
      purchaseRecordOutletFilter = recordFilterForm.recordOutlet.value || "all";
      purchaseRecordPeriod = recordFilterForm.recordPeriod.value || "day";
      purchaseRecordSearch = recordFilterForm.recordSearch.value || "";
      loadBills();
    };
    recordFilterForm.addEventListener("submit", (event) => event.preventDefault());
    recordFilterForm.recordOutlet.addEventListener("change", applyRecordFilter);
    recordFilterForm.recordPeriod.addEventListener("change", applyRecordFilter);
    recordFilterForm.recordSearch.addEventListener("input", () => {
      purchaseRecordOutletFilter = recordFilterForm.recordOutlet.value || "all";
      purchaseRecordPeriod = recordFilterForm.recordPeriod.value || "day";
      purchaseRecordSearch = recordFilterForm.recordSearch.value || "";
      viewRequest++;
      billStatus(state.billStatus && state.billStatus!=="searching"?"loading":"searching");
      clearTimeout(purchaseSearchDebounce);
      purchaseSearchDebounce=setTimeout(()=>{if(recordFilterForm.isConnected) loadBills(1,true)},250);
    });
  }
  const resetFilter = document.querySelector('[data-action="reset-purchase-filter"]');
  if (resetFilter) {
    resetFilter.addEventListener("click", () => {
      purchaseFilterDate = todayInputValue();
      purchaseFilterMonth = purchaseFilterDate.slice(0, 7);
      purchaseDashboardPeriod = "day";
      purchaseRecordPeriod = "day";
      loadBills();
    });
  }
  const formElement = document.getElementById("purchase-add");
  if (!formElement) return;
  const syncHeader=()=>{
    const header=forms.purchaseCartHeaderFromForm(formElement);
    const summary=document.querySelector("[data-bill-summary]");
    const displayDate=header.date ? formatShortDate(header.date) : "";
    formElement.querySelector(".local-date span").textContent=displayDate || "Pilih tanggal";
    if(summary) summary.textContent=[locationById(header.outletLocationId)?.name,displayDate,header.type==="ADJUSTMENT"?"Koreksi":"Belanja",header.note].filter(Boolean).join(" · ");
  };
  formElement.addEventListener("input",syncHeader);
  syncHeader();
  const updateUnitLock = () => updatePurchaseUnitLock(formElement);
  updateUnitLock();
  formElement.itemName.addEventListener("input", updateUnitLock);
  const updatePricePreview = () => updatePurchasePriceInput(formElement);
  updatePricePreview();
  formElement.unitPrice.addEventListener("input", () => {
    delete formElement.unitPrice.dataset.autofilledProduct;
    updatePricePreview();
  });
  formElement.unitPrice.addEventListener("blur", updatePricePreview);
  formElement.addEventListener("submit", (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const itemName = String(form.get("itemName") || "").trim();
    const quantity = Number(form.get("quantity"));
    const unitPrice = parseCurrencyInput(form.get("unitPrice"));
    if (!itemName) return toast("Nama item belanja wajib diisi.");
    const header = forms.purchaseCartHeaderFromForm(formElement);
    const item = purchaseCartItemFromInput(header, { name: itemName, quantity, unitPrice, unit: form.get("unit") });
    if (!item?.unit) return toast("Satuan wajib diisi.");
    if (header.type === "PURCHASE" && quantity <= 0) return toast("Jumlah belanja normal harus lebih dari 0.");
    if (header.type === "PURCHASE" && unitPrice < 0) return toast("Harga belanja normal tidak boleh negatif.");
    if (header.type === "ADJUSTMENT" && quantity === 0) return toast("Jumlah koreksi tidak boleh 0.");
    if (!Number.isFinite(quantity) || !Number.isFinite(unitPrice)) return toast("Jumlah dan harga harus angka valid.");
    if (!canUsePurchaseCartHeader(header)) return;
    draftFields["purchase-add"]=header;
    purchaseCart.push(item);
    render();
    const nextItemInput = document.querySelector('#purchase-add input[name="itemName"]');
    if (nextItemInput) nextItemInput.focus();
  });
  const csvUpload = document.getElementById("purchase-csv-upload");
  if (csvUpload) csvUpload.addEventListener("change", (event) => {
    csvUpload.closest("[popover]")?.hidePopover();
    importPurchaseCsv(event, formElement);
  });
  document.querySelectorAll("[data-purchase-cart-field]").forEach((input) => {
    input.addEventListener("change", () => {
      const item = purchaseCart[Number(input.dataset.index)];
      if (!item) return;
      if (input.dataset.purchaseCartField === "name") {
        const product = findProductFromSearch(input.value) || findProductByName(input.value);
        item.productId = product ? product.id : null;
        item.freeName = product ? null : input.value.trim();
        item.name = product ? product.name : input.value.trim();
        item.unit = product ? product.unit : item.unit;
      } else if (input.dataset.purchaseCartField === "quantity") {
        item.quantity = Number(input.value);
      } else if (input.dataset.purchaseCartField === "unitPrice") {
        item.unitPrice = parseCurrencyInput(input.value);
      } else {
        item.unit = input.value.trim();
      }
      item.subtotal = Number(item.quantity || 0) * Number(item.unitPrice || 0);
      render();
    });
  });
  document
    .querySelector('[data-action="submit-purchase"]')
    .addEventListener("click", submitPurchase);
  document
    .querySelector('[data-action="clear-purchase"]')
    .addEventListener("click", async () => {
      if (!await confirmAction("Kosongkan daftar dan hapus draft di halaman ini?", "Kosongkan")) return;
      delete draftFields["purchase-add"];
      purchaseCart = [];
      render();
    });
}

async function submitPurchase() {
  if (!pendingWrite && cartIssue(route)) return toast(cartIssue(route));
  if (saving) return;
  if (!purchaseCart.length) return toast("Daftar belanja masih kosong.");
  const form=document.querySelector("#purchase-add");
  if (!form.date.value || !form.date.reportValidity()) return toast("Pilih tanggal nota.");
  const first=forms.purchaseCartHeaderFromForm(form);
  if(first.type==="PURCHASE" && purchaseCart.some(i=>i.quantity<=0 || i.unitPrice<0)) return toast("Periksa jumlah dan harga belanja normal.");
  if(!canUsePurchaseCartHeader(first)) return;
  const outlet = locationById(first.outletLocationId);
  if (!outlet || outlet.type !== "DESTINATION") return toast("Outlet wajib memakai lokasi tujuan.");
  if (
    !(await confirmAction(
      (reviews.has(route) ? "Data berubah. Sudah meninjau draft dengan stok terbaru? " : "") + `${outlet.name} · ${first.date} · ${first.note || "Tanpa catatan"}\nSimpan ${purchaseCart.length} item ${first.type === "ADJUSTMENT" ? "koreksi" : "belanja"} dengan total ${formatCurrency(purchaseCart.reduce((sum, item) => sum + item.subtotal, 0))}?`,
    ))
  )
    return;
  const id = purchaseId();
  const record = {
    id,
    outletLocationId: first.outletLocationId,
    userId: currentUser().id,
    date: first.date,
    note: first.note,
    type: first.type,
    createdAt: new Date().toISOString(),
  };
  if (!(await saveState("purchase",{record,items:purchaseCart}))) return;
  purchaseFilterDate = first.date;
  purchaseFilterMonth = first.date.slice(0, 7);
  purchaseCart = [];
  delete draftFields["purchase-add"];
  toast("Catatan belanja tersimpan.");
  route = "purchase";
  render();
}

