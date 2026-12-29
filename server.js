const inventory = require("./inventory");
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { createClient } = require("@libsql/client");
const ExcelJS = require("exceljs");

const PORT = Number(process.env.PORT || 3000);
const IS_PRODUCTION = process.env.NODE_ENV === "production";
const PROTECT_DATA = IS_PRODUCTION || Boolean(process.env.TURSO_DATABASE_URL && !process.env.TURSO_DATABASE_URL.startsWith("file:"));
const SESSION_COOKIE = "cekgudang_session";
const SESSION_TTL_MS = 6 * 60 * 60 * 1000;
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32);
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, "data");
const LEGACY_JSON_FILE = path.join(DATA_DIR, "db.json");
const LOCAL_DB_URL = "file:data/cekgudang.db";

if (IS_PRODUCTION && !process.env.SESSION_SECRET) {
  throw new Error("SESSION_SECRET wajib diisi pada production.");
}
if (IS_PRODUCTION && (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN)) {
  throw new Error("TURSO_DATABASE_URL dan TURSO_AUTH_TOKEN wajib diisi pada production.");
}

function accountPassword(name, fallback) {
  if (IS_PRODUCTION && !process.env[name]) throw new Error(`${name} wajib diisi pada production.`);
  return process.env[name] || fallback;
}

const { migrateAccounts, logEvent, handleUsers } = require("./users");
if (!process.env.TURSO_DATABASE_URL) ensureDataDir();
const db = createClient({
  url: process.env.TURSO_DATABASE_URL || LOCAL_DB_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});

const loginAttempts = new Map();

const initialAccounts = () => [
    { id: 1, name: "Erando", username: "erando23", password: accountPassword("ADMIN_PASSWORD", "erando23"), role: "ADMIN" },
    { id: 2, name: "Vivi", username: "vivi", password: accountPassword("ACCOUNTANT_PASSWORD", "vivi2468"), role: "AKUNTAN" },
    { id: 3, name: "Lusi", username: "lusi", password: accountPassword("STAFF_PASSWORD", "lusi1357"), role: "STAFF" },
  ];

const seedState = {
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
    { id: 1, name: "Telur", unit: "tray", minStock: 10, locationId: 1, active: true },
    { id: 2, name: "Minyak Goreng", unit: "pcs", minStock: 8, locationId: 1, active: true },
    { id: 3, name: "Tepung Terigu", unit: "kg", minStock: 15, locationId: 1, active: true },
    { id: 4, name: "Daging Slice", unit: "pack", minStock: 12, locationId: 2, active: true },
    { id: 5, name: "Ayam Fillet", unit: "kg", minStock: 10, locationId: 2, active: true },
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

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".wasm": "application/wasm",
};

const publicFiles = new Map([
  ["/", "index.html"],
  ["/index.html", "index.html"],
  ["/user-admin.js", "user-admin.js"],
  ["/app.js", "app.js"],
  ["/styles.css", "styles.css"],
  ["/template-nota-belanja.csv", "template-nota-belanja.csv"],
]);

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, storedPassword) {
  const [, salt, storedHash] = String(storedPassword || "").split("$");
  if (!salt || !storedHash) return false;
  const actualHash = crypto.scryptSync(String(password), salt, 64);
  const expectedHash = Buffer.from(storedHash, "hex");
  return actualHash.length === expectedHash.length && crypto.timingSafeEqual(actualHash, expectedHash);
}

function createSessionToken(userId, now = Date.now(), version = 0) {
  const payload = Buffer.from(JSON.stringify({ userId, version, loggedInAt: new Date(now).toISOString(), exp: now + SESSION_TTL_MS })).toString("base64url");
  const signature = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

function readSessionToken(token, now = Date.now()) {
  try {
    const [payload, signature] = String(token || "").split(".");
    if (!payload || !signature) return null;
    const expected = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
    const actualBuffer = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expected);
    if (actualBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(actualBuffer, expectedBuffer)) return null;
    const session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return Number(session.userId) > 0 && Number(session.exp) > now ? session : null;
  } catch {
    return null;
  }
}

function requestSession(request) {
  const cookies = Object.fromEntries(
    String(request.headers.cookie || "")
      .split(";")
      .map((cookie) => cookie.trim().split("="))
      .filter(([name]) => name),
  );
  return readSessionToken(cookies[SESSION_COOKIE]);
}

function setSessionCookie(response, token) {
  const secure = IS_PRODUCTION ? "; Secure" : "";
  response.setHeader("Set-Cookie", `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_MS / 1000}${secure}`);
}

function clearSessionCookie(response) {
  const secure = IS_PRODUCTION ? "; Secure" : "";
  response.setHeader("Set-Cookie", `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`);
}

async function authenticatedUser(request) {
  const session = requestSession(request);
  if (!session) return null;
  const result = await db.execute({
    sql: "SELECT id, name, username, role FROM users WHERE id = ? AND active = 1 AND session_version = ?",
    args: [session.userId, session.version ?? -1],
  });
  const row = result.rows[0];
  return row
    ? { session, user: { id: Number(row.id), name: row.name, username: row.username, role: row.role } }
    : null;
}

function loginAttemptKey(request, username) {
  // ponytail: in-memory limiter is enough for one instance; use a shared store when scaling horizontally.
  return `${request.socket.remoteAddress || "unknown"}:${username.toLowerCase()}`;
}

function loginRateLimit(request, username) {
  const key = loginAttemptKey(request, username);
  const now = Date.now();
  const current = loginAttempts.get(key);
  if (!current || current.resetAt <= now) {
    loginAttempts.set(key, { count: 0, resetAt: now + LOGIN_WINDOW_MS });
    return { allowed: true, key };
  }
  return { allowed: current.count < LOGIN_MAX_ATTEMPTS, key, retryAfter: Math.ceil((current.resetAt - now) / 1000) };
}

