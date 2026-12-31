const STORAGE_KEY = "cekgudang_state_v1";
const SESSION_KEY = "cekgudang_session_v1";
const SESSION_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const THEME_KEY = "cekgudang_theme_v1";
const API_BASE = window.location.protocol.startsWith("http") ? "/api" : "";

const ROLE_LABELS = {
  ADMIN: "Admin",
  STAFF: "Staff",
  AKUNTAN: "Akuntan",
};

const ROUTE_ACCESS = {
  users: ["ADMIN"],
  dashboard: ["ADMIN", "STAFF", "AKUNTAN"],
  inbound: ["ADMIN", "STAFF", "AKUNTAN"],
  outbound: ["ADMIN", "STAFF", "AKUNTAN"],
  purchase: ["ADMIN", "AKUNTAN"],
  history: ["ADMIN", "STAFF", "AKUNTAN"],
  master: ["ADMIN", "STAFF", "AKUNTAN"],
};

const icons = {
  users: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="7" r="4"/><path d="M2 21v-2a7 7 0 0 1 14 0v2M16 4a4 4 0 0 1 0 7m2 3q4 1 4 7"/></svg>',
  dashboard:
    "<svg viewBox='0 0 24 24' aria-hidden='true'><rect x='3' y='3' width='7' height='8' rx='2'></rect><rect x='14' y='3' width='7' height='5' rx='2'></rect><rect x='14' y='12' width='7' height='9' rx='2'></rect><rect x='3' y='15' width='7' height='6' rx='2'></rect></svg>",
  inbound:
    "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5M12 3v12m-5-5 5 5 5-5'/></svg>",
  outbound:
    "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5M12 15V3m-5 5 5-5 5 5'/></svg>",
  history:
    "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M3 12a9 9 0 1 0 3-6.7'></path><path d='M3 4v5h5'></path><path d='M12 7v5l3 2'></path></svg>",
  purchase:
    "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M4 7h16l1 14H3L4 7Zm4 2V6a4 4 0 0 1 8 0v3'/></svg>",
  master:
    "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M4 7h16'></path><path d='M4 12h16'></path><path d='M4 17h16'></path><circle cx='8' cy='7' r='1'></circle><circle cx='8' cy='12' r='1'></circle><circle cx='8' cy='17' r='1'></circle></svg>",
  warehouse:
    "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M3 21h18'></path><path d='M4 21V9l8-5 8 5v12'></path><path d='M9 21v-7h6v7'></path><path d='M8 11h.01'></path><path d='M16 11h.01'></path></svg>",
  search:
    "<svg viewBox='0 0 24 24' aria-hidden='true'><circle cx='11' cy='11' r='7'></circle><path d='m20 20-3.5-3.5'></path></svg>",
  plus:
    "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M12 5v14'></path><path d='M5 12h14'></path></svg>",
  moon:
    "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M21 13a8 8 0 1 1-10-10 6.5 6.5 0 0 0 10 10Z'></path></svg>",
  sun:
    "<svg viewBox='0 0 24 24' aria-hidden='true'><circle cx='12' cy='12' r='4'></circle><path d='M12 2v2'></path><path d='M12 20v2'></path><path d='m4.93 4.93 1.41 1.41'></path><path d='m17.66 17.66 1.41 1.41'></path><path d='M2 12h2'></path><path d='M20 12h2'></path><path d='m6.34 17.66-1.41 1.41'></path><path d='m19.07 4.93-1.41 1.41'></path></svg>",
  eye:
    "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z'></path><circle cx='12' cy='12' r='3'></circle></svg>",
  edit:
    "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M12 20h9'></path><path d='M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z'></path></svg>",
  trash:
    "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M3 6h18'></path><path d='M8 6V4h8v2'></path><path d='m19 6-1 14H6L5 6'></path></svg>",
};

const seedState = {
  revision: 0,
  users: [],
  locations: [
    { id: 1, name: "Gudang Utama", type: "STORAGE" },
    { id: 2, name: "Freezer A", type: "STORAGE" },
    { id: 3, name: "Freezer B", type: "STORAGE" },
    { id: 4, name: "Freezer C", type: "STORAGE" },
    { id: 5, name: "Dapur Produksi", type: "DESTINATION" },
    { id: 6, name: "SUGI Ramen", type: "DESTINATION" },
    { id: 7, name: "Garam Resto", type: "DESTINATION" },
  ],
  products: [
    {
      id: 1,
      name: "Telur",
      unit: "tray",
      minStock: 10,
      locationId: 1,
      active: true,
    },
    {
      id: 2,
      name: "Minyak Goreng",
      unit: "pcs",
      minStock: 8,
      locationId: 1,
      active: true,
    },
    {
      id: 3,
      name: "Tepung Terigu",
      unit: "kg",
      minStock: 15,
      locationId: 1,
      active: true,
    },
    {
      id: 4,
      name: "Daging Slice",
      unit: "pack",
      minStock: 12,
      locationId: 2,
      active: true,
    },
    {
      id: 5,
      name: "Ayam Fillet",
      unit: "kg",
      minStock: 10,
      locationId: 2,
      active: true,
    },
  ],
  productStocks: [
    { productId: 1, locationId: 1, quantity: 24 },
    { productId: 2, locationId: 1, quantity: 9 },
    { productId: 3, locationId: 1, quantity: 13 },
    { productId: 4, locationId: 2, quantity: 8 },
    { productId: 5, locationId: 2, quantity: 6 },
  ],
  transactions: [],
  transactionItems: [],
  purchaseRecords: [],
  purchaseItems: [],
};



