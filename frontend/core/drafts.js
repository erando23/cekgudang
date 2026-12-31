const legacyDraftKey="cek.transaction-drafts.v1";
function draftKey() {
  return ["cek.transaction-drafts.v2",session?.userId,session?.loggedInAt,userRole()].join(":");
}
let draftFields = {};
let reviews=new Set();
function hasDraft(t) {
  return draftFields[t+"-add"] || {inbound:inboundCart,outbound:outboundCart,purchase:purchaseCart}[t]?.length;
}
function markReviews() {
  for (const t of ["inbound","outbound","purchase"]) if (hasDraft(t)) reviews.add(t);
}
function available(id,source) {
  return stockFor(id,source)-outboundCart.reduce((sum,i)=>
    i.productId===id && i.sourceId===source ? sum+i.quantity : sum,0);
}
function cartIssue(type) {
  const cart={inbound:inboundCart,outbound:outboundCart,purchase:purchaseCart}[type] || [];
  for (const i of cart) {
    const p=productById(i.productId);
    if ((type!=="purchase" || i.productId) && (!p || p.active===false ||
        (type!=="purchase" && p.locationId!==(i.sourceId || i.locationId))))
      return "Barang atau lokasinya berubah. Hapus dan pilih ulang barang.";
    if (p && i.unit && i.unit!==p.unit) return "Satuan barang berubah. Hapus item dan masukkan kembali.";
    if (type==="outbound" && available(i.productId,i.sourceId)<0)
      return "Stok "+p.name+" tidak cukup. Tersedia "+stockFor(i.productId,i.sourceId)+" "+p.unit+".";
  }
  return "";
}
function draftStatus(saved) {
  const el=document.querySelector("[data-draft]");
  if (!el) return;
  const message=pendingWrite ? "Status belum pasti. Ulangi simpan tanpa mengubah input." :
    hasDraft(route) ? (saved ? "Draft tersimpan di tab ini." : "Draft hanya di memori.") : "";
  el.textContent=[message,reviews.has(route) && "Data berubah. Tinjau draft sebelum simpan.",cartIssue(route)].filter(Boolean).join(" ");
}
function clearTabDrafts() {
  reviews.clear();
  draftFields = {};
  try { sessionStorage.removeItem(draftKey()); sessionStorage.removeItem(legacyDraftKey); } catch {}
}

function persistDrafts() {
  if (!session || isHydrating || saving) return;
  const record=document.querySelector("[data-sheet=record]");
  if (record) {
    record.querySelector(".draft-count")?.remove();
    const n=["inbound","outbound","purchase"].filter(hasDraft).length;
    if (n) record.insertAdjacentHTML("beforeend",`<small class="draft-count">${n}</small>`);
  }
  for (const el of document.querySelectorAll("nav [data-route],.sidebar [data-route],.mobile-nav [data-route]")) {
    const type=el.dataset.route;
    const cart={inbound:inboundCart,outbound:outboundCart,purchase:purchaseCart}[type];
    if (!cart) continue;
    el.querySelector(".draft-count")?.remove();
    if (hasDraft(type)) el.insertAdjacentHTML("beforeend",`<small class="draft-count" title="Draf">${cart.length||1}</small>`);
  }
  try {
    for (const type of reviews) if (!hasDraft(type)) reviews.delete(type);
    if (!pendingWrite && !(inboundCart.length || outboundCart.length || purchaseCart.length || Object.keys(draftFields).length)) {
      sessionStorage.removeItem(draftKey()); sessionStorage.removeItem(legacyDraftKey);
      draftStatus(false);
      return;
    }
    sessionStorage.setItem(draftKey(), JSON.stringify({
      owner:session.userId, login:session.loggedInAt, role:userRole(), revision:state.revision,
      pendingWrite,reviews:[...reviews],
      modules:Object.fromEntries(Object.entries({inbound:inboundCart,outbound:outboundCart,purchase:purchaseCart})
        .map(([key,cart])=>[key,{cart,fields:draftFields[key+"-add"]}]))
    }));
    sessionStorage.removeItem(legacyDraftKey);
    draftStatus(true);
    return true;
  } catch { draftStatus(false); }
}