function recordLoginFailure(key) {
  const current = loginAttempts.get(key) || { count: 0, resetAt: Date.now() + LOGIN_WINDOW_MS };
  current.count += 1;
  loginAttempts.set(key, current);
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR);
}

function normalizeState(rawState) {
  const state = structuredClone(rawState);
  state.users ||= [];
  state.locations ||= [];
  state.products ||= [];
  state.productStocks ||= [];
  state.transactions ||= [];
  state.transactionItems ||= [];
  state.purchaseRecords ||= [];
  state.purchaseItems ||= [];

  state.products = state.products.map((product) => {
    if (product.locationId) return product;
    const stockRows = state.productStocks.filter((stock) => stock.productId === product.id && Number(stock.quantity) > 0);
    const fallbackStock = state.productStocks.find((stock) => stock.productId === product.id);
    return { ...product, locationId: stockRows[0]?.locationId || fallbackStock?.locationId || 1 };
  });

  state.productStocks = state.products.map((product) => {
    const quantity = state.productStocks
      .filter((stock) => stock.productId === product.id)
      .reduce((sum, stock) => sum + Number(stock.quantity), 0);
    return { productId: product.id, locationId: product.locationId, quantity };
  });

  state.transactionItems = state.transactionItems.map((item) => ({
    ...item,
    locationId: Number(item.locationId || state.products.find((product) => product.id === Number(item.productId))?.locationId || 0),
  }));

  state.purchaseItems = state.purchaseItems.map((item) => {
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

  return state;
}

async function initDb() {
  await db.execute("PRAGMA foreign_keys = ON");
  if (PROTECT_DATA) return inventory.upgradeExisting(db);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('ADMIN', 'STAFF', 'AKUNTAN'))
    )
  `);
  await migrateUserRoleConstraint();
  await migrateAccounts(db);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS locations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL CHECK (type IN ('STORAGE', 'DESTINATION'))
    )
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      unit TEXT NOT NULL,
      min_stock INTEGER NOT NULL DEFAULT 0,
      location_id INTEGER NOT NULL REFERENCES locations(id),
      active INTEGER NOT NULL DEFAULT 1
    )
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS product_stocks (
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      location_id INTEGER NOT NULL REFERENCES locations(id),
      quantity INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (product_id, location_id)
    )
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL CHECK (type IN ('INBOUND', 'OUTBOUND')),
      user_id INTEGER NOT NULL REFERENCES users(id),
      source_location_id INTEGER REFERENCES locations(id),
      dest_location_id INTEGER REFERENCES locations(id),
      created_at TEXT NOT NULL
    )
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS transaction_items (
      id INTEGER PRIMARY KEY,
      transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      location_id INTEGER REFERENCES locations(id),
      quantity INTEGER NOT NULL
    )
  `);
  await migrateTransactionItemLocations();
  await db.execute(`
    CREATE TABLE IF NOT EXISTS purchase_records (
      id TEXT PRIMARY KEY,
      outlet_location_id INTEGER NOT NULL REFERENCES locations(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      date TEXT NOT NULL,
      note TEXT,
      type TEXT NOT NULL CHECK (type IN ('PURCHASE', 'ADJUSTMENT')),
      created_at TEXT NOT NULL
    )
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS purchase_items (
      id INTEGER PRIMARY KEY,
      purchase_id TEXT NOT NULL REFERENCES purchase_records(id) ON DELETE CASCADE,
      product_id INTEGER REFERENCES products(id),
      free_name TEXT,
      quantity REAL NOT NULL,
      unit TEXT NOT NULL,
      unit_price REAL NOT NULL,
      subtotal REAL NOT NULL
    )
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value INTEGER NOT NULL
    )
  `);
  await inventory.indexes(db);
  await db.execute("CREATE TABLE IF NOT EXISTS receipts (actor INTEGER NOT NULL, token TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(actor, token))");
  await db.execute("INSERT OR IGNORE INTO app_meta (key, value) VALUES ('state_revision', 0)");

  const bootstrap = await db.transaction("write");
  let shouldSeed;
  try {
    shouldSeed = !(await bootstrap.execute("SELECT 1 FROM users LIMIT 1")).rows.length;
    if (shouldSeed) {
      for (const user of initialAccounts()) {
        await bootstrap.execute({
          sql: "INSERT INTO users(id,name,username,password,role) VALUES(?,?,?,?,?)",
          args: [user.id,user.name,user.username,hashPassword(user.password),user.role],
        });
      }
    }
    await bootstrap.commit();
  } finally { bootstrap.close(); }
  if (shouldSeed) {
    const legacyState = process.env.NODE_ENV !== "test" && fs.existsSync(LEGACY_JSON_FILE)
      ? JSON.parse(fs.readFileSync(LEGACY_JSON_FILE, "utf8"))
      : seedState;
    await replaceInventory(legacyState);
  }
}

async function migrateUserRoleConstraint() {
  const table = await db.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'");
  const createSql = String(table.rows[0]?.sql || "");
  if (!createSql || createSql.includes("AKUNTAN")) return;

  await db.execute("PRAGMA foreign_keys = OFF");
  await db.execute("BEGIN TRANSACTION");
  try {
    await db.execute(`
      CREATE TABLE users_new (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        username TEXT NOT NULL UNIQUE,
        password TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('ADMIN', 'STAFF', 'AKUNTAN'))
      )
    `);
    await db.execute(`
      INSERT INTO users_new (id, name, username, password, role)
      SELECT id, name, username, password,
        CASE WHEN role IN ('ADMIN', 'STAFF', 'AKUNTAN') THEN role ELSE 'STAFF' END
      FROM users
    `);
    await db.execute("DROP TABLE users");
    await db.execute("ALTER TABLE users_new RENAME TO users");
    await db.execute("COMMIT");
  } catch (error) {
    await db.execute("ROLLBACK");
    throw error;
  } finally {
    await db.execute("PRAGMA foreign_keys = ON");
  }
}

