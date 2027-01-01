import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import { once } from "node:events";
import { transition,journal } from "../monitor/history.mjs";
import { sampleOne,worker } from "../monitor/server.mjs";
import core from "../web/api/mcp.js";

const config={launches:{},programs:[{address:"watch"}],market:{pool:"pool"},
  liquidity_change_bps:500,draft:{expires_at:3000}};
function sample(ready=false) {
  const p={address:"watch",status:"met",finalized:{authority:null,frozen:true,code_sha256:"a",deploy_slot:42},
    directory:{status:"ok",proofs:[{id:"a",source:"free"}]}};
  return {as_of:1,programs:[p],ready,amm:{...p,address:"amm"},
    launches:{status:"ok",items:[{presale:"one",phase:"notice"}]},
    market:{status:ready?"met":"unmet",reserve_a:"10000",reserve_b:"20000",checks:{limit:ready},review_sha256:"a"}};
}
const kinds=r=>r.events.map(e=>e.kind);
const create=(db,time,days=1)=>db.request("create_monitor",{monitor:config,days},time);
const handle=created=>({monitor_id:created.monitor_id});

// The gateway and the worker use this same monitor module. Exercise the
// production reader against local responses without starting a service.
const {run,check,sample:read}=core.monitor;
const key=n=>"1111111111111111111111111111111"+n;
function feed(t) {
  const now=Math.floor(Date.now()/1000);
  const at=offset=>new Date((now+offset)*1000).toISOString();
  function sale(id,notice=86400,duration=86400,pro=true) {
    return {presale:key(id),launcher:key(8),mint:key(9),phase:"open",venue:"lean_amm_v2",
      currency:"SOL",raised:"1 / min 5 / max 8 SOL",flags:1,wallet_cap_enforced:true,
      observed_at:at(0),announced_at:at(-notice-60),opens:at(-60),closes:at(duration-60),
      notice_seconds:notice,scheduled_window_seconds:duration,
      allocation_mode:pro?"pro_rata":"first_come",
      capacity_rule:pro?"continue_and_refund_excess":"stop_at_hard_cap"};
  }
  const data={cluster:"mainnet-beta",unreadable:0,fairness_version:1,presales:[]};
  let calls=0;
  t.mock.method(globalThis,"fetch",async(_url,options)=>{
    calls++;
    const {params}=JSON.parse(options.body);
    assert.deepEqual(params,{name:"list_presales",arguments:{cluster:"mainnet-beta"}});
    const text=JSON.stringify({count:data.presales.length,...data});
    return Response.json({jsonrpc:"2.0",id:1,result:{content:[{type:"text",text}]}});
  });
  return {sale,at,data,calls:()=>calls};
}

test("Fair Launch policies use the same bounded inputs for planning, checks and hosted creation",async t=>{
  const {calls}=feed(t);
  const launches={min_notice_seconds:86400,min_scheduled_window_seconds:172800,require_pro_rata:true};
  const plan=await run("plan_monitor",{launches});
  assert.deepEqual(plan.monitor,{launches});
  assert.equal(plan.active,false);
  assert.doesNotThrow(()=>check("create_monitor",{confirm_start:true,monitor:plan.monitor}));
  for(const rule of ["min_notice_seconds","min_scheduled_window_seconds","require_pro_rata"]){
    const invalid=rule==="require_pro_rata"?[null,"true",0,1]:[false,null,-1,0.25,31536001,"86400"];
    for(const x of invalid){
      const config={launches:{...launches,[rule]:x}};
      for(const tool of ["plan_monitor","check_monitor"])await assert.rejects(run(tool,config),RangeError);
      assert.throws(()=>check("create_monitor",{confirm_start:true,monitor:config}),RangeError);
    }
  }
  assert.equal(calls(),0);
});

