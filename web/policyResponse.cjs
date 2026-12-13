// Shared by the Directory and Lean MCP. Validate a complete, fresh response
// against the exact request before reporting a positive or negative result.
module.exports=function checkedResponse(s,request,evidence,now=Date.now()/1000) {
  const hex=t=>typeof t==="string"&&/^[0-9a-f]{64}$/.test(t);
  const key=t=>typeof t==="string"&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(t);
  const site="https://proofs.leanclient.app";
  const p={require_frozen:true,...request}, live=s?.finalized;
  if(!s||s.cluster!=="mainnet-beta"||s.address!==p.address||!s.policy||
      Object.keys(s.policy).length!==Object.keys(p).length||
      Object.keys(p).some(k=>JSON.stringify(s.policy[k])!==JSON.stringify(p[k]))||
      !Number.isSafeInteger(s.checked_at)||Math.abs(s.checked_at-now)>180||
      !Number.isSafeInteger(live?.slot)||live.slot<1||!hex(live.code_sha256)||
      !(live.frozen===true&&live.authority===null||live.frozen===false&&key(live.authority)))return false;
  const expected=[...(p.require_frozen?["immutable"]:[]),...(p.code_sha256?["code_sha256"]:[]),
    ...(p.amm_claims||[]).map(x=>"amm_claim:"+x),...(p.statement_hashes||[]).map(x=>"statement:"+x)];
  if(!Array.isArray(s.checks)||!expected.length||expected.length!==s.checks.length)return false;
  for (const [i,c] of s.checks.entries()) {
    if(!c||!["met","unmet","unknown"].includes(c.status))return false;
    const met=c.status==="met";
    switch(c.name) {
      case "immutable":
        if(expected[i]!==c.name||met!==live.frozen)return false;
        break;
      case "code_sha256":
        if(expected[i]!==c.name||met!==(live.code_sha256===p.code_sha256))return false;
        break;
      case "amm_claim": {
        if(expected[i]!=="amm_claim:"+c.id||p.address!==evidence.program)return false;
        const claim=evidence.claims.find(x=>x.id===c.id&&["source","compiled"].includes(x.kind));
        if(met!==(live.amm_release_match===true&&!!claim))return false;
        if(met&&(c.archive_sha256!==evidence.archiveSha256||c.release_sha256!==evidence.sha256||
           c.scope!==claim.kind||c.statement!==claim.statement||c.assumptions!==claim.assumptions||
           c.limits!==claim.limits||c.receipt!==site+"/amm-v2?property="+c.id))return false;
        break;
      }
      case "statement": {
        if(expected[i]!=="statement:"+c.statement_hash)return false;
        if(!met)break;
        const model=c.scope==="model", prefix=site+(model?"/proofs/":"/bounties/");
        if(!(model||c.scope==="signed statement")||typeof c.receipt!=="string"||!c.receipt.startsWith(prefix)||
          !(model?hex:key)(c.receipt.slice(prefix.length))||!hex(c.preflight)||!hex(c.verdict_sha256)||
          !(c.build_sha256===null||hex(c.build_sha256))||
          typeof c.sanity_satisfiable!=="boolean"||typeof c.sanity_discriminates!=="boolean")return false;
        break;
      }
      default:return false;
    }
  }
  const state=s.checks.some(c=>c.status==="unmet")?"unmet":s.checks.every(c=>c.status==="met")?"met":"unknown";
  return state===s.status;
};