async function migrateTransactionItemLocations() {
  const columns = await db.execute("PRAGMA table_info(transaction_items)");
  if (!columns.rows.some((column) => column.name === "location_id")) {
    await db.execute("ALTER TABLE transaction_items ADD COLUMN location_id INTEGER REFERENCES locations(id)");
  }
  await db.execute(`
    UPDATE transaction_items
    SET location_id = (SELECT location_id FROM products WHERE products.id = transaction_items.product_id)
    WHERE location_id IS NULL
  `);
}


function assertStateRevision(expectedRevision, currentRevision) {
  if (expectedRevision === null) return;
  if (!Number.isInteger(expectedRevision) || expectedRevision !== currentRevision) {
    const error = new Error("Data telah berubah sejak terakhir dimuat.");
    error.code = "STATE_CONFLICT";
    error.currentRevision = currentRevision;
    throw error;
  }
}

function stateError(message, code = "STATE_FORBIDDEN") {
  const error = new Error(message);
  error.code = code;
  return error;
}

function stable(value) {
  return JSON.stringify(value);
}

function assertRowsUnchanged(currentRows, nextRows, key, label) {
  const nextByKey = new Map(nextRows.map((row) => [String(row[key]), stable(row)]));
  for (const row of currentRows) {
    if (nextByKey.get(String(row[key])) !== stable(row)) throw stateError(`${label} tidak boleh diubah pada operasi ini.`);
  }
}

function assertSectionUnchanged(currentState, nextState, key) {
  const currentRows = currentState[key] || [];
  const nextRows = nextState[key] || [];
  if (currentRows.length !== nextRows.length) throw stateError(`Bagian ${key} tidak boleh diubah pada operasi ini.`);
  assertRowsUnchanged(currentRows, nextRows, key === "productStocks" ? "productId" : "id", key);
}

function assertAppend(currentRows, nextRows, key, count, label) {
  assertRowsUnchanged(currentRows, nextRows, key, label);
  if (nextRows.length !== currentRows.length + count) throw stateError(`Jumlah ${label} tidak valid.`);
}

function assertAppendAtLeast(currentRows, nextRows, key, label) {
  assertRowsUnchanged(currentRows, nextRows, key, label);
  if (nextRows.length <= currentRows.length) throw stateError(`Tidak ada ${label} baru.`);
}

function assertStockChanges(currentState, nextState, operation, items) {
  const currentByKey = new Map(currentState.productStocks.map((row) => [`${row.productId}:${row.locationId}`, Number(row.quantity)]));
  const expectedDelta = new Map();
  for (const item of items) {
    const product = currentState.products.find((row) => row.id === Number(item.productId));
    if (!product) throw stateError("Produk transaksi tidak ditemukan.");
    const locationId = Number(item.locationId);
    const location = currentState.locations.find((row) => row.id === locationId);
    if (location?.type !== "STORAGE" || Number(product.locationId) !== locationId) {
      throw stateError("Lokasi item transaksi tidak valid.");
    }
    const key = `${product.id}:${locationId}`;
    const delta = operation === "inbound" ? Number(item.quantity) : -Number(item.quantity);
    expectedDelta.set(key, (expectedDelta.get(key) || 0) + delta);
  }
  const nextByKey = new Map(nextState.productStocks.map((row) => [`${row.productId}:${row.locationId}`, Number(row.quantity)]));
  for (const [key, currentQuantity] of currentByKey) {
    const expected = currentQuantity + (expectedDelta.get(key) || 0);
    if (operation === "outbound" && expected < 0) throw stateError("Stok lokasi tidak cukup.");
    if (nextByKey.get(key) !== expected) throw stateError("Perubahan stok tidak sesuai dengan item transaksi.");
  }
  if (nextByKey.size !== currentByKey.size) throw stateError("Jumlah baris stok tidak valid.");
}

