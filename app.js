function todayInputValue() {
  return new Date(Date.now()+7*3600000).toISOString().slice(0,10);
}

function trxId() {
  const date = new Date();
  const ymd = date.toISOString().slice(0, 10).replaceAll("-", "");
  return `TRX-${ymd}-${requestKey().slice(0,12)}`;
}

function purchaseId() {
  const ymd = todayInputValue().replaceAll("-", "");
  return `BLJ-${ymd}-${requestKey().slice(0,12)}`;
}

function formatDate(value) {
  return new Intl.DateTimeFormat("id-ID", {
    timeZone:"Asia/Jakarta",dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function formatShortDate(value) {
  return new Intl.DateTimeFormat("id-ID", { timeZone:"Asia/Jakarta",dateStyle: "medium" }).format(new Date(value));
}

function formatCurrency(value) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(Number(value || 0));
}

function optionHtml(items, selectedId = "") {
  return items
    .map(
      (item) =>
        `<option value="${item.id}" ${Number(selectedId) === item.id ? "selected" : ""}>${escapeAttribute(item.name)}</option>`,
    )
    .join("");
}

function escapeAttribute(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function setTheme(nextTheme) {
  theme = nextTheme;
  localStorage.setItem(THEME_KEY, theme);
  document.documentElement.dataset.theme = theme;
}

function pageMeta() {
  const meta = {
    dashboard: ["Dashboard", "Stok dan aktivitas gudang"],
    inbound: ["Barang Masuk", "Catat restock gudang dengan cepat dan rapi."],
    outbound: ["Barang Keluar", "Distribusi stok ke dapur dan cabang."],
    purchase: ["Belanja", "Catat pengeluaran harian per outlet dan harga beli terakhir."],
    history: ["Riwayat", "Audit transaksi dan pergerakan barang."],
    users: ["Manajemen Pengguna", "Kelola akun, hak akses, dan sesi login."],
    master: ["Inventory", "Master barang, stok, dan pengaturan minimum."],
  };
  return meta[route] || meta.dashboard;
}

function stockProgress(product, qty) {
  const min = Number(product.minStock);
  if (!min) return "";
  return `<progress class="stock-progress" aria-label="Stok terhadap minimum"
    data-low="${qty<=min}" max="${min}" value="${Math.min(qty,min)}"></progress>`;
}

function stockBell() {
  const count = activeProducts().filter(p=>totalStock(p.id)<=p.minStock).length;
  return `<button class="icon-btn stock-bell" data-sheet="alerts" aria-label="${count} barang perlu diisi ulang">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg>
    ${count ? `<b>${count}</b>` : ""}
  </button>`;
}

function staffOpnameButton(){
  return `<button type="button" data-staff-opname ${state.dashboard?.assigned?"":"hidden"}>${icons.warehouse}<span>Stok Opname</span></button>`;
}

function mobileNavigation() {
  const link = (key,label,icon=key,sheet=false)=>`
    <button data-${sheet?"sheet":"route"}="${key}" class="${route===key ||
      (key==="record" && ["inbound","outbound","purchase"].includes(route)) ||
      (key==="menu" && route==="users") ? "active" : ""}">
      ${icons[icon]}<span>${label}</span>
    </button>`;
  if(userRole()==="STAFF") return `<nav class="bottom-nav staff-nav" aria-label="Navigasi utama">
    ${link("inbound","Masuk")}${link("outbound","Keluar")}${staffOpnameButton()}
  </nav>`;
  return `<nav class="bottom-nav" aria-label="Navigasi utama">
    ${link("dashboard","Beranda")}${link("master","Stok","warehouse")}
    ${canAccessRoute("inbound")?link("record","Catat","plus",true):""}${link("history","Riwayat")}
    ${link("menu","Menu","master",true)}
  </nav>
  <dialog class="task-sheet" aria-labelledby="sheet-label">
    <header><h2 id="sheet-label"></h2><button class="icon-btn" aria-label="Tutup">×</button></header>
    <div class="sheet-list"></div>
  </dialog>`;
}

function bindMobileNavigation() {
  if(userRole()==="STAFF"){
    document.querySelectorAll("[data-staff-opname]").forEach(button=>button.onclick=openMassOpname);
    return;
  }
  const dialog=document.querySelector(".task-sheet");
  const list=dialog.querySelector(".sheet-list");
  dialog.querySelector("button").onclick=()=>dialog.close();
  dialog.onclick=e=>{ if (e.target===dialog) dialog.close(); };
  document.querySelectorAll("[data-sheet]").forEach(button=>button.onclick=()=>{
    const mode=button.dataset.sheet;
    dialog.querySelector("h2").textContent={record:"Catat transaksi",menu:"Menu",alerts:"Pengingat stok"}[mode];
    if (mode==="alerts") {
      const low=activeProducts().filter(p=>totalStock(p.id)<=p.minStock);
      const empty=low.filter(p=>totalStock(p.id)===0).length;
      list.innerHTML=low.length ? `<p>${empty} habis · ${low.length-empty} menipis</p>
        <button class="btn" data-low>Lihat daftar stok</button>` : "<p>Semua stok aman.</p>";
    } else {
      const labels={inbound:"Barang masuk",outbound:"Barang keluar",purchase:"Belanja"};
      list.innerHTML=navItems().filter(item=>mode==="menu" || labels[item.key])
        .map(item=>`<button data-go="${item.key}">${icons[item.key]}${labels[item.key]||item.label}</button>`).join("");
    }
    dialog.showModal();
    trackDialog(dialog,()=>dialog.close());
  });
  list.onclick=async e=>{
    const button=e.target.closest("button");
    if (!button) return;
    dialog.close();
    if (button.hasAttribute("data-low")) {
      masterSearchQuery="";
      masterLocation="";
      masterLowOnly=true;
    }
    await setRoute(button.dataset.go || "master");
    window.scrollTo(0,0);
  };
}

document.addEventListener("pointerdown",e=>{
  const list=document.querySelector("#stock-lookup .suggestions");
  if (list && !e.target.closest("#stock-lookup")) list.hidden=true;
});
function bindQuantityAndSave() {
  const input=document.querySelector('input[name="quantity"]');
  if (input) {
    const control=document.createElement("div");
    control.className="quantity-control";
    input.before(control);
    control.innerHTML='<button type="button" aria-label="Kurangi jumlah">−</button><button type="button" aria-label="Tambah jumlah">+</button>';
    control.lastElementChild.before(input);
    input.setAttribute("aria-label","Jumlah");
    input.inputMode="numeric";
    const step=direction=>{
      if (direction>0) input.stepUp(); else input.stepDown();
      input.dispatchEvent(new Event("input",{bubbles:true}));
    };
    control.firstElementChild.onclick=()=>step(-1);
    control.lastElementChild.onclick=()=>step(1);
  }
  const save=document.querySelector('[data-action^="submit-"]');
  if (!save) return;
  const cart={inbound:inboundCart,outbound:outboundCart,purchase:purchaseCart}[route];
  if (!cart) return;
  const bar=save.parentElement;
  bar.classList.add("save-bar");
  save.disabled=!cart.length;
  if (cart.length) {
    save.textContent+=" ("+cart.length+")";
    document.querySelector("main").append(bar);
    bar.classList.add("pinned");
  }
}


function renderTopbar(user) {
  let [title, subtitle] = pageMeta();
  if (route==="dashboard") {
    const now = new Date();
    const hour = now.getHours();
    const greeting = hour<11 ? "pagi" : hour<15 ? "siang" : hour<18 ? "sore" : "malam";
    title = "Selamat "+greeting+", "+escapeAttribute(user.name.trim().split(/\s+/)[0]);
    subtitle = now.toLocaleDateString("id-ID",{weekday:"long",day:"numeric",month:"long",year:"numeric"});
  }
  return `
    <header class="topbar">
      <div class="topbar-title">
        <span class="eyebrow">Cek Gudang</span>
        <h1>${title}</h1>
        <p>${subtitle}</p>
      </div>
      <div class="topbar-actions">
        ${route==="dashboard" && !isHydrating ? stockBell() : ""}
        ${!canAccessRoute("master") || route==="master"?"":`<label class="global-search">
          <span>${icons.search}</span>
          <input aria-label="Cari" placeholder="Nama barang atau lokasi" />
        </label>`}
        <button class="icon-btn" data-action="toggle-theme" title="Mode gelap" aria-label="Mode gelap" aria-pressed="${theme==="dark"}">${theme === "dark" ? icons.sun : icons.moon}</button>
        <div class="avatar-chip"><span>${escapeAttribute(user.name.slice(0, 1))}</span><div><strong>${escapeAttribute(user.name)}</strong><small>${roleLabel(user.role)}</small></div></div>
      </div>
    </header>
  `;
}

function render() {
  if (dialogStack.length) releaseDialog(dialogStack.at(-1));
  document.documentElement.dataset.theme = theme;
  if (!currentUser()) {
    renderLogin();
    return;
  }

  const user = currentUser();
  if (!canAccessRoute(route)) route = homeRoute();
  app.innerHTML = `
    <div class="mobile-bar">
      <strong>${stockMark()}Cek Gudang<small data-network></small></strong>
      <button class="btn small secondary" data-action="logout">Keluar akun</button>
      <button class="icon-btn" data-action="toggle-theme" title="Mode gelap" aria-label="Mode gelap" aria-pressed="${theme==="dark"}">${theme === "dark" ? icons.sun : icons.moon}</button>
    </div>
    ${mobileNavigation()}
    <div class="app-shell">
      <aside class="sidebar">
        <div class="brand">
          ${stockMark()}
          <div>
            <div class="brand-title">Cek Gudang</div>
            <div class="brand-subtitle">Inventaris Cafe</div><small data-network></small>
          </div>
        </div>
        <nav class="nav">
          ${navItems()
            .map(
              (item) => `
                <button class="${route === item.key ? "active" : ""}" data-route="${item.key}" aria-label="${item.label}" title="${item.label}">
                  <span class="nav-icon">${icons[item.key]}</span>
                  <span>${item.label}</span>
                </button>
              `,
            )
            .join("")}
          ${userRole()==="STAFF"?staffOpnameButton():""}
        </nav>
        <div class="sidebar-footer">
          <div class="user-chip">
            <strong>${escapeAttribute(user.name)}</strong>
            <span>${roleLabel(user.role)}</span>
          </div>
          <button class="btn secondary" data-action="logout">Keluar akun</button>
        </div>
      </aside>
      <main class="content" data-page="${route}">${renderTopbar(user)}
        <p data-blind-locations ${state.blindLocationIds?.length?"":"hidden"}>Selama opname, hanya Admin yang dapat melihat saldo dan rincian pergerakan stok gudang terkait.</p>
        ${isHydrating ? renderSkeletonPage() : renderPage()}</main>
    </div>
  `;

  bindMobileNavigation();
  document.querySelectorAll("[data-route]").forEach((button) => {
    button.addEventListener("click", async () => {
      button.closest("dialog")?.close();
      const product=button.closest(".detail-modal") && productById(productDetailId);
      await setRoute(button.dataset.route);
      if (product && ["inbound","outbound"].includes(route)) {
        const form=document.getElementById(route+"-add");
        if (form.sourceId) {
          form.sourceId.value=product.locationId;
          form.sourceId.dispatchEvent(new Event("change"));
        }
        form.productSearch.value=productSearchLabel(product);
        form.productSearch.dispatchEvent(new Event("input",{bubbles:true}));
      }
      window.scrollTo(0,0);
    });
  });
  document
    .querySelectorAll('[data-action="logout"]')
    .forEach(button => button.addEventListener("click", async () => {
      if (API_BASE && !(await fetch(API_BASE+"/logout",{method:"POST"}).catch(()=>null))?.ok) return toast("Logout gagal. Periksa koneksi dan ulangi.");
      saveSession(null);
      route = "dashboard";
      render();
    }));
  document.querySelectorAll('[data-action="toggle-theme"]').forEach((button) => {
    button.addEventListener("click", () => {
      setTheme(theme === "dark" ? "light" : "dark");
      document.querySelectorAll('[data-action="toggle-theme"]').forEach(toggle=>{
        toggle.innerHTML=theme==="dark" ? icons.sun : icons.moon;
        toggle.setAttribute("aria-pressed",String(theme==="dark"));
      });
    });
  });
  const globalSearch = document.querySelector(".global-search input");
  if (globalSearch) {
    globalSearch.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      masterSearchQuery = event.currentTarget.value.trim();
      masterLocation = "";
      masterLowOnly = false;
      setRoute("master");
    });
  }
  updateNetwork(connected);
  if (["inbound","outbound","purchase","history"].includes(route)) document.querySelector("main").insertAdjacentHTML("beforeend",stockTime());
  bindPageEvents();
  bindDraftFields();
  persistDrafts();
  if (pendingWrite) offerRecovery();
}

function renderPage() {
  if (!canAccessRoute(route)) return renderAccessDenied();
  if (route === "inbound") return renderInbound();
  if (route === "outbound") return renderOutbound();
  if (route === "purchase") return renderPurchase();
  if (route === "history") return renderHistory();
  if (route === "users") return '<section class="panel accounts" id="accounts">Memuat pengguna...</section>';
  if (route === "master") return renderMaster();
  return renderDashboard();
}

function renderAccessDenied() {
  return `
    <section class="panel">
      <h2 class="section-title">Akses dibatasi</h2>
      <p class="muted">Role ${roleLabel()} tidak memiliki akses ke halaman ini.</p>
    </section>
  `;
}

function renderSkeletonPage() {
  return `
    <section class="grid cols-4 skeleton-grid">
      <div class="skeleton-card"></div><div class="skeleton-card"></div><div class="skeleton-card"></div><div class="skeleton-card"></div>
    </section>
    <section class="panel skeleton-panel"><div></div><div></div><div></div><div></div></section>
  `;
}

function emptyState(title, text, action = "") {
  return `<div class="empty-state"><div class="empty-icon">${icons.warehouse}</div><strong>${title}</strong><p>${text}</p>${action}</div>`;
}

function renderCart(cart, type) {
  if (!cart.length) return `<div class="muted">Daftar masih kosong.</div>`;
  return `
    <div class="cart-list">
      ${[...groupTransactionItemsByLocation(cart)]
        .map(([locationId, items]) => `
          <section class="cart-group">
            <div class="cart-group-title">${type === "inbound" ? "Penyimpanan" : "Asal"}: ${escapeAttribute(locationById(locationId)?.name || "-")}</div>
            ${items.map((item) => {
              const product = productById(item.productId) || {name:"Barang tidak aktif",unit:""};
              return `
                <div class="cart-row">
                  <div>
                    <strong>${escapeAttribute(product.name)}</strong>
                    <div class="muted">${item.quantity} ${escapeAttribute(item.unit || product.unit)}${item.destId ? ` ke ${escapeAttribute(locationById(item.destId)?.name || "-")}` : ""}</div>
                  </div>
                  <button class="btn small danger" data-remove-cart="${type}" data-index="${cart.indexOf(item)}">Hapus</button>
                </div>
              `;
            }).join("")}
          </section>
        `)
        .join("")}
    </div>
  `;
}

function bindPageEvents() {
  const refresh=document.querySelector("[data-refresh-stock]");
  if (refresh) refresh.onclick=async()=>{
    const request=++viewRequest, generation=stateGeneration;
    if (pendingWrite) return toast("Selesaikan penyimpanan sebelumnya dahulu.");
    if (route==="history") return showHistory(historyPage,historyTab,itemHistoryProductId,historyRange,historyKind,true);
    if (route==="purchase") return loadBills(purchasePage);
    refresh.disabled=true;
    refresh.textContent="Memuat…";
    try {
      const snapshot=await snapshotFor(route,session.userId);
      if (request!==viewRequest || generation!==stateGeneration || saving) return;
      if (!document.querySelector("dialog[open],.modal-backdrop")) applyStock(snapshot);
    } catch(error) {
      if (request!==viewRequest || generation!==stateGeneration) return;
      if (error.status===401) expireSession();
      else toast("Stok belum diperbarui. Coba lagi.");
    } finally {
      refresh.disabled=false;
      refresh.textContent="Perbarui";
    }
  };
  bindQuantityAndSave();
  document.querySelectorAll("[data-share-trx]").forEach((button) => {
    button.addEventListener("click", () => shareTransaction(button.dataset.shareTrx));
  });
  if (route === "dashboard") {
    bindStockLookup();
    document.querySelectorAll("[data-today]").forEach(b=>b.onclick=()=>showHistory(1,"transaction","","today",b.dataset.today));
    document.querySelector("#stock-lookup")?.addEventListener("submit", event => {
      event.preventDefault();
      masterSearchQuery = event.currentTarget.elements.query.value.trim();
      masterLocation = "";
      masterLowOnly = false;
      setRoute("master");
    });
    document.querySelectorAll("[data-stock-filter]").forEach(button => {
      button.addEventListener("click", () => {
        masterSearchQuery = "";
        masterLocation = "";
        masterLowOnly = button.dataset.stockFilter==="all"?false:button.dataset.stockFilter;
        setRoute("master");
      });
    });
  }
  if (route === "dashboard" || route === "master") {
    document
      .querySelectorAll('[data-action="share-stock"]')
      .forEach((button) => button.addEventListener("click", shareStock));
  }

  if (route === "inbound") bindInbound();
  if (route === "outbound") bindOutbound();
  if (route === "purchase") bindPurchase();
  if (route === "history") bindHistory();
  if (route === "users" && isAdmin()) bindUsers(document.getElementById("accounts"));
  if (route === "master") { bindMaster(); bindEditor(); }

  document.querySelectorAll("[data-detail-product]").forEach((button) => {
    if (button.closest(".data-panel tbody")) return;
    button.addEventListener("click", () => {
      openProductDetail(Number(button.dataset.detailProduct));
    });
  });
  const detailDialog=document.querySelector(".product-dialog:not(.editor)");
  if (detailDialog) {
    const id=productDetailId;
    detailDialog.onclose=()=>{
      if (!detailDialog.isConnected) return;
      productDetailId=null;
      detailDialog.remove();
      const target=(route==="dashboard" && document.querySelector("#stock-lookup input")?.value && document.querySelector("#stock-lookup input")) || document.querySelector(`[data-detail-product="${id}"]`) || document.querySelector("#stock-lookup input");
      target?.focus({preventScroll:true});
    };
    detailDialog.showModal();
    trackDialog(detailDialog,()=>detailDialog.close());
    detailDialog.querySelector(".icon-btn").focus();
  }
  document.querySelectorAll('[data-action="close-product-detail"]').forEach((button) => {
    button.addEventListener("click", (event) => {
      if (
        event.target !== event.currentTarget &&
        event.currentTarget.classList.contains("modal-backdrop")
      )
        return;
      detailDialog.close();
    });
  });

  document.querySelectorAll("[data-remove-cart]").forEach((button) => {
    button.addEventListener("click", () => {
      const cart = button.dataset.removeCart === "inbound"
        ? inboundCart
        : button.dataset.removeCart === "outbound"
          ? outboundCart
          : purchaseCart;
      cart.splice(Number(button.dataset.index), 1);
      render();
    });
  });
}

function updateProductSelectForLocation(formElement, locationFieldName) {
  const locationId = formElement[locationFieldName].value;
  const products = productOptionsForLocation(locationId);
  const productSearch = formElement.productSearch;
  productSearch.disabled = !products.length;
  productSearch.value = "";
  formElement.productId.value = "";
  formElement.querySelector("datalist").innerHTML = productOptionHtml(locationId);
}

function bindProductSearch(formElement, locationFieldName) {
  formElement.productSearch.addEventListener("input", () => {
    const product = findProductFromSearch(
      formElement.productSearch.value,
      locationFieldName ? formElement[locationFieldName].value : "",
    );
    formElement.productId.value = product ? product.id : "";
  });
}

function transactionText(trxIdValue) {
  const trx = state.transactions.find((item) => item.id === trxIdValue);
  if (!trx) return "";
  const user = state.users.find((item) => item.id === trx.userId);
  const dest = locationById(trx.destLocationId);
  const groups = [...groupTransactionItemsByLocation(state.transactionItems.filter((item) => item.transactionId === trx.id))];
  const lines = [
    `*${trx.type === "INBOUND" ? "BARANG MASUK" : "BARANG KELUAR"}*`,
    `ID: ${trx.id}`,
    `Tanggal: ${formatDate(trx.createdAt)}`,
  ];
  if (trx.reason) lines.push("Opname: "+trx.reason);
  if (dest) lines.push(`Tujuan: ${dest.name}`);
  lines.push(`Dicatat oleh: ${user ? user.name : "-"}`, "", "Daftar Barang:");
  groups.forEach(([locationId, items]) => {
    lines.push("", `${trx.type === "INBOUND" ? "Penyimpanan" : "Asal"}: ${items[0]?.historicalLocation || locationById(locationId)?.name || "-"}`);
    items.forEach((item, index) => {
      const product = historicalProduct(item);
      lines.push(
        `${index + 1}. ${product.name} - ${item.quantity} ${product.unit}`,
      );
    });
  });
  return lines.join("\n");
}

function masterStockContextLabel() {
  const filters = [];
  if (masterLocation) filters.push(locationById(masterLocation)?.name);
  if (masterLowOnly) filters.push(statuses[masterLowOnly] || statuses.alert);
  if (masterSearchQuery.trim()) filters.push(`Cari: ${masterSearchQuery.trim()}`);
  return filters.length ? filters.join(" | ") : "Semua stok";
}

function stockText(products = activeProducts(), contextLabel = "") {
  const lines = [
    "*STOK GUDANG*",
    `Tanggal: ${formatDate(new Date().toISOString())}`,
  ];

  if (contextLabel) lines.push(`Filter: ${contextLabel}`);
  lines.push("");

  storageLocations().forEach((location) => {
    const productsInLocation = products.filter(
      (product) => product.locationId === location.id,
    );
    if (!productsInLocation.length) return;
    lines.push(`${location.name}:`);
    productsInLocation.forEach((product) => {
      const quantity = stockFor(product.id, location.id);
      lines.push(`- ${product.name}: ${quantity} ${product.unit}`);
    });
    lines.push("");
  });
  return lines.join("\n");
}

function openWhatsApp(text) {
  const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
  window.open(url, "_blank", "noopener,noreferrer");
}

function shareTransaction(id) {
  openWhatsApp(transactionText(id));
}

function shareStock() {
  const products = route === "master" ? masterVisibleProducts() : activeProducts();
  if (!products.length) {
    toast("Tidak ada stok yang bisa dibagikan dari tampilan ini.");
    return;
  }
  openWhatsApp(stockText(products, route === "master" ? masterStockContextLabel() : ""));
}

const backTop=document.createElement("button");
backTop.className="back-top btn";
backTop.textContent="↑ Atas";
backTop.hidden=true;
backTop.onclick=()=>window.scrollTo(0,0);
document.body.append(backTop);
window.addEventListener("scroll",()=>{backTop.hidden=!session || window.scrollY<window.innerHeight;},{passive:true});
window.addEventListener("offline",()=>updateNetwork(false));
window.addEventListener("online",()=>pendingWrite?recoverPending():syncStock());
let policy,forms;
Promise.all([import("./policy.js"),import("./forms.js")]).then(async modules=>{
  [policy,forms]=modules;
  if (!API_BASE) return render();
  await hydrateStateFromBackend();
  scheduleSync();
}).catch(()=>{app.textContent="Gagal memuat aplikasi. Muat ulang halaman."});
