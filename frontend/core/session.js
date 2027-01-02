// A suspended session can recover in memory after signing in again.
let suspendedDraft = null;
function expireSession() {
  const user = currentUser();
  const form = document.querySelector("#product-form, #inbound-add, #outbound-add, #purchase-add");
  const draft = user && !isHydrating && {
    userId:user.id, role:user.role, route, inboundCart, outboundCart, purchaseCart, csvImportPreview,
    masterModalOpen, masterEditingProductId, pendingWrite, draftFields, base:form?.base,formId:form?.id,
    fields:form ? [...new FormData(form)].filter(([,value])=>typeof value==="string") : []
  };
  saveSession(null);
  suspendedDraft = draft;
  isHydrating = false;
  render();
  toast("Sesi berakhir atau dicabut. Silakan masuk kembali.");
}

async function hydrateStateFromBackend() {
  if (!API_BASE) return;
  const generation = ++stateGeneration;
  isHydrating = true;
  app.textContent = "Memuat data…";
  try {
    const {viewer,...snapshot} = await snapshotFor(suspendedDraft?.route);
    if (suspendedDraft?.route==="purchase" && suspendedDraft.userId===viewer.userId &&
        snapshot.users.some(u=>u.id===viewer.userId && u.role===suspendedDraft.role)) {
      const purchases=await snapshotFor("purchase",viewer.userId);
      Object.assign(snapshot,purchases);
      if (purchases.viewer.userId!==viewer.userId) throw Error("Akun berubah");
      snapshot.purchaseRecords=purchases.purchaseRecords;
      snapshot.purchaseItems=purchases.purchaseItems;
    }
    if (generation !== stateGeneration) return;
    if (!viewer || !Number.isInteger(snapshot.revision)) throw Error();
    if (session && session.userId!==viewer.userId) saveSession(null);
    state = migrateState(snapshot);
    saveSession(viewer);
    isHydrating = false;
    watchOpnameLocks();
    const draft = suspendedDraft;
    suspendedDraft = null;
    if (draft && draft.userId === viewer.userId && draft.role === userRole()) {
      ({route,inboundCart,outboundCart,purchaseCart,csvImportPreview,masterModalOpen,masterEditingProductId,pendingWrite,draftFields}=draft);
      markReviews();
      render();
      const form = document.getElementById(draft.formId);
      for (const [name,value] of draft.fields) {
        const field = form?.elements.namedItem(name);
        if (field && field.type !== "file") field.value = value;
      }
      if(form && draft.base && masterEditingProductId){
        const fields=form.elements;
        reconcileEditor({base:draft.base,product:{id:masterEditingProductId,name:fields.name.value,unit:fields.unit.value,minStock:Number(fields.minStock.value),locationId:Number(fields.locationId.value)}});
      }else toast("Input dipulihkan. Periksa data sebelum menyimpan.",5000);
    } else {
      restoreTabDrafts();
      render();
      await recoverPending();
    }
  } catch (error) {
    if (generation !== stateGeneration) return;
    if (error.status===401) {
      if (session) expireSession();
      else { isHydrating=false; render(); }
      return;
    }
    app.innerHTML = '<main class="login-page"><section class="login-panel"><p>Data belum dapat dimuat. Periksa koneksi.</p><button class="btn" id="retry-load">Coba lagi</button></section></main>';
    document.getElementById("retry-load").onclick = hydrateStateFromBackend;
  }
}