function validateStateOperation(currentState, nextState, operation, user) {
  const role = user?.role;
  if (!operation) throw stateError("Operasi state wajib diisi.", "STATE_OPERATION_REQUIRED");
  if (!["ADMIN", "STAFF", "AKUNTAN"].includes(role)) throw stateError("Role tidak valid.", "STATE_FORBIDDEN");

  if (operation === "product-create") {
    assertSectionUnchanged(currentState, nextState, "locations");
    assertSectionUnchanged(currentState, nextState, "transactions");
    assertSectionUnchanged(currentState, nextState, "transactionItems");
    assertSectionUnchanged(currentState, nextState, "purchaseRecords");
    assertSectionUnchanged(currentState, nextState, "purchaseItems");
    assertAppend(currentState.products, nextState.products, "id", 1, "produk");
    assertAppend(currentState.productStocks, nextState.productStocks, "productId", 1, "stok");
    const product = nextState.products.find((row) => !currentState.products.some((current) => current.id === row.id));
    const stock = nextState.productStocks.find((row) => !currentState.productStocks.some((current) => current.productId === row.productId));
    const location = currentState.locations.find((row) => row.id === Number(product?.locationId));
    if (!product || !stock || !product.name || !product.unit || product.active === false || location?.type !== "STORAGE") {
      throw stateError("Produk baru tidak valid.");
    }
    if (stock.productId !== product.id || stock.locationId !== product.locationId || Number(stock.quantity) !== 0) {
      throw stateError("Stok awal produk baru harus nol di lokasi penyimpanannya.");
    }
    if (role !== "ADMIN" && Number(product.minStock) !== 0) throw stateError("Staff/Akuntan tidak boleh mengatur minimum stok.");
    return;
  }

  if (operation === "product-update" || operation === "product-deactivate") {
    if (role !== "ADMIN") throw stateError("Hanya Admin yang boleh mengubah master barang.");
    assertSectionUnchanged(currentState, nextState, "locations");
    assertSectionUnchanged(currentState, nextState, "transactions");
    assertSectionUnchanged(currentState, nextState, "transactionItems");
    assertSectionUnchanged(currentState, nextState, "purchaseRecords");
    assertSectionUnchanged(currentState, nextState, "purchaseItems");
    if (currentState.products.length !== nextState.products.length) throw stateError("Jumlah produk tidak valid.");
    const changedProducts = currentState.products.filter((row) => stable(row) !== stable(nextState.products.find((next) => next.id === row.id))).length;
    if (changedProducts !== 1) throw stateError("Hanya satu produk boleh diubah per operasi.");
    const changed = currentState.products.find((row) => stable(row) !== stable(nextState.products.find((next) => next.id === row.id)));
    const updated = nextState.products.find((row) => row.id === changed?.id);
    const updatedLocation = currentState.locations.find((row) => row.id === Number(updated?.locationId));
    if (!updated || updatedLocation?.type !== "STORAGE") throw stateError("Lokasi produk harus berupa penyimpanan.");
    if (operation === "product-deactivate") {
      if (!changed || !updated || changed.active === false || updated.active !== false) throw stateError("Operasi nonaktifkan produk tidak valid.");
      assertSectionUnchanged(currentState, nextState, "productStocks");
    } else {
      if (currentState.productStocks.length !== nextState.productStocks.length) throw stateError("Jumlah stok tidak valid.");
      const currentStock = currentState.productStocks.find((row) => row.productId === changed?.id);
      const nextStock = nextState.productStocks.find((row) => row.productId === changed?.id);
      assertRowsUnchanged(
        currentState.productStocks.filter((row) => row.productId !== changed?.id),
        nextState.productStocks.filter((row) => row.productId !== changed?.id),
        "productId",
        "stok lain",
      );
      if (!currentStock || !nextStock || nextStock.locationId !== updated?.locationId || Number(nextStock.quantity) !== Number(currentStock.quantity)) {
        throw stateError("Perubahan lokasi stok tidak valid.");
      }
    }
    return;
  }

  if (operation === "import") {
    if (role !== "ADMIN") throw stateError("Hanya Admin yang boleh mengimpor barang.");
    assertSectionUnchanged(currentState, nextState, "locations");
    assertSectionUnchanged(currentState, nextState, "transactions");
    assertSectionUnchanged(currentState, nextState, "transactionItems");
    assertSectionUnchanged(currentState, nextState, "purchaseRecords");
    assertSectionUnchanged(currentState, nextState, "purchaseItems");
    assertAppendAtLeast(currentState.products, nextState.products, "id", "produk");
    assertAppendAtLeast(currentState.productStocks, nextState.productStocks, "productId", "stok");
    const importedProducts = nextState.products.filter((row) => !currentState.products.some((current) => current.id === row.id));
    if (importedProducts.some((product) => currentState.locations.find((location) => location.id === Number(product.locationId))?.type !== "STORAGE")) {
      throw stateError("Semua produk import harus berada di lokasi penyimpanan.");
    }
    return;
  }

  if (operation === "inbound" || operation === "outbound") {
    assertSectionUnchanged(currentState, nextState, "locations");
    assertSectionUnchanged(currentState, nextState, "products");
    assertSectionUnchanged(currentState, nextState, "purchaseRecords");
    assertSectionUnchanged(currentState, nextState, "purchaseItems");
    assertAppend(currentState.transactions, nextState.transactions, "id", 1, "transaksi");
    assertAppendAtLeast(currentState.transactionItems, nextState.transactionItems, "id", "item transaksi");
    const transaction = nextState.transactions.find((row) => !currentState.transactions.some((current) => current.id === row.id));
    if (!transaction || transaction.type !== operation.toUpperCase() || Number(transaction.userId) !== Number(user.id)) throw stateError("Transaksi tidak valid.");
    const currentItemIds = new Set(currentState.transactionItems.map((row) => String(row.id)));
    const addedItems = nextState.transactionItems.filter((row) => !currentItemIds.has(String(row.id)));
    if (addedItems.some((row) => row.transactionId !== transaction.id)) throw stateError("Item transaksi tambahan tidak valid.");
    const items = addedItems;
    if (!items.length || items.some((item) => Number(item.quantity) <= 0)) throw stateError("Item transaksi tidak valid.");
    // Inbound stock always goes to each product's configured storage location.
    // The user does not choose a source location during inbound entry.
    const itemLocationIds = new Set(items.map((item) => {
      const product = currentState.products.find((row) => row.id === Number(item.productId));
      return Number(product?.locationId);
    }));
    const sourceLocationId = transaction.sourceLocationId == null ? null : Number(transaction.sourceLocationId);
    const destination = currentState.locations.find((row) => row.id === Number(transaction.destLocationId));
    if (sourceLocationId !== (itemLocationIds.size === 1 ? [...itemLocationIds][0] : null)) {
      throw stateError("Ringkasan lokasi asal transaksi tidak valid.");
    }
    if (operation === "outbound" ? destination?.type !== "DESTINATION" : transaction.destLocationId != null) {
      throw stateError("Tujuan transaksi tidak valid.");
    }
    assertStockChanges(currentState, nextState, operation, items);
    return;
  }

  if (operation === "purchase") {
    if (!["ADMIN", "AKUNTAN"].includes(role)) throw stateError("Hanya Admin/Akuntan yang boleh mencatat belanja.");
    assertSectionUnchanged(currentState, nextState, "locations");
    assertSectionUnchanged(currentState, nextState, "products");
    assertSectionUnchanged(currentState, nextState, "productStocks");
    assertSectionUnchanged(currentState, nextState, "transactions");
    assertSectionUnchanged(currentState, nextState, "transactionItems");
    assertAppend(currentState.purchaseRecords, nextState.purchaseRecords, "id", 1, "catatan belanja");
    assertAppendAtLeast(currentState.purchaseItems, nextState.purchaseItems, "id", "item belanja");
    const record = nextState.purchaseRecords.find((row) => !currentState.purchaseRecords.some((current) => current.id === row.id));
    const currentItemIds = new Set(currentState.purchaseItems.map((row) => String(row.id)));
    const addedItems = nextState.purchaseItems.filter((row) => !currentItemIds.has(String(row.id)));
    if (addedItems.some((row) => row.purchaseId !== record?.id)) throw stateError("Item belanja tambahan tidak valid.");
    const items = addedItems;
    if (!record || Number(record.userId) !== Number(user.id) || !items.length) throw stateError("Catatan belanja tidak valid.");
    return;
  }

  throw stateError("Operasi state tidak dikenal.", "STATE_OPERATION_REQUIRED");
}

