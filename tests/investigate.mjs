// node --test tests/investigate.mjs
// Exercise the public JSON-RPC boundary with in-memory fixtures only.
import {test} from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import gateway from "../web/api/mcp.js";

const amm=createRequire(import.meta.url)("../web/amm-evidence.json");
const root="https://leanclient.app",cluster="mainnet-beta",slot=4000;
const genesis="5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const system="1".repeat(32),spl="TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const ext="TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const sol="So11111111111111111111111111111111111111112";
const [mint,presale,launch,creator,owner,ata,hook,pool,second,other,protocol,farm]=
  [..."23456789ABCD"].map(c=>"1".repeat(31)+c);
const digest="a".repeat(64),otherHash="b".repeat(64);
const epoch=()=>Math.floor(Date.now()/1000);
const iso=(offset=0)=>new Date((epoch()+offset)*1000).toISOString();
const programAccount={executable:true,owner:other,space:36};
function account(owner,space,fill=()=>{}){
  const b=Buffer.alloc(Math.min(space,166));fill(b);
  return {owner,space,executable:false,data:[b.toString("base64"),"base64"]};
}
const mintAccount=(owner=spl,size=82,type=1)=>account(owner,size,b=>{
  b.writeBigUInt64LE(10000n,36);b[44]=6;b[45]=1;
  if(b.length>165)b[165]=type;
});
const saleAccount=(program=launch)=>account(program,744,b=>b.write("LLAUNCH1"));
const review={
  cluster,presale,mint,launcher:creator,read_only:true,status:"review",phase:"claim",policy_status:"met",
  snapshot:{commitment:"finalized",slot,observed_at:iso(),sale_sha256:digest},
  release:{program:launch,matched:true,frozen:true,observed_sha256:digest},
  directory_targets:[{address:launch,role:"launch",code_sha256:digest}],
  findings:[{id:"note",severity:"review",detail:"external\nlabel\u202e"}],
  raise:{currency:"SOL",wallet_cap_enforced:true},fairness:{version:1,allocation_mode:"pro_rata"},
  pool:{program:amm.program,address:pool,announced_lock_or_burn:true,opened:iso(-100)}
};
const sample={
  cluster,read_only:true,status:"sampled",commitment:"finalized",mint,slot,ranking_slot:slot-1,
  token_program:ext,decimals:6,mint_supply_base_units:"10000",
  controls:{mint_authority:null,freeze_authority:null,transfer_hook:hook,permanent_delegate:null,
    transfer_fee_authority:null,pause_authority:null},
  by_owner:[{owner,balance_base_units:"600",share_bps:600,
    accounts:[{account:ata,balance_base_units:"600",delegate:null,frozen:false}]}],
  sample:{ranked_accounts:1,positive_accounts:1,owner_authorities:1,balance_base_units:"600",share_bps:600}
};
const marketRow={pool,mint_a:mint,mint_b:sol,decimals_a:6,decimals_b:9,
  reserve_a:"700",reserve_b:"1000000000",active:true,impaired:false,fee_rate_ppb:"1000000"};
const payment={sale:presale,program:launch,signature:"1".repeat(63)+"2",mint:sol,decimals:9,
  acceptedRaw:"1000000000",treasuryRaw:"25000000",buybackRaw:"25000000",verified:true,
  treasuryPaidRaw:"25000000",buybackPaidRaw:"25000000",settledAt:review.pool.opened};
const activity={cluster,version:1,read_only:true,observed_at:iso(),presale,program:launch,launcher:creator,
  mint,slot,sale_sha256:digest,holders:{status:"sample"},links:{groups:[]},history:{status:"reconciled",
    replay:{status:"reconciled",outcome:"settled",currency:"SOL",quote_mint:null,quote_decimals:9,
      accepted_base_units:payment.acceptedRaw,settlement:{signature:payment.signature},refunds_observed:0}}};
const ready={cluster,program:farm,status:"ready",slot,code_sha256:digest,reward_mint:mint,frozen:true,
  deposit_fee_bps:0,reward_decimals:6,total_staked_lamports:"1000000000"};
