const assert=require("node:assert/strict");
const vm=require("node:vm");
const source=require("node:fs").readFileSync(require.resolve("../frontend/core/api.js"),"utf8");

async function simulate(failure) {
  let elapsed=0,posts=0,reads=0,full=0;
  const bodies=new Set();
  const ctx={crypto:require("node:crypto").webcrypto,AbortSignal,API_BASE:"/api",
    session:{userId:1},state:{revision:1,prices:{a:1}},stateGeneration:0,viewRequest:0,
    isHydrating:false,saving:false,pendingWrite:null,app:{},document:{querySelector:()=>null},
    toast:()=>({remove(){}}),todayInputValue:()=>1,calendarParams:()=>"",migrateState:s=>s,
    async networkFetch(url,opt){
      if(opt.method){
        posts++; bodies.add(opt.body); elapsed+=800;
        if(failure==="post" && posts===1) throw Error();
      }else{
        reads++;
        if(url==="/api/stocks") full++;
        if(url.includes("dashboard")){
          elapsed+=300;
          if(failure==="read" && reads===2) throw Error();
        }
      }
      return {ok:true,status:200,json:async()=>({viewer:{userId:1},revision:
        failure==="concurrent" && !opt.method?3:2,prices:{a:2}})};
    }};
  vm.runInNewContext(source,ctx);
  assert.ok(await ctx.saveState("transactions",{transaction:{type:"INBOUND"},items:[]}));
  assert.equal(bodies.size,1);
  console.log({failure,posts,reads,full,simulatedMs:elapsed});
  assert.equal(posts,failure==="post"?2:1);
  if(failure==="concurrent") assert.equal(ctx.state.prices.a,2);
  if(failure==="normal") assert.equal(full,0);
}
Promise.all(["read","normal","post","concurrent"].map(simulate)).catch(e=>{console.error(e);process.exitCode=1});