test("Fair Launch discovery compares independently timed notice, window and capacity rules",async t=>{
  const {data,sale,calls}=feed(t);
  data.presales=[sale(2,0),sale(3,86399),sale(4),sale(5,172799),sale(6,172800,86399),
    sale(7,172800,86400,false),sale(8,172800)];
  const watch=async launches=>(await run("check_monitor",{launches})).launches;
  const rules={min_notice_seconds:86400,min_scheduled_window_seconds:86400,
    require_pro_rata:true,require_wallet_cap:true};
  const first=await watch(rules);
  assert.equal(first.status,"ok");
  assert.deepEqual(first.items.map(x=>x.presale),[key(4),key(5),key(8)]);
  assert.equal(first.items[0].notice_seconds,86400);
  assert.equal(first.items[0].scheduled_window_seconds,86400);
  assert.deepEqual(first.items[0].follow_up,{tool:"review_fair_launch",
    arguments:{presale:key(4),expected_launcher:key(8),expected_mint:key(9),...rules}});
  assert.deepEqual((await watch({...rules,min_notice_seconds:172800,require_pro_rata:false})).items
    .map(x=>x.presale),[key(7),key(8)]);
  assert.equal((await watch({min_notice_seconds:0})).items.length,7);
  assert.equal(calls(),3);
});

test("Fair Launch discovery covers current venues and verifies custom quote mints",async t=>{
  const {data,sale}=feed(t);
  data.presales=[{...sale(2),venue:"pump_fun"},
    {...sale(3),currency:"SPL",quote_mint:key(7),raised:"1 / min 5 / max 8 SPL",venue:"meteora_dlmm"}];
  const s=await run("check_monitor",{launches:{currency:"SPL",venue:"meteora_dlmm",min_notice_seconds:1}});
  assert.deepEqual(s.launches.items.map(x=>x.quote_mint),[key(7)]);
  assert.equal((await run("check_monitor",{launches:{}})).launches.items.length,2);
  delete data.presales[1].quote_mint;
  assert.equal((await run("check_monitor",{launches:{}})).launches.status,"unknown");
});

test("Fair Launch review remains available before opening and separates first-come capacity from settlement",async t=>{
  const {data,at,sale}=feed(t);
  const upcoming={...sale(2),opens:at(60),closes:at(86460),announced_at:at(-86340),phase:"notice"};
  const {observed_at,announced_at,notice_seconds,scheduled_window_seconds,allocation_mode,capacity_rule}=upcoming;
  upcoming.fairness={version:1,observed_at,announced_at,notice_seconds,scheduled_window_seconds,allocation_mode,capacity_rule};
  const full={...sale(3,172800,86400,false),phase:"filled"};
  data.presales=[upcoming,full];
  const checkSales=async launches=>(await run("check_monitor",{launches})).launches;
  const result=await checkSales({min_notice_seconds:86400});
  assert.deepEqual(result.items.map(x=>x.phase),["notice","filled"]);
  assert.equal(result.items[1].capacity_rule,"stop_at_hard_cap");
  assert.deepEqual((await checkSales({require_pro_rata:true})).items.map(x=>x.phase),["notice"]);
  upcoming.fairness.notice_seconds=0;
  assert.equal((await checkSales({min_notice_seconds:86400})).status,"unknown");
});

test("stale, partial or incompatible Fair Launch data preserves the worker's last observations",async t=>{
  const {data,sale,at}=feed(t);
  const rules={launches:{min_notice_seconds:0,require_pro_rata:true}};
  const poll=()=>read(new Map(),rules);
  const row=sale(2);
  data.presales=[row];
  const start=transition(null,rules,await poll(),1);
  assert.equal(start.state.last.launches.length,1);
  for(const bad of [{observed_at:at(-200)},{observed_at:at(60)},{observed_at:null},
    {announced_at:at(-60)},{announced_at:null},{opens:at(15)},{closes:at(1)},
    {allocation_mode:"unknown"},{capacity_rule:"stop_at_hard_cap"},{phase:"filled"},
    {notice_seconds:null},{scheduled_window_seconds:"86400"},{fairness:{version:2}}]){
    data.presales=[{...row,...bad}];
    assert.equal((await poll()).launches.status,"unknown");
  }
  data.presales=[row];data.truncated=true;
  assert.equal((await poll()).launches.status,"unknown");
  data.truncated=false;data.fairness_version=2;
  assert.equal((await poll()).launches.status,"unknown");
  delete data.fairness_version;
  data.presales=[];
  assert.equal((await poll()).launches.status,"unknown");
  const legacy={presale:row.presale,launcher:row.launcher,raised:row.raised,venue:row.venue,
    phase:"open",wallet_cap_enforced:true,flags:1};
  data.presales=[legacy];
  assert.equal((await read(new Map(),{launches:{}})).launches.status,"ok");
  const outage=transition(start.state,rules,await poll(),61);
  assert.deepEqual(kinds(outage),["unavailable"]);
  assert.deepEqual(outage.state.last.launches,start.state.last.launches);
  data.fairness_version=1;data.presales=[row,sale(3)];
  const next=transition(outage.state,rules,await poll(),121);
  assert.deepEqual(kinds(next),["recovered","new_launch"]);
  assert.equal(next.events[1].follow_up.arguments.require_pro_rata,true);
});

