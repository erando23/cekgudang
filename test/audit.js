const fs=require("fs"),path=require("path"),root=process.cwd(),os=require("os");
const assert=require("node:assert/strict");
if(!process.argv.includes("--child")){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"cekaudit-"));
  try{
    const child=require("child_process").spawnSync(process.execPath,[__filename,"--child"],{cwd:tmp,stdio:"inherit"});
    process.exitCode=child.status??1;
  }finally{fs.rmSync(tmp,{recursive:true,force:true,maxRetries:5})}
  return;
}
assert.match(path.basename(root),/^cekaudit-/);
const project=path.resolve(__dirname,"..");
process.env.NODE_ENV="test";process.env.TURSO_DATABASE_URL="file:audit.db";
for(const key of ["TURSO_AUTH_TOKEN","ADMIN_PASSWORD","ACCOUNTANT_PASSWORD","STAFF_PASSWORD"]) delete process.env[key];
const server=require(project+"/server"),db=require("@libsql/client").createClient({url:"file:audit.db"});
let browser;
(async()=>{
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const url="http://127.0.0.1:"+server.address().port;
const login=async()=> (await fetch(url+"/api/login",{method:"POST",body:JSON.stringify({username:"erando23",password:"erando23"})})).headers.get("set-cookie").split(";")[0];
let cookie=await login();
const api=async(key,data,method)=>{const r=await fetch(url+"/api/"+key,{headers:{cookie,"Content-Type":"application/json"},method:method||(data?"POST":"GET"),body:data?JSON.stringify(data):undefined});assert.ok(r.ok,key+" "+r.status);return r.json()};
browser=await require(project+"/node_modules/.ui-check/node_modules/playwright-core").chromium.launch({channel:"chrome"});
const {devices}=require(project+"/node_modules/.ui-check/node_modules/playwright-core");
const page=await browser.newPage(devices[process.env.CEK_DEVICE]);page.setDefaultTimeout(5000);const errors=[];page.on("pageerror",e=>errors.push(e.message));
await page.route("**/*",r=>r.request().url().startsWith(url+"/")?r.continue():r.abort());
await page.context().addCookies([{url,name:cookie.split("=")[0],value:cookie.split("=")[1]}]);
await page.goto(url);await page.waitForSelector(".daily");
const ev=(...args)=>page.evaluate(...args);
await ev(()=>setRoute("outbound"));
const quantity=page.locator("#outbound-add [name=quantity]");
await page.locator("#outbound-add [name=productSearch]").fill(await ev(()=>productSearchLabel(productById(1))));
const minus=page.getByRole("button",{name:"Kurangi jumlah"});
const plus=page.getByRole("button",{name:"Tambah jumlah"});
for(const width of [320,390,1280]){
  await page.setViewportSize({width,height:800});
  // Measure the settled layout, not four different frames of the panel entrance.
  await ev(async()=>{
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(document.getAnimations()
      .filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime)).map(a=>a.finished));
  });
  const [l,n,r,info]=await Promise.all([minus,quantity,plus,page.locator("#outbound-stock")].map(el=>el.boundingBox()));
  assert.ok(l.x<n.x && n.x<r.x && Math.abs(l.y-r.y)<1 && info.y>=r.y+r.height);
  assert.ok(await minus.isDisabled());
  await plus.click();
  assert.equal(await quantity.inputValue(),"2");
  await minus.click();
  assert.equal(await quantity.inputValue(),"1");
}
await quantity.fill("24");
assert.ok(await plus.isDisabled());
await quantity.fill("1");
await ev(()=>setRoute("dashboard"));

