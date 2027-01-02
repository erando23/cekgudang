const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {Workbook} = require("exceljs");

if (!process.argv.includes("--child")) {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "cek-opname-"));
  const child = require("node:child_process").spawnSync(process.execPath, [__filename, "--child"], {cwd:dir, stdio:"inherit"});
  fs.rmSync(dir, {recursive:true, force:true, maxRetries:3});
  process.exit(child.status ?? 1);
}
assert.match(path.basename(process.cwd()), /^cek-opname-/);
process.env.NODE_ENV = "test";
process.env.TURSO_DATABASE_URL = "file:opname.db";
for (const key of ["TURSO_AUTH_TOKEN","ADMIN_PASSWORD","ACCOUNTANT_PASSWORD","STAFF_PASSWORD"]) delete process.env[key];
const server = require("../server");

async function run() {
  await new Promise(resolve=>server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port + "/api/";
  async function api(actor, route, data, denied=false) {
    const response = await fetch(base+route, {headers:{cookie:actor?.cookie || "", "Content-Type":"application/json"},
      method:data ? "POST" : "GET", body:JSON.stringify(data)});
    if (denied) {
      assert.ok([400,403,409,422,423].includes(response.status), route+" "+data?.action+" expected rejection, got "+response.status);
      return;
    }
    if (!response.ok) assert.fail(route+" "+data?.action+" "+response.status+" "+await response.text());
    if (route==="login") return response.headers.get("set-cookie").split(";")[0];
    if (route.includes("?excel=")) return response.arrayBuffer();
    return response.json();
  }
  const login = async (userId,username,password)=>({userId,cookie:await api(null,"login",{username,password})});
  const admin = await login(1,"erando23","erando23");
  const staff = await login(3,"lusi","lusi1357");
  const finance = await login(2,"vivi","vivi2468");
  const second = await api(admin,"users",{name:"Beta",username:"beta",role:"STAFF",password:"Beta-password-123"});
  const other = await login(second.user.id,"beta","Beta-password-123");
  const state = ()=>api(admin,"stocks");
  const quantities = async ()=>(await state()).productStocks.map(row=>row.quantity);
  async function write(route, operation, fields, denied=false, actor=admin) {
    const {revision} = await state();
    return api(actor,route,{revision,operation,userId:actor.userId,requestId:crypto.randomUUID(),...fields},denied);
  }
  function move(ids,denied=false,type="INBOUND") {
    const items=ids.map(id=>({productId:id,locationId:id===4 ? 2 : 1,quantity:1}));
    const locations=new Set(items.map(i=>i.locationId));
    const transaction={type,id:crypto.randomUUID(),sourceLocationId:locations.size===1 ? items[0].locationId : null,
      destLocationId:type==="INBOUND" ? null : 5};
    return write("transactions","transactions",{transaction,items},denied,finance);
  }
  const sessions = async (actor=admin)=>(await api(actor,"opname")).sessions;
  const session = async (actor=admin,name="Bulanan")=>(await sessions(actor)).find(s=>s.name===name);
  const action = (actor,{id,version},action,fields={},denied=false)=>
    api(actor,"opname",{userId:actor.userId,id,version,action,...fields},denied);
  const setup = {name:"Bulanan",locationIds:[1],staffIds:[3],note:"Audit"};
  await action(staff,{},"create",setup,true);
  await action(admin,{},"create",setup);
  const draft = await session();
  assert.equal(draft.status,"draft");
  const tick=(actor,s,index,denied=false,revision=0,checked=true)=>action(actor,s,"checklist",
    {index,checked,revision,status:s.status,round:s.roundVersion},denied);
  await tick(admin,draft,0);
  await tick(admin,draft,0,true);
  await tick(admin,draft,6,true);
  await tick(staff,draft,0,true);
  await tick(finance,draft,0,true);
  await move([1]); // Snapshot at start, not when planning.
  const product = {name:"Stok nol",unit:"pcs",minStock:0,locationId:1};
  await write("products","product-create",{product});
  // A separate notification instance only sees commits through the shared SQLite file.
  const replica=require("@libsql/client").createClient({url:process.env.TURSO_DATABASE_URL});
  const events=require("../backend/lock-events")(replica);
  const listener=require("node:http").createServer((req,res)=>events.subscribe(res));
  await new Promise(resolve=>listener.listen(0,"127.0.0.1",resolve));
  try {
    const stream=await fetch("http://127.0.0.1:"+listener.address().port,{signal:AbortSignal.timeout(6000)});
    const reader=stream.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer="";
    async function nextLocks(){
      while(!buffer.includes("data: ") || !buffer.trimEnd().endsWith("}")){
        const chunk=await reader.read();
        assert.ok(!chunk.done);
        buffer+=chunk.value;
      }
      const data=JSON.parse(buffer.split("data: ").at(-1));
      buffer="";
      assert.deepEqual(Object.keys(data).sort(),["ids","revision"]);
      return data.ids;
    }
    assert.deepEqual(await nextLocks(),[]);
    await action(admin,draft,"start");
    assert.deepEqual(await nextLocks(),[1]);
    await reader.cancel();
  } finally {
    listener.closeAllConnections();
    listener.close();
    replica.close();
  }
  const active = await session();
  assert.equal(active.status,"active");
  const sorted = [...active.items].sort((a,b)=>a.id-b.id);
  assert.deepEqual(sorted.map(row=>row.stock),[25,9,13,0]);
  assert.ok(sorted.every(row=>row.physical===null && row.locationId===1));
  assert.equal((await sessions(other)).length,0);
  await tick(other,active,0,true);
  await tick(staff,active,9,true);
  await tick(staff,active,0);
  await tick(staff,active,0,false,1,false);
  assert.equal((await session()).checklists["staff-3"][0].checked,false);
  assert.equal((await session()).checklists.admin[0].checked,true);
  const progress=(actor,s,denied=false)=>api(actor,"opname?progress="+s.id,undefined,denied);
  await progress(other,active,true);
  const own=await progress(staff,active);
  assert.deepEqual(Object.keys(own.checklists),["staff-3"]);
  assert.ok(!("items" in own) && !("version" in own));
  assert.equal((await progress(admin,active)).checklists.admin[0].checked,true);
  async function verifyBlind(){
    for(const actor of [staff,other,finance]){
      for(const path of ["stocks","stocks?prices=skip","state"]){
        const data=await api(actor,path);
        assert.deepEqual(data.blindLocationIds,[1]);
        assert.ok(data.productStocks.every(r=>r.locationId!==1));
        assert.ok(data.productStocks.some(r=>r.locationId===2));
      }
      for(const path of ["history","history?productId=1","dashboard"]){
        if(actor!==finance && path.startsWith("history")){await api(actor,path,undefined,true);continue}
        const data=await api(actor,path);
        assert.ok(data.transactionItems.every(r=>r.locationId!==1));
      }
    }
    assert.equal((await session(finance)).items.length,0);
    assert.equal((await session()).items.find(i=>i.id===1).stock,25);
    assert.ok((await api(admin,"history?productId=1")).transactionItems.length);
    assert.equal((await sessions(other)).length,0);
  }
  await verifyBlind();
  const blind = await session(staff);
  assert.equal(blind.checklists.admin,undefined);
  assert.equal(blind.items.length,4);
  assert.ok(blind.items.every(row=>!("stock" in row)));
  for (const route of ["stocks","state"]) {
    const {productStocks}=await api(staff,route);
    assert.ok(!productStocks.some(row=>row.locationId===1 && row.quantity!=null));
    assert.equal(productStocks.find(row=>row.productId===4).quantity,8);
  }
  const excel = "opname?excel="+encodeURIComponent(active.id);
  await api(staff,excel,undefined,true);

  await move([1],true);
  await move([1],true,"OUTBOUND");
  await move([4,1],true); // Mixed-location carts must roll back completely.
  await write("products","product-adjust",{product:{id:1,quantity:19},reason:"Koreksi"},true);
  await write("import","import",{rows:[{...product,name:"Impor",quantity:2}]},true);
  const products = (await state()).products;
  await write("products","product-update",{product:{...products[0],locationId:2}},true);
  await write("products","product-update",{product:{...products[3],locationId:1}},true);
  await write("products","product-deactivate",{product:products.at(-1)},true);
  await move([4]);
  assert.deepEqual(await quantities(),[25,9,13,9,6,0]);

  await action(admin,{},"create",{...setup,name:"Kedua",locationIds:[1,2]});
  const next = await session(admin,"Kedua");
  await action(admin,next,"start",{},true);
  await move([4]); // Failed lock acquisition must leave the second warehouse free.
  const items = sorted.map(({id},i)=>({id,physical:[21,10,13,0][i],note:"Hitung "+id}));
  await action(other,active,"save",{items},true);
  await action(finance,active,"save",{items},true);
  await action(staff,active,"save",{items:[{id:1,physical:-1,note:""}]},true);
  await action(staff,active,"save",{items:items.slice(0,3)});
  const partial = await session(staff);
  assert.equal(partial.items.find(row=>row.id===1).physical,21);
  await action(staff,active,"save",{items},true); // No stale overwrite.
  await action(staff,partial,"submit",{},true);
  await action(staff,partial,"save",{items:items.slice(3)});
  await action(staff,await session(staff),"submit");
  const review = await session();
  assert.equal(review.status,"review");
  await verifyBlind();
  await move([1],true);
  await tick(admin,review,4);
  await tick(staff,review,7);
  await action(admin,review,"recount",{ids:[1]});
  await tick(staff,review,7,true);
  assert.equal((await session()).checklists.admin[4],undefined);
  assert.equal((await session(staff)).checklists["staff-3"][7],undefined);
  const recount = await session(staff);
  assert.ok(recount.items.every(i=>!("previous" in i)));
  await action(staff,active,"save",{items:[items[0]]},true);
  assert.equal(recount.status,"recount");
  await verifyBlind();
  assert.equal(recount.items.find(row=>row.id===1).physical,null);
  assert.ok(recount.items.every(row=>!("stock" in row)));
  await action(staff,recount,"save",{items:[items[1]]},true);
  await action(staff,recount,"save",{items:[{...items[0],physical:23}]});
  await action(staff,await session(staff),"submit");
  const ready = await session();
  const approval = {reasons:{1:"Rusak",2:"Belum tercatat"}};
  await action(staff,ready,"approve",approval,true);
  await action(finance,ready,"approve",approval,true);
  await action(admin,ready,"approve",{reasons:{1:"Rusak"}},true);
  assert.deepEqual(await quantities(),[25,9,13,10,6,0]);
  await action(admin,ready,"approve",approval);
  await action(admin,ready,"approve",approval,true);
  const done = await session(finance);
  await tick(admin,done,8);
  assert.equal((await session()).version,done.version);
  assert.equal((await session()).checklists.admin[8].checked,true);
  assert.equal(done.status,"done");
  assert.equal(done.items.length,4);
  assert.equal(done.items.find(row=>row.id===1).reason,"Rusak");
  await action(admin,done,"cancel",{},true);
  assert.deepEqual(await quantities(),[23,10,13,10,6,0]);
  assert.equal((await api(staff,"stocks")).productStocks.find(row=>row.productId===1).quantity,23);
  const history = await api(admin,"history");
  const adjustments = history.transactions.filter(t=>t.reason);
  assert.deepEqual(adjustments.map(t=>t.type).sort(),["INBOUND","OUTBOUND"]);
  for (const row of done.items) {
    if (row.physical===row.stock) {
      assert.ok(!row.transactionId);
      continue;
    }
    assert.ok(adjustments.some(tx=>tx.id===row.transactionId && tx.reason.includes(row.reason)));
    const line=history.transactionItems.find(i=>i.transactionId===row.transactionId);
    assert.equal(line.productId,row.id);
    assert.equal(line.quantity,Math.abs(row.physical-row.stock));
  }
  const book = new Workbook();
  await book.xlsx.load(await api(finance,excel));
  const report = JSON.stringify(book.worksheets.map(sheet=>sheet.getSheetValues()));
  for (const row of sorted) assert.ok(report.includes(row.name),row.name);
  assert.ok(report.includes("Rusak"));
  assert.ok(book.worksheets.some(sheet=>sheet.getSheetValues().some(row=>row.includes("Akurasi") && row.includes(0.5))));
  await api(staff,excel,undefined,true);
  await action(admin,next,"start");
  for(const actor of [staff,other,finance]){
    assert.equal((await api(actor,"stocks")).productStocks.length,0);
    assert.equal(await session(actor),undefined);
    await progress(actor,done,true);
  }
  await api(finance,excel,undefined,true);
  assert.ok((await api(admin,excel)).byteLength>0);
  await move([1],true);
  await move([4],true);
  await action(admin,await session(admin,"Kedua"),"cancel");
  for(const actor of [staff,other,finance]){
    assert.equal((await api(actor,"stocks")).productStocks.length,6);
  }
  assert.ok((await api(finance,excel)).byteLength>0);
  await move([1,4]);
  assert.deepEqual(await quantities(),[24,10,13,11,6,0]);
  // Exercise approval across multiple SQL batches and an independent concurrent lock.
  const rows=Array.from({length:500},(_,i)=>({...product,name:"Massal "+i,quantity:2}));
  await write("import","import",{rows});
  for (const locationId of [1,2]) {
    const name="Gudang "+locationId;
    await action(admin,{},"create",{...setup,name,staffIds:[3,other.userId],locationIds:[locationId]});
    const before=(await state()).revision;
    await action(admin,await session(admin,name),"start");
    if(locationId===1) await api(finance,"transactions",{operation:"transactions",userId:2,revision:before,
      requestId:crypto.randomUUID(),transaction:{id:crypto.randomUUID(),type:"INBOUND",sourceLocationId:2},
      items:[{productId:4,locationId:2,quantity:1}]});
  }
  const bulk=await session(staff,"Gudang 1");
  assert.equal(bulk.items.length,504);
  assert.ok(!(await sessions(staff)).some(s=>s.id===done.id));
  await progress(staff,done,true);
  const [a,b,...rest]=bulk.items.map(i=>({id:i.id,physical:1}));
  await Promise.all([tick(staff,bulk,1),tick(other,bulk,1)]);
  const lists=(await session(admin,bulk.name)).checklists;
  assert.equal(Object.keys(lists).length,2);
  assert.equal(Object.keys((await session(other,bulk.name)).checklists).length,1);
  await Promise.all([action(staff,bulk,"save",{items:[a]}),action(other,bulk,"save",{items:[b]})]);
  const shared=await session(other,bulk.name);
  assert.ok(shared.items.slice(0,2).every(i=>i.physical===1));
  await action(other,bulk,"save",{items:[{...a,physical:5},rest[0]]},true);
  await action(other,shared,"save",{items:[{...a,physical:5,baseVersion:bulk.version}]},true);
  assert.equal((await session(staff,bulk.name)).items[2].physical,null);
  await action(staff,bulk,"save",{items:rest});
  const latest=await session(staff,bulk.name);
  const raced=await Promise.all([staff,other].map((actor,i)=>fetch(base+"opname",{
    method:"POST",headers:{cookie:actor.cookie,"Content-Type":"application/json"},
    body:JSON.stringify({action:"save",userId:actor.userId,id:latest.id,version:latest.version,
      items:[{...a,note:"Petugas "+i}]})
  })));
  assert.deepEqual(raced.map(r=>r.status).sort(),[200,409]);
  assert.equal((await session(admin,bulk.name)).items[0].note,"Petugas "+raced.findIndex(r=>r.ok));
  await action(staff,latest,"submit",{},true);
  await action(staff,await session(staff,bulk.name),"submit");
  await action(admin,await session(admin,bulk.name),"approve",{
    reasons:Object.fromEntries(bulk.items.map(i=>[i.id,"Selisih fisik"]))
  });
  assert.ok((await quantities()).slice(-500).every(n=>n===1));
  await move([1]);
  await move([4],true);
  for(const actor of [staff,other,finance]){
    const data=await api(actor,"stocks");
    assert.deepEqual(data.blindLocationIds,[2]);
    assert.ok(data.productStocks.every(r=>r.locationId===1));
    assert.equal(data.productStocks.length,504);
  }
  await action(admin,await session(admin,"Gudang 2"),"cancel");
  await move([4]);
  console.log("Opname passed: blind counts, authorization, locks, review, adjustments, Excel, cancellation");
}
run().catch(error=>{console.error(error); process.exitCode=1;}).finally(()=>{server.close();server.closeDatabase();});
