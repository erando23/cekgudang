module.exports = function imports({db,inventory,ExcelJS}) {
async function createImportTemplate() {
  const workbook = new ExcelJS.Workbook();
  const rows = [
    ["Nama Barang", "Satuan", "Min Stok", "Stok Saat Ini", "Lokasi"],
    ["Saus Tare", "liter", 5, 12, "Gudang Utama"],
    ["Nori", "pack", 10, 25, "Freezer A"],
  ];
  const sheet = workbook.addWorksheet("Template Barang");
  sheet.addRows(rows);
  [28, 14, 12, 16, 22].forEach((width, index) => {
    sheet.getColumn(index + 1).width = width;
  });

  const locationRows = [
    ["Lokasi Penyimpanan Valid"],
    ["Gudang Utama"],
    ["Freezer A"],
    ["Freezer B"],
    ["Freezer C"],
  ];
  const locationSheet = workbook.addWorksheet("Referensi Lokasi");
  locationSheet.addRows(locationRows);
  locationSheet.getColumn(1).width = 28;

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function getExcelValue(row, names) {
  const keys = Object.keys(row);
  const match = keys.find((key) => names.includes(String(key).trim().toLowerCase()));
  return match ? String(row[match] ?? "").trim() : "";
}

async function previewExcelImport(buffer) {
  const workbook = new ExcelJS.Workbook();
  try { await workbook.xlsx.load(buffer); } catch { return null; }
  const firstSheet = workbook.worksheets[0];
  if (!firstSheet) return [];

  const headers = Array.from({ length: firstSheet.columnCount }, (_, index) => firstSheet.getRow(1).getCell(index + 1).text.trim());
  const rows = [];
  firstSheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const values = Object.fromEntries(headers.map((header, index) => [header, row.getCell(index + 1).text.trim()]));
    if (Object.values(values).some(Boolean)) rows.push(values);
  });
  const state = await inventory.stocks(db,{role:"STAFF"});
  const storageLocations = state.locations.filter((location) => location.type === "STORAGE");
  const seenNames = new Set();

  return rows.map((row) => {
    const name = getExcelValue(row, ["nama barang", "nama", "barang"]);
    const unit = getExcelValue(row, ["satuan", "unit"]);
    const minStockRaw = getExcelValue(row, ["min stok", "minimal stok", "min_stock", "minstock"]);
    const quantityRaw = getExcelValue(row, ["stok saat ini", "stok", "jumlah", "quantity"]);
    const locationName = getExcelValue(row, ["lokasi", "lokasi penyimpanan", "location"]) || storageLocations[0]?.name || "";
    const minStock = Number(minStockRaw || 0);
    const quantity = Number(quantityRaw || 0);
    const location = storageLocations.find((item) => item.name.toLowerCase() === locationName.toLowerCase());
    const duplicate = state.products.find(product => product.name.trim().toLowerCase() === name.toLowerCase());
    const duplicateInFile = seenNames.has(name.toLowerCase());
    if (name) seenNames.add(name.toLowerCase());

    let error = "";
    if (!name || !unit) error = "Nama/satuan kosong";
    else if (!Number.isSafeInteger(minStock) || minStock < 0) error = "Min stok invalid";
    else if (!Number.isSafeInteger(quantity) || quantity < 0) error = "Stok invalid";
    else if (!location) error = "Lokasi tidak ada";
    else if (duplicate) error = duplicate.active ? "Duplikat master" : "Nama barang nonaktif";
    else if (duplicateInFile) error = "Duplikat file";

    return {
      name,
      unit,
      minStock: Number.isNaN(minStock) ? 0 : minStock,
      quantity: Number.isNaN(quantity) ? 0 : quantity,
      locationName,
      locationId: location ? location.id : null,
      valid: !error,
      error,
    };
  });
}

  return {createImportTemplate,previewExcelImport};
};
