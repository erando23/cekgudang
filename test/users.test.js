const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createClient } = require("@libsql/client");

// Keep both application data and credentials independent of the developer environment.
if (!process.argv.includes("--fixture")) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cek-users-"));
  try {
    const child = require("node:child_process").spawnSync(process.execPath,[__filename,"--fixture"], {
      cwd: dir, stdio: "inherit",
    });
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
  } finally {
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  }
  return;
}
assert.ok(path.basename(process.cwd()).startsWith("cek-users-"));
process.env.NODE_ENV = "test";
process.env.TURSO_DATABASE_URL = "file:fixture.db";
delete process.env.TURSO_AUTH_TOKEN;
process.env.SESSION_SECRET = "test-only-session-key";
const db = createClient({url:"file:fixture.db"});
let server, base;

async function start() {
  delete require.cache[require.resolve("../server")];
  server = require("../server");
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  base = "http://127.0.0.1:" + server.address().port + "/api";
}
async function stop() {
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  server?.closeDatabase();
}
async function api(cookie, route, method = "GET", data, status = 200) {
  const response = await fetch(base + route, {
    method, headers: {cookie, "Content-Type":"application/json"},body:JSON.stringify(data),
  });
  const result = await response.json();
  assert.equal(response.status,status,method + " " + route + " " + JSON.stringify(result.error));
  return { ...result, cookie:response.headers.get("set-cookie")?.split(";")[0] };
}
const login = async (username,password,status) => (await api("","/login","POST",{username,password},status)).cookie;

async function run() {
  await start();
  await db.execute("CREATE TABLE users(id INTEGER PRIMARY KEY,name TEXT NOT NULL,username TEXT NOT NULL UNIQUE,password TEXT NOT NULL,role TEXT CHECK(role IN ('ADMIN','STAFF','AKUNTAN')))");
  const secret = "legacy-password";
  const hash = server.hashPassword(secret);
  for (const [id,username,role] of [[1,"admin","ADMIN"],[2,"staff","STAFF"],[8,"finance","AKUNTAN"]]) {
    await db.execute({sql:"INSERT INTO users VALUES(?,?,?,?,?)",args:[id,username,username,hash,role]});
  }
  const admin = await login("admin",secret);
  const staff = await login("staff",secret);
  const finance = await login("finance",secret);
  await api("","/users","GET",undefined,401);
  for (const cookie of [staff,finance]) {
    await api(cookie,"/users","GET",undefined,403);
    await api(cookie,"/users/events","GET",undefined,403);
    await api(cookie,"/users/1/deactivate","POST",{},403);
  }
  const list = (await api(admin,"/users")).users;
  assert.deepEqual(list.map(u=>u.id),[1,8,2]);
  assert.ok(list.every(u => !("password" in u) && !("session_version" in u)));
  await api(admin,"/users/1/deactivate","POST",{},409);
  await api(admin,"/users/1","PATCH",{name:"admin",username:"admin",role:"STAFF"},409);
  const data = {name:"Ayu",username:"ayu",role:"STAFF",password:"test-password-01"};
  await api(admin,"/users","POST",{...data,password:"short"},400);
  const {user} = await api(admin,"/users","POST",data);
  const url = "/users/" + user.id;
  await api(admin,"/users","POST",{...data,username:"AYU"},409);
  const first = await login("ayu",data.password);
  const second = await login("ayu",data.password);
  await api(admin,url+"/revoke","POST",{});
  for (const cookie of [first,second]) await api(cookie,"/session","GET",undefined,401);
  const third = await login("ayu",data.password);
  await api(admin,url,"PATCH",{name:"Ayu Baru",username:"ayu2",role:"AKUNTAN"});
  await api(third,"/session","GET",undefined,401);
  const fourth = await login("ayu2",data.password);
  const password = "test-password-02";
  await api(admin,url+"/password","POST",{password});
  await api(fourth,"/session","GET",undefined,401);
  await login("ayu2",data.password,401);
  const fifth = await login("ayu2",password);
  await api(admin,url+"/deactivate","POST",{});
  await login("ayu2",password,401);
  await api(admin,url+"/activate","POST",{});
  await api(fifth,"/session","GET",undefined,401);
  const audit = await api(admin,"/users/events");
  assert.deepEqual(audit.events.map(e=>e.action),["activate","deactivate","password","edit","revoke","create"]);
  assert.ok(!JSON.stringify(audit).includes("test-password"));
  assert.ok((await api(admin,"/users/events?type=login")).events.every(e=>e.action==="login"));
  await stop();
  await db.execute("UPDATE users SET role='AKUNTAN' WHERE id=2");
  await start();
  const cookie = await login("ayu2",password);
  const state = await api(cookie,"/state");
  assert.equal(state.users.find(u=>u.id===user.id).name,"Ayu Baru");
  assert.equal(state.users.find(u=>u.id===2).role,"AKUNTAN");
  assert.equal((await api(cookie,"/session")).user.role,"AKUNTAN");
  assert.equal((await db.execute("SELECT password FROM users WHERE id=1")).rows[0].password,hash);
  console.log("Migration, role checks, account lifecycle, audit, revocation and restart passed.");
}
run().finally(async () => {
  await stop();
  db.close();

}).catch(error=>{ console.error(error); process.exitCode=1; });
