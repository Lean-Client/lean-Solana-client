// Suggestions are review questions. Title matching is never used as a proof.
module.exports=function suggest(r,amm,site){
  const proposals=[];
  const add=(program,topic,statement,why,assumptions,related=[])=>{
    if(!program)return;
    proposals.push({program,topic,statement,why,assumptions,coverage:"needs_review",related,
      directory:site+"/p/"+program,propose:site+"/invariants?new=1&program="+program,
      replay:{tool:"get_program_proofs",arguments:{address:program}}});
  };
  const s=r.sale,program=r.program?.address,token=r.holders?.controls,history=r.activity?.history;
  if(s){
    const id=s.release.program;
    add(id,"Opening time","Every successful contribution reads a chain time at or after the recorded opening and before the close.",
      "Advance notice alone does not establish equal access.","Include every deposit instruction, CPI and boundary timestamp.");
    if(s.fairness?.allocation_mode==="pro_rata")
      add(id,"Allocation parity","Equal credited balances in the same settled sale produce equal token entitlements, regardless of deposit order.",
        "Check the effect of oversubscription and per-receipt rounding.","Use net credits after transfer fees and the deployed integer arithmetic.");
    else if(s.fairness?.allocation_mode==="first_come")
      add(id,"Capacity","No successful deposit credits more than the remaining hard cap, even when two deposits arrive in the same slot.",
        "Late deposits may be clipped or refused.","Compare serialized instruction order and partial fills.");
    if(s.raise?.wallet_cap_enforced)
      add(id,"Receipt limit","Every accepted top-up respects the per-address cap at that instruction, including changes in the cap as deposits grow.",
        "Repeated deposits need a cumulative bound.","A per-address rule cannot establish a per-person limit.");
    add(id,"Refund accounting","Across every ordering of claims and refunds, each receipt pays at most once and the vault covers outstanding entitlements.",
      history?.replay?.refunds_observed?"Refunds were observed in the replay.":"Refunds and claims can occur in different orders.",
      "Separate expired, reclaimed and successful sales. Include token rounding and a failed transfer.");
    if(s.pool?.announced_lock_or_burn&&s.pool.program)
      add(s.pool.program,"Liquidity custody","No reachable instruction can redeem locked principal before its recorded unlock condition.",
        "A fee claim must preserve locked principal.","Check position transfers, delegated signing, emergency calls and program upgrades.");
    if(s.protocol?.program)
      add(s.protocol.program,"Protocol handover","The receiving program can spend launch assets only for the declared allocation and cannot sign an unrestricted withdrawal.",
        "Launch code cannot constrain every path in a separate receiver.","Pin the receiving executable and its signer seeds.");
  }
  if(token?.transfer_hook&&token.transfer_hook!=="11111111111111111111111111111111")add(token.transfer_hook,"Transfer access","Every permitted transfer succeeds independently of the recipient identity under identical balances and account preconditions.",
    "An extension can run separate code on transfer.","Define policy exemptions and required extra accounts first.");
  if(program===amm.program){
    const refs=ids=>ids.map(id=>amm.claims.find(c=>c.id===id)).filter(Boolean).map(c=>({id:c.id,scope:c.kind,url:site+"/amm-v2?property="+c.id}));
    add(program,"Reserve coverage","Every supported swap and fee claim leaves both vaults covering real reserves, unclaimed LP fees and protocol fees.",
      "Real and virtual reserves have different roles.","Check each curve, input direction and Token-2022 net receipt. Compare against the exact release.",refs(["source-solvent","compiled-swap-source-solvent"]));
    add(program,"Locked principal","A sequence of position splits, transfers and fee claims cannot shorten a lock or increase withdrawable principal.",
      "A single lock transition does not cover every instruction sequence.","Check rounding, delegated position authority and all unlock conditions.",refs(["source-lock-step-ok","compiled-all-locked"]));
  }else if(r.farm?.status==="ready"){
    add(program,"Early emissions","Cumulative issuance is bounded at 1, 24 and 48 hours after the first nonzero stake, including intervals with no stake.",
      "A small early stake can earn a large fraction of rewards.","Derive numerical bounds from the deployed schedule and test exact boundaries.");
    add(program,"Exit independence","A valid full withdrawal returns principal even if an independent reward transfer is unavailable.",
      "A reward dependency can block an exit.","State any required token accounts and failure assumptions. Check if the property actually holds.");
  }else if(program&&!s){
    add(program,"Account authorization","Every privileged state change requires the designated current signer and accounts owned by the expected programs.",
      "Review each writable account and cross-program call.","Identify privileged instructions, authority rotation and valid account layouts in source first.");
    add(program,"Asset accounting","For every instruction that controls funds, total outflows never exceed the caller’s entitlement plus explicitly authorized fees.",
      "Applicable only if the program has custody.","Define the entitlement, asset types, fee bounds and rounding from source before submission.");
  }
  return {proposals,scope:"Candidates for review. Check applicability and existing receipts against the exact deployment. A related claim is not proof of the full statement. No bounty created."};
};
