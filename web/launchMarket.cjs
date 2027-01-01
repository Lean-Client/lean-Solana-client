// Fixed public Lean v2 index. A launch must identify the pool independently
// before any history can be attributed to it. No price or trader attribution.
const index="https://lean-amm-api-production.up.railway.app/v2/";
const check=x=>{if(!x)throw Error("Incomplete v2 evidence")};
const positive=x=>Number.isSafeInteger(x)&&x>0;
module.exports=({fmt,valid,evidence,u64,fixedBase58,near,fresh,nowSeconds})=>{
  async function position(s,slot){
    const {position,position_nft_mint:nft,address}=s.pool;
    check(valid(nft)&&valid(address)&&valid(position)&&new Set([position,nft,address]).size===3);
    const r=await fmt(index+"positions?nft="+nft);
    check(r.version===2&&r.program===evidence.program&&r.sha256===evidence.sha256&&
      near(r.verifiedSlot,slot)&&near(r.positionScanSlot,slot)&&fresh(Math.floor(r.updated/1000),nowSeconds(),180)&&
      r.count===1&&r.total===1&&r.positions.length===1);
    const p=r.positions[0];
    check(p.nft===nft&&p.address===position&&p.pool===address&&
      [p.unlocked,p.permanent,p.vesting,p.liquidity].every(u64)&&
      BigInt(p.unlocked)+BigInt(p.permanent)+BigInt(p.vesting)===BigInt(p.liquidity));
    return {position,nft,pool:address,slot:r.positionScanSlot,liquidity:p.liquidity,
      permanent:p.permanent,unlocked:p.unlocked,vesting:p.vesting,
      scope:"One launch position at the indexed slot. Raw liquidity units. Vesting may include amounts already releasable. Check program upgrade authority."};
  }

  async function opening(s,market,settlement){
    const start=Date.parse(settlement?.at)/1000,end=start+3600,now=nowSeconds();
    check(positive(start)&&positive(settlement.slot)&&fixedBase58(settlement.signature,64)&&start<=now+30);
    if(end+300>now)return {status:"pending",start,end};
    const base=s.mint,a=market.mint_a===base,quote=a?market.mint_b:market.mint_a;
    check(valid(base)&&valid(quote)&&base!==quote&&market.pool===s.pool.address&&[market.mint_a,market.mint_b].includes(base));
    let offset=0,total=null,previous=start,buys=0,sells=0,input=0n,output=0n,firstMinute=0,firstFive=0;
    const seen=new Set(),examples=[];
    for(let page=0;page<4;page++){
      const r=await fmt(index+"metrics?start="+start+"&end="+end+"&offset="+offset);
      check(r.version===2&&r.program===evidence.program&&r.start===start&&r.end===end&&r.offset===offset&&
        positive(r.indexedThrough)&&r.indexedThrough>=end&&r.indexedThrough<=now+30&&positive(r.slot)&&
        r.slot>=settlement.slot&&Number.isSafeInteger(r.total)&&r.total>=offset&&(total===null||r.total===total)&&
        Array.isArray(r.trades)&&r.trades.length===Math.min(500,r.total-offset));
      total=r.total;
      for(const x of r.trades){
        check(positive(x.time)&&x.time>=previous&&x.time<end&&valid(x.pool));
        previous=x.time;
        if(x.pool!==market.pool)continue;
        const buy=x.mintOut===base,unique=x.signature+"/"+x.instruction;
        check(!seen.has(unique)&&fixedBase58(x.signature,64)&&Number.isSafeInteger(x.instruction)&&x.instruction>=0&&
          positive(x.slot)&&x.slot>=settlement.slot&&x.slot<=r.slot&&
          (buy?x.mintIn===quote:x.mintIn===base&&x.mintOut===quote)&&
          u64(x.amountIn)&&BigInt(x.amountIn)>0n&&u64(x.grossOut)&&BigInt(x.grossOut)>0n);
        seen.add(unique);
        if(buy){buys++;input+=BigInt(x.amountIn);}else{sells++;output+=BigInt(x.grossOut);}
        if(x.time-start<60)firstMinute++;
        if(x.time-start<300)firstFive++;
        if(examples.length<6)examples.push({signature:x.signature,instruction:x.instruction,slot:x.slot,time:x.time,
          side:buy?"buy":"sell",quote_base_units:buy?x.amountIn:x.grossOut});
      }
      offset+=r.trades.length;
      if(offset===total){check(r.nextOffset===null);break;}
      check(r.nextOffset===offset);
      if(page===3)return {status:"partial",start,end,reason:"The market-wide hour exceeded the 2,000-swap read limit."};
    }
    return {status:"indexed",start,end,pool:market.pool,quote_mint:quote,quote_decimals:a?market.decimals_b:market.decimals_a,
      swaps:seen.size,buys,sells,first_minute:firstMinute,first_five_minutes:firstFive,
      quote_in:String(input),quote_gross_out:String(output),examples,
      scope:"Finalized v2 swaps in the original pool during the hour starting at the settlement block timestamp. A routed transaction can include several swaps. Counts do not identify people."};
  }
  return {opening,position};
};
