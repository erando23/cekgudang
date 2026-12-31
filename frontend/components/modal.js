function openProductDetail(id) {
  return readView("history?productId="+id,data=>{
    productDetailId=state.blindLocationIds?.includes(productById(id)?.locationId)?null:id;
    state.detailHistory=data;
  });
}

let dialogStack=[];
function trackDialog(dialog,cancel) {
  const entry={dialog,cancel};
  dialogStack.push(entry);
  history.pushState({modal:true},"");
  dialog.addEventListener("close",()=>releaseDialog(entry),{once:true});
}
function releaseDialog(entry) {
  if (dialogStack.at(-1)!==entry) return;
  dialogStack.pop();
  if (history.state?.modal) history.back();
}
window.addEventListener("popstate",()=>{
  const entry=dialogStack.at(-1);
  if (!entry || Boolean(history.state?.modal)===Boolean(dialogStack.length)) return;
  dialogStack.pop();
  entry.cancel();
  if (entry.dialog.open && entry.dialog.isConnected) trackDialog(entry.dialog,entry.cancel);
});
function bindEditor() {
  const dialog=document.querySelector("dialog.editor");
  if (!dialog) return;
  const title=dialog.querySelector("h2");
  title.id ||= "editor-title";
  dialog.setAttribute("aria-labelledby",title.id);
  const form=dialog.querySelector("form");
  const values=()=>form && JSON.stringify([...dialog.querySelectorAll("form")].map(f=>[...new FormData(f)]));
  const initial=values();
  const trigger=masterEditingProductId?`[data-edit-product="${masterEditingProductId}"]`:
    form?'[data-action="open-product-modal"]':"#excel-import";
  const cancel=()=>{
    if (saving || (values()!==initial && !window.confirm("Buang perubahan yang belum disimpan?"))) return;
    dialog.close();
    masterModalOpen=false;
    masterEditingProductId=csvImportPreview=null;
    render();
    document.querySelector(trigger)?.focus({preventScroll:true});
  };
  dialog.oncancel=e=>{e.preventDefault();cancel()};
  dialog.onclick=e=>{
    if (e.target===dialog || e.target.closest("button[data-action=close-product-modal],button[data-action=cancel-import-preview]")) cancel();
  };
  dialog.showModal();
  trackDialog(dialog,cancel);
}

function confirmAction(message,label="Simpan") {
  return new Promise(resolve=>{
    const dialog=document.createElement("dialog");
    dialog.className="confirm-box";
    dialog.setAttribute("aria-labelledby","confirm-title");
    dialog.innerHTML=`<form method="dialog">
      <h2 id="confirm-title">Konfirmasi</h2><p>${escapeAttribute(message)}</p>
      <div><button class="btn secondary" value="cancel" autofocus>Batal</button>
      <button class="btn" value="ok">${label}</button></div>
    </form>`;
    dialog.onclose=()=>{
      dialog.remove();
      resolve(dialog.returnValue==="ok");
    };
    app.append(dialog);
    dialog.showModal();
    trackDialog(dialog,()=>dialog.close("cancel"));
  });
}