function restoreTabDrafts() {
  if(userRole()==="STAFF") return; // Do not replay writes saved before the role change.
  try {
    const d=JSON.parse(sessionStorage.getItem(draftKey()) || sessionStorage.getItem(legacyDraftKey));
    if (!d) return;
    if (d.owner!==session.userId || d.login!==session.loggedInAt || d.role!==userRole()) return clearTabDrafts();
    if (d.modules) {
      d.draftFields={};
      for (const type of ["inbound","outbound","purchase"]) {
        const {cart,fields}=d.modules[type];
        d[type+"Cart"]=cart;
        if (fields) d.draftFields[type+"-add"]=fields;
      }
    }
    if (d.pendingWrite) {
      const command=JSON.parse(d.pendingWrite.json);
      if (!["transactions","purchase","product-create","product-update","product-deactivate","product-activate","product-adjust","import"].includes(command.operation)
          || command.userId!==session.userId || !/^[a-f0-9]{32}$/.test(command.requestId)) throw Error();
    }
    if (!d.draftFields || typeof d.draftFields!=="object" ||
        ![d.inboundCart,d.outboundCart,d.purchaseCart].every(Array.isArray) ||
        ![...d.inboundCart,...d.outboundCart].every(item=>Number.isSafeInteger(item.productId) && Number.isSafeInteger(item.quantity) && item.quantity>0) ||
        !d.outboundCart.every(item=>Number.isSafeInteger(item.destId) && Number.isSafeInteger(item.sourceId)) ||
        !d.purchaseCart.every(item=>Number.isFinite(item.quantity) && Number.isFinite(item.unitPrice))) throw Error();
    ({draftFields,inboundCart,outboundCart,purchaseCart}=d);
    pendingWrite=d.pendingWrite || null;
    reviews=new Set(d.reviews || []);
    if (d.revision!==state.revision) markReviews();
  } catch { clearTabDrafts(); }
}

function bindDraftFields() {
  const form=document.querySelector("#inbound-add, #outbound-add, #purchase-add");
  if (!form) return;
  form.insertAdjacentHTML("beforebegin",'<small role="status" data-draft></small>');
  const key=form.id;
  const fields=draftFields[key];
  const controls=[...form.elements].filter(el=>el.name && !el.disabled &&
    !["file","hidden","submit","button"].includes(el.type));
  if (fields) {
    for (const el of controls) {
      if (!Object.hasOwn(fields,el.name)) continue;
      el.value=fields[el.name];
      if (el.name==="sourceId") updateProductSelectForLocation(form,"sourceId");
    }
    if (form.productSearch) form.productSearch.dispatchEvent(new Event("input"));
    if (form.itemName) {
      form.note.dispatchEvent(new Event("input",{bubbles:true}));
      updatePurchaseUnitLock(form);
      form.unitPrice.value=fields.unitPrice ?? "";
      updatePurchasePriceInput(form);
    }
  }
  validateOutbound();
  const remember=()=>{
    validateOutbound();
    draftFields[key]=Object.fromEntries(controls.map(el=>[el.name,el.value]));
    persistDrafts();
  };
  form.addEventListener("input",remember);
  form.addEventListener("change",remember);
}

function offerRecovery() {
  const type=JSON.parse(pendingWrite.json).transaction?.type?.toLowerCase() || JSON.parse(pendingWrite.json).operation;
  const editor=document.querySelector("dialog.editor .modal");
  const moduleName=type.startsWith("product-") || type==="import"?"master":type;
  if (moduleName===route) {
    document.querySelectorAll("main form,main [data-purchase-cart-field],main [data-remove-cart],main [data-action^=clear-]").forEach(el=>{el.inert=true;el.dataset.pendingLock=""});
  }
  if (document.querySelector("#recover")) return;
  const button=document.createElement("button");
  button.id="recover";
  button.className="btn";
  button.type="button";
  button.textContent="Periksa penyimpanan tertunda / "+({inbound:"Masuk",outbound:"Keluar",purchase:"Belanja",master:"Stok"}[moduleName]||type);
  button.onclick=recoverPending;
  (editor||app).prepend(button);
}

async function recoverPending() {
  if (!pendingWrite || saving || !session) return;
  const {operation,userId,revision,requestId,...data}=JSON.parse(pendingWrite.json);
  if (userId!==session.userId) return expireSession();
  const type=operation==="transactions"?data.transaction.type.toLowerCase():operation;
  const {origin,scroll}=pendingWrite;
  if (await saveState(operation,data)) {
    if (type==="inbound") inboundCart=[];
    if (type==="outbound") outboundCart=[];
    if (type==="purchase") purchaseCart=[];
    delete draftFields[type+"-add"];
    reviews.delete(type);
    const master=operation.startsWith("product-") || operation==="import";
    if(master){
      masterModalOpen=false;
      masterEditingProductId=null;
      if(operation==="import") csvImportPreview=null;
    }
    route=master?"master":type;
    if(origin==="dashboard" && master) route=origin;
    productDetailId=null;
    render();
    const target=master && data.product?.id?document.querySelector(`[data-edit-product="${Number(data.product.id)}"]`):null;
    const focus=target||document.querySelector("main form input:not([disabled]),main button");
    focus?.focus({preventScroll:true});
    window.scrollTo(0,scroll||0);
    toast("Penyimpanan sebelumnya terkonfirmasi.");
  }
}