const p=(await api("stocks")).products[0];
const person=(await api("stocks")).users.find(u=>u.id===3);
await api("users/3",{...person,name:"Nama Baru"},"PATCH");
await ev(()=>syncStock());
assert.equal(await ev(()=>state.users.find(u=>u.id===3).name),"Nama Baru");
const other=await login(),original=cookie;
async function change(product){
  cookie=other;
  await api("products/1",{revision:(await api("revision")).revision,requestId:crypto.randomUUID(),userId:1,product},"PATCH");
  cookie=original;
}
await ev(()=>setRoute("master"));
const edit=page.locator("[data-edit-product='1']"),form=page.locator("#product-form");
const submit=async()=>{await form.evaluate(f=>f.requestSubmit());await page.waitForFunction(()=>!saving)};
await edit.click();
await form.locator("[name=minStock]").fill("13");
await change({...p,name:"Telur Baru"});
await submit();
assert.equal(await form.locator("[name=name]").inputValue(),"Telur Baru");
assert.equal(await form.locator(".merge-choice").count(),0);
await submit();
const merged=(await api("stocks")).products[0];
assert.equal(merged.name,"Telur Baru");
assert.equal(merged.minStock,13);
await edit.click();
await form.locator("[name=name]").fill("Telur Lokal");
await change({...merged,name:"Telur Lain"});
await submit();
assert.equal(await form.locator(".merge-choice select:invalid").count(),1);
assert.ok(await form.evaluate(el=>el.closest("dialog").querySelector(".dialog-notice")!==null));
await form.locator(".merge-choice select").selectOption("Telur Lain");
await submit();
assert.equal((await api("stocks")).products[0].name,"Telur Lain");
console.log("Concurrent edit merge and explicit conflict resolution passed");
await ev(()=>setRoute("inbound"));
assert.deepEqual(await ev(async()=>{
  const orig=Storage.prototype.setItem;
  try{
    Storage.prototype.setItem=()=>{throw Error("quota")};
    const ok=await saveState("transactions",{transaction:{type:"INBOUND",id:"local",sourceLocationId:1},items:[{productId:1,quantity:1,locationId:1}]});
    return [ok,!!pendingWrite,document.querySelector("#inbound-add").inert,Boolean(canSync())];
  }finally{Storage.prototype.setItem=orig}
}),[false,false,false,true]);
const cmd=async(operation,fields)=>({userId:1,operation,revision:(await api("revision")).revision,requestId:crypto.randomUUID(),...fields});
await api("transactions",await cmd("transactions",{transaction:{id:crypto.randomUUID(),type:"INBOUND",sourceLocationId:1},items:[{productId:1,quantity:1,locationId:1}]}));
await ev(()=>syncStock());
assert.equal(await ev(()=>state.dashboard.todayInbound),1);
await ev(()=>setRoute("outbound"));
await page.locator("#outbound-add [name=productSearch]").fill(await ev(()=>productSearchLabel(productById(1))));
await page.locator("#outbound-add [type=submit]").click();
assert.match(await page.locator(".cart-row").innerText(),/1 tray/);
await api("products/1",await cmd("product-update",{base:{...merged,name:"Telur Lain",stock:25},product:{...merged,unit:"pcs",name:"Telur Lain"},factor:30,reason:"1 tray berisi 30 pcs"}),"PATCH");
const line=(await api("history?productId=1")).transactionItems[0];
assert.deepEqual([line.productName,line.historicalUnit],["Telur Lain","tray"]);
await db.execute({sql:"UPDATE line_snapshots SET unit=NULL WHERE line_id=?",args:[line.id]});
const legacy=(await api("history?productId=1")).transactionItems[0];
assert.equal(legacy.priorUnit,"tray");
assert.equal(await ev(item=>historicalProduct(item).unit,legacy),"tray (sebelum konversi)");
await db.execute({sql:"UPDATE line_snapshots SET unit='tray' WHERE line_id=?",args:[line.id]});
await ev(()=>showHistory(1,"item","1","today",""));
assert.equal(await ev(()=>totalStock(1)),750);
assert.equal(await ev(()=>historicalProduct({productId:1}).unit),"pcs (master saat ini)");
await ev(()=>setRoute("outbound"));
assert.match(await page.locator(".cart-row").innerText(),/1 tray/);
assert.match(await ev(()=>cartIssue(route)),/Satuan barang berubah/);
await page.locator("[data-remove-cart=outbound]").click();
await ev(()=>setRoute("master"));
page.on("dialog",d=>d.accept());
async function enterStock(task,values){
  await edit.click();
  await page.locator("[data-task="+task+"]").click();
  for(const [key,value] of Object.entries(values)) await page.locator("#"+task+" [name="+key+"]").fill(value);
}
async function finishStock(selector){
  await page.locator(selector).press("Enter");
  await page.waitForFunction(()=>!saving && !masterModalOpen);
}
await enterStock("conversion",{unit:"tray",factor:"0.032",minStock:"1",reason:"Hitung ulang"});
await finishStock("#conversion [name=reason]");
await api("purchases",await cmd("purchase",{record:{id:"audit-note",date:"2026-01-02",type:"PURCHASE",outletLocationId:5},items:[{productId:1,unit:"tray",quantity:2,unitPrice:100}]}));
await ev(()=>syncStock());
await enterStock("conversion",{unit:"pcs",factor:"30",minStock:"30",reason:"Isi tray"});
const base={...(await api("stocks")).products[0],stock:24};
for(const [source,factor] of [[{...base,stock:72},30],[{...base,unit:"pack"},30],[base,0],[base,-3],[base,0.1]]){
  const body=await cmd("product-update",{base:source,product:{...base,unit:"pcs"},factor,reason:"invalid"});
  const rejected=await fetch(url+"/api/products/1",{headers:{cookie},method:"PATCH",body:JSON.stringify(body)});
  assert.equal(rejected.status,403);
}
cookie=other;
await api("products/1",await cmd("product-update",{base,product:{...base,unit:"pack"},factor:3,reason:"Isi pack"}),"PATCH");
cookie=original;
await page.locator("#conversion [name=reason]").press("Enter");
await page.waitForFunction(()=>!saving && document.querySelector("#conversion [data-source]")?.textContent.includes("72 pack"));
assert.equal(await page.locator("#conversion [name=factor]").inputValue(),"");
for(const [key,value] of Object.entries({unit:"pcs",factor:"10",minStock:"30",reason:"Isi pack"}))
  await page.locator("#conversion [name="+key+"]").fill(value);
