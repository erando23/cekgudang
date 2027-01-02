function syncLabel() {
  const time=state.syncedAt?new Date(state.syncedAt).toLocaleTimeString("id-ID",{timeZone:"Asia/Jakarta",hour:"2-digit",minute:"2-digit",second:"2-digit"}):"—";
  return (route==="purchase"?"Belanja":route==="history"?"Riwayat":"Stok")+" disinkronkan "+time+" WIB";
}
function stockTime() {
  const latest=route==="dashboard" ? null : state.dashboard?.transactions?.at(-1);
  return `<div class="stock-time">
    <span>${syncLabel()}</span>
    ${latest ? `<span>Transaksi terakhir ${formatDate(latest.createdAt)}</span>` : ""}
    <button type="button" data-refresh-stock>Perbarui</button>
  </div>`;
}

let connected=navigator.onLine;
function updateNetwork(ok) {
  connected=ok && navigator.onLine;
  document.querySelectorAll("[data-network]").forEach(el=>{
    el.textContent=connected?"Online":"Offline";
    el.classList.toggle("offline",!connected);
  });
}
async function networkFetch(...args) {
  try {
    const response=await fetch(...args);
    updateNetwork(response.status<500);
    return response;
  } catch(error) {
    updateNetwork(false);
    throw error;
  }
}
function applyStock(snapshot) {
  if (snapshot.revision<state.revision) return;
  if (snapshot.revision!==state.revision) markReviews();
  state=migrateState({...state,...snapshot,purchaseRecords:state.purchaseRecords,purchaseItems:state.purchaseItems});
  document.querySelectorAll("[data-staff-opname]").forEach(button=>button.hidden=!state.dashboard?.assigned);
  if (route==="purchase") {
    state=migrateState(snapshot);
    renderKeepingInput();
    return;
  }
  const top=window.scrollY;
  if (route==="dashboard") {
    const input=document.querySelector("#stock-lookup input");
    const global=document.querySelector(".global-search input");
    const focused=document.activeElement;
    const open=!document.querySelector(".suggestions").hidden;
    const start=focused.selectionStart,end=focused.selectionEnd;
    render();
    for (const [old,selector] of [[input,"#stock-lookup input"],[global,".global-search input"]]) {
      if (!old) continue;
      const next=document.querySelector(selector);
      next.value=old.value;
      if (old===focused) {
        next.focus({preventScroll:true});
        next.setSelectionRange(start,end);
      }
    }
    if (!open) document.querySelector(".suggestions").hidden=true;
  } else {
    const blindNotice=document.querySelector("[data-blind-locations]");
    if(blindNotice) blindNotice.hidden=!state.blindLocationIds?.length;
    const time=document.querySelector(".stock-time");
    if (time) {
      const box=document.createElement("div");
      box.innerHTML=stockTime();
      time.replaceChildren(...box.querySelectorAll("span"),time.querySelector("button"));
    }
    const panel=document.querySelector("[data-page=master] .data-panel");
    if (panel) {
      const rows=masterVisibleProducts();
      panel.querySelector("tbody").innerHTML=rows.map(renderProductRow).join("") ||
        '<tr><td colspan="7">Tidak ada barang yang cocok.</td></tr>';
      panel.querySelector(".stock-count").textContent=rows.length+" barang";
    }
    const form=document.querySelector("#inbound-add,#outbound-add");
    if (form) {
      const location=form.sourceId?.value || "";
      form.querySelector("datalist").innerHTML=productOptionHtml(location);
      form.productSearch.disabled=!productOptionsForLocation(location).length;
      form.productSearch.dispatchEvent(new Event("input"));
      validateOutbound();
    }
    persistDrafts();
  }
  window.scrollTo(0,top);
}
let syncing=null,queuedGeneration=null;
function canSync() {
  return !(route==="purchase" && ["loading","searching"].includes(state.billStatus)) && !document.activeElement?.matches("[data-purchase-cart-field]") && session && !document.hidden && !saving && !pendingWrite && !isHydrating &&
    ["dashboard","master","inbound","outbound","purchase","history"].includes(route) &&
    !document.querySelector(".suggestions button:focus,dialog[open],.modal-backdrop,details.import-tools[open],[data-refresh-stock]:disabled");
}
async function syncStock() {
  // A read-only product dialog can stay open while another account locks its warehouse.
  const detail=document.querySelector(".product-dialog:not(.editor)[open]");
  if(detail && session && !document.hidden && !isAdmin() && productDetailId){
    const generation=stateGeneration;
    try {
      const check=await getData("revision");
      if(generation!==stateGeneration || !detail.isConnected || check.revision===state.revision) return;
      const stocks=await getData("stocks?prices=skip");
      if(generation!==stateGeneration || !detail.isConnected || !detail.open) return;
      if(!stocks.blindLocationIds.includes(productById(productDetailId)?.locationId)) return;
      detail.close();
      detail.remove();
      productDetailId=null;
    } catch(error) {
      if(generation===stateGeneration && error.status===401) expireSession();
      return;
    }
  }
  if (!canSync()) return;
  if (syncing) {
    // The in-flight revision may precede a newer commit. Coalesce callers
    // into one follow-up read and let them await its result.
    queuedGeneration=stateGeneration;
    return syncing;
  }
  syncing=drainSync();
  return syncing;
}
async function drainSync(){
  try {
    do {
      queuedGeneration=null;
      await checkStock();
    } while(queuedGeneration!==null && queuedGeneration===stateGeneration && canSync());
  } finally { syncing=null;queuedGeneration=null; }
}
async function checkStock() {
  const generation=stateGeneration,request=viewRequest;
  try {
    const check=await getData("revision");
    if (generation!==stateGeneration || request!==viewRequest || !canSync()) return;
    if (check.viewer.userId!==session.userId) return expireSession();
    state.checkedAt=new Date().toISOString();
    const day=todayInputValue(),rollover=state.calendarDay!==day;
    if(rollover){
      if (purchaseFilterDate===state.calendarDay) purchaseFilterDate=day;
      if (purchaseFilterMonth===state.calendarDay?.slice(0,7)) purchaseFilterMonth=day.slice(0,7);
    }
    if(route==="purchase" && state.billStatus==="failed") return await loadBills(purchasePage);
    const changes=policy.compareVersions(state.versions,check.versions);
    if(!rollover && changes.size===1 && changes.has("user") && check.revision===state.revision){
      const directory=await getData("directory");
      if(generation!==stateGeneration || request!==viewRequest || !canSync()) return;
      state.users=directory.users;
      state.versions=check.versions;

      renderKeepingInput();
      return;
    }
    if(!rollover && changes.size===1 && changes.has("purchase") && check.versions.purchase===check.revision){
      const [priceData,bills]=await Promise.all([
        userRole()==="STAFF"?null:getData("prices"),
        route==="purchase"?getData(purchasePath()):null
      ]);
      if(generation!==stateGeneration || request!==viewRequest || !canSync()) return;
      if([priceData,bills].some(d=>d && d.revision!==check.revision)) return;
      if(bills) applyBills(bills);
      if(hasDraft("purchase")) reviews.add("purchase");
      Object.assign(state,{revision:check.revision,versions:check.versions,prices:priceData?.prices||{}});
      if(route==="purchase" || route==="master") renderKeepingInput();
      else {
        const label=document.querySelector(".stock-time span");
        if(label) label.textContent=syncLabel();
        persistDrafts();
      }
      return;
    }
    if ((rollover || check.revision!==state.revision) && route==="history") return await showHistory(historyPage,historyTab,itemHistoryProductId,historyRange,historyKind,true);
    if(!rollover && check.revision===state.revision) return;
    const snapshot=await snapshotFor(route,session.userId,true,
      changes.has("purchase")||changes.has("product")?null:{revision:check.revision,prices:state.prices});
    if (generation!==stateGeneration || request!==viewRequest || !canSync()) return;
    updateNetwork(true);
    if (rollover || snapshot.revision!==state.revision) applyStock(snapshot);
  } catch(error) {
    if (generation!==stateGeneration || request!==viewRequest) return;
    if (error.status===401) expireSession();
    else {updateNetwork(false);if(route==="purchase") billStatus("failed");}
  }
}