const index={cluster,presales:[],review_links:[{mint,presale}],unreadable:0,truncated:false,reviews_truncated:false};
function assessment(policy,patch={}){
  const checks=[];
  if(policy.require_frozen)checks.push({name:"immutable",status:"met"});
  if(policy.code_sha256)checks.push({name:"code_sha256",status:"met"});
  return {cluster,address:policy.address,policy,status:"met",checked_at:epoch(),checks,
    finalized:{slot,deploy_slot:999,authority:null,frozen:true,code_sha256:policy.code_sha256??digest,
      amm_release_match:policy.address===amm.program},...patch};
}
async function ask(method,params){
  const response={setHeader(){},status(n){this.code=n;return this;},json(value){this.value=value;}};
  await gateway({method:"POST",headers:{"content-type":"application/json"},
    body:{jsonrpc:"2.0",id:44,method,params}},response);
  assert.equal(response.code,200);
  assert.equal(response.value.id,44);
  return response.value;
}
const call=(name,args)=>ask("tools/call",{name,arguments:args});
function fixture(t){
  const calls=[],unexpected=[];
  let state={};
  // An unexpected request can be caught by the gateway's degraded-read path.
  // Record it separately to ensure a failed mock cannot hide a side effect.
  const unexpectedCall=()=>{unexpected.push(true);throw Error("Unexpected read");};
  t.after(()=>assert.equal(unexpected.length,0));
  t.mock.method(globalThis,"fetch",async(url,opts)=>{
    const body=opts.body?JSON.parse(opts.body):null;
    if(opts.redirect!=="error"||opts.credentials!=="omit")return unexpectedCall();
    const result=value=>Response.json({jsonrpc:"2.0",id:1,result:value});
    const name=body?.params?.name||body?.method||new URL(url).pathname;
    calls.push({name,args:body?.params?.arguments??body?.params});
    if(url==="https://amm.leanclient.app/api/rpc"){
      if(name==="getGenesisHash")return result(state.genesis);
      if(name!=="getMultipleAccounts")return unexpectedCall();
      return result({context:{slot:state.slot},value:[state.account]});
    }
    if(name==="tools/list")return result({tools:[]});
    if(body?.method==="tools/call"){
      const launchTool=["review_fair_launch","investigate_launch_activity"].includes(name);
      if(!Object.hasOwn(state.tools,name)||url!==(launchTool?"https://launch.leanclient.app/mcp":"https://amm.leanclient.app/mcp"))
        return unexpectedCall();
      return result({content:[{type:"text",text:JSON.stringify(state.tools[name])}]});
    }
    if(url==="https://proofs.leanclient.app/api/assess")return Response.json(assessment(body,state.assessment));
    if(opts.method!=="GET")return unexpectedCall();
    if(url==="https://launch.leanclient.app/presales.json")return Response.json(state.index);
    if(url==="https://amm.leanclient.app/api/revenue")return Response.json(state.revenue);
    if(new URL(url).pathname==="/api/programs/"+state.address)return Response.json({cluster,program:state.directory});
    return unexpectedCall();
  });
  async function run(address=mint,patch={},name="investigate"){
    calls.length=0;
    const pools=patch.market?.pools??[marketRow];
    state={address,genesis,slot,index,account:address===mint?mintAccount(ext,250):address===presale?saleAccount():programAccount,
      directory:{cluster,address,properties:[],free_proofs:[]},
      revenue:{asOf:iso(),stale:false,ammUsd:10,launches:[payment]},...patch,
      tools:{inspect_farm:{cluster,program:address,status:"unverified"},
        review_fair_launch:review,investigate_launch_activity:activity,inspect_token_holders:sample,
        list_v2_pools:{cluster,program:amm.program,program_sha256:amm.sha256,version:"v2",clock:{unix_time:String(epoch())},
          verified_slot:slot,slot:slot+5,skipped:0,next_after:null,count:pools.length,pools,...patch.market},
        ...patch.tools}};
    const response=await call(name,{address});
    assert.equal(response.result?.isError,undefined);
    const data=response.result.structuredContent;
    assert.deepEqual(JSON.parse(response.result.content[0].text),JSON.parse(JSON.stringify(data)));
    assert.equal(data.read_only,true);assert.equal(data.cluster,cluster);assert.equal(data.address,address);
    assert.equal(data.report_url,root+"/investigate?address="+address);
    return data;
  }
  return {run,calls};
}

