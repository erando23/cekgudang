function requestKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b=>b.toString(16).padStart(2,"0")).join("");
}

async function getData(path) {
  const response = await networkFetch(API_BASE+"/"+path,{cache:"no-store",signal:AbortSignal.timeout(15000)});
  if (response.status===401) throw Object.assign(Error("Sesi berakhir"),{status:401});
  if (!response.ok) throw Object.assign(Error("Data belum dapat dimuat"),{status:response.status});
  const data=await response.json();
  if (session && !isHydrating && data.viewer?.loggedInAt!==session.loggedInAt)
    throw Object.assign(Error("Sesi berubah"),{status:401});
  if (!data.viewer?.userId) throw Error("Respons tidak lengkap");
  return data;
}

async function snapshotFor(view, owner, retry=true, cache=null) {
  const day=todayInputValue();
  const billsPath=view==="purchase" && owner?purchasePath():null;
  const [stocks,dashboard,extra]=await Promise.all([
    getData(cache?"stocks?prices=skip":"stocks"),getData("dashboard?"+calendarParams("today")),
    view==="history"?getData("history?page=1"):billsPath?getData(billsPath):null
  ]);
  const expected=owner || stocks.viewer.userId;
  if ([stocks,dashboard,extra].some(data=>data && data.viewer.userId!==expected)) {
    throw Object.assign(Error("Akun berubah"),{status:401});
  }
  if (!Number.isInteger(stocks.revision)) throw Error("Revisi tidak valid");
  if ((cache && stocks.revision!==cache.revision) || day!==todayInputValue() || dashboard.revision!==stocks.revision || (extra && extra.revision!==stocks.revision)) {
    if (retry) return snapshotFor(view,owner,false);
    throw Error("Data sedang berubah.");
  }
  if(cache) stocks.prices=cache.prices;
  return {...dashboard,...extra,...stocks,...(extra?.billing?{loadedBills:billsPath}:{}), calendarDay:day, syncedAt:new Date().toISOString(),
    transactions:extra?.transactions||dashboard.transactions,
    transactionItems:extra?.transactionItems||dashboard.transactionItems,
    purchaseRecords:extra?.purchaseRecords||[],purchaseItems:extra?.purchaseItems||[],
    dashboard};
}