test("first reads, gaps, recovery, expired and already consumed approvals do not prepare",()=>{
  const start=transition(null,config,sample(true),0);
  assert(!start.prepare);
  assert.deepEqual(kinds(start),["baseline"]);
  const low=transition(start.state,config,sample(),60);
  const crossing=transition(low.state,config,sample(true),120);
  assert(crossing.prepare);
  assert(kinds(crossing).includes("criteria_met"));
  const back=transition(crossing.state,config,sample(),180);
  assert(!transition(back.state,config,sample(true),240).prepare);
  assert(!transition(low.state,config,sample(true),242).prepare);
  const down=transition(low.state,config,null,120), recovered=transition(down.state,config,sample(true),180);
  assert(kinds(down).includes("unavailable"));
  assert(kinds(recovered).includes("recovered"));
  assert(!recovered.prepare);
  const stale=sample();stale.market.status="unknown";
  assert(!transition(transition(low.state,config,stale,120).state,config,sample(true),180).prepare);
  const expired=transition(low.state,{...config,draft:{expires_at:110}},sample(true),120);
  assert(kinds(expired).includes("approval_expired"));
  assert(!expired.prepare);
});

test("partial feeds retain their last good baseline, reserve alerts accumulate, changes are deduplicated",()=>{
  const start=transition(null,config,sample(),1);
  const partial=sample();
  partial.programs[0].directory={status:"unknown"};
  partial.launches={status:"unknown"};
  partial.market.reserve_a="10499";
  const outage=transition(start.state,config,partial,60);
  assert.deepEqual(kinds(outage),["unavailable","unavailable"]);
  assert.deepEqual(kinds(transition(outage.state,config,partial,75)),[]);
  const changed=sample();
  changed.market.reserve_a="10500";
  changed.programs[0].finalized={code_sha256:"b",deploy_slot:43,authority:"someone",frozen:false};
  changed.programs[0].directory.proofs.push({id:"b",source:"bounty"});
  changed.launches.items[0].phase="open";
  changed.launches.items.push({presale:"two",phase:"open"});
  changed.market.review_sha256="b";
  const next=transition(outage.state,config,changed,120);
  for (const event of ["recovered","liquidity_changed","new_launch","launch_phase","new_proof",
    "authority_changed","program_changed","pool_terms"]) assert(kinds(next).includes(event));
  assert(!kinds(next).includes("proofs_removed"));
  assert.deepEqual(kinds(transition(next.state,config,changed,180)),[]);
});