test("only read-only address tools, invalid inputs rejected before network access",async t=>{
  const {calls}=fixture(t);
  for(const name of ["investigate","suggest_proof_targets"]){
    for(const args of [{},{address:null},{address:system},{address:"0".repeat(32)},{address:"z".repeat(44)},
      {address:[mint]},{address:mint,cluster:"devnet"},{address:mint,rpc:"custom"},{address:mint,send:true}]){
      assert.equal((await call(name,args)).error?.code,-32602);
    }
  }
  assert.equal(calls.length,0);
  const {result}=await ask("tools/list",{});
  for(const name of ["investigate","suggest_proof_targets"]){
    const tools=result.tools.filter(tool=>tool.name===name);
    assert.equal(tools.length,1);
    assert.equal(tools[0].annotations.readOnlyHint,true);
    assert.equal(tools[0].inputSchema.additionalProperties,false);
    assert.deepEqual(tools[0].inputSchema.required,["address"]);
  }
});
test("account classification checks genesis, finality, lengths, mint type and canonical encoding",async t=>{
  const {run,calls}=fixture(t);
  const invalid=mintAccount();invalid.data[0]+=" ";
  for(const [patch,expected] of [[{genesis:"other"},"unknown"],[{slot:0},"unknown"],[{account:null},"missing"],
    [{account:invalid},"unknown"],[{account:account(spl,165)},"unsupported"],[{account:mintAccount(ext,355)},"unsupported"],
    [{account:mintAccount(ext,245,2)},"unsupported"],[{account:mintAccount(creator)},"unsupported"],
    [{account:account(spl,82)},"unsupported"]]){
    const r=await run(mint,patch);
    assert.equal(r.kind,expected);assert.deepEqual(r.proof_targets.proposals,[]);
    assert.equal(calls.length,2);
    assert.deepEqual(calls.find(c=>c.name==="getMultipleAccounts").args,
      [[mint],{commitment:"finalized",encoding:"base64",dataSlice:{offset:0,length:166}}]);
    if(expected==="unknown")assert.ok(r.gaps.includes("account"));
  }
  const r=await run(mint,{account:mintAccount(ext,250)});
  assert.equal(r.kind,"mint");assert.equal(r.account.supply,"10000");
  const classic=await run(mint,{account:mintAccount(),tools:{inspect_token_holders:{
    ...sample,token_program:spl,controls:{...sample.controls,transfer_hook:null}}}});
  assert.equal(classic.account.owner,spl);assert.equal(classic.holders.decimals,6);
  assert.ok(!classic.proof_targets.proposals.some(p=>p.program===hook));
});
test("one mint links a single sale, independent snapshots, owner concentration, fees and a valid watch",async t=>{
  const {run,calls}=fixture(t);
  const r=await run();
  assert.equal(r.kind,"mint");assert.equal(r.sale.presale,presale);assert.equal(r.sale_snapshot_matches,true);
  assert.equal(r.sale.directory_checks[0].status,"met");assert.equal(r.sale.findings[0].detail_untrusted,"external label ");
  assert.equal(r.holders.largest_bps,600);assert.equal(r.market.commitment,"confirmed");
  assert.equal(r.revenue.signature,payment.signature);assert.equal(r.revenue.mint,sol);
  assert.deepEqual(r.gaps,[]);
  const args=name=>calls.find(c=>c.name===name).args;
  assert.deepEqual(args("review_fair_launch"),{presale,expected_mint:mint});
  assert.deepEqual(args("investigate_launch_activity"),{presale});
  assert.deepEqual(args("list_v2_pools"),{mint,limit:19});
  assert.deepEqual(args("inspect_token_holders"),{mint});
  assert.deepEqual(r.monitor_plan.token,{mint,change_bps:100});
  assert.equal(r.monitor_plan.market.pool,pool);
  assert.deepEqual(r.monitor_plan.programs,[{address:launch},{address:hook}]);
  await gateway.monitor.run("plan_monitor",r.monitor_plan);
});
test("index deduplicates exact links but never picks from ambiguous, malformed or truncated pages",async t=>{
  const {run,calls}=fixture(t);
  const row={mint,presale};
  const duplicate=await run(mint,{index:{...index,presales:[row]}});
  assert.equal(duplicate.sale.presale,presale);
  assert.equal(calls.filter(c=>c.name==="review_fair_launch").length,1);
  for(const patch of [{presales:[{mint,presale:other}]},{presales:[{mint:other,presale}]},
    {presales:[{mint,presale:"bad"}]},{truncated:true},{reviews_truncated:true},{unreadable:1},{cluster:"devnet"}]){
    const r=await run(mint,{index:{...index,...patch}});
    assert.ok(!r.sale);assert.ok(!calls.some(c=>c.name==="review_fair_launch"||c.name==="investigate_launch_activity"));
    assert.ok(r.holders&&r.market);
  }
});
test("a sale header is only a candidate until a fresh review confirms its exact owner",async t=>{
  const {run,calls}=fixture(t);
  const good=await run(presale);
  assert.equal(good.kind,"fair_launch");assert.equal(good.mint,mint);assert.equal(good.holders.mint,mint);
  assert.ok(!calls.some(c=>c.name==="/presales.json"));
  const snapshot=review.snapshot;
  for(const patch of [{account:saleAccount(other)},...[
    {presale:other},{read_only:false},{snapshot:{...snapshot,observed_at:iso(-300)}},
    {snapshot:{...snapshot,commitment:"confirmed"}},{snapshot:{...snapshot,slot:slot-451}},
    {pool:{...review.pool,program:"invalid#fragment"}},{directory_targets:[]}
  ].map(change=>({tools:{review_fair_launch:{...review,...change}}}))]){
    const r=await run(presale,patch);
    assert.equal(r.kind,"unknown");assert.ok(r.gaps.includes("sale_review"));
    assert.ok(!r.activity&&!r.sale&&!r.revenue&&!r.holders);
    assert.deepEqual(r.proof_targets.proposals,[]);
  }
  const wrong=await run(mint,{tools:{review_fair_launch:{...review,mint:other}}});
  assert.ok(!wrong.sale&&wrong.holders.mint===mint);
});
test("separate activity reads need all three address bindings, status, slot and observation time",async t=>{
  const {run}=fixture(t);
  for(const patch of [{program:other},{mint:other},{launcher:other},{presale:other},{cluster:"devnet"},
    {read_only:false},{slot:slot+451},{observed_at:iso(-220)},{history:{status:"confirmed"}},
    {holders:{status:"invalid"}},{links:{groups:Array(7).fill({})}}]){
    const r=await run(presale,{tools:{investigate_launch_activity:{...activity,...patch}}});
    assert.equal(r.sale.presale,presale);assert.ok(!r.activity);assert.ok(r.gaps.includes("sale_activity"));
  }
  const changed=await run(presale,{tools:{investigate_launch_activity:{...activity,sale_sha256:otherHash}}});
  assert.equal(changed.sale_snapshot_matches,false);
  assert.ok(changed.gaps.includes("sale_changed_between_reads"));
});
test("malformed, contradictory or stale holder samples produce a gap without a watch or hook suggestion",async t=>{
  const {run}=fixture(t),row=sample.by_owner[0],token=row.accounts[0];
  const invalidRow=patch=>({by_owner:[{...row,...patch}]});
  for(const patch of [{slot:slot-451,ranking_slot:slot-452},{ranking_slot:slot-151},
    {decimals:7},{token_program:spl},{mint:other},{controls:{}},{status:"unknown"},{mint_supply_base_units:"0"},
    {by_owner:[row,row]},invalidRow({share_bps:599}),invalidRow({accounts:[token,token]}),
    invalidRow({accounts:[{...token,account:mint}]}),{sample:{...sample.sample,share_bps:10000}}]){
    const r=await run(mint,{tools:{inspect_token_holders:{...sample,...patch}}});
    assert.ok(r.gaps.includes("holders"));assert.ok(!r.holders&&!r.monitor_plan?.token);
    assert.equal(r.market.pools[0].pool,pool);assert.ok(!r.proof_targets.proposals.some(p=>p.program===hook));
  }
  const boundary=await run(mint,{tools:{inspect_token_holders:{...sample,slot:slot+450,ranking_slot:slot+300}}});
  assert.equal(boundary.holders.slot,slot+450);
  // The changed supply and recomputed shares agree internally. Across
  // independent slots, minting or burning can legitimately change supply.
  const changed={...sample,mint_supply_base_units:"20000",sample:{...sample.sample,share_bps:300},
    by_owner:[{...row,share_bps:300}]};
  const conflict=await run(mint,{tools:{inspect_token_holders:changed}});
  assert.ok(conflict.gaps.includes("holders"));assert.ok(!conflict.holders);
  const later=await run(mint,{tools:{inspect_token_holders:{...changed,slot:slot+1}}});
  assert.equal(later.holders.largest_bps,300);assert.equal(later.holders.supply,"20000");
});
test("pool pages verify deployment, mint identity, age and uniqueness independently",async t=>{
  const {run}=fixture(t);
  for(const market of [{program:other},{program_sha256:digest},{verified_slot:slot-451},{slot:0},
    {clock:{unix_time:String(epoch()-180)}},{count:2},{pools:[marketRow,marketRow]},
    {pools:[{...marketRow,pool:mint}]},{pools:[{...marketRow,mint_a:other}]},
    {pools:[{...marketRow,reserve_b:"18446744073709551616"}]}]){
    const r=await run(mint,{market});
    assert.ok(r.gaps.includes("lean_pools"));assert.ok(!r.market&&!r.monitor_plan?.market);
    assert.equal(r.holders.mint,mint);
  }
  const none=await run(mint,{market:{pools:[],slot:null,clock:null}});
  assert.deepEqual(none.market.pools,[]);assert.ok(!none.monitor_plan.market);
  const pools=[{...marketRow,pool:other},marketRow];
  const exact=await run(mint,{market:{pools}});
  assert.equal(exact.monitor_plan.market.pool,pool);
  const ambiguous=await run(mint,{market:{pools},index:{...index,review_links:[]}});
  assert.ok(!ambiguous.monitor_plan.market);
  const unrelated=await run(mint,{market:{pools:[{...marketRow,pool:other}]}});
  assert.ok(!unrelated.monitor_plan.market);
  for(const patch of [{next_after:second},{skipped:1}]){
    const partial=await run(mint,{market:patch,index:{...index,review_links:[]}});
    assert.equal(partial.market.partial,true);assert.ok(!partial.monitor_plan.market);
  }
});
test("only a unique verified fee receipt for this launch and its raise token is attributed",async t=>{
  const {run}=fixture(t);
  const base={asOf:iso(),stale:false,launches:[payment]};
  for(const patch of [{stale:true},{asOf:iso(-90000)},{launches:[payment,payment]},
    ...[{program:other},{mint},{verified:false},{signature:"bad"},{treasuryRaw:"-1"}].map(value=>
      ({launches:[{...payment,...value}]}))]){
    const r=await run(presale,{revenue:{...base,...patch}});
    assert.ok(!r.revenue);assert.ok(r.gaps.includes("fee_history"));assert.ok(r.activity&&r.sale);
  }
  const custom=await run(presale,{tools:{review_fair_launch:{...review,raise:{currency:"SPL",quote_mint:other,quote_decimals:9}},
    investigate_launch_activity:{...activity,history:{status:"unknown"}}},
    revenue:{...base,launches:[{...payment,mint:other}]}});
  assert.equal(custom.revenue.mint,other);assert.equal(custom.revenue.basis,"lean_launch_settlement_fees");
});
test("a farm requires current independent code identity before following its reward mint",async t=>{
  const {run,calls}=fixture(t);
  for(const [patch,policy] of [[{program:other}],[{code_sha256:otherHash}],[{slot:slot+451}],
    [{status:"blocked"}],[{reward_mint:"bad"}],[{code_sha256:undefined},{checked_at:epoch()-300}]]){
    const r=await run(farm,{tools:{inspect_farm:{...ready,...patch}},assessment:policy});
    assert.ok(!r.farm&&!r.holders&&!r.sale);
    assert.ok(!calls.some(c=>c.name==="/presales.json"||c.name==="inspect_token_holders"));
    if(policy)assert.ok(r.gaps.includes("program_authority"));
  }
  const r=await run(farm,{tools:{inspect_farm:ready}});
  assert.equal(r.kind,"program");assert.equal(r.farm.reward_mint,mint);assert.equal(r.sale.mint,mint);
  assert.ok(r.proof_targets.proposals.some(p=>p.program===farm&&p.topic==="Exit independence"));
  assert.equal(r.program.directory.listed,true);
  const upgradeable=await run(farm,{tools:{inspect_farm:ready},assessment:{status:"unmet",
    finalized:{slot,deploy_slot:999,frozen:false,authority:creator,code_sha256:digest},
    checks:[{name:"immutable",status:"unmet"}]}});
  assert.equal(upgradeable.program.status,"unmet");
  assert.ok(!upgradeable.farm&&!upgradeable.holders&&!upgradeable.sale);
});
test("program directory filters unrelated receipts and executable claims require a matched release",async t=>{
  const {run}=fixture(t);
  const address=amm.program;
  const proof={program:address,id:digest,statement_hash:digest,state:"accepted",prover:owner,title:"Proof"};
  const directory={cluster,address,properties:[],free_proofs:[proof,{...proof,program:other,id:otherHash}]};
  const r=await run(address,{directory});
  assert.equal(r.program.finalized.amm_release_match,true);assert.ok(r.program.pinned_claims.length>0);
  assert.deepEqual(r.program.directory.receipts.map(x=>x.id),[digest]);
  assert.equal(r.revenue.basis,"lean_v2_protocol_fees");assert.equal(r.revenue.usd,10);
  const proposal=r.proof_targets.proposals.find(p=>p.topic==="Reserve coverage");
  assert.equal(proposal.coverage,"needs_review");assert.ok(proposal.related.length>0);
  const stale=await run(address,{directory:{...directory,address:other},assessment:{checked_at:epoch()-300},
    revenue:{asOf:iso(),stale:true,ammUsd:100}});
  assert.ok(!stale.program.pinned_claims&&!stale.program.directory&&!stale.revenue);
  for(const gap of ["program_authority","directory","fee_history"])assert.ok(stale.gaps.includes(gap));
});
test("proof suggestions stay review-only, address scoped and specific to allocation and handover terms",async t=>{
  const {run}=fixture(t);
  const args={tools:{review_fair_launch:{...review,protocol:{program:protocol},
    directory_targets:[...review.directory_targets,{role:"protocol",address:protocol,code_sha256:digest}],
    fairness:{version:1,allocation_mode:"first_come"}}}};
  const r=await run(presale,args,"suggest_proof_targets");
  assert.ok(!r.sale&&!r.activity&&!r.monitor_plan);
  const topics=new Map(r.proposals.map(p=>[p.topic,p.program]));
  assert.equal(topics.get("Capacity"),launch);assert.equal(topics.get("Receipt limit"),launch);
  assert.equal(topics.get("Liquidity custody"),amm.program);assert.equal(topics.get("Protocol handover"),protocol);
  assert.equal(topics.get("Transfer access"),hook);assert.equal(topics.has("Allocation parity"),false);
  for(const proposal of r.proposals){
    assert.equal(proposal.coverage,"needs_review");
    assert.equal(proposal.propose,root+"/invariants?new=1&program="+proposal.program);
    assert.deepEqual(proposal.replay,{tool:"get_program_proofs",arguments:{address:proposal.program}});
    assert.ok(proposal.assumptions.length>0);
  }
  const proRata=await run(presale,{},"suggest_proof_targets");
  assert.ok(proRata.proposals.some(p=>p.topic==="Allocation parity"));
  assert.ok(!proRata.proposals.some(p=>p.topic==="Capacity"));
});
