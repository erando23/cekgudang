const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const dir = process.argv.includes("--child") ? process.cwd() : fs.mkdtempSync(path.join(require("node:os").tmpdir(),"cek-p0-"));
if(!process.argv.includes("--child")){
  const child=require("node:child_process").spawnSync(process.execPath,[__filename,"--child",...process.argv.slice(2)],{cwd:dir,stdio:"inherit"});
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  process.exit(child.status??1);
}
assert.match(path.basename(process.cwd()),/^cek-p0-/);
process.env.NODE_ENV = "test";
process.env.TURSO_DATABASE_URL = "file:p0.db";
for (const key of ["TURSO_AUTH_TOKEN","ADMIN_PASSWORD","ACCOUNTANT_PASSWORD","STAFF_PASSWORD"]) delete process.env[key];
const server = require("../server");
async function run(){
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const url = "http://127.0.0.1:"+server.address().port;
  if (process.argv.includes("--integration")) {
    const child=require("node:child_process").spawn(process.execPath,[require.resolve("./security.test.js"),"--integration"],{
      stdio:"inherit",env:{...process.env,TEST_BASE_URL:url,TEST_ADMIN_PASSWORD:"erando23",TEST_STAFF_PASSWORD:"lusi1357"}
    });
    assert.equal(await new Promise(resolve=>child.once("exit",resolve)),0);
    return;
  }
  async function api(cookie,route,data,status=200){
    const res = await fetch(url+"/api/"+route,{headers:{cookie,"Content-Type":"application/json"},method:data?"POST":"GET",body:JSON.stringify(data)});
    const body = await res.json();
    assert.equal(res.status,status,route+" "+body.error);
    return route==="login"?res.headers.get("set-cookie").split(";")[0]:body;
  }
  const admin = await api("","login",{username:"erando23",password:"erando23"});
  const staff = await api("","login",{username:"lusi",password:"lusi1357"});
  const finance = await api("","login",{username:"vivi",password:"vivi2468"});
  const state = (cookie=admin)=>api(cookie,"state");
  let {revision}=await state();
  const product={name:"Kopi tes",unit:"kg",locationId:1,minStock:0};
  const cmd={revision,requestId:crypto.randomUUID(),userId:1,operation:"product-create",product};
  await api(admin,"products",cmd);
  await api(admin,"products",cmd);
  assert.equal((await state()).revision,++revision);
  await api(finance,"products",{...cmd,userId:2},409);
  await api(admin,"products",{...cmd,revision,requestId:crypto.randomUUID()},403);
  function command(operation,fields,userId=1){
    return {operation,revision,userId,requestId:crypto.randomUUID(),...fields};
  }
  const rows=[{...product,name:"Beras tes",quantity:4},{...product,name:"Es tes",locationId:2,quantity:6}];
  await api(staff,"import",command("import",{rows},3),403);
  await api(admin,"import",command("import",{rows:[...rows,rows[0]]}),403);
  assert.equal((await state()).products.some(p=>p.name===rows[0].name),false);
  await api(admin,"import",command("import",{rows}));
  revision++;
  const [a,b]=(await state()).products.slice(-2);
  const items=[a,b].map(p=>({productId:p.id,locationId:p.locationId,quantity:3}));
  const stock=async()=> (await state()).productStocks.filter(r=>[a.id,b.id].includes(r.productId)).map(r=>r.quantity);
  const move=(type,lines=items)=>command("transactions",{transaction:{type,id:crypto.randomUUID(),sourceLocationId:null,destLocationId:type==="INBOUND"?null:5},items:lines},2);
  const beforeDenied=await state();
  await api(staff,"products",command("product-create",{product:{...product,name:"Barang Staff"}},3),403);
  assert.deepEqual(await state(),beforeDenied);
  await api(finance,"products",command("product-create",{product:{...product,name:"Barang Akuntan"}},2));
  assert.equal((await state()).revision,++revision);
  const inbound=move("INBOUND");
  await api(finance,"transactions",inbound);
  await api(finance,"transactions",inbound);
  revision++;
  await api(finance,"transactions",{...inbound,items:[]},403);
  assert.deepEqual(await stock(),[7,9]);
  await api(finance,"transactions",move("OUTBOUND",[...items,...items,...items]),403);
  assert.deepEqual(await stock(),[7,9]);
  await api(finance,"transactions",move("OUTBOUND"));
  revision++;
  assert.deepEqual(await stock(),[4,6]);
  assert.deepEqual((await api(admin,"history")).transactionItems.slice(-4).map(i=>i.locationId),[1,2,1,2]);
  const buy=userId=>command("purchase",{record:{id:crypto.randomUUID(),type:"PURCHASE",date:"2026-01-02",outletLocationId:5,userId:3},items:[{productId:a.id,quantity:2,unit:"kg",unitPrice:123,subtotal:1}]},userId);
  await api(staff,"purchases",buy(3),403);
  await api(admin,"purchases",buy(1));
  revision++;
  const purchase=buy(2);
  await api(finance,"purchases",purchase);
  await api(finance,"purchases",purchase);
  revision++;
  assert.equal((await state(staff)).purchaseItems.length,0);
  assert.equal((await api(finance,"purchases")).purchaseRecords.length,1);
  assert.equal((await api(finance,"purchases")).purchaseItems[0].subtotal,246);
  assert.equal((await api(admin,"purchases")).purchaseRecords.length,2);
  const conflict=await api(finance,"transactions",{...inbound,requestId:crypto.randomUUID()},409);
  assert.equal(conflict.revision,revision);
  assert.equal(conflict.state,undefined);
  assert.deepEqual(await stock(),[4,6]);
  await api(admin,"products",command("product-update",{product:{...a,locationId:3}}));
  revision++;
  await api(finance,"transactions",move("INBOUND"),403);
  await api(admin,"products",command("product-deactivate",{product:b}),403);
  await api(admin,"products",command("product-adjust",{product:{id:b.id,quantity:0},reason:"Uji opname"}));
  revision++;
  await api(admin,"products",command("product-deactivate",{product:b}));
  revision++;
  assert.equal((await state()).products.find(p=>p.id===b.id).active,false);
  const reserved=await api(admin,"products",command("product-create",{product:b}),403);
  assert.match(reserved.error,/nonaktif/);
  await api(admin,"products",command("product-activate",{product:{id:b.id}}));
  revision++;
  const race=await Promise.all([admin,finance].map((cookie,i)=>fetch(url+"/api/products",{method:"POST",headers:{cookie},body:JSON.stringify(command("product-create",{product:{...product,name:"Race "+i}},i?2:1))})));
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  assert.equal((await state()).revision,++revision);
  const stocks=await api(admin,"stocks");
  assert.equal(stocks.revision,revision);
  assert.equal(stocks.transactions?.length||0,0);
  const patch=await fetch(url+"/api/products/"+a.id,{method:"PATCH",headers:{cookie:admin},body:JSON.stringify(command("product-update",{product:{...a,locationId:3,unit:"gram"}}))});
  assert.equal(patch.status,403);
  assert.equal((await api(admin,"stocks")).products.find(p=>p.id===a.id).unit,"kg");
  const second=await api(admin,"users",{name:"Beta",username:"beta",role:"AKUNTAN",password:"Beta-password-123"});
  const finance2=await api("","login",{username:"beta",password:"Beta-password-123"});
  const last=(id)=>command("transactions",{transaction:{type:"OUTBOUND",id:crypto.randomUUID(),sourceLocationId:3,destLocationId:5},items:[{productId:a.id,locationId:3,quantity:4}]},id);
  const attempts=await Promise.all([finance,finance2,admin].map((cookie,i)=>fetch(url+"/api/transactions",{method:"POST",headers:{cookie},body:JSON.stringify(last([2,second.user.id,1][i]))})));
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409,409]);
  revision++;
  await api(finance,"transactions",last(2),403);
  await api(finance,"transactions",{...last(2),revision:null},403);
  await api(admin,"transactions",last(2),403);
  assert.deepEqual(await stock(),[0,0]);
  assert.equal((await api(finance,"dashboard")).outboundCount,3);
  assert.deepEqual((await api(staff,"dashboard")).transactions,[]);
  await api(staff,"history",undefined,403);
  await api(staff,"history?productId=1",undefined,403);
  await api(staff,"purchases",undefined,403);
  assert.equal((await api(finance,"purchases")).purchaseRecords.length,1);
  const picker=await api(staff,"stocks");
  assert.equal(picker.prices[a.id],undefined);
  assert.ok(picker.products.every(p=>p.active && !("minStock" in p)));
  assert.equal((await api(finance,"stocks")).prices[a.id].item.unitPrice,123);
  const receive=(productId,locationId)=>command("transactions",{
    transaction:{type:"INBOUND",id:crypto.randomUUID(),sourceLocationId:locationId,destLocationId:null},
    items:[{productId,locationId,quantity:1}]},2);
  const independent=receive(b.id,2),same=receive(a.id,3),stale=receive(b.id,2);
  await api(finance,"transactions",receive(a.id,3));
  await api(finance,"transactions",same,409);
  await api(finance,"transactions",independent);
  await api(finance,"transactions",independent);
  await api(finance,"transactions",stale,409);
  revision+=2;
  assert.deepEqual(await stock(),[1,1]);
  const devices=[[finance,2,a.id,3],[finance2,second.user.id,b.id,2],[admin,1,1,1]];
  const requests=devices.map(([,userId,id,loc])=>({...receive(id,loc),userId}));
  const overlap=receive(a.id,3);
  const simultaneous=await Promise.all(devices.map(([cookie],i)=>api(cookie,"transactions",requests[i])));
  assert.deepEqual(simultaneous.map(x=>x.revision).sort((x,y)=>x-y),[revision+1,revision+2,revision+3]);
  revision+=3;
  await api(finance,"transactions",overlap,409);
  await api(finance,"transactions",requests[0]);
  assert.deepEqual(await stock(),[2,2]);
  const beforeEdit=receive(1,1);
  await api(admin,"products",command("product-update",{product:{...a,locationId:3,minStock:5}}));
  revision++;
  await api(finance,"transactions",receive(b.id,2));
  revision++;
  await api(finance,"transactions",beforeEdit,409);
  const excel=new (require("exceljs").Workbook)();
  const sheet=excel.addWorksheet("Barang");
  sheet.addRows([["Nama Barang","Satuan","Min Stok","Stok","Lokasi"],["Kopi","kg",1,4,"Freezer A"],["KOPI","kg",1,4,"Freezer A"],["X","kg",0,-1,"Freezer A"],["Y","kg",0,1,"Luar"],["Z","",0,1,"Freezer A"]]);
  const preview=async body=>fetch(url+"/api/import-preview",{method:"POST",headers:{cookie:admin},body});
  assert.deepEqual((await (await preview(await excel.xlsx.writeBuffer())).json()).rows.map(r=>r.valid),[true,false,false,false,false]);
  assert.equal((await preview("invalid")).status,400);
  assert.equal((await api(admin,"stocks")).revision,revision);
  const bulk=new (require("exceljs").Workbook)();
  const importSheet=bulk.addWorksheet("Import");
  importSheet.addRow(["Nama Barang","Satuan","Min Stok","Stok","Lokasi"]);
  for (let i=0;i<500;i++) importSheet.addRow(["Bulk "+i,"kg",0,1,"Freezer A"]);
  const validRows=(await (await preview(await bulk.xlsx.writeBuffer())).json()).rows;
  assert.equal(validRows.filter(r=>r.valid).length,500);
  const bulkStart=performance.now();
  const bulkCommand=command("import",{rows:validRows});
  await api(admin,"import",bulkCommand);
  await api(admin,"import",bulkCommand);
  revision++;
  const afterImport=await api(admin,"stocks");
  assert.equal(afterImport.products.length,stocks.products.length+500);
  assert.equal(afterImport.revision,revision);
  console.log("Excel 500, commit + replay + stocks ms",Math.round(performance.now()-bulkStart));
  await api(finance,"history?page=-1",undefined,400);
  await api(finance,"history?start=invalid",undefined,400);
  const dayStart=new Date();
  dayStart.setHours(0,0,0,0);
  const tomorrow=new Date(dayStart);
  tomorrow.setDate(tomorrow.getDate()+1);
  const bounds=new URLSearchParams({start:dayStart.toISOString(),end:tomorrow.toISOString()});
  const daily=await api(admin,"dashboard?"+bounds);
  const incoming=await api(admin,"history?kind=INBOUND&"+bounds);
  assert.ok(daily.todayInbound>0);
  assert.equal(incoming.transactions.length,Math.min(9,daily.todayInbound));
  assert.ok(incoming.transactions.every(t=>t.type==="INBOUND"));
  const fixture=require("@libsql/client").createClient({url:"file:p0.db"});
  try {
    for(const size of (process.argv.includes("--load")?[100000]:[1000,25000])){
      const previous=(await api(admin,"dashboard"));
      const start=previous.inboundCount+previous.outboundCount;
      await fixture.batch([
        {sql:"WITH RECURSIVE seq(n) AS (SELECT ? UNION ALL SELECT n+1 FROM seq WHERE n<?) INSERT INTO transactions SELECT printf('test-%06d',n),'INBOUND',3,1,NULL,? FROM seq",args:[start+1,size,new Date().toISOString()]},
        {sql:"INSERT INTO transaction_items(transaction_id,product_id,location_id,quantity) SELECT id,1,1,1 FROM transactions WHERE id LIKE 'test-%' AND id>printf('test-%06d',?)",args:[start]},
        {sql:"UPDATE app_meta SET value=? WHERE key='state_revision'",args:[++revision]},
        {sql:"UPDATE product_stocks SET quantity=quantity+? WHERE product_id=1 AND location_id=1",args:[size-start]}
      ],"write");
      for(const route of ["dashboard","history?page=2","history?productId=1&period=month&page=2","stocks"]){
        const times=[];
        let data;
        for(let i=0;i<5;i++){
          const t=performance.now();
          data=await api(admin,route);
          times.push(performance.now()-t);
        }
        if(route==="dashboard"){
          assert.equal(data.inboundCount+data.outboundCount,size);
          assert.equal(data.transactions.length,5);
        } else if(route.startsWith("history")){
          assert.equal(data.transactions.length,9);
          assert.equal(data.transactionItems.length,9);
          assert.equal(data.page,2);
          assert.ok(data.pageCount>100);
          if(route==="history?page=2") assert.equal(data.pageCount,Math.ceil(size/9));
          assert.ok(Buffer.byteLength(JSON.stringify(data))<10000);
        } else assert.equal(data.revision,revision);
        console.log(size,route,"median ms",times.sort((a,b)=>a-b)[2].toFixed(1),"bytes",Buffer.byteLength(JSON.stringify(data)));
      }
      const dayTimes=[];
      for(let i=0;i<6;i++){
        const start=performance.now();
        const summary=await api(admin,"dashboard?"+bounds);
        dayTimes.push(Math.round(performance.now()-start));
        assert.ok(summary.todayInbound>=size-100);
      }
      console.log("Dashboard with date bounds ms",dayTimes);
      for(const [id,begin,until] of [
        [1,bounds.get("start"),bounds.get("end")],
        [b.id,bounds.get("start"),bounds.get("end")],
        [1,"2000-01-01T00:00:00.000Z","2001-01-01T00:00:00.000Z"],
        [1,"2090-01-01T00:00:00.000Z","2091-01-01T00:00:00.000Z"]
      ]){
        const path="history?"+new URLSearchParams({productId:id,start:begin,end:until});
        const t=performance.now();
        const cold=await api(admin,path);
        const elapsed=performance.now()-t;
        const expected=(await fixture.execute({sql:"SELECT count(*) n FROM transaction_items i JOIN transactions t ON t.id=i.transaction_id WHERE i.product_id=? AND t.created_at>=? AND t.created_at<?",args:[id,begin,until]})).rows[0].n;
        assert.equal(cold.pageCount,Math.max(1,Math.ceil(expected/9)));
        assert.equal(cold.transactionItems.length,Math.min(9,expected));
        const warm=await api(finance,path);
        assert.equal(warm.pageCount,cold.pageCount);
        assert.deepEqual(warm.transactionItems,cold.transactionItems);
        if(expected>100) console.log("Filtered history cold ms",elapsed.toFixed(1));
      }
      const firstPage=await api(finance,"history?page=1");
      const rareStart=performance.now();
      const rare=await api(finance,"history?productId="+b.id);
      assert.ok(rare.transactionItems.length && rare.transactionItems.every(line=>line.productId===b.id));
      console.log("Rare product ms",Math.round(performance.now()-rareStart));
      const page2=await api(finance,"history?page=2");
      assert.equal(new Set([...firstPage.transactions,...page2.transactions].map(t=>t.id)).size,18);
      const beyond=await api(finance,"history?page="+(firstPage.pageCount+1));
      assert.equal(beyond.page,firstPage.pageCount);
      const lastPage=await api(finance,"history?page="+firstPage.pageCount);
      assert.deepEqual(beyond.transactions,lastPage.transactions);
      assert.equal(lastPage.transactions.length,size%9||9);
      const realNow=Date.now;
      try {
        const month=new URLSearchParams("productId=1&period=month");
        const history=()=>require("../inventory").history(fixture,month);
        assert.ok((await history()).pageCount>1);
        Date.now=()=>realNow()+31*86400000;
        assert.equal((await history()).pageCount,1);
        assert.equal((await history()).transactions.length,0);
      } finally {Date.now=realNow}
      const writeStart=performance.now();
      const movement=command("transactions",{transaction:{id:crypto.randomUUID(),type:"INBOUND",sourceLocationId:1,destLocationId:null},items:[{productId:1,locationId:1,quantity:2}]},2);
      assert.deepEqual(await api(finance,"transactions",movement),{revision:++revision});
      console.log(size,"stock write ms",(performance.now()-writeStart).toFixed(1));
    }
    if(process.argv.includes("--load")){
      await fixture.batch([
        "WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<10000) INSERT INTO purchase_records(id,outlet_location_id,user_id,date,note,type,created_at) SELECT printf('load-%05d',n),5,1,'2026-04-05','Contoh','PURCHASE','2026-04-05T04:00:00.000Z' FROM seq",
        "INSERT INTO purchase_items(purchase_id,product_id,quantity,unit,unit_price,subtotal) SELECT id,1,2,'tray',4000,8000 FROM purchase_records WHERE id LIKE 'load-%'"
      ],"write");
      const timings=[[],[]];
      for(let i=0;i<7;i++){
        const pair=[];
        for(const k of (i%2?[1,0]:[0,1])){
          const start=performance.now();
          pair[k]=await api(admin,k?"stocks?prices=skip":"stocks");
          timings[k].push(performance.now()-start);
        }
        assert.deepEqual(pair[1],{...pair[0],prices:{}});
      }
      console.log("Stocks full / cached prices median ms",timings.map(t=>t.sort((a,b)=>a-b)[3].toFixed(1)));
      const query="purchases?mode=dashboard&date=2026-04-05&month=2026-04&period=month&page=";
      const t=performance.now();
      const report=await api(admin,query+1);
      console.log("10000 bills ms",Math.round(performance.now()-t),"bytes",Buffer.byteLength(JSON.stringify(report)));
      const legacy=await api(admin,"purchases");
      assert.equal(legacy.purchaseRecords.length,100);
      assert.ok(legacy.purchaseItems.every(item=>legacy.purchaseRecords.some(r=>r.id===item.purchaseId)));
      const startPrices=performance.now();
      await api(admin,"prices");
      console.log("Prices ms",Math.round(performance.now()-startPrices));
      assert.equal(report.billing.total,10000);
      assert.equal(report.analytics.day[0].total,80000000);
      assert.equal(report.analytics.month[0].records,10000);
      assert.equal(report.analytics.top[0].total,80000000);
      assert.equal(report.purchaseRecords.length,9);
      assert.ok(JSON.stringify(report).length<10000);
      assert.equal((await api(admin,query+999999)).purchaseRecords.length,1);
      assert.equal((await api(finance,query+1)).billing.total,0);
      assert.equal((await api(admin,query+"1&q=load-00001")).billing.total,1);
      for (const label of ["users","locations"]) {
        const name=(await fixture.execute("SELECT name FROM "+label+" WHERE id="+(label==="users"?1:5))).rows[0].name;
        const filter=query+"1&listOnly=1&q="+encodeURIComponent(name);
        assert.equal((await api(admin,filter)).billing.total,10000);
        assert.equal((await api(finance,filter)).billing.total,0);
      }
      for (const [term,total] of [["Contoh",10000],["absen",0]]) {
        const times=[];
        for(let i=0;i<5;i++){
          const start=performance.now();
          const result=await api(admin,query+"2&listOnly=1&q="+term);
          times.push(performance.now()-start);
          assert.equal(result.billing.total,total);
          assert.equal(result.billing.page,total?2:1);
          assert.equal(result.purchaseRecords.length,total?9:0);
          assert.equal(result.analytics,undefined);
          if(total) assert.deepEqual(result.purchaseRecords,(await api(admin,query+2+"&listOnly=1")).purchaseRecords);
        }
        console.log("Search",term,"median ms",times.sort((a,b)=>a-b)[2].toFixed(1));
      }
      assert.equal((await api(admin,query+"1&outlet=6")).billing.total,0);
      assert.equal((await api(finance,"purchases?detail=load-00001")).items.length,0);
      assert.equal((await api(admin,"purchases?detail=load-00001")).items.length,1);
      assert.equal((await api(admin,"prices")).prices[1].item.unitPrice,4000);
      const plan=await fixture.execute("EXPLAIN QUERY PLAN SELECT * FROM purchase_records WHERE user_id=1 AND date='2026-04-05' ORDER BY created_at DESC,id DESC LIMIT 9");
      console.log("Query plan",plan.rows.map(r=>r.detail));
    }
  } finally {fixture.close()}
  console.log("API passed",revision);
  if(process.argv.includes("--ui") || process.argv.includes("--live")) {
    await stockTest(url,admin,async()=>{
      const body=move("INBOUND",[{productId:1,locationId:1,quantity:1}]);
      body.transaction.sourceLocationId=1;
      await api(finance,"transactions",body);
      revision++;
    },async()=>{
      await api(finance,"purchases",buy(2));
      revision++;
    },finance);
  }
  if(process.argv.includes("--ui")) await browserTest(url,admin);
  console.log("P0 passed");
}
async function stockTest(local,cookie,otherMovement,otherPurchase,finance) {
  const {chromium}=require("../node_modules/.ui-check/node_modules/playwright-core");
  const browser=await chromium.launch({channel:"chrome"});
  const base=process.argv.includes("--live")?"https://cravora.web.id":local;
  try {
    const page=await browser.newPage({serviceWorkers:"block"});
    page.setDefaultTimeout(10000);
    const errors=[];
    page.on("pageerror",err=>errors.push(err.message));
    let offline=false,holdRevision;
    await page.context().route("**/*",async route=>{
      const req=route.request(),u=new URL(req.url());
      if(u.origin!==base || req.method()!=="GET") return route.abort();
      if(u.pathname.startsWith("/api/")){
        if(offline) return route.abort();
        const res=await fetch(local+u.pathname+u.search,{headers:{cookie},redirect:"error"});
        if(u.pathname==="/api/revision" && holdRevision) await holdRevision();
        return route.fulfill({status:res.status,contentType:"application/json",body:await res.text()});
      }
      if(!["/","/app.js","/policy.js","/forms.js","/user-admin.js","/styles.css"].includes(u.pathname)) return route.abort();
      return route.continue();
    });
    await page.goto(base);
    const input=page.locator("#stock-lookup input");
    await input.fill("Telur");
    const refresh=page.locator("[data-refresh-stock]");
    const list=page.locator(".suggestions");
    assert.ok((await refresh.boundingBox()).y+(await refresh.boundingBox()).height<=(await list.boundingBox()).y);
    const synced=await page.evaluate(()=>state.syncedAt);
    await refresh.click();
    await page.waitForFunction(old=>state.syncedAt!==old,synced);
    assert.equal(await input.inputValue(),"Telur");
    await input.focus();
    await page.locator(".topbar-title").click();
    await list.waitFor({state:"hidden"});
    await refresh.click();
    await page.waitForFunction(()=>!document.querySelector("[data-refresh-stock]").disabled);
    assert.equal(await input.inputValue(),"Telur");
    await input.focus();
    await list.locator("button").first().click();
    await page.locator(".product-dialog").waitFor();
    await page.keyboard.press("Escape");
    await page.locator(".product-dialog").waitFor({state:"detached"});
    assert.equal(await input.inputValue(),"Telur");
    assert.ok(await input.evaluate(el=>el===document.activeElement));
    offline=true;
    await page.evaluate(()=>syncStock());
    await page.locator("[data-network].offline:visible").waitFor();
    offline=false;
    await page.evaluate(()=>syncStock());
    await page.locator("[data-network]:visible:not(.offline)").waitFor();
    await page.evaluate(()=>setRoute("outbound"));
    const form=page.locator("#outbound-add");
    await form.locator("[name=sourceId]").selectOption("1");
    const name=await page.evaluate(()=>productSearchLabel(productById(1)));
    await form.locator("[name=productSearch]").fill(name);
    await form.locator("[name=quantity]").fill("2");
    await form.locator("[type=submit]").click();
    await page.locator(".cart-row").waitFor();
    await form.locator("[name=productSearch]").fill(name);
    const qty=form.locator("[name=quantity]");
    const max=await page.evaluate(()=>stockFor(1,1));
    await qty.fill(String(max-1));
    assert.ok(await form.locator("[type=submit]").isDisabled());
    await otherMovement();
    await page.evaluate(()=>syncStock());
    assert.ok(await form.locator("[type=submit]").isEnabled());
    assert.ok(await qty.evaluate(el=>document.activeElement===el));
    await otherMovement();
    await page.reload();
    await input.waitFor();
    await page.evaluate(()=>setRoute("outbound"));
    assert.equal(await qty.inputValue(),String(max-1));
    assert.equal(await page.locator(".cart-row").count(),1);
    assert.match(await page.locator("[data-draft]").innerText(),/Tinjau/);
    await page.locator('[data-action="submit-outbound"]').click();
    assert.match(await page.locator(".confirm-box").innerText(),/meninjau/);
    await page.locator(".confirm-box [value=cancel]").click();
    await page.evaluate(()=>setRoute("master"));
    for(const [width,height] of [[320,640],[390,844],[740,360],[360,740],[1024,768],[1280,800]]){
      await page.setViewportSize({width,height});
      await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight/2));
      await page.waitForTimeout(350);
      const toolbar=await page.locator(".data-toolbar").boundingBox();
      console.log(width,toolbar); assert.ok(toolbar.y>=-1 && toolbar.y+toolbar.height<height/2);
      if(width===1280) assert.ok(Math.abs((await page.locator("th").first().boundingBox()).y-toolbar.height)<2);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      await page.locator(".back-top").click();
      await page.waitForFunction(()=>window.scrollY===0);
    }
    await page.locator("select[name=location]").selectOption("1");
    await page.locator("#master-search-form input").fill("Telur");
    for(const status of ["safe","low","empty"]){
      await page.locator("select[name=status]").selectOption(status);
      assert.ok(await page.evaluate(key=>masterVisibleProducts().every(p=>p.locationId===1 &&
        p.name.includes("Telur") && (totalStock(p.id)===0?"empty":totalStock(p.id)<=p.minStock?"low":"safe")===key),status));
    }
    await page.evaluate(()=>showHistory(1,"item","1","all",""));
    const old=await page.evaluate(()=>totalStock(1));
    // Hold a previously read revision while another device commits a movement.
    await page.waitForFunction(()=>!syncing);
    let captured,release,timeout;
    const ready=new Promise((resolve,reject)=>{
      captured=resolve;
      timeout=setTimeout(()=>reject(Error("Revision request did not start")),10000);
    });
    const gate=new Promise(resolve=>{release=resolve});
    holdRevision=()=>{holdRevision=null;captured();return gate};
    await page.evaluate(()=>{void syncStock()});
    try {
      await ready;
      await otherMovement();
      await page.evaluate(()=>{window.nextCheck=syncStock()});
    } finally { clearTimeout(timeout);release(); }
    await page.evaluate(()=>window.nextCheck);
    assert.equal(await page.evaluate(()=>totalStock(1)),old+1);
    await page.evaluate(()=>setRoute("purchase"));
    for (const [width,height] of [[320,640],[360,740],[390,844],[740,360],[1024,768],[1280,800]]) {
      await page.setViewportSize({width,height});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    }
    await page.evaluate(()=>{purchaseMode="dashboard";purchaseFilterDate="2026-01-02";return loadBills()});
    const search=page.locator("[name=recordSearch]");
    await search.fill("Beras");
    await page.waitForTimeout(550);
    assert.ok(await search.evaluate(el=>el===document.activeElement && el.selectionStart===5));
    const count=await page.evaluate(()=>state.purchaseRecords.length);
    await otherPurchase();
    await page.evaluate(()=>syncStock());
    assert.equal(await page.evaluate(()=>state.purchaseRecords.length),count+1);
    assert.equal(await search.inputValue(),"Beras");
    cookie=finance;
    await page.reload();
    await input.waitFor();
    await page.evaluate(()=>setRoute("purchase"));
    const owned=await page.evaluate(()=>state.purchaseRecords.length);
    await otherPurchase();
    await page.evaluate(()=>syncStock());
    assert.ok(await page.evaluate(n=>state.purchaseRecords.length===n+1 && state.purchaseRecords.every(r=>r.userId===2),owned));
    assert.deepEqual(errors,[]);
    console.log("Stock UI passed",base);
  } finally {await browser.close()}
}
async function browserTest(url,cookie){
  const {chromium}=require("../node_modules/.ui-check/node_modules/playwright-core");
  const browser=await chromium.launch({channel:"chrome"});
  try {
    for(const width of [1280,390]){
      const page=await browser.newPage({viewport:{width,height:844},isMobile:width===390});
      page.setDefaultTimeout(8000);
      const [name,value]=cookie.split("=");
      await page.context().addCookies([{name,value,url}]);
      const errors=[];
      page.on("pageerror",err=>errors.push(err.message));
      await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/,r=>r.abort());
      await page.route("**/api/stocks",route=>route.fulfill({status:503}),{times:1});
      await page.goto(url);
      await page.locator("#retry-load").click();
      await page.waitForFunction(()=>!isHydrating && currentUser());
      assert.equal(await page.locator(".stock-bell").isVisible(),true);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      if(width===390){
        await page.locator('[data-sheet="record"]').click();
        await page.locator('[data-go="purchase"]').waitFor();
        await page.keyboard.press("Escape");
      }
      await page.locator("#stock-lookup input").fill("Telur");
      await page.locator(".suggestions button").first().click();
      await page.locator('.product-dialog .icon-btn:focus').waitFor();
      await page.keyboard.press("Escape");
      await page.locator('.product-dialog').waitFor({state:"detached"});
      await page.locator("#stock-lookup input").fill("Telur");
      await page.locator(".suggestions button").first().click();
      await page.locator('.detail-modal [data-route="outbound"]').click();
      assert.equal(await page.locator('#outbound-add [name=productId]').inputValue(),"1");
      await page.locator('[aria-label="Tambah jumlah"]').click();
      await page.locator('[data-action="toggle-theme"]:visible').click();
      assert.equal(await page.locator('#outbound-add [name=quantity]').inputValue(),"2");
      await page.reload();
      await page.locator(".daily").waitFor();
      await page.locator(".quick-links [data-route=outbound]").click();
      assert.equal(await page.locator('#outbound-add [name=quantity]').inputValue(),"2");
      assert.equal(await page.locator('#outbound-add [name=productId]').inputValue(),"1");
      await page.locator("#outbound-add [type=submit]").click();
      await page.locator('[data-action="clear-outbound"]').click();
      await page.locator('.confirm-box [value=cancel]').click();
      assert.equal(await page.locator('.cart-row').count(),1);
      await page.locator('[data-action="clear-outbound"]').click();
      await page.locator('.confirm-box [value=ok]').click();
      await page.locator('.cart-row').waitFor({state:"detached"});
      await page.locator('[data-route="dashboard"]:visible').click();
      const sync=await page.evaluate(()=>state.syncedAt);
      await page.locator("[data-refresh-stock]").click();
      await page.waitForFunction(old=>state.syncedAt!==old,sync);
      await page.locator('[data-today="INBOUND"]').click();
      await page.locator('[data-range="today"][aria-pressed=true]').waitFor();
      await page.evaluate(()=>showHistory(1,"transaction","","all",""));
      await page.locator('[data-history-page="2"]').click();
      await page.waitForFunction(()=>historyPage===2);
      await page.locator('[data-history-tab="item"]').click();
      await page.locator("#history-search").fill(await page.evaluate(()=>historyLabel(productById(1))));
      await page.waitForFunction(()=>itemHistoryProductId==="1");
      await page.locator('[data-history-page="2"]').click();
      await page.waitForFunction(()=>historyPage===2 && historyTab==="item");
      await page.evaluate(()=>{route="master";masterSearchQuery="hilang";masterLowOnly=true;masterModalOpen=true;render()});
      const form=page.locator("#product-form");
      await form.locator("[name=name]").fill("Belum disimpan");
      page.once("dialog",d=>d.dismiss());
      await page.keyboard.press("Escape");
      assert.equal(await form.locator("[name=name]").inputValue(),"Belum disimpan");
      page.once("dialog",d=>d.accept());
      await page.goBack();
      await form.waitFor({state:"detached"});
      await page.locator('[data-action="open-product-modal"]').click();
      const label='Tes <b data-probe>teks</b> & "'+width;
      await form.locator("[name=name]").fill(label);
      await form.locator("[name=unit]").fill("kg");
      await form.locator("[name=locationId]").selectOption("1");
      await page.route("**/api/products",route=>route.abort(),{times:2});
      await form.evaluate(f=>{f.requestSubmit();f.requestSubmit()});
      await page.waitForFunction(()=>!saving);
      assert.equal(await form.locator("[name=name]").inputValue(),label);
      assert.equal(await page.evaluate(n=>state.products.some(p=>p.name===n),label),false);
      await page.route("**/api/products",async route=>{await route.fetch();await route.abort()},{times:1});
      await form.evaluate(f=>f.requestSubmit());
      await page.getByText(label,{exact:true}).first().waitFor();
      assert.equal(await page.locator("[data-probe]").count(),0);
      await page.reload();
      await page.waitForFunction(()=>!isHydrating);
      assert.equal(await page.evaluate(n=>state.products.filter(p=>p.name===n).length,label),1);
      await page.evaluate(()=>setRoute("master"));
      const search=page.locator("#master-search-form input");
      await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight/2));
      await page.waitForTimeout(400);
      const rect=await search.boundingBox();
      assert.ok(rect.y>=0 && rect.y<150);
      await page.locator("#master-search-form select[name=location]").selectOption("2");
      assert.ok(await page.evaluate(()=>masterVisibleProducts().every(p=>p.locationId===2)));
      await page.locator("#master-search-form select[name=location]").selectOption("");
      await search.fill(label.toUpperCase());
      await search.press("Enter");
      await page.getByText(label,{exact:true}).first().waitFor();
      const before=await page.evaluate(()=>state.inboundCount+state.outboundCount);
      for(const type of ["inbound","outbound"]){
        await page.evaluate(t=>setRoute(t),type);
        const add=page.locator("#"+type+"-add");
        const option=await page.evaluate(n=>productSearchLabel(state.products.find(p=>p.name===n)),label);
        await add.locator("[name=productSearch]").fill(option);
        await add.locator("[name=quantity]").fill("2");
        await add.locator("[type=submit]").click();
        const submit=page.locator('[data-action="submit-'+type+'"]');
        if(type==="inbound") await page.evaluate(()=>{draftFields["purchase-add"]={note:"draf lain"};persistDrafts()});
        await page.route("**/api/transactions",async route=>{await route.fetch();await route.abort()},{times:2});
        await submit.click();
        await page.locator('.confirm-box [value=ok]').click();
        await page.waitForFunction(()=>!saving && pendingWrite && !history.state?.modal && document.querySelector("#recover"));
        assert.equal(await page.evaluate(t=>t==="inbound"?inboundCart.length:outboundCart.length,type),1);
        if(type==="inbound"){
          await page.reload();
          await page.waitForFunction(()=>!isHydrating && !saving && !pendingWrite && !inboundCart.length);
          assert.equal(await page.evaluate(()=>draftFields["purchase-add"].note),"draf lain");
        }else{
          await submit.click();
          await page.locator('.confirm-box [value=ok]').click();
          await page.waitForFunction(()=>route==="history");
        }
      }
      assert.equal(await page.evaluate(()=>state.inboundCount+state.outboundCount),before+2);
      assert.equal(await page.evaluate(n=>totalStock(state.products.find(p=>p.name===n).id),label),0);
      assert.equal(await page.locator("[data-probe]").count(),0);
      await page.evaluate(()=>setRoute("purchase"));
      await page.evaluate(n=>{
        purchaseCart=[{date:todayInputValue(),outletLocationId:5,type:"PURCHASE",note:n,
          productId:null,freeName:n,name:n,quantity:2,unit:n,unitPrice:500,subtotal:1000}];
        render();
      },label);
      await page.locator('#purchase-add [name=note]').fill(label);
      await page.locator('#purchase-add [name=outletLocationId]').selectOption("6");
      await page.locator('#purchase-add [name=date]').fill("2026-02-12");
      await page.route("**/api/purchases",async r=>{await r.fetch();await r.abort()},{times:1});
      await page.locator('[data-action="submit-purchase"]').click();
      await page.locator('.confirm-box [value=ok]').click();
      await page.waitForFunction(()=>!saving && purchaseCart.length===0);
      assert.equal(await page.evaluate(n=>state.purchaseRecords.filter(r=>r.note===n && r.date==="2026-02-12" && r.outletLocationId===6).length,label),1);
      await page.locator("details[data-bill] summary").first().click();
      await page.locator("details[data-bill] .transaction-card-items strong").first().waitFor();
      assert.equal(await page.locator("[data-probe]").count(),0);
      await page.getByText(label,{exact:true}).first().waitFor();
      await page.evaluate(()=>setRoute("master"));
      await page.evaluate(n=>{csvImportPreview={rows:[{name:n,unit:n,locationName:n,valid:false,error:n,quantity:0,minStock:0}]};render()},label);
      assert.equal(await page.locator("[data-probe]").count(),0);
      await page.getByRole("button",{name:"Tutup",exact:true}).click();
      await page.locator('[data-action="open-product-modal"]').click();
      await form.locator("[name=name]").fill("Rahasia "+width);
      await form.locator("[name=unit]").fill("kg");
      await page.context().clearCookies();
      await form.evaluate(f=>f.requestSubmit());
      await page.locator("#login-form").waitFor();
      assert.equal(await page.evaluate(()=>session),null);
      await page.evaluate(()=>login("erando23","erando23"));
      assert.equal(await form.locator("[name=name]").inputValue(),"Rahasia "+width);
      await page.context().clearCookies();
      await form.evaluate(f=>f.requestSubmit());
      await page.locator("#login-form").waitFor();
      await page.evaluate(()=>login("lusi","lusi1357"));
      await page.waitForSelector("#inbound-add");
      const forbidden='[data-route="master"],[data-route="history"],[data-route="purchase"],[data-route="dashboard"],[data-route="users"],.global-search,[data-action="open-product-modal"]';
      assert.equal(await page.locator(forbidden).count(),0);
      for(const target of ["master","history","purchase","users","dashboard"]){
        await page.evaluate(key=>setRoute(key),target);
        assert.equal(await page.evaluate(()=>route),"inbound");
      }
      for(const type of ["inbound","outbound"]){
        await page.locator('[data-route="'+type+'"]:visible').first().click();
        const add=page.locator("#"+type+"-add");
        const beforeStaff=await page.evaluate(()=>stockFor(1,1));
        const option=await page.evaluate(()=>productSearchLabel(productById(1)));
        await add.locator("[name=productSearch]").fill(option);
        await add.locator("[name=quantity]").fill("1");
        await add.locator("[type=submit]").click();
        await page.locator('[data-action="submit-'+type+'"]').click();
        await page.locator('.confirm-box [value=ok]').click();
        await page.waitForFunction(t=>!saving && !pendingWrite && route===t && !inboundCart.length && !outboundCart.length,type);
        assert.equal(await page.evaluate(()=>stockFor(1,1)),beforeStaff+(type==="inbound"?1:-1));
        assert.equal(await page.locator(forbidden).count(),0);
      }
      assert.equal(await form.count(),0);
      assert.equal(await page.evaluate(()=>pendingWrite || masterModalOpen || inboundCart.length || purchaseCart.length),0);
      assert.deepEqual(errors,[]);
      console.log("UI passed",width);
      await page.close();
    }
  } finally {await browser.close()}
}
run().catch(err=>{console.error(err);process.exitCode=1}).finally(()=>{server.close();server.closeDatabase();});