async function replaceInventory(inputState) {
  if (PROTECT_DATA) throw Error("Penggantian data produksi dinonaktifkan.");
  // Full replacement is reserved for initial seeding and explicit admin resets.
  const state = normalizeState(inputState);
  const transaction = await db.transaction("write");
  try {
    const revision=await transaction.execute("SELECT value FROM app_meta WHERE key='state_revision'");
    const nextRevision=Number(revision.rows[0].value)+1;
    const statements = [
      { sql: "DELETE FROM transaction_items", args: [] },
      { sql: "DELETE FROM purchase_items", args: [] },
      { sql: "DELETE FROM purchase_records", args: [] },
      { sql: "DELETE FROM transactions", args: [] },
      { sql: "DELETE FROM product_stocks", args: [] },
      { sql: "DELETE FROM products", args: [] },
      { sql: "DELETE FROM locations", args: [] },
    ];
    for (const location of state.locations) {
      statements.push({
        sql: "INSERT INTO locations (id, name, type) VALUES (?, ?, ?)",
        args: [location.id, location.name, location.type],
      });
    }
    for (const product of state.products) {
      statements.push({
        sql: "INSERT INTO products (id, name, unit, min_stock, location_id, active) VALUES (?, ?, ?, ?, ?, ?)",
        args: [product.id, product.name, product.unit, product.minStock, product.locationId, product.active === false ? 0 : 1],
      });
    }
    for (const stock of state.productStocks) {
      statements.push({
        sql: "INSERT INTO product_stocks (product_id, location_id, quantity) VALUES (?, ?, ?)",
        args: [stock.productId, stock.locationId, stock.quantity],
      });
    }
    for (const record of state.transactions) {
      statements.push({
        sql: "INSERT INTO transactions (id, type, user_id, source_location_id, dest_location_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        args: [record.id, record.type, record.userId, record.sourceLocationId, record.destLocationId, record.createdAt],
      });
    }
    for (const item of state.transactionItems) {
      statements.push({
        sql: "INSERT INTO transaction_items (id, transaction_id, product_id, location_id, quantity) VALUES (?, ?, ?, ?, ?)",
        args: [item.id, item.transactionId, item.productId, item.locationId, item.quantity],
      });
    }
    for (const record of state.purchaseRecords) {
      statements.push({
        sql: "INSERT INTO purchase_records (id, outlet_location_id, user_id, date, note, type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        args: [record.id, record.outletLocationId, record.userId, record.date, record.note || "", record.type || "PURCHASE", record.createdAt],
      });
    }
    for (const item of state.purchaseItems) {
      const quantity = Number(item.quantity || 0);
      const unitPrice = Number(item.unitPrice || 0);
      statements.push({
        sql: "INSERT INTO purchase_items (id, purchase_id, product_id, free_name, quantity, unit, unit_price, subtotal) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        args: [item.id, item.purchaseId, item.productId || null, item.freeName || null, quantity, item.unit, unitPrice, quantity * unitPrice],
      });
    }
    statements.push({
      sql: "UPDATE app_meta SET value = ? WHERE key = 'state_revision'",
      args: [nextRevision],
    });
    // Turso/libSQL can reject very large batches. Keep one transaction, but
    // send statements in bounded chunks so the write remains atomic.
    const batchSize = 100;
    for (let index = 0; index < statements.length; index += batchSize) {
      await transaction.batch(statements.slice(index, index + batchSize));
    }
    await transaction.commit();
    return nextRevision;
  } catch (error) {
    await transaction.rollback().catch(() => {});
    throw error;
  } finally {
    transaction.close();
  }
}


function productChanges(current, input, user) {
  const {operation, product} = input;
  const importing = operation === "import";
  const creating = importing || operation === "product-create";
  if (operation !== "product-create" && user.role !== "ADMIN") throw stateError("Hanya Admin.");
  const rows = importing ? input.rows : [product];
  if (!Array.isArray(rows) || !rows.length) throw stateError("Data kosong.");
  const statements = [];
  const inactive = new Set(current.products.filter(p=>!p.active).map(p=>p.name.trim().toLowerCase()));
  const names = new Set(current.products.filter(p=>p.active && (creating || p.id !== product?.id)).map(p=>p.name.trim().toLowerCase()));
  let last = current.products.reduce((id,p)=>Math.max(id,p.id),0);
  for (const row of rows) {
    const id = creating ? ++last : row?.id;
    const old = !creating && current.products.find(p=>p.id === id);
    if (!creating && !old?.active) throw stateError("Barang tidak aktif.");
    if (operation === "product-deactivate") return [{sql:"UPDATE products SET active=0 WHERE id=?",args:[id]}];
    const {name,unit,minStock,locationId,quantity=0} = row || {};
    if (typeof name !== "string" || !name.trim() || typeof unit !== "string" || !unit.trim() ||
        !Number.isSafeInteger(minStock) || minStock < 0 || (user.role !== "ADMIN" && minStock !== 0) ||
        !Number.isSafeInteger(quantity) || quantity < 0 || (!importing && quantity !== 0) ||
        !current.locations.some(l=>l.type==="STORAGE" && l.id===locationId)) throw stateError("Data barang tidak valid.");
    const key = name.trim().toLowerCase();
    if (inactive.has(key)) throw stateError("Nama sudah dipakai barang nonaktif. Hubungi Admin.");
    if (names.has(key)) throw stateError("Nama barang sudah ada.");
    names.add(key);
    const args = [name.trim(),unit.trim(),minStock,locationId,id];
    if (creating) {
      statements.push({sql:"INSERT INTO products(name,unit,min_stock,location_id,id,active) VALUES (?,?,?,?,?,1)",args},
        {sql:"INSERT INTO product_stocks(product_id,location_id,quantity) VALUES (?,?,?)",args:[id,locationId,quantity]});
    } else {
      statements.push({sql:"UPDATE products SET name=?,unit=?,min_stock=?,location_id=? WHERE id=?",args},
        {sql:"UPDATE product_stocks SET location_id=? WHERE product_id=?",args:[locationId,id]});
    }
  }
  return statements;
}