let lockSnapshot=null;
let state = loadState();
let session = loadSession();
let sessionExpiryTimer = null;
let saving = false;
let pendingWrite = null;
let stateGeneration = 0;
let route = "dashboard";
let inboundCart = [];
let outboundCart = [];
let purchaseCart = [];
let purchaseFilterDate = todayInputValue();
let purchaseFilterMonth = todayInputValue().slice(0, 7);
let purchaseMode = "input";
let purchaseDashboardPeriod = "day";
let purchaseRecordOutletFilter = "all";
let purchaseRecordPeriod = "day";
let purchaseRecordSearch = "";
let purchaseSearchDebounce = null;
let historyTab = "transaction";
let historyPage = 1;
let historyRange = "all";
let historyKind = "";
const rangeLabels = {all:"Semua", today:"Hari ini", yesterday:"Kemarin", week:"7 hari", month:"Bulan ini"};

function calendarParams(range) {
  const params = new URLSearchParams();
  if (range === "all") return params;
  const start = new Date((range in rangeLabels?todayInputValue():range)+"T00:00:00+07:00");
  const end = new Date(start);
  if (range !== "yesterday") end.setUTCDate(end.getUTCDate()+1);
  if (range === "yesterday") start.setUTCDate(start.getUTCDate()-1);
  if (range === "week") start.setUTCDate(start.getUTCDate()-6);
  if (range === "month") start.setTime(Date.parse(todayInputValue().slice(0,7)+"-01T00:00:00+07:00"));
  params.set("start", start.toISOString());
  params.set("end", end.toISOString());
  return params;
}
let masterLocation = "";
let masterLowOnly = false;
const statuses={archived:"Arsip",all:"Semua status",alert:"Habis & menipis",empty:"Habis",low:"Menipis",safe:"Aman"};
function matchesStatus(p) {
  const qty=totalStock(p.id);
  if (!masterLowOnly || masterLowOnly==="archived") return true;
  if (masterLowOnly===true || masterLowOnly==="alert") return qty<=p.minStock;
  return masterLowOnly===(qty===0?"empty":qty<=p.minStock?"low":"safe");
}
let masterSearchQuery = "";
let masterModalOpen = false;
let masterEditingProductId = null;
let productDetailId = null;
let csvImportPreview = null;
let itemHistoryProductId = "";
let theme = localStorage.getItem(THEME_KEY) || "light";
let isHydrating = Boolean(API_BASE);

const app = document.getElementById("app");

function loadState() {
  if (API_BASE) return structuredClone(seedState);
  const saved = localStorage.getItem(STORAGE_KEY);
  if (!saved) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(seedState));
    return structuredClone(seedState);
  }
  return migrateState(JSON.parse(saved));
}

function migrateState(savedState) {
  savedState.revision = Number(savedState.revision || 0);
  savedState.users ||= [];
  savedState.locations ||= structuredClone(seedState.locations);
  savedState.products ||= [];
  savedState.productStocks ||= [];
  savedState.transactions ||= [];
  savedState.transactionItems ||= [];
  savedState.purchaseRecords ||= [];
  savedState.purchaseItems ||= [];

  savedState.products = savedState.products.map((product) => {
    if (product.locationId) return product;
    const stockRows = savedState.productStocks.filter(
      (stock) => stock.productId === product.id && Number(stock.quantity) > 0,
    );
    const fallbackStock = savedState.productStocks.find(
      (stock) => stock.productId === product.id,
    );
    return {
      ...product,
      locationId: stockRows[0]?.locationId || fallbackStock?.locationId || 1,
    };
  });

  const totals = new Map();
  for (const stock of savedState.productStocks) {
    totals.set(stock.productId,(totals.get(stock.productId)||0)+Number(stock.quantity));
  }
  savedState.productStocks = savedState.products.map(product=>({
    productId:product.id,locationId:product.locationId,quantity:totals.get(product.id)||0,
  }));
  savedState.transactionItems = savedState.transactionItems.map((item) => ({
    ...item,
    locationId: Number(item.locationId || savedState.products.find((product) => product.id === Number(item.productId))?.locationId || 0),
  }));
  savedState.purchaseItems = savedState.purchaseItems.map((item) => {
    const quantity = Number(item.quantity || 0);
    const unitPrice = Number(item.unitPrice || 0);
    return {
      ...item,
      productId: item.productId == null || item.productId === "" ? null : Number(item.productId),
      freeName: item.freeName || null,
      quantity,
      unitPrice,
      subtotal: quantity * unitPrice,
    };
  });
  if (!API_BASE) localStorage.setItem(STORAGE_KEY, JSON.stringify(savedState));
  if (lockSnapshot && savedState.revision<lockSnapshot.revision) maskLockedStock(savedState,lockSnapshot.ids);
  return savedState;
}

// Only this tab and the authenticated session that created the draft may resume it.
