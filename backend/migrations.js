module.exports = function migrations({db,inventory,migrateAccounts,PROTECT_DATA,initialAccounts,hashPassword,fs,LEGACY_JSON_FILE,seedState,replaceInventory}) {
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


  return {initDb};
};