function purchaseChanges(current, {record,items}, user) {
  if (!["ADMIN","AKUNTAN"].includes(user.role) || !record || !Array.isArray(items) || !items.length ||
      !["PURCHASE","ADJUSTMENT"].includes(record.type) || typeof record.id !== "string" || !record.id.trim() ||
      current.purchaseRecords.some(r=>r.id===record.id) || !current.locations.some(l=>l.type==="DESTINATION" && l.id===record.outletLocationId) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(record.date) || !Number.isFinite(Date.parse(record.date)) ||
      new Date(record.date).toISOString().slice(0,10)!==record.date || typeof (record.note??"")!=="string") throw stateError("Belanja tidak valid.");
  const statements = [{sql:"INSERT INTO purchase_records(id,outlet_location_id,user_id,date,note,type,created_at) VALUES (?,?,?,?,?,?,?)",
    args:[record.id,record.outletLocationId,user.id,record.date,record.note||"",record.type,new Date().toISOString()]}];
  for (const {productId,freeName,quantity,unit,unitPrice} of items) {
    if (!Number.isFinite(quantity) || !quantity || !Number.isFinite(unitPrice) || !Number.isFinite(quantity*unitPrice) ||
        (record.type==="PURCHASE" && (quantity<0 || unitPrice<0)) || typeof unit!=="string" || !unit.trim() ||
        (productId==null ? typeof freeName!=="string" || !freeName.trim() : !current.products.some(p=>p.active && p.id===productId))) throw stateError("Item belanja tidak valid.");
    statements.push({sql:"INSERT INTO purchase_items(purchase_id,product_id,free_name,quantity,unit,unit_price,subtotal) VALUES (?,?,?,?,?,?,?)",
      args:[record.id,productId??null,productId==null?freeName.trim():null,quantity,unit,unitPrice,quantity*unitPrice]});
  }
  return statements;
}

async function writeOperation(input, user, version) {
  const transaction = await db.transaction("write");
  try {

    const actor = await transaction.execute({sql:"SELECT role FROM users WHERE id=? AND active=1 AND session_version=?",args:[user.id,version]});
    if (actor.rows[0]?.role !== user.role) throw stateError("Sesi dicabut.","SESSION_REVOKED");
    const {requestId,operation,revision,userId} = input;
    if (userId !== user.id || typeof requestId !== "string" || !/^[a-zA-Z0-9-]{16,80}$/.test(requestId) || !Number.isInteger(revision)) throw stateError("Periksa akun dan muat ulang halaman.");
    const current = await inventory.context(transaction,input);
    const digest = crypto.createHash("sha256").update(JSON.stringify(input)).digest("hex");
    const receipt = await transaction.execute({sql:"SELECT digest FROM receipts WHERE actor=? AND token=?",args:[user.id,requestId]});
    if (receipt.rows.length) {
      if (receipt.rows[0].digest !== digest) throw stateError("ID permintaan sudah digunakan.");
      await transaction.rollback();
      return {revision:current.revision};
    }
    assertStateRevision(revision, current.revision);
    const statements = operation === "transactions" ? stockChangesFor(current,input,user)
      : operation === "purchase" ? purchaseChanges(current,input,user) : productChanges(current,input,user);
    statements.push({sql:"INSERT INTO receipts VALUES (?,?,?)",args:[user.id,requestId,digest]},
      {sql:"UPDATE app_meta SET value=? WHERE key='state_revision'",args:[current.revision+1]});
    for (let i=0;i<statements.length;i+=100) await transaction.batch(statements.slice(i,i+100));
    await transaction.commit();
    return {revision:current.revision+1};
  } catch (error) { await transaction.rollback().catch(()=>{}); throw error; }
  finally { transaction.close(); }
}