assert.match(await page.locator("#conversion [data-result]").innerText(),/720 pcs/);
await finishStock("#conversion [name=reason]");
assert.equal(await ev(()=>totalStock(1)),720);
await page.setViewportSize({width:360,height:740});
await enterStock("opname",{physical:"20"});
await page.locator("#opname [name=physical]").press("Enter");
assert.equal(await ev(()=>totalStock(1)),720);
assert.equal(await page.locator("#opname :invalid").count(),1);
await page.locator("#opname [name=adjustReason]").fill("Hitung fisik");
assert.equal(await form.isVisible(),false);
assert.match(await page.locator("#opname [data-result]").innerText(),/-700/);
await finishStock("#opname [name=adjustReason]");
assert.equal(await ev(()=>totalStock(1)),20);
const opname=(await api("history?productId=1")).transactions.at(-1);
assert.deepEqual([opname.reason,opname.userId],["Hitung fisik",1]);
await edit.click();
await form.locator("[name=name]").fill("Telur Retail");
await page.route("**/api/products/1",async r=>{await r.fetch();await r.abort()},{times:2});
await submit();
await page.locator("dialog #recover").click();
await page.waitForFunction(()=>!saving && !pendingWrite && !masterModalOpen);
assert.equal(await ev(()=>route),"master");
assert.equal(await form.count(),0);
assert.equal(await ev(()=>document.activeElement.dataset.editProduct),"1");
assert.equal((await api("purchases")).purchaseItems[0].productName,"Telur Lain");
const savedLine=(await api("purchases?detail=audit-note")).items[0];
assert.deepEqual([savedLine.name,savedLine.productId,savedLine.unit,savedLine.unitPrice],["Telur Lain",1,"tray",100]);
const report="purchases?page=1&mode=dashboard&date=2026-01-02&month=2026-01&q=";
assert.equal((await api(report+"Telur%20Lain")).billing.total,1);
assert.equal((await api(report+"Telur%20Retail")).billing.total,0);
await ev(()=>showHistory(1,"item","1","all",""));
const search=page.locator("#history-search");
await search.fill("absen123");
assert.equal(await page.locator(".stock-focus-card").isVisible(),false);
assert.ok(await ev(()=>Boolean(canSync())));
await change({...base,unit:"pcs",name:"Telur Retail",minStock:31});
await ev(()=>syncStock());
assert.equal(await ev(()=>productById(1).minStock),31);
assert.equal(await search.inputValue(),"absen123");
assert.equal(await page.locator(".stock-focus-card").isVisible(),false);
await search.press("Escape");
assert.ok(await page.locator(".stock-focus-card").isVisible());
await search.fill("Telur");
await search.press("ArrowDown");
await search.press("Enter");
await page.waitForSelector(".stock-focus-card");
await ev(()=>{purchaseMode="dashboard";purchaseFilterDate="2026-01-02";return setRoute("purchase")});
assert.equal(await ev(()=>state.analytics.top[0].name),"Telur Lain");
const previous=await ev(()=>state.syncedAt);
await page.context().setOffline(true);
await ev(()=>{purchaseFilterDate="2026-01-03";return loadBills()});
await ev(()=>syncStock());
assert.equal(await ev(()=>state.syncedAt),previous);
assert.equal(await page.locator(".purchase-dashboard").isVisible(),false);
await page.context().setOffline(false);
await ev(()=>syncStock());
await page.waitForFunction(()=>!state.billStatus);
assert.equal(await ev(()=>state.billing.total),0);
assert.ok(await page.locator(".purchase-dashboard").isVisible());
await page.route("**/api/history?*",r=>r.abort(),{times:1});
await ev(async()=>{
  const field=document.querySelector("[name=recordSearch]");
  field.value="pending";
  field.dispatchEvent(new Event("input"));
  await setRoute("history");
});
assert.equal(await ev(()=>state.billStatus),"failed");
await ev(()=>syncStock());
assert.ok(await page.locator(".purchase-record-list").isVisible());
assert.equal(await ev(()=>state.loadedBills),await ev(()=>purchasePath()));
const filtered=page.waitForRequest(r=>r.url().includes("q=unmatched"));
await page.locator("[name=recordSearch]").fill("unmatched");
assert.equal(new URL((await filtered).url()).searchParams.get("listOnly"),"1");
await page.waitForFunction(()=>!state.billStatus);
await page.locator("[name=recordSearch]").fill("");
await page.waitForFunction(()=>!state.billStatus);
await page.route("**/api/purchases?*",async r=>{const response=await r.fetch();await new Promise(done=>setTimeout(done,350));await r.fulfill({response})},{times:1});
await ev(async()=>{purchaseFilterDate="2026-01-02";const slow=loadBills();await new Promise(done=>setTimeout(done,70));purchaseFilterDate="2026-01-04";await Promise.all([slow,loadBills()])});
assert.equal(await ev(()=>state.billing.total),0);
await ev(()=>showHistory(1,"item","1","today",""));
console.log("Conversion race, opname Enter, pending recovery, bill snapshot, history and network checks passed");
await page.clock.setFixedTime(new Date("2028-01-01T00:01:00+07:00"));
await ev(()=>syncStock());
assert.deepEqual(await ev(()=>[state.dashboard.todayInbound,state.transactions.length,state.calendarDay]),[0,0,"2028-01-01"]);
console.log("Storage quota, conversion, snapshots and calendar rollover passed");
await db.execute("UPDATE purchase_items SET subtotal=2880000000,unit_price=1440000000 WHERE purchase_id='audit-note'");
await db.execute("UPDATE purchase_records SET note=replace(hex(zeroblob(100)),'0','N') WHERE id='audit-note'");
await ev(()=>{
  locationById(5).name="Outlet".repeat(20);
  productById(1).name="Produk".repeat(20);
});
for(const theme of ["dark","light"]){
  await ev(t=>setTheme(t),theme);
  for(const [width,height] of [[320,640],[360,740],[390,844],[740,360],[768,1024],[981,768],[1024,768],[1150,800],[1280,800]]){
    await page.setViewportSize({width,height});
    for(const route of ["dashboard","master","inbound","outbound","history","purchase","summary"]){
      await ev(async t=>{if(t==="summary"){purchaseFilterDate="2026-01-02";purchaseFilterMonth="2026-01";purchaseMode="dashboard";await loadBills()}else{purchaseMode="input";await setRoute(t)}},route);
      if(route==="summary") {
        const chart=page.locator(".outlet-chart-row").first();
        assert.match(await chart.innerText(),/2\.880\.000\.000/);
        assert.ok(await chart.evaluate(el=>el.scrollWidth<=el.clientWidth));
      }
      const overflow=await ev(()=>document.documentElement.scrollWidth-innerWidth);
      if(overflow) console.log(await ev(()=>Array.from(document.querySelectorAll("main *")).filter(el=>el.getBoundingClientRect().right>innerWidth).slice(0,8).map(el=>[el.tagName,el.className,el.clientWidth])));
      assert.equal(overflow,0,[theme,width,route,overflow].join(" "));
      if(route==="master")assert.ok((await page.locator(".product-link").first().boundingBox()).height>=44);
    }
  }
}
assert.deepEqual(errors,[]);
console.log("Both themes at nine viewport sizes passed");
})().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{
  await browser?.close();server.close();server.closeDatabase();db.close();
});
