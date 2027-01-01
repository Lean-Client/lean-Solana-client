import {test} from 'node:test';
import assert from 'node:assert/strict';
import {transition} from '../monitor/history.mjs';
import monitor from '../web/api/mcp.js';
const {run,check}=monitor.monitor;
const mint="GSCcgumuunx1zS6MyGANdspuq2mMKjouZvo3oP6PQV8R",owner="31R2xDqoKU3x7paLegzj5Be3K1A3X36eqLviVx7dogm9";
const spec={token:{mint,change_bps:100}};
test('token alerts reject invalid bounds, inconsistent samples and extra fields',async t=>{
  check("create_monitor",{confirm_start:true,monitor:spec});
  for(const token of [null,{}, {mint,change_bps:0},{mint,change_bps:10001},{mint,callback:"x"},{mint:"bad"}])
    await assert.rejects(run("plan_monitor",{token}),RangeError);
  const data={read_only:true,cluster:"mainnet-beta",mint,commitment:"finalized",status:"sampled",slot:101,ranking_slot:100,
    mint_supply_base_units:"10000",decimals:1,controls:{mint_authority:null,freeze_authority:null,permanent_delegate:null,transfer_hook:null,pause_authority:null,transfer_fee_authority:null},
    sample:{ranked_accounts:1,positive_accounts:1,owner_authorities:1,balance_base_units:"800",share_bps:800},
    by_owner:[{owner,balance_base_units:"800",share_bps:800,accounts:[{account:owner,delegate:null,frozen:false,balance_base_units:"800"}]}]};
  t.mock.method(globalThis,"fetch",async(url,opts)=>{
    assert.equal(JSON.parse(opts.body).params.name,"inspect_token_holders");
    return Response.json({jsonrpc:"2.0",id:1,result:{content:[{type:"text",text:JSON.stringify(data)}]}});
  });
  const get=async()=> (await run("check_monitor",spec)).token;
  assert.equal((await get()).largest_bps,800);
  for(const patch of [{mint:owner},{slot:99},{commitment:"confirmed"},{controls:{}},{by_owner:data.by_owner.concat(data.by_owner)},{sample:{}}]){
    const copy={...data}; Object.assign(data,patch);
    assert.equal((await get()).status,"unknown");Object.assign(data,copy);
  }
});
test('cumulative movement, membership, control changes and recovery never create a trade',()=>{
  let old;
  function step(slot,balance,controls={},address="account"){
    const token={mint,status:"sampled",slot,largest_bps:balance,supply:"10000",controls,accounts:[{address,balance:String(balance),owner}],by_owner:[{owner}]};
    const v=transition(old,spec,{token,as_of:slot},1000+slot);
    assert.equal(v.prepare,false);old=v.state;return v.events.map(e=>e.kind);
  }
  assert.deepEqual(step(1,1000,{freeze:null}),["baseline"]);
  assert.deepEqual(step(2,950,{freeze:null}),[]);
  assert.deepEqual(step(1,10),["unavailable"]);
  assert.deepEqual(step(3,900,{freeze:owner}),["recovered","token_controls_changed","concentration_changed","large_balance_changed"]);
  assert.deepEqual(step(4,850,{freeze:owner},"new"),["sample_membership_changed"]);
  assert.deepEqual(step(5,810,{freeze:owner},"new"),[]);
});