function stockChangesFor(current,input,user) {
    const type = String(input?.transaction?.type || "");
    const operation = type.toLowerCase();
    if (!["inbound", "outbound"].includes(operation)) throw stateError("Jenis transaksi tidak valid.");
    const record = input.transaction;
    const items = Array.isArray(input.items) ? input.items : [];
    if (typeof record.id !== "string" || !record.id.trim() || record.type !== operation.toUpperCase() || !items.length) throw stateError("Transaksi tidak valid.");
    if (current.transactions.some((row) => String(row.id) === String(record.id))) throw stateError("Transaksi sudah tersimpan.");
    const locations = new Set();
    const stockChanges = new Map();
    for (const item of items) {
      const product = current.products.find((row) => row.id === Number(item.productId));
      const locationId = operation === "inbound" ? Number(product?.locationId) : Number(item.locationId);
      const location = current.locations.find((row) => row.id === locationId);
      const quantity = item.quantity;
      if (!Number.isSafeInteger(quantity) || quantity <= 0 || !product?.active || item.locationId !== product.locationId || location?.type !== "STORAGE" || (operation === "outbound" && Number(product.locationId) !== locationId)) throw stateError("Item transaksi tidak valid.");
      locations.add(locationId);
      const key = `${product.id}:${locationId}`;
      const currentStock = current.productStocks.find((row) => row.productId === product.id && row.locationId === locationId);
      if (!currentStock) throw stateError("Baris stok produk tidak ditemukan.");
      const existingChange = stockChanges.get(key);
      const nextQuantity = Number(existingChange?.quantity ?? currentStock?.quantity ?? 0) + (operation === "inbound" ? quantity : -quantity);
      if (!Number.isSafeInteger(nextQuantity) || nextQuantity < 0) throw stateError("Stok lokasi tidak cukup.");
      stockChanges.set(key, { productId: product.id, locationId, quantity: nextQuantity });
    }
    if (operation === "inbound" && record.destLocationId != null) throw stateError("Tujuan inbound harus kosong.");
    if (operation === "outbound" && current.locations.find((row) => row.id === Number(record.destLocationId))?.type !== "DESTINATION") throw stateError("Tujuan transaksi tidak valid.");
    const source = record.sourceLocationId == null ? null : Number(record.sourceLocationId);
    if (source !== null && !Number.isInteger(source)) throw stateError("Lokasi asal transaksi tidak valid.");
    const destinationId = record.destLocationId == null ? null : Number(record.destLocationId);
    if (destinationId !== null && !Number.isInteger(destinationId)) throw stateError("Tujuan transaksi tidak valid.");
    if (source !== (locations.size === 1 ? [...locations][0] : null)) throw stateError("Lokasi asal transaksi tidak valid.");
    const statements = [
      { sql: "INSERT INTO transactions (id, type, user_id, source_location_id, dest_location_id, created_at) VALUES (?, ?, ?, ?, ?, ?)", args: [record.id, type, user.id, source, destinationId, new Date().toISOString()] },
      ...items.map(item => ({ sql: "INSERT INTO transaction_items (transaction_id, product_id, location_id, quantity) VALUES (?, ?, ?, ?)", args: [record.id, item.productId, operation === "inbound" ? current.products.find((row) => row.id === Number(item.productId)).locationId : item.locationId, item.quantity] })),
      ...[...stockChanges.values()].map((stock) => ({ sql: "UPDATE product_stocks SET quantity = ? WHERE product_id = ? AND location_id = ?", args: [stock.quantity, stock.productId, stock.locationId] })),
    ];
    return statements;
}

function setSecurityHeaders(response) {
  response.setHeader("Content-Security-Policy","script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(payload));
}

function readRequestBody(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    let rejected = false;
    request.on("data", (chunk) => {
      if (rejected) return;
      body += chunk;
      if (body.length > 4_000_000) {
        rejected = true;
        reject(new Error("Request body too large"));
      }
    });
    request.on("end", () => {
      if (!rejected) resolve(body);
    });
    request.on("error", reject);
  });
}

function readRequestBuffer(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size > 5_000_000) {
        request.destroy();
        reject(new Error("File Excel terlalu besar"));
      }
    });
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

function sendExcel(response, filename, buffer) {
  response.writeHead(200, {
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Content-Length": buffer.length,
  });
  response.end(buffer);
}

function sendExcelHead(response, filename, buffer) {
  response.writeHead(200, {
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Content-Length": buffer.length,
  });
  response.end();
}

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

