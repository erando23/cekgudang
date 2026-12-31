function locationStockTotal(locationId) {
  return activeProducts()
    .filter((product) => product.locationId === Number(locationId))
    .reduce((sum, product) => sum + stockFor(product.id, locationId), 0);
}

function lowProductsForLocation(locationId) {
  return activeProducts().filter(
    (product) => product.locationId === Number(locationId) && stockFor(product.id, locationId) <= Number(product.minStock),
  );
}

// shadcn/ui Card, Button and Badge adapted to the app's HTML renderer.
// Children are rendered markup. Escape dynamic text at the call site.
function dashboardCard(title, action, content) {
  return `<section data-slot="card">
    <header data-slot="card-header"><h2 data-slot="card-title">${title}</h2>
      <div data-slot="card-action">${action}</div></header>
    <div data-slot="card-content">${content}</div>
  </section>`;
}

function dashboardButton(key, label, variant = "outline") {
  if (!canAccessRoute(key)) return "";
  return `<button data-slot="button" data-variant="${variant}" data-route="${key}">
    ${variant === "link" ? "" : icons[key]}${label}</button>`;
}

function renderDashboard() {
  const products = activeProducts();
  const low = products.filter(p => totalStock(p.id) <= Number(p.minStock))
    .sort((a,b) => totalStock(a.id) - totalStock(b.id));
  const recent = state.transactions.slice(-5).reverse();
  const emptyCount = products.filter(p=>totalStock(p.id)===0).length;
  const lowCount = low.filter(p=>totalStock(p.id)>0).length;
  const safeCount = products.length - low.length;
  // Decorative ring mirrors the three labelled stock filters.
  let offset=0;
  const segments=[["#12af69",safeCount],["#ff8d27",lowCount],["#ed4138",emptyCount]].map(([color,count])=>{
    const size=products.length ? count*100/products.length : 0;
    const segment=`<circle cx="60" cy="60" r="52" pathLength="100" stroke="${color}" stroke-dasharray="${Math.max(0,size-Math.min(size/4,1.3))} 100" stroke-dashoffset="-${offset}"/>`;
    offset+=size;
    return segment;
  }).join("");
  const statusIcons = {low: '<path d="M12 4 2 21h20zM12 10v4m0 3h.01"/>',empty: '<circle cx="12" cy="12" r="9"/><path d="M7 12h10"/>',safe: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>'};
  const metric = (label, count, filter, icon) => `
    <button class="stock-metric" data-zero="${count===0}" ${["all","low","empty","safe"].includes(filter) ? `data-stock-filter="${filter}"` : `data-today="${filter}"`}>
      <span>${statusIcons[filter] ? `<svg viewBox="0 0 24 24" aria-hidden="true">${statusIcons[filter]}</svg>` : icons[icon]}${label}</span><strong>${count}</strong>
    </button>`;
  return `
    <div class="daily">

      ${stockTime()}
      <form id="stock-lookup" role="search">
        ${icons.search}
        <input data-slot="input" type="search" aria-label="Cari stok" name="query"
          placeholder="Nama barang atau lokasi" autocomplete="off">
        <button data-slot="button" data-variant="default">Cari stok</button>
        <div class="suggestions" hidden></div>
      </form>
      <div class="stock-overview">
        <button class="total-ring" data-stock-filter="all"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52" stroke="var(--border)"/>${segments}</svg><strong>${products.length}</strong><span>Barang aktif</span></button>
        ${metric("Menipis", lowCount, "low", "master")}
        ${metric("Habis",emptyCount,"empty","warehouse")}
        ${metric("Aman",safeCount,"safe","warehouse")}
        ${metric("Masuk hari ini", state.dashboard?.todayInbound ?? 0, "INBOUND", "inbound")}
        ${metric("Keluar hari ini", state.dashboard?.todayOutbound ?? 0, "OUTBOUND", "outbound")}
      </div>
      <div class="quick-head"><h2>Akses cepat</h2>
        <button data-slot="button" data-variant="link" data-action="share-stock">Bagikan via WA ↗</button>
      </div>
      <div class="quick-links">
        ${dashboardButton("inbound","Masuk","default")}
        ${dashboardButton("outbound","Keluar")}
        ${dashboardButton("purchase","Belanja")}
        <button data-slot="button" data-variant="outline" data-stock-filter="all">${icons.warehouse}Cek stok</button>
      </div>
      <div class="daily-lists">
        ${dashboardCard("Perlu diisi ulang",
          '<button data-slot="button" data-variant="link" data-stock-filter="alert">Lihat semua</button>',
          low.slice(0,5).map(renderLowStockRow).join("") ||
          emptyState("Stok aman","Semua barang aktif di atas batas minimum."))}
        ${dashboardCard("Transaksi terbaru", dashboardButton("history","Riwayat","link"),
          recent.map(renderRecentRow).join("") ||
          emptyState("Belum ada transaksi","Transaksi masuk dan keluar akan muncul di sini."))}
      </div>
    </div>
    ${productDetailId ? renderProductDetailModal(productDetailId) : ""}
  `;
}

function renderLowStockRow(product) {
  const qty = totalStock(product.id);
  const unit = escapeAttribute(product.unit);
  return `<button class="daily-row" data-detail-product="${product.id}">
    <span>${escapeAttribute(product.name)}
      <small>${escapeAttribute(productLocation(product.id)?.name || "-")} · Min. ${product.minStock} ${unit}</small>
      ${stockProgress(product,qty)}
    </span>
    <span data-slot="badge" data-empty="${qty === 0}">${qty === 0 ? "Habis" : qty + " " + unit}</span>
  </button>`;
}

function renderRecentRow(trx) {
  const items = state.transactionItems.filter(i => i.transactionId === trx.id);
  const first = items.length?historicalProduct(items[0]):null;
  const name = first?.name || trx.id;
  const inbound = trx.type === "INBOUND";
  const amount = items.length===1 && first
    ? (inbound ? "+" : "−")+items[0].quantity+" "+escapeAttribute(first.unit)
    : items.length+" item";
  return `<details class="daily-transaction">
    <summary class="daily-row">
      <span>${escapeAttribute(name)}${items.length > 1 ? " dan "+(items.length-1)+" lainnya" : ""}
        <small>${amount} · ${formatDate(trx.createdAt)}</small>
      </span>
      <span data-slot="badge" data-inbound="${inbound}">${inbound ? "Masuk" : "Keluar"}</span>
    </summary>${renderTransactionCard(trx)}
  </details>`;
}


