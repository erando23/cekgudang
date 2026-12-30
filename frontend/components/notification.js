function toast(message, duration = 2600) {
  const old = document.querySelector(".toast");
  if (old) old.remove();
  const node = document.createElement("div");
  node.className = "toast";
  node.setAttribute("role","status");
  node.dataset.tone = /tersimpan|berhasil|dinonaktifkan/i.test(message) ? "success" : duration ? "warning" : "loading";
  node.textContent = message;
  const modal=document.querySelector("dialog[open]");
  if (modal && node.dataset.tone!=="success") {
    node.classList.add("dialog-notice");
    node.setAttribute("role","alert");
    (modal.querySelector(".modal,form")||modal).prepend(node);
    node.scrollIntoView({block:"nearest"});
  } else document.body.appendChild(node);
  if (node.dataset.tone==="success") queueMicrotask(()=>{
    const main=document.querySelector("main.content");
    if (!node.isConnected || !main) return;
    node.classList.add("inline-notice");
    main.prepend(node);
    if (route==="history") window.scrollTo(0,0);
  });
  if (duration > 0) setTimeout(() => node.remove(), duration);
  return node;
}