function loadSession() {
  const saved = localStorage.getItem(SESSION_KEY);
  if (!saved) return null;
  try {
    const parsed = JSON.parse(saved);
    const loggedInAt = Date.parse(parsed.loggedInAt);
    if (!parsed.userId || !Number.isFinite(loggedInAt) || Date.now() - loggedInAt >= SESSION_MAX_AGE_MS) {
      localStorage.removeItem(SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    localStorage.removeItem(SESSION_KEY);
    return null;
  }
}

function scheduleSessionExpiry() {
  clearTimeout(sessionExpiryTimer);
  if (!session) return;
  const loggedInAt = Date.parse(session.loggedInAt);
  const remaining = SESSION_MAX_AGE_MS - (Date.now() - loggedInAt);
  sessionExpiryTimer = setTimeout(() => {
    if (session) expireSession();
  }, Math.max(remaining, 0));
}

function saveSession(nextSession) {
  stopLockWatch();
  if (!nextSession) {
    suspendedDraft = null;
    stateGeneration++;
    pendingWrite = null;
    inboundCart = []; outboundCart = []; purchaseCart = [];
    csvImportPreview = productDetailId = masterEditingProductId = null;
    purchasePage=1;
    purchaseRecordOutletFilter="all";
    purchaseFilterDate=todayInputValue(); purchaseFilterMonth=purchaseFilterDate.slice(0,7);
    purchaseRecordPeriod=purchaseDashboardPeriod="day";
    masterLocation = "";
    masterModalOpen = masterLowOnly = false;
    clearTabDrafts();
    historyQuery=null;
    historyTab="transaction"; historyPage=1; historyRange="all"; historyKind=""; purchaseMode="input";
    masterSearchQuery = purchaseRecordSearch = itemHistoryProductId = "";
    clearTimeout(purchaseSearchDebounce);
    route = "dashboard";
    state = loadState();
    document.querySelector(".toast")?.remove();
  }
  session = nextSession;
  if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  else localStorage.removeItem(SESSION_KEY);
  scheduleSessionExpiry();
}

scheduleSessionExpiry();

// A logout or account change in another tab invalidates this tab's private view.
window.addEventListener("storage", event => {
  if (!API_BASE || event.key !== SESSION_KEY) return;
  const next = loadSession();
  if (next?.userId !== session?.userId || !next) location.reload();
});

function currentUser() {
  return session
    ? state.users.find((user) => user.id === session.userId)
    : null;
}

function isAdmin() {
  const user = currentUser();
  return user && user.role === "ADMIN";
}

function userRole() {
  return currentUser()?.role || "";
}

function roleLabel(role = userRole()) {
  return ROLE_LABELS[role] || "Staff";
}

function homeRoute() {
  return userRole()==="STAFF"?"inbound":"dashboard";
}

function canAccessRoute(routeKey) {
  const allowedRoles = ROUTE_ACCESS[routeKey] || ROUTE_ACCESS.dashboard;
  return allowedRoles.includes(userRole());
}

function canUseBulkImport() {
  return userRole() === "ADMIN";
}

function canViewPurchaseDashboard() {
  return userRole() === "ADMIN";
}

function renderLogin() {
  app.innerHTML = `
    <main class="login-page">
      <section class="login-panel">
        <div class="brand">
          ${stockMark()}
          <div>
            <div class="brand-title">Cek Gudang Cafe</div>
            <div class="brand-subtitle">Manajemen stok</div>
          </div>
        </div>
        ${cafeScene()}
        <h1>Masuk ke akun</h1>
        <p>Gunakan akun yang diberikan oleh admin.</p>
        <form id="login-form" class="grid" style="margin-top: 18px;">
          <div class="field">
            <label for="login-name">Nama pengguna</label>
            <input id="login-name" name="username" autocomplete="username" autocapitalize="none" required />
          </div>
          <div class="field">
            <label for="login-password">Kata sandi</label>
            <input id="login-password" name="password" type="password" autocomplete="current-password" required />
          </div>
          <button class="btn" type="submit">Masuk</button>
        </form>
      </section>
    </main>
  `;

  document.getElementById("login-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    login(form.get("username"), form.get("password"));
  });
}

async function login(username, password) {
  if (!API_BASE) {
    toast("Login membutuhkan server backend.");
    return;
  }
  try {
    const response = await fetch(`${API_BASE}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Login gagal.");
    saveSession({ userId: payload.user.id, loggedInAt: payload.loggedInAt });
    await hydrateStateFromBackend();
  } catch (error) {
    toast(error.message || "Login gagal.");
  }
}

