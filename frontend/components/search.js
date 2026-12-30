function productsForLocation(locationId) {
  return activeProducts().filter(
    (product) => product.locationId === Number(locationId),
  );
}

function productSearchLabel(product) {
  return `${product.name} (${product.unit})`;
}

function productOptionsForLocation(locationId = "") {
  return locationId ? productsForLocation(locationId) : activeProducts();
}

function productOptionHtml(locationId = "") {
  const products = productOptionsForLocation(locationId);
  if (!products.length) return `<option value="Tidak ada barang di lokasi ini"></option>`;
  return products
    .map((product) => `<option value="${escapeAttribute(productSearchLabel(product))}"></option>`)
    .join("");
}

function productPickerHtml({ id, locationId }) {
  const products = productOptionsForLocation(locationId);
  return `
    <input name="productSearch" list="${id}" placeholder="Ketik nama barang" autocomplete="off" value="" ${products.length ? "" : "disabled"} required />
    <input name="productId" type="hidden" value="" />
    <datalist id="${id}">${productOptionHtml(locationId)}</datalist>
  `;
}

function findProductFromSearch(value, locationId = "") {
  const products = locationId
    ? productsForLocation(locationId)
    : activeProducts();
  const normalizedValue = String(value || "").trim().toLowerCase();
  return products.find(
    (product) => productSearchLabel(product).toLowerCase() === normalizedValue,
  );
}

function findProductByName(value) {
  const normalizedValue = String(value || "").trim().toLowerCase();
  return activeProducts().find((product) => product.name.toLowerCase() === normalizedValue);
}

function bindStockLookup() {
  const form=document.querySelector("#stock-lookup");
  if (!form) return;
  const input=form.elements.query;
  const list=form.querySelector(".suggestions");
  const items=activeProducts().map(p=>({p,location:productLocation(p.id)?.name||""}));
  input.oninput=input.onfocus=()=>{
    const query=input.value.trim().toLowerCase();
    list.hidden=!query;
    if (!query) return;
    const matches=items.filter(({p,location})=>(p.name+" "+location).toLowerCase().includes(query)).slice(0,6);
    list.innerHTML=matches.map(({p,location})=>`<button type="button" class="daily-row" data-id="${p.id}">
      <span>${escapeAttribute(p.name)}<small>${escapeAttribute(location)}</small></span>
      <b>${totalStock(p.id)} ${escapeAttribute(p.unit)}</b></button>`).join("") || "<p>Barang tidak ditemukan.</p>";
  };
  form.onkeydown=e=>{
    if (e.key==="Escape") list.hidden=true;
    if (!list.hidden && ["ArrowDown","ArrowUp"].includes(e.key)) {
      e.preventDefault();
      const options=[input,...list.querySelectorAll("button")];
      options[(options.indexOf(e.target)+(e.key==="ArrowDown"?1:-1)+options.length)%options.length].focus();
    }
  };
  form.onfocusout=e=>{ if (!form.contains(e.relatedTarget)) list.hidden=true; };
  list.onmousedown=e=>e.preventDefault();
  list.onclick=e=>{
    const button=e.target.closest("[data-id]");
    if (button) openProductDetail(Number(button.dataset.id));
  };
}

