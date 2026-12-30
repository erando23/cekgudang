export function purchaseCartHeaderFromForm(formElement) {
  return {
    date: String(formElement.date.value || ""),
    outletLocationId: Number(formElement.outletLocationId.value),
    type: String(formElement.type.value || "PURCHASE"),
    note: String(formElement.note.value || "").trim(),
  };
}

export function productDraft(form,id,admin) {
  const fields=new FormData(form);
  return {base:form.base,id,name:fields.get("name"),unit:fields.get("unit"),
    minStock:admin ? Number(fields.get("minStock")) : 0,
    locationId:Number(fields.get("locationId"))};
}
