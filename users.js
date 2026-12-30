// Administrative mutations and their audit entries share one write transaction.
const fields = "id, name, username, role, active, session_version";
const profile = ({ id, name, username, role, active }) => ({ id, name, username, role, active });
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

async function migrateAccounts(db) {
  const tx = await db.transaction("write");
  try {
    await addAccountSchema(tx);
    await tx.commit();
  } finally { tx.close(); }
}

async function addAccountSchema(tx) {
    const columns = (await tx.execute("PRAGMA table_info(users)")).rows.map(row => row.name);
    if (!columns.includes("active")) await tx.execute("ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))");
    if (!columns.includes("session_version")) await tx.execute("ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0");
    await tx.execute(`CREATE TABLE IF NOT EXISTS user_events (
      id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, actor_id INTEGER NOT NULL REFERENCES users(id),
      user_id INTEGER NOT NULL REFERENCES users(id), action TEXT NOT NULL, details TEXT NOT NULL
    )`);
    await tx.execute("CREATE INDEX IF NOT EXISTS user_events_action ON user_events(action,id)");
}

async function logEvent(db, actor, target, action, details = {}) {
  await db.execute({
    sql: "INSERT INTO user_events(created_at,actor_id,user_id,action,details) VALUES(?,?,?,?,?)",
    args: [new Date().toISOString(), actor, target, action, JSON.stringify(details)],
  });
}

async function listEvents(db, params) {
  const before = Number(params.get("before") || Number.MAX_SAFE_INTEGER);
  if (!Number.isSafeInteger(before) || before < 1) fail("Halaman tidak valid.");
  const filter = params.get("type") === "login" ? "=" : "<>";
  const { rows } = await db.execute({
    sql: `SELECT e.id, e.created_at, e.action, e.details, a.username AS actor, u.username AS target
      FROM user_events e JOIN users a ON a.id=e.actor_id JOIN users u ON u.id=e.user_id
      WHERE e.id < ? AND e.action ${filter} 'login' ORDER BY e.id DESC LIMIT 51`,
    args: [before],
  });
  return { events: rows.slice(0,50), more: rows.length > 50 };
}

async function mutate(db, auth, id, action, data, hashPassword) {
  if (!data || typeof data !== "object" || Array.isArray(data)) fail("Data tidak valid.");
  let password;
  if (action === "create" || action === "password") {
    if (typeof data.password !== "string" || data.password.trim().length < 10 || data.password.length > 128)
      fail("Password harus berisi 10–128 karakter.");
    password = hashPassword(data.password);
  }
  const tx = await db.transaction("write");
  try {
    const get = async uid => (await tx.execute({ sql: "SELECT " + fields + " FROM users WHERE id=?", args: [uid] })).rows[0];
    const actor = await get(auth.user.id);
    if (!actor?.active || actor.role !== "ADMIN" || actor.session_version !== auth.session.version)
      fail("Akses Admin diperlukan.", 403);
    const old = id ? await get(id) : null;
    if (action !== "create" && !old) fail("Pengguna tidak ditemukan.", 404);
    let revoke = true;
    if (action === "create" || action === "edit") {
      const name = typeof data.name === "string" ? data.name.trim() : "";
      const username = typeof data.username === "string" ? data.username.trim() : "";
      if (!name || name.length > 80 || /[<>\x00-\x1f]/.test(name)) fail("Nama tidak valid.");
      if (!/^[a-zA-Z0-9._-]{1,64}$/.test(username)) fail("Username hanya boleh berisi huruf, angka, titik, - dan _.");
      if (!["ADMIN","STAFF","AKUNTAN"].includes(data.role)) fail("Role tidak valid.");
      const duplicate = await tx.execute({sql:"SELECT 1 FROM users WHERE username = ? COLLATE NOCASE AND id <> ?",args:[username,id || 0]});
      if (duplicate.rows.length) fail("Username sudah digunakan.", 409);
      if (!old) {
        const result = await tx.execute({sql:"INSERT INTO users(name,username,role,password) VALUES(?,?,?,?)",args:[name,username,data.role,password]});
        id = Number(result.lastInsertRowid);
        revoke = false;
      } else {
        revoke = old.role !== data.role || old.username !== username;
        await tx.execute({sql:"UPDATE users SET name=?,username=?,role=? WHERE id=?",args:[name,username,data.role,id]});
      }
    } else if (action === "password") {
      await tx.execute({sql:"UPDATE users SET password=? WHERE id=?",args:[password,id]});
    } else if (action === "activate" || action === "deactivate") {
      await tx.execute({sql:"UPDATE users SET active=? WHERE id=?",args:[Number(action === "activate"),id]});
    } else if (action !== "revoke") fail("Aksi tidak valid.");
    if (!(await tx.execute("SELECT 1 FROM users WHERE role='ADMIN' AND active=1 LIMIT 1")).rows.length)
      fail("Minimal satu Admin harus tetap aktif.",409);
    if (revoke) await tx.execute({sql:"UPDATE users SET session_version=session_version+1 WHERE id=?",args:[id]});
    const user = profile(await get(id));
    await tx.execute("INSERT INTO sync_versions(domain,version) VALUES ('user',1) ON CONFLICT(domain) DO UPDATE SET version=version+1");
    await logEvent(tx,actor.id,id,action,{actorUsername:actor.username,before:old && profile(old),after:user});
    await tx.commit();
    return { user, signedOut: revoke && actor.id === id };
  } finally { tx.close(); }
}

async function handleUsers(db, auth, request, pathname, readBody, hashPassword) {
  if (auth.user.role !== "ADMIN") fail("Akses Admin diperlukan.",403);
  if (request.method === "GET" && pathname === "/api/users")
    return { users: (await db.execute("SELECT " + fields + " FROM users ORDER BY name COLLATE NOCASE")).rows.map(profile) };
  if (request.method === "GET" && pathname === "/api/users/events")
    return listEvents(db,new URL(request.url,"http://localhost").searchParams);
  const match = pathname.match(/^\/api\/users\/(\d+)(?:\/(activate|deactivate|password|revoke))?$/);
  const create = pathname === "/api/users";
  if ((!create && !match) || request.method !== (create || match?.[2] ? "POST" : "PATCH")) fail("Rute tidak tersedia.",404);
  if (!request.headers["content-type"]?.startsWith("application/json")) fail("Format JSON diperlukan.",415);
  let data;
  try { data = JSON.parse(await readBody(request)); } catch { fail("Permintaan tidak valid."); }
  return mutate(db,auth,create ? null : Number(match[1]),create ? "create" : match[2] || "edit",data,hashPassword);
}

module.exports = { migrateAccounts, addAccountSchema, logEvent, handleUsers };
