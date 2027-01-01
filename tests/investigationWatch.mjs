// In-memory monitor transport only. No live RPC, monitors or transactions.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
const {chromium}=await import(process.env.PLAYWRIGHT_CORE||"playwright-core");
const src=await readFile(new URL("../web/investigationWatch.js",import.meta.url),"utf8");
const browser=await chromium.launch({args:["--disable-dev-shm-usage"]});
try{
  const page=await browser.newPage({viewport:{width:320,height:820},serviceWorkers:"block"});
  const origin="https://local.invalid/";
  let unexpected=false;
  page.on("pageerror",()=>unexpected=true);
  page.on("console",()=>unexpected=true);
  await page.route("**/*",r=>{
    if(r.request().url()===origin)return r.fulfill({contentType:"text/html",body:'<!doctype html><main></main><script type="module" src="/app.js"></script>'});
    if(r.request().url()===origin+"app.js")return r.fulfill({contentType:"text/javascript",
      body:'import {mountWatch} from "./watch.js"; window.mountWatch=mountWatch;'});
    if(r.request().url()===origin+"watch.js")return r.fulfill({contentType:"text/javascript",body:src});
    unexpected=true;return r.abort();
  });
  await page.clock.install();
  await page.goto(origin);
  await page.evaluate(()=>{
    window.visible=true;
    Object.defineProperty(document,"visibilityState",{get:()=>window.visible?"visible":"hidden"});
    window.hide=hidden=>{window.visible=!hidden;document.dispatchEvent(new Event("visibilitychange"));};
    const addr=i=>"1".repeat(31)+i, id="a".repeat(64), at=Math.floor(Date.now()/1000);
    const base={cluster:"mainnet-beta",expires_at:at+86400,checked_at:at,missing_sources:[]};
    window.calls=[];
    window.idOk=true;
    window.mode="normal";
    window.fake=async (name,args)=>{
      window.calls.push(name);
      if(name!=="create_monitor")window.idOk&&=args.monitor_id===id;
      if(window.mode==="throw")throw Error("offline");
      if(name==="create_monitor"){
        if(window.mode==="capacity")return {...base,status:"capacity"};
        window.started=args;
        return {...base,status:"queued",monitor_id:id};
      }
      if(name==="read_alerts"){
        if(window.mode==="expired")return {...base,status:"not_found"};
        const page=args.after===0?[
          {kind:"baseline"},{kind:"supply_changed",previous:"500",current:"750",decimals:2},
          {kind:"concentration_changed",previous_bps:3200,current_bps:2500},
          {kind:"liquidity_changed",previous:{a:"100",b:"200"},reserve_a:"90",reserve_b:"220"}
        ]:args.after===4?[{kind:"new_proof",address:addr(5),title:"<img src=bad>"}]:[];
        return {...base,status:"active",next:args.after+page.length,more:!args.after,history_gap:args.after===4,
          alerts:page.map((e,i)=>({...e,at,id:i+args.after+1}))};
      }
      if(name==="set_monitor_state"&&args.confirm_change)return {...base,status:args.paused?"paused":"active"};
      if(name==="delete_monitor"&&args.confirm_delete)return {...base,status:"deleted"};
      throw Error("Unexpected action");
    };
    window.openWatch=(noPlan=false,other=false)=>{
      window.cleanup?.();
      const plan={token:{mint:addr(2),change_bps:100},programs:[{address:addr(3)}],
        market:{pool:addr(4),mint_a:addr(2),mint_b:addr(5)},draft:{},wallet:addr(7)};
      const report={cluster:"mainnet-beta",address:addr(other?8:6),monitor_plan:noPlan?null:plan};
      window.cleanup=mountWatch(document.querySelector("main"),report,window.fake);
    };
    openWatch();
  });
  const calls=()=>page.evaluate(()=>window.calls);
  const click=name=>page.getByRole("button",{name,exact:true}).click();
  const text=()=>page.locator("section").innerText();
  const fit=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  await fit();
  assert.deepEqual(await calls(),[]);
  await page.locator("select").selectOption("7");
  await click("Start watch");
  assert.ok(await page.evaluate(()=>started.days===7&&started.confirm_start&&
    !("draft"in started.monitor)&&!("wallet"in started.monitor)&&sessionStorage.length===1));
  assert.deepEqual(await calls(),["create_monitor"]);
  await page.clock.fastForward(61000);
  assert.match(await text(),/32% → 25%/);
  assert.match(await text(),/5 → 7.5/);
  assert.match(await text(),/A -10%, B \+10%/);
  await fit();
  await click("Load next page");
  assert.match(await text(),/Older history is missing/);
  assert.match(await text(),/New proof record/);
  await click("Pause");
  assert.match(await text(),/Paused/);
  await click("Resume");
  await page.evaluate(()=>hide(true));
  const previous=await calls();
  await page.clock.fastForward(180000);
  assert.deepEqual(await calls(),previous);
  await page.evaluate(()=>hide(false));
  assert.deepEqual(await calls(),[...previous,"read_alerts"]);
  await page.evaluate(()=>openWatch(false,true));
  assert.match(await text(),/Start watch/);
  await page.evaluate(()=>openWatch(true));
  assert.match(await text(),/32% → 25%/);
  assert.equal((await calls()).at(-1),"read_alerts");
  assert.ok(await page.evaluate(()=>window.idOk&&!document.querySelector("main>div").shadowRoot.innerHTML.includes("a".repeat(64))));
  await click("Delete watch");
  await click("Cancel");
  assert.equal((await calls()).at(-1),"read_alerts");
  await click("Delete watch");
  await click("Confirm delete");
  assert.equal((await calls()).at(-1),"delete_monitor");
  assert.equal(await page.evaluate(()=>sessionStorage.length),0);
  await page.setViewportSize({width:1020,height:800});
  await page.evaluate(()=>{mode="capacity";openWatch();});
  await click("Start watch");
  assert.match(await text(),/capacity is full/);
  await page.evaluate(()=>mode="normal");
  await click("Start watch");
  assert.equal(await page.evaluate(()=>window.started.days),1);
  await page.evaluate(()=>mode="throw");
  await click("Refresh");
  assert.match(await text(),/Couldn’t refresh/);
  await page.evaluate(()=>mode="expired");
  await click("Refresh");
  assert.equal(await page.evaluate(()=>sessionStorage.length),0);
  await fit();
  await page.evaluate(()=>{mode="normal";openWatch();});
  await click("Start watch");
  await page.evaluate(()=>cleanup());
  const stopped=await calls();
  await page.clock.fastForward(200000);
  await page.evaluate(()=>{hide(true);hide(false);});
  assert.deepEqual(await calls(),stopped);
  assert.equal(unexpected,false);
  console.log("Opt-in watch · isolated plans, pagination, timer, visibility, storage, state and deletion passed");
}finally{
  await browser.close();
}
