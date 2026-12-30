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
const page=await browser.newPage();page.setDefaultTimeout(5000);const errors=[];page.on("pageerror",e=>errors.push(e.message));
await page.route("**/*",r=>r.request().url().startsWith(url+"/")?r.continue():r.abort());
await page.context().addCookies([{url,name:cookie.split("=")[0],value:cookie.split("=")[1]}]);
await page.goto(url);await page.waitForSelector(".daily");
const ev=(...args)=>page.evaluate(...args);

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
await api("products/1",await cmd("product-update",{product:{...merged,unit:"pcs",name:"Telur Retail"},factor:30,reason:"1 tray berisi 30 pcs"}),"PATCH");
const line=(await api("history?productId=1")).transactionItems[0];
assert.deepEqual([line.productName,line.historicalUnit],["Telur Lain","tray"]);
await ev(()=>showHistory(1,"item","1","today",""));
assert.equal(await ev(()=>totalStock(1)),750);
await page.clock.setFixedTime(new Date("2028-01-01T00:01:00+07:00"));
await ev(()=>syncStock());
assert.deepEqual(await ev(()=>[state.dashboard.todayInbound,state.transactions.length,state.calendarDay]),[0,0,"2028-01-01"]);
console.log("Storage quota, conversion, snapshots and calendar rollover passed");
for(const theme of ["dark","light"]){
  await ev(t=>setTheme(t),theme);
  for(const [width,height] of [[320,640],[360,740],[390,844],[740,360],[768,1024],[981,768],[1024,768],[1150,800],[1280,800]]){
    await page.setViewportSize({width,height});
    for(const route of ["dashboard","master","inbound","outbound","history","purchase","summary"]){
      await ev(async t=>{if(t==="summary"){purchaseMode="dashboard";await loadBills()}else{purchaseMode="input";await setRoute(t)}},route);
      const overflow=await ev(()=>document.documentElement.scrollWidth-innerWidth);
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