let syncTimer,lastActivity=Date.now();
function scheduleSync(){
  clearTimeout(syncTimer);
  if(document.hidden) return;
  syncTimer=setTimeout(async()=>{
    try {await syncStock()} finally {scheduleSync()}
  },policy.syncDelay(route,Date.now()-lastActivity));
}
for(const event of ["pointerdown","keydown"]) document.addEventListener(event,()=>{
  const idle=Date.now()-lastActivity;
  lastActivity=Date.now();
  if(policy && idle>=20000){syncStock();scheduleSync()}
},{passive:true});
document.addEventListener("visibilitychange",()=>{
  if(!policy) return;
  if(!document.hidden){lastActivity=Date.now();syncStock()}
  scheduleSync();
});
let lockStream,lockRetry;
function stopLockWatch() {
  lockStream?.close();
  lockStream=null;
  lockSnapshot=null;
  clearTimeout(lockRetry);
}

// Remove balances immediately, even when a draft or a modal blocks normal refresh.
// Keep the old stock revision until a full, consistent snapshot has arrived.
function maskLockedStock(snapshot,ids) {
  const hidden=new Set([...(snapshot.blindLocationIds||[]),...ids]);
  snapshot.blindLocationIds=[...hidden];
  snapshot.productStocks=snapshot.productStocks.filter(row=>!hidden.has(row.locationId));
  for(const data of [snapshot,snapshot.dashboard,snapshot.detailHistory]){
    if(!data?.transactionItems) continue;
    data.transactionItems=data.transactionItems.filter(item=>!hidden.has(item.locationId));
    const visible=new Set(data.transactionItems.map(item=>item.transactionId));
    data.transactions=data.transactions.filter(tx=>visible.has(tx.id));
  }
}

