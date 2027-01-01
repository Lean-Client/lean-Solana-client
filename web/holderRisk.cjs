// A holder watch compares finalized observations only. Preserve account identities
// so a change in ranking cannot turn into an invented transfer or sale.
module.exports=function holderRisk(r,mint,key,u64) {
  const fail=()=>{throw Error("Invalid sample")};
  const fields=["mint_authority","freeze_authority","permanent_delegate","transfer_hook","pause_authority","transfer_fee_authority"];
  if(r?.cluster!=="mainnet-beta"||r.read_only!==true||r.status!=="sampled"||r.commitment!=="finalized"||
    r.mint!==mint||!Number.isSafeInteger(r.slot)||!Number.isSafeInteger(r.ranking_slot)||r.ranking_slot<1||
    r.slot<r.ranking_slot||r.slot-r.ranking_slot>150||!u64(r.mint_supply_base_units)||
    !Number.isInteger(r.decimals)||r.decimals<0||r.decimals>255||!r.controls||
    !Array.isArray(r.by_owner)||!r.by_owner.length||r.by_owner.length>20)fail();
  const controls={};
  for(const field of fields){
    const x=r.controls[field];
    if(x!==null&&!key(x,32))fail();
    controls[field]=x;
  }
  const supply=BigInt(r.mint_supply_base_units);
  if(!supply)fail();
  const share=n=>Number(n*10000n/supply);
  const accounts=[],seen=new Set(),owners=new Set();
  let total=0n,prev=supply;
  const by_owner=r.by_owner.map(row=>{
    if(!key(row.owner,32)||owners.has(row.owner)||!Array.isArray(row.accounts)||!row.accounts.length||row.accounts.length>20)fail();
    owners.add(row.owner);
    let n=0n;
    for(const a of row.accounts){
      if(!key(a.account,32)||seen.has(a.account)||a.account===mint||!u64(a.balance_base_units)||
         !BigInt(a.balance_base_units)||a.delegate!==null&&!key(a.delegate,32)||typeof a.frozen!=="boolean")fail();
      seen.add(a.account);n+=BigInt(a.balance_base_units);
      accounts.push({address:a.account,owner:row.owner,balance:a.balance_base_units,delegate:a.delegate,frozen:a.frozen});
    }
    if(n>prev||String(n)!==row.balance_base_units||share(n)!==row.share_bps)fail();
    total+=n; prev=n;
    return {owner:row.owner,share_bps:share(n),balance:String(n)};
  });
  const s=r.sample;
  if(total>supply||String(total)!==s.balance_base_units||share(total)!==s.share_bps||s.positive_accounts!==accounts.length||
     s.owner_authorities!==owners.size||!Number.isInteger(s.ranked_accounts)||s.ranked_accounts>20||s.ranked_accounts<accounts.length)fail();
  return {status:"sampled",mint,slot:r.slot,supply:String(supply),decimals:r.decimals,controls,
    coverage_bps:share(total),ranked_accounts:s.ranked_accounts,largest_bps:by_owner[0].share_bps,by_owner,accounts,
    limits:"Up to 20 accounts. Owner addresses can include vaults and custodians. Changes in a sample are not evidence of a sale or common ownership."};
};
