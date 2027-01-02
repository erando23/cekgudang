let viewRequest=0;
async function readView(path,apply,retry=true,listOnly=false) {
  const request=++viewRequest;
  const generation=stateGeneration;
  const message=toast("Memuat…",0);
  try {
    const data=await getData(path);
    if (generation!==stateGeneration || request!==viewRequest || saving) return;
    const refreshReport=listOnly && (data.revision!==state.revision || state.calendarDay!==todayInputValue());
    if(refreshReport) return loadBills(purchasePage);
    const snapshot=data.revision===state.revision && state.calendarDay===todayInputValue() ? {...state,syncedAt:new Date().toISOString()} :
      await snapshotFor("dashboard",session.userId);
    if (snapshot.revision!==data.revision) {
      if (generation===stateGeneration && request===viewRequest && !saving && retry) return readView(path,apply,false,listOnly);
      throw Error("Data berubah");
    }
    if (generation!==stateGeneration || request!==viewRequest || saving) return;
    if (data.viewer.userId!==session.userId) return expireSession();
    if (snapshot.revision!==state.revision) markReviews();
    state=migrateState(snapshot);
    apply(data);
    if(lockSnapshot && data.revision<lockSnapshot.revision) maskLockedStock(state,lockSnapshot.ids);
    if(listOnly && route==="purchase" && document.querySelector("#purchase-record-filter-form")) {
      updateBills();
      document.querySelector(".stock-time span").textContent=syncLabel();
    }
    else renderKeepingInput();
  } catch(error) {
    if (generation!==stateGeneration || request!==viewRequest) return;
    if (error.status===401) expireSession();
    else if(route==="purchase" && (path.startsWith("purchases?") || ["loading","searching"].includes(state.billStatus))) {
      // A failed navigation can leave the interrupted bill search without a timer.
      billStatus("failed");
      if(!path.startsWith("purchases?")) toast("Riwayat belum dapat dimuat.");
    }
    else toast("Data belum dapat dimuat. Coba lagi.");
  } finally { message.remove(); }
}

function renderKeepingInput() {
  const y=window.scrollY, active=document.activeElement;
  const inputs=[...document.querySelectorAll("input,textarea,select")];
  const saved=inputs.map(el=>[el.id,el.name,el.value,el===active,el.selectionStart,el.selectionEnd,el.closest("form")?.id]);
  const previous=document.querySelector("main")?.dataset.page;
  render();
  if (previous!==route) return;
  const next=[...document.querySelectorAll("input,textarea,select")];
  for (const [id,name,value,focused,start,end,form] of saved) {
    const el=next.find(n=>id?n.id===id:name && n.name===name && n.closest("form")?.id===form);
    if (!el || el.type==="file") continue;
    if (el.matches("#stock-lookup input,.global-search input") || (focused && id!=="history-search" && !el.closest("#purchase-filter-form,#purchase-record-filter-form"))) el.value=value;
    if (focused && !productDetailId) {
      el.focus({preventScroll:true});
      if (start!==null) el.setSelectionRange(start,end);
    }
  }
  window.scrollTo(0,y);
}

let historyQuery=null;
function showHistory(page=1,tab=historyTab,id=itemHistoryProductId,range=historyRange,kind=historyKind,preserveQuery=false) {
  if(!canAccessRoute("history")) return;
  const params = calendarParams(range);
  params.set("page",page);
  if (tab==="item" && id) params.set("productId",id);
  if (kind) params.set("kind",kind);
  return readView("history?"+params,data=>{
    if(!preserveQuery) historyQuery=null;
    historyRange=range;
    historyKind=kind;
    route="history";
    productDetailId=null;
    historyTab=tab;
    itemHistoryProductId=id;
    historyPage=data.page;
    state.pageCount=data.pageCount;
    state.transactions=data.transactions;
    state.transactionItems=data.transactionItems;
  });
}

function setRoute(nextRoute) {
  clearTimeout(purchaseSearchDebounce);
  viewRequest++;
  if (nextRoute==="history" && canAccessRoute("history")) return showHistory();
  if (nextRoute==="purchase" && canAccessRoute("purchase")) {
    purchasePage=1;
    return readView(purchasePath(),data=>{
      route="purchase";
      productDetailId=null;
      applyBills(data);
    });
  }
  if (nextRoute==="dashboard" && state.dashboard) {
    state.transactions=state.dashboard.transactions;
    state.transactionItems=state.dashboard.transactionItems;
  }
  const normalizedRoute = nextRoute === "warehouse" ? "dashboard" : nextRoute;
  route = canAccessRoute(normalizedRoute) ? normalizedRoute : homeRoute();
  productDetailId = null;
  render();
}

function navItems() {
  return [
    { key: "dashboard", label: "Beranda" },
    { key: "inbound", label: "Masuk" },
    { key: "outbound", label: "Keluar" },
    { key: "purchase", label: "Belanja" },
    { key: "history", label: "Riwayat" },
    { key: "master", label: "Stok" },
    { key: "users", label: "Pengguna" },
  ].filter((item) => canAccessRoute(item.key));
}

