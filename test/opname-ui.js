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
const server=require(project+"/server");
let browser;
(async()=>{
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const url="http://127.0.0.1:"+server.address().port;
browser=await require(project+"/node_modules/.ui-check/node_modules/playwright-core").chromium.launch({channel:"chrome"});
const page=await browser.newPage();page.setDefaultTimeout(5000);const errors=[];page.on("pageerror",e=>errors.push(e.message));
await page.route("**/*",r=>r.request().url().startsWith(url+"/")?r.continue():r.abort());
assert.ok((await page.request.post(url+"/api/login",{data:{username:"erando23",password:"erando23"}})).ok());
await page.goto(url);await page.waitForSelector(".daily");
page.on("dialog",d=>d.accept());
await page.evaluate(()=>setRoute("master"));
async function stockHeader(view){
  const header=view.locator(".page-head");
  assert.equal(await view.locator('[data-action="toggle-low"]').count(),0);
  const button=await header.locator("[data-mass-opname]").boundingBox();
  const card=await header.boundingBox();
  assert.ok(button.x+button.width<=card.x+card.width && card.x+card.width-button.x-button.width<32);
  assert.ok(await header.evaluate(el=>el.scrollWidth<=el.clientWidth));
  assert.equal(await view.locator("#master-search-form option[value=low]").evaluate(el=>el.hidden),false);
}
await stockHeader(page);
assert.equal(await page.locator(".global-search").count(),0);
assert.equal(await page.locator("#master-search-form input").count(),1);
await page.selectOption("#master-search-form [name=status]","low");
assert.equal(await page.inputValue("#master-search-form [name=status]"),"low");
await page.selectOption("#master-search-form [name=status]","all");
await page.click("[data-mass-opname]");
await page.click("[data-op=create]");
await page.fill("#opname-create [name=name]","Opname bulanan");
await page.check("[name=locationIds][value='2']");
await page.check("[name=staffIds][value='3']");
await page.click("#opname-create button");
await page.click("[data-list=admin] summary");
await page.check("[data-list=admin] [data-task-index='0']");
await page.getByText("Checklist tersimpan.").waitFor();
const finance=await browser.newPage({viewport:{width:390,height:800}});
finance.setDefaultTimeout(10000);
finance.on("pageerror",e=>errors.push(e.message));
await finance.route("**/*",r=>r.request().url().startsWith(url+"/")?r.continue():r.abort());
assert.ok((await finance.request.post(url+"/api/login",{data:{username:"vivi",password:"vivi2468"}})).ok());
await finance.goto(url);
await finance.waitForSelector(".daily");
await finance.evaluate(()=>setRoute("master"));
await finance.click('.product-link[data-detail-product="4"]');
await finance.waitForSelector(".product-dialog[open]");
const staff=await browser.newPage({viewport:{width:320,height:700}});
staff.setDefaultTimeout(5000);
staff.on("pageerror",e=>errors.push(e.message));
staff.on("dialog",d=>d.accept());
await staff.route("**/*",r=>r.request().url().startsWith(url+"/")?r.continue():r.abort());
const loginStaff=await staff.request.post(url+"/api/login",{data:{username:"lusi",password:"lusi1357"}});
assert.ok(loginStaff.ok());
await staff.goto(url);
await staff.waitForSelector(".daily");
await staff.evaluate(()=>setRoute("master"));
const other=await browser.newPage({viewport:{width:390,height:800}});
other.on("pageerror",e=>errors.push(e.message));
await other.route("**/*",r=>r.request().url().startsWith(url+"/")?r.continue():r.abort());
assert.ok((await page.request.post(url+"/api/users",{data:{name:"Beta",username:"beta",role:"STAFF",password:"Beta-password-123"}})).ok());
assert.ok((await other.request.post(url+"/api/login",{data:{username:"beta",password:"Beta-password-123"}})).ok());
await other.goto(url);
await other.waitForSelector(".daily");
await other.evaluate(()=>showHistory(1,"item","4"));
await other.waitForSelector(".stock-focus-card");
for(const viewer of [staff,finance,other]){
  await viewer.waitForFunction(()=>lockSnapshot && lockStream.readyState===1);
  await viewer.evaluate(()=>clearTimeout(syncTimer));
}
assert.equal(await staff.locator(".product-link").count(),5);
const fallback=await browser.newPage({storageState:await staff.context().storageState()});
await fallback.addInitScript(()=>{window.EventSource=undefined});
await fallback.route("**/*",r=>r.request().url().startsWith(url+"/")?r.continue():r.abort());
await fallback.goto(url);
await fallback.waitForFunction(()=>lockSnapshot && document.querySelector(".daily"));
await fallback.evaluate(()=>clearTimeout(syncTimer));
const started=Date.now();
await page.click("[data-op=start]");
await page.waitForSelector("[name=physical]");
await Promise.all([staff,finance,other].map(viewer=>viewer.waitForSelector("[data-blind-locations]:visible",{timeout:3500})));
assert.equal(await other.locator(".stock-focus-card").count(),0);
for(const viewer of [staff,finance,other]){
  assert.ok(await viewer.evaluate(()=>!state.productStocks.some(r=>r.locationId===2 && r.quantity>0)));
}
console.log("Live lock applied to three accounts in ms",Date.now()-started);
await fallback.waitForSelector("[data-blind-locations]:visible",{timeout:4500});
assert.deepEqual(await fallback.evaluate(()=>activeProducts().map(p=>p.locationId)),[1,1,1]);
await fallback.close();
await finance.waitForSelector(".product-dialog",{state:"detached"});
await finance.waitForSelector("[data-blind-locations]:visible");
assert.equal(await finance.locator(".product-link").count(),3);
assert.equal(await finance.locator('[data-detail-product="4"]').count(),0);
await finance.evaluate(()=>showHistory(1,"item","4"));
assert.equal(await finance.locator(".stock-focus-card").count(),0);
await finance.evaluate(()=>setRoute("master"));
await finance.click("[data-mass-opname]");
await finance.click("[data-session]");
await finance.waitForSelector(".op-checks");
assert.equal(await finance.locator("#mass-opname article").count(),0);
await finance.click("[data-op=close]");
assert.equal(await staff.locator(".product-link").count(),3);
await stockHeader(staff);
await staff.click("[data-mass-opname]");
await staff.click("[data-session]");
await staff.waitForSelector("[name=physical]");
assert.equal(await staff.locator("#mass-opname").evaluate(el=>el.scrollWidth-el.clientWidth),0);
assert.equal(await staff.locator("#mass-opname").getByText(/Sistem|Kurang|Lebih/).count(),0);
await staff.click(".op-checks summary");
assert.equal(await staff.locator("[data-task-index]").count(),9);
const note=page.locator('[data-item="4"] [name=note]');
await note.fill("Rak A");
await note.evaluate(el=>el.setSelectionRange(2,2));
await page.getByText("Draft tersimpan.").waitFor();
await staff.check("[data-task-index='0']");
await staff.getByText("Checklist tersimpan.").waitFor();

await page.waitForSelector('[data-list=staff-3] summary span:text("1/9")',{timeout:10000});
const active=(await (await page.request.get(url+"/api/opname")).json()).sessions[0];
assert.ok((await page.request.post(url+"/api/opname",{data:{
  userId:1,id:active.id,status:active.status,round:active.roundVersion,
  action:"checklist",index:1,revision:0,checked:true
}})).ok());
await page.waitForSelector('[data-list=admin] summary span:text("2/9")',{timeout:10000});
assert.ok(await page.isChecked("[data-list=admin] [data-task-index='1']"));
assert.equal(await note.inputValue(),"Rak A");
assert.ok(await note.evaluate(el=>document.activeElement===el && el.selectionStart===2));
assert.ok(await page.isDisabled("[data-list=staff-3] [data-task-index='0']"));
await page.fill('[data-item="4"] [name=physical]',"0");
await page.getByText("Draft tersimpan.").waitFor();
await staff.fill('[data-item="5"] [name=physical]',"6");
await staff.getByText(/Tekan Perbarui untuk melihat hasil/).waitFor();
await staff.fill('[data-item="4"] [name=physical]',"9");
await staff.getByText(/sudah berubah/).waitFor();
assert.equal(await staff.inputValue('[data-item="4"] [name=physical]'),"9");
await staff.click("[data-op=refresh]");
await staff.getByText("Memuat…").waitFor({state:"hidden"});
assert.equal(await staff.inputValue('[data-item="4"] [name=physical]'),"0");
assert.equal(await staff.inputValue('[data-item="5"] [name=physical]'),"6");
await staff.click("[data-op=submit]");
await staff.getByText("Menunggu pemeriksaan").waitFor();
await page.click("[data-op=refresh]");
await finance.click("[data-mass-opname]");
await finance.click("[data-session]");
await finance.waitForSelector(".op-checks");
assert.equal(await finance.locator("#mass-opname").getByText(/Sistem|Kurang|Lebih|Akurasi|NaN/).count(),0);
await finance.click("[data-op=close]");
await page.check('[data-item="4"] [name=recount]');
await page.click("[data-op=recount]");
await page.waitForSelector("[name=physical]");
assert.equal(await page.locator("[name=physical]").count(),1);
await page.fill("[name=physical]","7");
await page.click("[data-op=submit]");
await page.fill("[name=reason]","Rusak");
await page.click("[data-op=approve]");
await page.getByText("Unduh Excel").waitFor();
await page.click("[data-op=close]");
await page.waitForFunction(()=>stockFor(4,2)===7);

await finance.waitForSelector('.product-link[data-detail-product="4"]');
assert.equal(await finance.evaluate(()=>stockFor(4,2)),7);
assert.deepEqual(errors,[]);
console.log("Opname desktop and mobile passed");
})().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{
  await browser?.close();server.close();server.closeDatabase();
});
