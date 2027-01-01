import test from "node:test";
import assert from "node:assert/strict";
import launchMarket from "../web/launchMarket.cjs";
const evidence={program:"v2",sha256:"expected"};
const start=1700000000,slot=10;
const s={mint:"mint",pool:{position:"position",address:"match",position_nft_mint:"nft"}};
const market={pool:"match",mint_a:s.mint,mint_b:"quote",decimals_a:6,decimals_b:9};
const c={at:new Date(start*1000).toISOString(),signature:"settle",slot};
const setup=fmt=>launchMarket({fmt,evidence,u64:v=>typeof v==="string"&&/^\d+$/.test(v),
 fixedBase58:v=>typeof v==="string"&&v.length>1,valid:v=>!!v,near:(x,y)=>x===y,nowSeconds:()=>start+5000,fresh:t=>t===start+5000});
const t={pool:"match",time:start,slot:11,instruction:1,mintIn:"quote",mintOut:"mint",amountIn:"100",grossOut:"20",signature:"swap"};
const page={version:2,program:"v2",indexedThrough:start+4600,slot:80,start,end:start+3600,total:1,offset:0,trades:[t],nextOffset:null};
const read=(p=page)=>setup(async()=>p).opening(s,market,c);
test("pool, direction, paged history and multiple instructions in one transaction",async()=>{
 const trades=Array.from({length:500},(_,i)=>i?{...t,pool:"other"}:t);
 const rows=[{...page,trades,total:501,nextOffset:500},{...page,offset:500,total:501,
   trades:[{...t,time:start+60,instruction:2,mintIn:"mint",mintOut:"quote"}]}];
 const first=await setup(async()=>rows.shift()).opening(s,market,c);
 assert.deepEqual([first.swaps,first.buys,first.sells,first.first_minute,first.first_five_minutes,first.quote_in,first.quote_gross_out],[2,1,1,1,2,"100","20"]);
 const partial=await setup(async url=>{const offset=Number(new URL(url).searchParams.get("offset"));
   return {...page,offset,total:2001,trades:trades.map(x=>({...x,instruction:1+offset})),nextOffset:offset+500};
 }).opening(s,market,c);
 assert.equal(partial.status,"partial");assert.equal(partial.swaps,undefined);
});
test("malformed, inconsistent and duplicate executions fail closed",async()=>{
 for(const p of [{program:"else"},{indexedThrough:start+50},{offset:1},{nextOffset:500},{trades:[t,t],total:2},
   {trades:[{...t,time:start-1}]},{trades:[{...t,mintOut:"other"}]},{trades:[{...t,slot:slot-1}]}])
   await assert.rejects(read({...page,...p}));
});
test("position must match program, launch, NFT and liquidity counters",async()=>{
 const p={address:"position",pool:"match",nft:"nft",liquidity:"20",unlocked:"1",permanent:"15",vesting:"4"};
 const load=patch=>setup(async()=>({version:2,...evidence,updated:(start+5000)*1000,verifiedSlot:slot,positionScanSlot:slot,
   count:1,total:1,positions:[{...p,...patch}]})).position(s,slot);
 assert.equal((await load()).vesting,"4");
 for(const patch of [{pool:"other"},{address:"other"},{nft:"other"},{liquidity:"21"}])await assert.rejects(load(patch));
});