async function handleApi(request, response, pathname) {
  if (pathname === "/api/import-template" && (request.method === "GET" || request.method === "HEAD")) {
    const template = await createImportTemplate();
    if (request.method === "HEAD") sendExcelHead(response, "template-master-barang.xlsx", template);
    else sendExcel(response, "template-master-barang.xlsx", template);
    return;
  }

  if (pathname === "/api/login" && request.method === "POST") {
    const body = JSON.parse(await readRequestBody(request));
    const username = String(body.username || "").trim();
    const password = String(body.password || "");
    const rate = loginRateLimit(request, username);
    if (!rate.allowed) {
      response.setHeader("Retry-After", rate.retryAfter);
      sendJson(response, 429, { error: "Terlalu banyak percobaan login. Coba lagi nanti." });
      return;
    }
    const result = await db.execute({
      sql: "SELECT id, name, username, password, role, session_version FROM users WHERE username = ? AND active = 1",
      args: [username],
    });
    const row = result.rows[0];
    if (!row || !verifyPassword(password, row.password)) {
      recordLoginFailure(rate.key);
      sendJson(response, 401, { error: "Username atau password tidak sesuai." });
      return;
    }
    loginAttempts.delete(rate.key);
    await logEvent(db, row.id, row.id, "login", { username: row.username });
    const token = createSessionToken(Number(row.id), Date.now(), row.session_version);
    const session = readSessionToken(token);
    setSessionCookie(response, token);
    sendJson(response, 200, {
      user: { id: Number(row.id), name: row.name, username: row.username, role: row.role },
      loggedInAt: session.loggedInAt,
    });
    return;
  }

  if (pathname === "/api/logout" && request.method === "POST") {
    clearSessionCookie(response);
    sendJson(response, 200, { ok: true });
    return;
  }

  const authentication = await authenticatedUser(request);
  if (!authentication) {
    clearSessionCookie(response);
    sendJson(response, 401, { error: "Sesi login tidak valid atau sudah berakhir." });
    return;
  }

  if (pathname === "/api/users" || pathname.startsWith("/api/users/")) {
    response.setHeader("Cache-Control", "no-store");
    try {
      const result = await handleUsers(db, authentication, request, pathname, readRequestBody, hashPassword);
      if (result.signedOut) clearSessionCookie(response);
      sendJson(response, 200, result);
    } catch (error) {
      if (!error.status) console.error("User management failed", error.code);
      sendJson(response, error.status || 500, { error: error.status ? error.message : "Gagal memproses pengguna." });
    }
    return;
  }

  if (pathname === "/api/session" && request.method === "GET") {
    sendJson(response, 200, { user: authentication.user, loggedInAt: authentication.session.loggedInAt });
    return;
  }

  if (pathname === "/api/import-preview" && request.method === "POST") {
    if (authentication.user.role !== "ADMIN") {
      sendJson(response, 403, { error: "Hanya Admin yang dapat mengimpor data." });
      return;
    }
    const buffer = await readRequestBuffer(request);
    const rows = await previewExcelImport(buffer);
    if (!rows) return sendJson(response,400,{error:"File Excel tidak valid."});
    sendJson(response, 200, {rows});
    return;
  }

  if (request.method === "GET") {
    const {user,session}=authentication;
    const viewer={userId:user.id,loggedInAt:session.loggedInAt};
    if (pathname==="/api/stocks" || pathname==="/api/state") return sendJson(response,200,{...await inventory.stocks(db,user),viewer});
    if (pathname==="/api/dashboard" || pathname==="/api/history") {
      const params=new URL(request.url,"http://localhost").searchParams;
      const data=await inventory.history(db,params,pathname==="/api/dashboard");
      return data ? sendJson(response,200,{...data,viewer}) : sendJson(response,400,{error:"Halaman tidak valid."});
    }
    if (pathname==="/api/purchases") {
      if (user.role==="STAFF") return sendJson(response,403,{error:"Akses ditolak."});
      return sendJson(response,200,{...await inventory.purchases(db,user),viewer});
    }
  }


  if (pathname === "/api/state" && request.method === "PUT") {
    return sendJson(response,403,{error:"Muat ulang halaman untuk memakai versi terbaru."});
  }
  const routes = new Map([
    ["/api/products",["product-create","product-update","product-deactivate"]],
    ["/api/import",["import"]], ["/api/purchases",["purchase"]], ["/api/transactions",["transactions"]]
  ]);
  const patch = request.method==="PATCH" && pathname.match(/^\/api\/products\/(\d+)$/);
  if (patch || (request.method === "POST" && routes.has(pathname))) {
    const user = authentication.user;
    try {
      const input = JSON.parse(await readRequestBody(request));
      if (patch) {
        input.operation="product-update";
        input.product={...input.product,id:Number(patch[1])};
      } else if (!routes.get(pathname).includes(input?.operation)) throw stateError("Operasi tidak valid.");
      const result = await writeOperation(input,user,authentication.session.version);
      sendJson(response,200,result);
    } catch (error) {
      if (error.code==="SESSION_REVOKED") sendJson(response,401,{error:error.message});
      else if (error.code==="STATE_CONFLICT") sendJson(response,409,{error:error.message,state:await inventory.stocks(db,user)});
      else if (error.code==="STATE_FORBIDDEN" || error instanceof SyntaxError) sendJson(response,403,{error:error.message});
      else { console.error(error); sendJson(response,500,{error:"Penyimpanan belum terkonfirmasi."}); }
    }
    return;
  }

  if (pathname === "/api/reset" && request.method === "POST") {
    if (PROTECT_DATA) return sendJson(response,403,{error:"Reset produksi dinonaktifkan."});
    if (authentication.user.role !== "ADMIN") {
      sendJson(response, 403, { error: "Hanya Admin yang dapat mereset data." });
      return;
    }
    const revision = await replaceInventory(seedState);
    sendJson(response, 200, { ok: true, revision });
    return;
  }

  sendJson(response, 404, { error: "API route not found" });
}

async function handleTemplateDownload(request, response) {
  const template = await createImportTemplate();
  if (request.method === "HEAD") sendExcelHead(response, "template-master-barang.xlsx", template);
  else sendExcel(response, "template-master-barang.xlsx", template);
}

function serveStatic(response, pathname) {
  const publicFile = publicFiles.get(pathname);
  if (!publicFile) {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Not found");
    return;
  }
  const filePath = path.join(ROOT, publicFile);

  fs.readFile(filePath, (error, content) => {
    if (error) {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Not found");
      return;
    }

    const ext = path.extname(filePath);
    response.writeHead(200, { "Content-Type": mimeTypes[ext] || "application/octet-stream" });
    response.end(content);
  });
}

let dbReady;
const readyDb = () => (dbReady ||= initDb());

const server = http.createServer(async (request, response) => {
  try {
    await readyDb();
    setSecurityHeaders(response);
    const url = new URL(request.url, `http://${request.headers.host}`);
    if (url.pathname === "/health" && (request.method === "GET" || request.method === "HEAD")) {
      try {
        await db.execute("SELECT 1");
        if (request.method === "HEAD") response.writeHead(200).end();
        else sendJson(response, 200, { ok: true });
      } catch {
        if (request.method === "HEAD") response.writeHead(503).end();
        else sendJson(response, 503, { ok: false });
      }
      return;
    }
    if (url.pathname === "/template-master-barang.xlsx" && (request.method === "GET" || request.method === "HEAD")) {
      await handleTemplateDownload(request, response);
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      response.setHeader("Cache-Control","no-store");
      await handleApi(request, response, url.pathname);
      return;
    }
    serveStatic(response, url.pathname);
  } catch (error) {
    sendJson(response, 500, { error: error.message });
  }
});

async function main() {
  const dbReady = readyDb();

  server.listen(PORT, () => {
    dbReady.then(() => {
      const mode = process.env.TURSO_DATABASE_URL ? "Turso/libSQL remote" : LOCAL_DB_URL;
      console.log(`Cek Gudang running at http://localhost:${PORT}`);
      console.log(`Database: ${mode}`);
    }).catch(() => {});
  });

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}; shutting down.`);
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
  await dbReady;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

Object.assign(server, { closeDatabase: () => db.close(), assertStateRevision, createSessionToken, hashPassword, readSessionToken, validateStateOperation, verifyPassword });
module.exports = server;