async function saveState(operation, data) {
  if (saving || !session) return false;
  const patch = operation==="product-update";
  const endpoint = patch ? "products/"+data.product.id : operation.startsWith("product-") ? "products" : operation === "purchase" ? "purchases" : operation;
  viewRequest++;
  const generation = stateGeneration;
  const body = {operation, ...data, userId:session.userId, revision:state.revision};
  // Reuse the exact submitted command until the server confirms its outcome.
  const signature = JSON.stringify([operation, operation==="transactions" ? [data.transaction.type,data.transaction.destLocationId,data.items] :
    operation==="purchase" ? [data.record.date,data.record.type,data.record.outletLocationId,data.record.note,data.items] : data]);
  const legacyPurchase=operation==="purchase" && pendingWrite?.signature===JSON.stringify([operation,data.items]);
  if (pendingWrite && pendingWrite.signature !== signature && !legacyPurchase) {
    toast("Status sebelumnya belum pasti. Periksa data dengan memuat ulang sebelum mengubah input.");
    return false;
  }
  const retrying=Boolean(pendingWrite);
  pendingWrite ||= {origin:typeof route==="undefined"?null:route,scroll:typeof window==="undefined"?0:window.scrollY,signature, json:JSON.stringify({...body,requestId:requestKey()})};
  // A reload during a write must never offer the same cart as a new transaction.
  if (typeof window !== "undefined") {
    if (!persistDrafts()) {
      if (!retrying) {pendingWrite=null;draftStatus(false);}
      else offerRecovery();
      toast(retrying?"Penyimpanan lokal gagal. Status sebelumnya masih tertunda.":"Penyimpanan tab gagal. Belum dikirim, input tetap bisa diedit.");
      return false;
    }
  }
  saving = true;
  app.inert = true;
  let rejected=false;
  const indicator=document.querySelector("[data-draft]");
  if (indicator) indicator.textContent="Menyimpan…";
  const message = toast("Menyimpan…",0);
  let confirmed;
  try {
    for (let attempt=0;attempt<2;attempt++) {
      try {
        if (!confirmed) {
          const response = await networkFetch(API_BASE+"/"+endpoint,{
            method:patch?"PATCH":"POST", headers:{"Content-Type":"application/json"}, body:pendingWrite.json,
            signal:AbortSignal.timeout(15000)
          });
          if (generation !== stateGeneration) return false;
          if (response.status===401) { expireSession(); return false; }
          const payload = await response.json();
          if (generation !== stateGeneration) return false;
          if (response.status===409) {
            markReviews();
            rejected=true;
            pendingWrite=null;
            // Invalidate the old inputs even if fetching the new stock also fails.
            if(masterModalOpen && (data.factor || operation==="product-adjust")){
              document.querySelector(data.factor?"#conversion":"#opname")?.reset();
              const result=document.querySelector(".editor form:not([hidden]) [data-result]");
              if(result) result.textContent="Konflik. Menunggu stok terbaru.";
            }
            const latest=await snapshotFor(route,session.userId);
            if (generation!==stateGeneration) return false;
            state=migrateState(latest);
            if (masterModalOpen && (data.factor || operation==="product-adjust")) {
              const master=document.getElementById("product-form");
              const latestProduct=productById(data.product.id);
              if(master && latestProduct?.active){
                master.base={...latestProduct};
                for(const key of ["name","unit","locationId","minStock"]) master.elements[key].value=latestProduct[key];
                master.querySelector(data.factor?"[data-task=conversion]":"[data-task=opname]").onclick();
              }else{
                masterEditingProductId=null;
                masterModalOpen=false;
                render();
              }
              toast("Stok atau data berubah. Periksa asal terbaru dan isi ulang seluruh nilai.",0);
              return false;
            }
            if (masterModalOpen && operation==="product-update") { reconcileEditor(data); return false; }
            if (!masterModalOpen) render();
            toast("Data berubah. Periksa kembali input sebelum menyimpan ulang.",6000);
            return false;
          }
          if (response.status>=400 && response.status<500) {
            rejected=true;
            pendingWrite = null;
            toast(payload.error || "Permintaan ditolak.");
            return false;
          }
          if (!response.ok || !Number.isInteger(payload.revision)) throw Error();
          confirmed=payload;
          message.textContent="Tersimpan. Memperbarui data…";
        }
        const staff=state.users?.some(u=>u.id===session.userId && u.role==="STAFF");
        const view=operation==="transactions" ? (staff?route:"history") : operation==="purchase"?"purchase":"dashboard";
        if (view==="purchase") purchasePage=1;
        // Only our movement occurred since the cached prices. snapshotFor
        // reloads prices if another device advances the revision meanwhile.
        const cache=view==="history" && !retrying && !attempt && state.prices &&
          confirmed.revision===body.revision+1 ? {revision:confirmed.revision,prices:state.prices} : null;
        const snapshot=await snapshotFor(view,session.userId,!cache,cache);
        if (generation!==stateGeneration) return false;
        if (snapshot.revision<confirmed.revision) throw Error();
        state=migrateState(snapshot);
        pendingWrite = null;
        return true;
      } catch (error) {
        if (generation !== stateGeneration) return false;
        if (error.status===401) { expireSession(); return false; }
        if (rejected) {toast("Konflik. Muat ulang data sebelum menyimpan lagi.");return false;}
        if (attempt) toast(confirmed?"Tersimpan. Muat ulang untuk memperbarui data.":"Status belum pasti. Coba simpan kembali tanpa mengubah input.",0);
      }
    }
    return false;
  } finally {
    message.remove();
    saving = false;
    app.inert = false;
    if(rejected){
      document.querySelector("#recover")?.remove();
      document.querySelectorAll("[data-pending-lock]").forEach(el=>{el.inert=false;delete el.dataset.pendingLock});
    }
    if (pendingWrite || rejected) persistDrafts();
    if (pendingWrite && session) offerRecovery();

  }
}
