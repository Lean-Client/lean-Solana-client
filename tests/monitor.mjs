import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import { once } from "node:events";
import { transition,journal } from "../monitor/history.mjs";
import { sampleOne,worker } from "../monitor/server.mjs";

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
