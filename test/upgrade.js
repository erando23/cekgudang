process.env.NODE_ENV="test";
const assert = require("node:assert/strict");
const {createClient} = require("@libsql/client");
const {upgradeExisting} = require("../inventory");
const fs = require("node:fs");
const path = require("node:path");
if (!process.argv.includes("--fixture")) {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(),"cek-upgrade-"));
  try {
    const child=require("node:child_process").spawnSync(process.execPath,[__filename,"--fixture"],{cwd:dir,stdio:"inherit"});
    process.exitCode=child.status??1;
  } finally { fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}); }
  return;
}
assert.match(path.basename(process.cwd()),/^cek-upgrade-/);
let db = createClient({url:"file:test.db"});
async function run(){
  await assert.rejects(upgradeExisting(db));
  await db.batch([
    "CREATE TABLE users(id INTEGER PRIMARY KEY,role TEXT,password TEXT)",
    "INSERT INTO users VALUES(7,'ADMIN','fixture')",
    "CREATE TABLE transactions(id TEXT,created_at TEXT,type TEXT)",
    "INSERT INTO transactions VALUES('old','2020','INBOUND')",
    "CREATE TABLE transaction_items(id INTEGER PRIMARY KEY,transaction_id TEXT,product_id INTEGER,location_id INTEGER)",
    "INSERT INTO transaction_items VALUES(1,'old',5,NULL)",
    "CREATE TABLE purchase_records(id TEXT PRIMARY KEY,user_id INTEGER,date TEXT,created_at TEXT)",
    "CREATE TABLE purchase_items(id INTEGER,product_id INTEGER,purchase_id INTEGER,unit_price REAL)",
    "INSERT INTO purchase_items VALUES(11,5,8,200)",
    "CREATE TABLE app_meta(key TEXT,value INTEGER)",
    "INSERT INTO app_meta VALUES('state_revision',42)",
    ...["products","product_stocks","locations"].map(name=>"CREATE TABLE "+name+"(id INTEGER)")
  ],"write");
  const read=async()=>JSON.stringify((await db.batch(["SELECT id,role,password FROM users","SELECT * FROM transactions","SELECT * FROM transaction_items","SELECT * FROM purchase_items","SELECT * FROM app_meta"],"read")).map(r=>r.rows));
  const before=await read();
  db.close();
  fs.copyFileSync("test.db","copy.db");
  db=createClient({url:"file:copy.db"});
  await upgradeExisting(db);
  await upgradeExisting(db);
  assert.equal(await read(),before);
  assert.equal((await db.execute("SELECT count(*) n FROM line_snapshots")).rows[0].n,0);
  assert.equal((await db.execute("SELECT active FROM users")).rows[0].active,1);
  assert.equal((await db.execute("SELECT count(*) n FROM bill_names")).rows[0].n,0);
  console.log("Existing records preserved");
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  db.close();
});
