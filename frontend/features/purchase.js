function purchaseRecordById(id) {
  return state.purchaseRecords.find((record) => record.id === id);
}

function purchaseItemsFor(recordId) {
  return state.purchaseItems.filter((item) => item.purchaseId === recordId);
}

function purchaseTotal(recordId) {
  return purchaseItemsFor(recordId).reduce((sum, item) => sum + Number(item.subtotal || 0), 0);
}

function visiblePurchaseRecords() {
  const user = currentUser();
  if (!user) return [];
  return user.role === "ADMIN"
    ? state.purchaseRecords
    : state.purchaseRecords.filter((record) => record.userId === user.id);
}

function purchaseRecordDateOptions() {
  const dates = Array.from(new Set(visiblePurchaseRecords().map((record) => record.date).filter(Boolean)));
  if (!dates.includes(purchaseFilterDate)) dates.push(purchaseFilterDate);
  return dates.sort((a, b) => b.localeCompare(a));
}

function purchaseMonthOptions() {
  const months = Array.from(new Set(visiblePurchaseRecords().map((record) => record.date?.slice(0, 7)).filter(Boolean)));
  if (!months.includes(purchaseFilterMonth)) months.push(purchaseFilterMonth);
  return months.sort((a, b) => b.localeCompare(a));
}

function purchaseRecordsForDate(date) {
  return visiblePurchaseRecords().filter((record) => record.date === date);
}

function purchaseRecordsForMonth(month) {
  return visiblePurchaseRecords().filter((record) => record.date && record.date.slice(0, 7) === month);
}

function purchaseRecordsForSelectedPeriod(period = purchaseDashboardPeriod) {
  return period === "month"
    ? purchaseRecordsForMonth(purchaseFilterMonth)
    : purchaseRecordsForDate(purchaseFilterDate);
}

function purchaseFilteredRecordList() {
  const baseRecords = purchaseRecordPeriod === "month"
    ? purchaseRecordsForMonth(purchaseFilterMonth)
    : purchaseRecordsForDate(purchaseFilterDate);
  const query = purchaseRecordSearch.trim().toLowerCase();
  return baseRecords
    .filter((record) => purchaseRecordOutletFilter === "all" || Number(record.outletLocationId) === Number(purchaseRecordOutletFilter))
    .filter((record) => {
      if (!query) return true;
      const outlet = locationById(record.outletLocationId);
      const user = state.users.find((item) => item.id === record.userId);
      const items = purchaseItemsFor(record.id).map((item) => {
        const product = item.productId ? productById(item.productId) : null;
        return product ? product.name : item.freeName || "Item bebas";
      });
      return [record.id, record.note, outlet?.name, user?.name, ...items]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query));
    })
    .sort((a, b) => new Date(b.createdAt || b.date) - new Date(a.createdAt || a.date));
}

function purchaseRecordsTotal(records) {
  return records.reduce((sum, record) => sum + purchaseTotal(record.id), 0);
}

function purchaseItemsCount(records) {
  const recordIds = new Set(records.map((record) => record.id));
  return state.purchaseItems.filter((item) => recordIds.has(item.purchaseId)).length;
}

function purchaseOutletBreakdown(records) {
  const totals = new Map(
    destinationLocations().map((location) => [
      location.id,
      { location, total: 0, records: 0, items: 0 },
    ]),
  );
  records.forEach((record) => {
    const row = totals.get(Number(record.outletLocationId));
    if (!row) return;
    const items = purchaseItemsFor(record.id);
    row.total += purchaseTotal(record.id);
    row.records += 1;
    row.items += items.length;
  });
  return Array.from(totals.values()).sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
}

