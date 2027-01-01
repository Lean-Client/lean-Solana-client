// One browser, all data synthetic. No upstream reads, registration or monitoring.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
const {chromium}=await import(process.env.PLAYWRIGHT_CORE||"playwright-core");
const address="GSCcgumuunx1zS6MyGANdspuq2mMKjouZvo3oP6PQV8R",site="https://leanclient.app";
const browser=await chromium.launch({args:["--disable-dev-shm-usage"]});
try {
  const tab=await browser.newPage({viewport:{width:320,height:800}});
  let errors=0,calls=0;
  tab.on("pageerror",()=>errors++);
  tab.setDefaultTimeout(4000);
  await tab.route("**/*",async route=>{
    const u=new URL(route.request().url());
    if(u.origin!==site)return route.abort();
    if(u.pathname==="/mcp"){
      const {name,arguments:a}=route.request().postDataJSON().params;
      calls++;
      if(name!=="investigate"||a.address!==address){errors++;return route.abort();}
      const report={version:1,read_only:true,cluster:"mainnet-beta",kind:"mint",address,mint:address,as_of:1800000000,
        gaps:["lean_pools"],launches:{matches:[],partial:true},monitor_plan:{token:{mint:address,change_bps:100}},
        proof_targets:{proposals:[]},holders:{slot:900,coverage_bps:200,largest_bps:200,
          accounts:[{address,balance:"2"}],controls:{mint_authority:null},by_owner:[{owner:address,share_bps:200}],decimals:0}};
      return route.fulfill({json:{id:1,jsonrpc:"2.0",result:{structuredContent:report}}});
    }
    const file=u.pathname==="/investigate"?"investigate.html":u.pathname.slice(1);
    if(!["investigate.html","investigate.css","investigate.js","investigationWatch.js","launchActivityGraph.js","site.css"].includes(file))return route.abort();
    return route.fulfill({path:new URL("../web/"+file,import.meta.url).pathname});
  });
  await tab.goto(site+"/investigate");
  await tab.locator("#address").fill("bad");
  await tab.locator("#submit").click();
  await tab.getByText(/complete public Solana/).waitFor();
  assert.equal(calls,0);
  await tab.locator("#address").fill(address);
  await tab.locator("#submit").click();
  await tab.locator("#watch button").first().waitFor();
  assert.equal(tab.url(),site+"/investigate?address="+address);
  assert.match(await tab.innerText("#report"),/Lean pools/);
  const [download]=await Promise.all([tab.waitForEvent("download"),tab.click("#download")]);
  const snapshot=JSON.parse(await readFile(await download.path(),"utf8"));
  assert.equal(snapshot.address,address);
  assert(!JSON.stringify(snapshot).includes("monitor_id"));
  for(const width of [320,390,820,1330]){
    await tab.setViewportSize({width,height:800});
    assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth),width);
  }
  assert.equal(calls,1);assert.equal(errors,0);
  console.log("Report validation, loading, export, watch opt-in and four widths passed");
}finally{await browser.close();}