test("restart, isolation, bounded pagination, expiry, capacity and revoked leases",t=>{
  const dir=mkdtempSync(join(tmpdir(),"monitor-test-"));
  const file=join(dir,"test.sqlite");
  let db=journal(file,2);
  t.after(()=>{db.close();rmSync(dir,{force:true,recursive:true});});
  const first=handle(create(db,1));
  const a=db.acquire(1);
  assert.equal(db.acquire(1),null);
  const events=Array.from({length:300},()=>({kind:"test"}));
  assert(db.save(a,{checked_at:1,missing:{},ready:true},events,1));
  const other=handle(create(db,2));
  assert.equal(create(db,2).status,"capacity");
  db.close();db=journal(file,2);
  const page=db.request("read_alerts",first,3);
  assert(page.history_gap);
  assert.equal(page.alerts.length,25);
  assert(page.more);
  assert.equal(page.next,75);
  assert.equal(db.request("read_alerts",{...first,after:page.next},4).next,100);
  assert.equal(db.request("read_alerts",other,4).alerts.length,0);
  const job=db.acquire(4);
  assert.equal(db.request("set_monitor_state",{...other,paused:true},4).status,"paused");
  assert(!db.save(job,{},[],4));
  assert.equal(db.request("set_monitor_state",{...other,paused:false},5).status,"queued");
  assert.equal(db.request("delete_monitor",other,6).status,"deleted");
  assert.equal(db.request("get_monitor",other,6).status,"not_found");
  assert.equal(db.request("get_monitor",first,200).status,"stale");
  assert.equal(db.request("get_monitor",first,86401).status,"not_found");
});

test("draft approval is consumed durably before preparation and stale instructions are removed",async t=>{
  const db=journal(":memory:");t.after(()=>db.close());
  const id=handle(create(db,0));
  let now=0,ready=false,calls=0;
  const reader={
    sample:async(cache,rules)=>{assert(!rules.draft);return sample(ready);},
    run:async(name,args)=>{
      calls++;
      assert.equal(name,"prepare_guarded_swap");
      assert(!args.launches && args.draft);
      assert(db.request("get_monitor",id,now).draft_used_or_expired);
      return {status:"unsigned",review_until:now+30,instruction:{program_id:"mock"}};
    }
  };
  const poll=async()=>sampleOne(db,db.acquire(now),new Map(),reader,()=>now);
  await poll();now=61;ready=true;await poll();
  const latest=()=>db.request("read_alerts",id,now).alerts.at(-1);
  assert.equal(latest().kind,"draft");
  assert(latest().instruction);
  now=100;assert(!latest().instruction && latest().expired);
  now=122;ready=false;await poll();
  now=183;ready=true;await poll();
  assert.equal(calls,1);
});

test("bounded JSON-only HTTP worker validates control actions locally and restricts anonymous creation",async t=>{
  const service=worker(journal(":memory:"),()=>100);
  const server=service.start(0,"127.0.0.1");
  t.after(()=>service.stop());
  await once(server,"listening");
  const url="http://127.0.0.1:"+server.address().port;
  const call=(name,args,path="/v1",headers={})=>fetch(url+path,{method:"POST",
    headers:{"content-type":"application/json",...headers},body:JSON.stringify({name,arguments:args})});
  assert.equal((await fetch(url+"/healthz")).status,200);
  assert.equal((await fetch(url+"/v1")).status,404);
  assert.equal((await call("get_monitor",{})).status,400);
  assert.equal((await call("check_monitor",{launches:{}})).status,400);
  assert.equal((await call("create_monitor",{monitor:{launches:{}}})).status,400);
  assert.equal((await call("get_monitor",{monitor_id:"x".repeat(33000)})).status,413);
  const args={confirm_start:true,monitor:{launches:{}}};
  assert.equal((await call("create_monitor",args,"/v1",{origin:"https://example.org"})).status,400);
  const start=await call("create_monitor",args);
  assert.equal(start.headers.get("cache-control"),"no-store");
  const id=handle(await start.json());
  assert(/^[0-9a-f]{64}$/.test(id.monitor_id));
  assert.equal((await call("set_monitor_state",{...id,paused:true,confirm_change:true})).status,200);
  assert.equal((await (await call("get_monitor",id)).json()).status,"paused");
  assert.equal((await (await call("read_alerts",id)).json()).latest_id,0);
  assert.equal((await (await call("delete_monitor",{...id,confirm_delete:true})).json()).status,"deleted");
  for (let i=0;i<10;i++) {
    const fresh=await (await call("create_monitor",args)).json();
    if (fresh.status==="rate_limited") return;
    await call("delete_monitor",{...handle(fresh),confirm_delete:true});
  }
  assert.fail("Creation rate limit not applied");
});