function receiveLocks(data) {
  if(data.revision<state.revision || data.revision<lockSnapshot?.revision) return;
  const changed=!lockSnapshot || lockSnapshot.ids.join(",")!==data.ids.join(",");
  lockSnapshot=data;
  if(changed && userRole()==="STAFF" && data.revision>state.revision){
    const generation=stateGeneration;
    getData("dashboard").then(info=>{
      if(generation!==stateGeneration || info.viewer.userId!==session?.userId || info.revision<lockSnapshot?.revision) return;
      state.dashboard.assigned=info.assigned;
      document.querySelectorAll("[data-staff-opname]").forEach(button=>button.hidden=!info.assigned);
    }).catch(()=>syncStock());
  }
  const previous=state.blindLocationIds||[];
  if(data.ids.some(id=>!previous.includes(id))){
    maskLockedStock(state,data.ids);
    if(productDetailId && data.ids.includes(productById(productDetailId)?.locationId)){
      const detail=document.querySelector(".product-dialog:not(.editor)[open]");
      detail?.close();
      detail?.remove();
      productDetailId=null;
      delete state.detailHistory;
    }
    document.querySelector("#mass-opname")?.dispatchEvent(new Event("warehouse-lock"));
    if(route==="history") renderKeepingInput();
    else if(route==="purchase"){
      const notice=document.querySelector("[data-blind-locations]");
      if(notice) notice.hidden=false;
    } else applyStock(state);
  }
  // Never reveal a previously hidden balance from memory on unlock.
  if(previous.some(id=>!data.ids.includes(id))) syncStock();
}

function watchOpnameLocks() {
  if(!API_BASE || !session || isAdmin()) return;
  const generation=stateGeneration;
  const active=()=>generation===stateGeneration && session && !isAdmin();
  let lastMessage=0;
  function retryAfter(ms){
    clearTimeout(lockRetry);
    lockRetry=setTimeout(fallback,ms);
  }
  async function fallback(){
    const started=Date.now();
    if(!active()) return;
    try {
      const data=await getData("opname-locks");
      if(active() && data.viewer.userId===session.userId) receiveLocks(data);
    } catch(error) {
      if(active() && error.status===401) return expireSession();
    }
    if(active() && lastMessage<started) retryAfter(1500);
  }
  if(!window.EventSource) return fallback();
  const stream=lockStream=new EventSource(API_BASE+"/opname-locks");
  retryAfter(1800);
  stream.onmessage=event=>{
    if(!active() || stream!==lockStream) return;
    lastMessage=Date.now();
    retryAfter(8000);
    receiveLocks(JSON.parse(event.data));
  };
  stream.onerror=()=>{
    if(!active() || stream!==lockStream) return;
    if(lastMessage) retryAfter(800);
    lastMessage=0;
  };
}