function purchaseDailyTrend(month) {
  const days = new Map();
  purchaseRecordsForMonth(month).forEach((record) => {
    days.set(record.date, (days.get(record.date) || 0) + purchaseTotal(record.id));
  });
  return Array.from(days, ([date, total]) => ({ date, total })).sort((a, b) => a.date.localeCompare(b.date));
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
    .map((item) => ({ item, record: purchaseRecordById(item.purchaseId) }))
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

function purchaseCartHeaderFromForm(formElement) {
  return {
    date: String(formElement.date.value || todayInputValue()),
    outletLocationId: Number(formElement.outletLocationId.value),
    type: String(formElement.type.value || "PURCHASE"),
    note: String(formElement.note.value || "").trim(),
  };
}

function canUsePurchaseCartHeader(header) {
  if (!header.outletLocationId) return toast("Outlet wajib dipilih."), false;
  if (!purchaseCart.length) return true;
  if (
    purchaseCart[0].date !== header.date ||
    purchaseCart[0].outletLocationId !== header.outletLocationId ||
    purchaseCart[0].type !== header.type ||
    purchaseCart[0].note !== header.note
  ) {
    toast("Satu catatan belanja hanya boleh memakai tanggal, outlet, jenis, dan catatan yang sama.");
    return false;
  }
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
    ...header,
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
  const header = purchaseCartHeaderFromForm(formElement);
  if (!canUsePurchaseCartHeader(header)) return;
  const generation = stateGeneration;
  try {
    const rows = parsePurchaseCsv(await file.text());
    if (generation !== stateGeneration || saving) return;
    const items = rows.map((row) => purchaseCartItemFromInput(header, row)).filter(Boolean);
    if (!items.length) return toast("Tidak ada item CSV yang valid.");
    delete draftFields["purchase-add"];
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
  const draft = purchaseCart[0] || {
    date: todayInputValue(),
    outletLocationId: destinationLocations()[0]?.id || "",
    type: "PURCHASE",
    note: "",
  };
  const inputRecords = visiblePurchaseRecords()
    .slice()
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const dashboardRecords = purchaseFilteredRecordList();
  return `
    <div class="page-head motion-fade">
      <div>
        <h1>Belanja Harian</h1>
        <p>Catat pengeluaran per outlet tanpa mengubah stok gudang. Item master barang akan menjadi referensi harga beli terakhir.</p>
      </div>
      ${canViewPurchaseDashboard() ? `<span class="badge">Admin</span>` : `<span class="badge warn">Input ${roleLabel()}</span>`}
    </div>
    ${purchaseMode==="input" ? `<section class="expense-overview">
      <div>${isAdmin()?"Hari ini":"Catatan saya hari ini"}<strong>${formatCurrency(purchaseRecordsTotal(purchaseRecordsForDate(todayInputValue())))}</strong></div>
      <div>${isAdmin()?"Bulan ini":"Catatan saya bulan ini"}<strong>${formatCurrency(purchaseRecordsTotal(purchaseRecordsForMonth(todayInputValue().slice(0,7))))}</strong></div>
    </section>` : ""}
    ${canViewPurchaseDashboard() ? renderPurchaseModeTabs() : `<section class="panel staff-note"><strong>Mode input ${roleLabel()}</strong><span class="muted">Anda bisa mencatat belanja dan melihat catatan belanja. Dashboard belanja hanya tampil untuk Admin.</span></section>`}
    ${canViewPurchaseDashboard() && purchaseMode === "dashboard" ? renderPurchaseDashboardPage(dashboardRecords) : renderPurchaseInputPage(draft, inputRecords)}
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

function renderPurchaseInputPage(draft, records) {
  const latestRecords = records.slice(0, 9);
  return `
    <form id="purchase-add" class="purchase-input-form">
      <section class="panel purchase-entry-card">
        <div class="purchase-card-head">
          <div>
            <h2 class="section-title">Input Belanja</h2>
            <p class="muted">Tanggal, outlet, jenis, dan catatan dipakai untuk semua item dalam satu nota.</p>
          </div>
        </div>
          <div class="purchase-header-grid">
            <div class="field">
              <label>Tanggal</label>
              <input name="date" type="date" value="${escapeAttribute(draft.date)}" required />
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
              <h2 class="section-title">Tambah Item</h2>
              <p class="muted">CSV: nama, qty, satuan, harga.</p>
            </div>
            <div class="purchase-head-actions">
              <a class="btn ghost small" href="/template-nota-belanja.csv" download="template-nota-belanja.csv">Template CSV</a>
              <label class="btn secondary small file-btn">Upload CSV<input id="purchase-csv-upload" type="file" accept=".csv,text/csv" /></label>
              <span class="badge">${purchaseCart.length} item</span>
            </div>
          </div>
          <div class="purchase-item-grid quick-purchase-grid">
            <div class="field">
              <label>Item</label>
              <input name="itemName" list="purchase-product-options" placeholder="Nama barang / biaya" autocomplete="off" required />
              <input name="productId" type="hidden" value="" />
              <datalist id="purchase-product-options">${productOptionHtml()}</datalist>
            </div>
            <div class="field">
              <label>Satuan</label>
              <input name="unit" placeholder="pcs" required />
            </div>
            <div class="field">
              <label>Qty</label>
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
              <h2 class="section-title">Daftar Sementara</h2>
              <p class="muted">Periksa item sebelum disimpan sebagai catatan belanja.</p>
            </div>
          </div>
        ${renderPurchaseCart()}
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
          <p class="muted">${isAdmin() ? "9 transaksi terbaru dari semua user." : "9 transaksi terbaru yang Anda input."}</p>
        </div>
      </div>
      <div class="purchase-record-list">
        ${latestRecords.length ? latestRecords.map(renderPurchaseRecordCard).join("") : emptyState("Belum ada belanja", "Catatan belanja harian akan muncul di sini.")}
      </div>
    </section>
  `;
}

function renderPurchaseDashboardPage(records) {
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
          <p class="muted">${escapeAttribute(outletLabel)} - ${escapeAttribute(recordPeriodLabel)}${purchaseRecordSearch ? ` - pencarian "${escapeAttribute(purchaseRecordSearch)}"` : ""}.</p>
        </div>
        <form id="purchase-record-filter-form" class="purchase-record-filter">
          <select name="recordOutlet">
            <option value="all" ${purchaseRecordOutletFilter === "all" ? "selected" : ""}>Global</option>
            ${destinationLocations().map((location) => `<option value="${location.id}" ${Number(purchaseRecordOutletFilter) === location.id ? "selected" : ""}>${escapeAttribute(location.name)}</option>`).join("")}
          </select>
          <select name="recordPeriod">
            <option value="day" ${purchaseRecordPeriod === "day" ? "selected" : ""}>Per hari</option>
            <option value="month" ${purchaseRecordPeriod === "month" ? "selected" : ""}>Per bulan</option>
          </select>
          <input name="recordSearch" type="search" placeholder="Cari ID, item, catatan" value="${escapeAttribute(purchaseRecordSearch)}" />
        </form>
      </div>
      <div class="purchase-record-list">
        ${records.length ? records.map(renderPurchaseRecordCard).join("") : emptyState("Belum ada belanja", "Tidak ada catatan yang cocok dengan filter ini.")}
      </div>
    </section>
  `;
}

function renderPurchaseDashboard() {
  const dateRecords = purchaseRecordsForDate(purchaseFilterDate);
  const monthRecords = purchaseRecordsForMonth(purchaseFilterMonth);
  const selectedRecords = purchaseRecordsForSelectedPeriod();
  const dateTotal = purchaseRecordsTotal(dateRecords);
  const monthTotal = purchaseRecordsTotal(monthRecords);
  const selectedTotal = purchaseRecordsTotal(selectedRecords);
  const selectedRecordIds = new Set(selectedRecords.map((record) => record.id));
  const selectedOutletTotals = purchaseOutletBreakdown(selectedRecords);
  const monthOutletTotals = purchaseOutletBreakdown(monthRecords);
  const itemTotals = purchaseTopItems(selectedRecordIds).slice(0, 5);
  const trendRows = purchaseDailyTrend(purchaseFilterMonth);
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
      <div class="stat accent"><span>Catatan terpilih</span><strong>${selectedRecords.length}</strong><small>${purchaseDashboardPeriod === "month" ? "Catatan bulan ini" : "Catatan hari ini"}</small></div>
      <div class="stat"><span>Item terpilih</span><strong>${purchaseItemsCount(selectedRecords)}</strong><small>Rincian item dalam periode</small></div>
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
          <div><span>Catatan tampil</span><strong>${purchaseFilteredRecordList().length}</strong></div>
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

function purchaseTopItems(recordIds = null) {
  const totals = new Map();
  state.purchaseItems
    .filter((item) => !recordIds || recordIds.has(item.purchaseId))
    .forEach((item) => {
    const product = item.productId ? productById(item.productId) : null;
    const name = product ? product.name : item.freeName || "Item bebas";
    totals.set(name, (totals.get(name) || 0) + Number(item.subtotal || 0));
  });
  return Array.from(totals, ([name, total]) => ({ name, total })).sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
}

function renderPurchaseCart() {
  if (!purchaseCart.length) return `<div class="muted">Daftar masih kosong.</div>`;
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
  const items = purchaseItemsFor(record.id);
  const rows = items.map((item) => {
    const product = item.productId ? productById(item.productId) : null;
    return `<div><span>${escapeAttribute(product ? product.name : item.freeName || "Item bebas")}</span><strong>${formatCurrency(item.subtotal)}</strong></div>`;
  });
  return `
    <article class="card purchase-card">
      <div class="transaction-card-head">
        <div class="transaction-card-title">
          <span class="badge ${record.type === "ADJUSTMENT" ? "warn" : ""}">${record.type === "ADJUSTMENT" ? "Koreksi" : "Belanja"}</span>
          <strong>${escapeAttribute(record.id)}</strong>
        </div>
        <strong>${formatCurrency(purchaseTotal(record.id))}</strong>
      </div>
      <div class="transaction-card-meta">
        <span>${formatShortDate(record.date)}</span>
        <span>${escapeAttribute(outlet ? outlet.name : "-")}</span>
        <span>${user ? escapeAttribute(user.name) : "-"}</span>
      </div>
      ${record.note ? `<div class="muted">${escapeAttribute(record.note)}</div>` : ""}
      <div class="transaction-card-items">
        ${rows.slice(0, 5).join("")}
      </div>
      ${rows.length > 5 ? `<div class="purchase-card-footer"><details class="transaction-card-detail purchase-card-more"><summary>Lihat selengkapnya (${rows.length - 5} item lain)</summary><div class="transaction-card-extra">${rows.slice(5).join("")}</div></details></div>` : ""}
    </article>
  `;
}

function bindPurchase() {
  document.querySelectorAll("[data-purchase-mode]").forEach((button) => {
    button.addEventListener("click", () => {
      purchaseMode = button.dataset.purchaseMode;
      render();
    });
  });
  document.querySelectorAll("[data-purchase-period]").forEach((button) => {
    button.addEventListener("click", () => {
      purchaseDashboardPeriod = button.dataset.purchasePeriod;
      purchaseRecordPeriod = purchaseDashboardPeriod;
      render();
    });
  });
  const filterForm = document.getElementById("purchase-filter-form");
  if (filterForm) {
    filterForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      purchaseFilterDate = String(form.get("filterDate") || todayInputValue());
      purchaseFilterMonth = String(form.get("filterMonth") || purchaseFilterDate.slice(0, 7));
      render();
    });
    filterForm.filterDate.addEventListener("change", () => {
      purchaseFilterDate = filterForm.filterDate.value || todayInputValue();
      if (purchaseDashboardPeriod === "day") purchaseRecordPeriod = "day";
      render();
    });
    filterForm.filterMonth.addEventListener("change", () => {
      purchaseFilterMonth = filterForm.filterMonth.value || todayInputValue().slice(0, 7);
      if (purchaseDashboardPeriod === "month") purchaseRecordPeriod = "month";
      render();
    });
  }
  const recordFilterForm = document.getElementById("purchase-record-filter-form");
  if (recordFilterForm) {
    const applyRecordFilter = () => {
      purchaseRecordOutletFilter = recordFilterForm.recordOutlet.value || "all";
      purchaseRecordPeriod = recordFilterForm.recordPeriod.value || "day";
      purchaseRecordSearch = recordFilterForm.recordSearch.value || "";
      render();
    };
    recordFilterForm.addEventListener("submit", (event) => event.preventDefault());
    recordFilterForm.recordOutlet.addEventListener("change", applyRecordFilter);
    recordFilterForm.recordPeriod.addEventListener("change", applyRecordFilter);
    recordFilterForm.recordSearch.addEventListener("input", () => {
      purchaseRecordOutletFilter = recordFilterForm.recordOutlet.value || "all";
      purchaseRecordPeriod = recordFilterForm.recordPeriod.value || "day";
      purchaseRecordSearch = recordFilterForm.recordSearch.value || "";
      clearTimeout(purchaseSearchDebounce);
      purchaseSearchDebounce = setTimeout(()=>{
        if (!recordFilterForm.isConnected) return;
        const records=purchaseFilteredRecordList();
        document.querySelector(".purchase-record-list").innerHTML=records.map(renderPurchaseRecordCard).join("") ||
          emptyState("Belum ada belanja","Tidak ada catatan yang cocok dengan filter ini.");
      },250);
    });
  }
  const resetFilter = document.querySelector('[data-action="reset-purchase-filter"]');
  if (resetFilter) {
    resetFilter.addEventListener("click", () => {
      purchaseFilterDate = todayInputValue();
      purchaseFilterMonth = purchaseFilterDate.slice(0, 7);
      purchaseDashboardPeriod = "day";
      purchaseRecordPeriod = "day";
      render();
    });
  }
  const formElement = document.getElementById("purchase-add");
  if (!formElement) return;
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
    const header = purchaseCartHeaderFromForm(formElement);
    const item = purchaseCartItemFromInput(header, { name: itemName, quantity, unitPrice, unit: form.get("unit") });
    if (!item?.unit) return toast("Satuan wajib diisi.");
    if (header.type === "PURCHASE" && quantity <= 0) return toast("Jumlah belanja normal harus lebih dari 0.");
    if (header.type === "PURCHASE" && unitPrice < 0) return toast("Harga belanja normal tidak boleh negatif.");
    if (header.type === "ADJUSTMENT" && quantity === 0) return toast("Jumlah koreksi tidak boleh 0.");
    if (!Number.isFinite(quantity) || !Number.isFinite(unitPrice)) return toast("Jumlah dan harga harus angka valid.");
    if (!canUsePurchaseCartHeader(header)) return;
    delete draftFields["purchase-add"];
    purchaseCart.push(item);
    render();
    const nextItemInput = document.querySelector('#purchase-add input[name="itemName"]');
    if (nextItemInput) nextItemInput.focus();
  });
  const csvUpload = document.getElementById("purchase-csv-upload");
  if (csvUpload) csvUpload.addEventListener("change", (event) => importPurchaseCsv(event, formElement));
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
  const first = purchaseCart[0];
  const outlet = locationById(first.outletLocationId);
  if (!outlet || outlet.type !== "DESTINATION") return toast("Outlet wajib memakai lokasi tujuan.");
  if (
    !(await confirmAction(
      (reviews.has(route) ? "Data berubah. Sudah meninjau draft dengan stok terbaru? " : "") + `Simpan ${purchaseCart.length} item ${first.type === "ADJUSTMENT" ? "koreksi" : "belanja"} dengan total ${formatCurrency(purchaseCart.reduce((sum, item) => sum + item.subtotal, 0))}?`,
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

