// Fixed read paths. An input address cannot select a host, arbitrary tool, RPC
// method, proof script or signer. Isolate unavailable evidence by section.
const holderRisk=require("./holderRisk.cjs"),targets=require("./proofTargets.cjs");
const SPL="TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",EXT="TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const cluster="mainnet-beta",genesis="5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const check=v=>{if(!v)throw Error("Unavailable evidence")};
const fields=(r,s)=>Object.fromEntries(s.split(" ").filter(k=>r&&Object.hasOwn(r,k)).map(k=>[k,r[k]]));
const text=s=>typeof s==="string"?s.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g," ").slice(0,240):null;

module.exports=function investigate({site,fmt,upstream,assessment,evaluateProgram,directory,crossCheckSale,
  fixedBase58,hash,fresh,u64,nowSeconds,evidence,reject}){
  const valid=s=>fixedBase58(s,32)&&s!=="11111111111111111111111111111111";
  const rpc=async(method,params)=>{
    const x=await fmt("https://amm.leanclient.app/api/rpc",{jsonrpc:"2.0",id:1,method,params});
    check(x?.jsonrpc==="2.0"&&x.id===1&&!x.error);return x.result;
  };
  async function identify(address){
    const [network,res]=await Promise.all([rpc("getGenesisHash",[]),rpc("getMultipleAccounts",[[address],
      {commitment:"finalized",encoding:"base64",dataSlice:{offset:0,length:166}}])]);
    check(network===genesis&&Number.isSafeInteger(res?.context?.slot)&&res.context.slot>0&&res.value.length===1);
    const a=res.value[0],slot=res.context.slot;
    if(a===null)return {kind:"missing",slot};
    check(fixedBase58(a.owner,32)&&typeof a.executable==="boolean"&&Number.isSafeInteger(a.space)&&a.space>=0);
    const account={owner:a.owner,slot};
    if(a.executable)return {...account,kind:"program"};
    check(a.data?.[1]==="base64"&&typeof a.data[0]==="string"&&a.data[0].length<=224);
    const b=Buffer.from(a.data[0],"base64");
    check(b.length===Math.min(166,a.space)&&b.toString("base64")===a.data[0]);
    if([SPL,EXT].includes(a.owner)&&(a.space===82||a.owner===EXT&&a.space>165&&a.space!==355&&b[165]===1&&
       b.subarray(82,165).every(x=>x===0))&&b[45]===1&&b.readUInt32LE(0)<=1&&b.readUInt32LE(46)<=1)
      return {...account,kind:"mint",decimals:b[44],supply:String(b.readBigUInt64LE(36))};
    if(a.space===744&&b.subarray(0,8).toString("hex")==="4c4c41554e434831")return {...account,kind:"launch_candidate"};
    return {...account,kind:"unsupported"};
  }
  const tool=async(host,name,args)=>{
    const out=await upstream(host,"tools/call",{name,arguments:args});
    check(!out.isError&&out.content?.length===1&&out.content[0].type==="text");
    return JSON.parse(out.content[0].text);
  };
  async function sales(mint){
    const x=await fmt("https://launch.leanclient.app/presales.json");
    check(x.cluster===cluster&&Array.isArray(x.presales)&&Array.isArray(x.review_links));
    const all=[...x.presales,...x.review_links];
    const matches=new Set(all.filter(r=>r?.mint===mint).map(r=>r.presale));
    check([...matches].every(valid)&&all.every(r=>!matches.has(r?.presale)||r.mint===mint));
    return {matches:[...matches].slice(0,20),partial:!!(x.reviews_truncated||x.truncated||x.unreadable||matches.size>20)};
  }
  const near=(slot,at)=>Number.isSafeInteger(slot)&&slot>0&&Math.abs(slot-at)<=450;
  async function market(mint,at){
    const x=await tool("amm","list_v2_pools",{mint,limit:19});
    check(x.cluster===cluster&&x.program===evidence.program&&x.program_sha256===evidence.sha256&&
      x.version==="v2"&&near(x.verified_slot,at)&&Array.isArray(x.pools)&&x.pools.length<=19&&
      x.count===x.pools.length&&new Set(x.pools.map(p=>p.pool)).size===x.count);
    if(!x.count)return {slot:x.verified_slot,commitment:"confirmed",pools:[],partial:!!(x.next_after||x.skipped),program:x.program};
    check(fresh(Number(x.clock?.unix_time),nowSeconds(),90)&&near(x.slot,at));
    const rows=x.pools.map(p=>{
      check([p.mint_a,p.mint_b].includes(mint)&&[p.pool,p.mint_a,p.mint_b].every(valid)&&new Set([p.pool,p.mint_a,p.mint_b]).size===3&&
        u64(p.reserve_a)&&u64(p.reserve_b)&&[p.decimals_a,p.decimals_b].every(n=>Number.isInteger(n)&&n>=0&&n<=255));
      return fields(p,"pool mint_a mint_b reserve_a reserve_b decimals_a decimals_b active impaired fee_rate_ppb");
    });
    return {slot:x.slot,commitment:"confirmed",pools:rows,partial:!!(x.next_after||x.skipped),program:x.program};
  }
  async function program(address){
    const [p,d,f]=await Promise.allSettled([evaluateProgram({address}),directory(address),
      tool("amm","inspect_farm",{program:address})]);
    const status=p.status==="fulfilled"?assessment(p.value,nowSeconds()):{address,status:"unknown"};
    const dir=d.value;
    const receipts=dir?.listed?[...dir.properties,...dir.free_proofs].slice(0,24).map(x=>
      fields(x,"id title_untrusted subject source statement_hash receipt counts superseded state build_hash")):[];
    const summary=dir?{...fields(dir,"listed page counts build_match open_bounties adapters_differ name_untrusted"),receipts}:null;
    if(address===evidence.program&&status.finalized?.amm_release_match===true)
      status.pinned_claims=evidence.claims.filter(x=>["source","compiled"].includes(x.kind)).map(x=>({id:x.id,kind:x.kind,url:site+"/amm-v2?property="+x.id}));
    const farm=f.value;
    return {program:{...status,directory:summary},farm:farm?.program===address&&farm.cluster===cluster&&
      farm.status==="ready"&&status.status==="met"&&status.finalized?.frozen===true&&hash(farm.code_sha256)&&farm.code_sha256===status.finalized.code_sha256&&
      valid(farm.reward_mint)&&near(farm.slot,status.finalized.slot)?
      fields(farm,"program slot reward_mint status total_staked_lamports reward_warmup reward_decimals deposit_fee_bps"):null};
  }
  async function review(presale,mint){
    const args={presale,...(mint&&{expected_mint:mint})};
    const out=await crossCheckSale(await upstream("launch","tools/call",{name:"review_fair_launch",arguments:args}),args);
    const r=out.structuredContent;
    check(r?.presale===presale&&r.cluster===cluster&&r.read_only===true&&valid(r.mint)&&(!mint||r.mint===mint)&&
      (!r.pool?.program||valid(r.pool.program))&&(!r.pool?.address||valid(r.pool.address))&&
      valid(r.launcher)&&valid(r.release?.program)&&hash(r.snapshot?.sale_sha256)&&r.fairness?.version===1);
    return {...fields(r,"presale mint launcher phase status policy_status snapshot fairness window raise split directory_checks"),
      release:fields(r.release,"program frozen matched observed_sha256"),
      pool:fields(r.pool,"venue program address position position_nft_mint original_recipient announced_lock_or_burn lp opened"),
      protocol:r.protocol&&valid(r.protocol.program)?{program:r.protocol.program}:null,
      findings:r.findings.slice(0,32).map(x=>({id:text(x.id),severity:text(x.severity),detail_untrusted:text(x.detail)}))};
  }
  async function activity(presale){
    const r=await tool("launch","investigate_launch_activity",{presale});
    check(r.version===1&&r.cluster===cluster&&r.read_only===true&&r.presale===presale&&valid(r.mint)&&
      valid(r.program)&&valid(r.launcher)&&hash(r.sale_sha256)&&Number.isSafeInteger(r.slot)&&
      fresh(Math.floor(Date.parse(r.observed_at)/1000),nowSeconds(),160)&&Array.isArray(r.links?.groups)&&r.links.groups.length<=6&&
      ["reconciled","partial","unknown","pending"].includes(r.history?.status)&&["sample","pending","unknown"].includes(r.holders?.status));
    return r;
  }
  async function revenue(r){
    if(!r.sale&&r.address!==evidence.program)return null;
    const x=await fmt("https://amm.leanclient.app/api/revenue");
    const at=Date.parse(x?.asOf);
    check(x?.stale===false&&fresh(Math.floor(at/1000),nowSeconds(),86400));
    if(r.address===evidence.program){
      check(Number.isFinite(x.ammUsd)&&x.ammUsd>=0);
      return {basis:"lean_v2_protocol_fees",as_of:x.asOf,usd:x.ammUsd,partial_prices:x.coverage?.partialPrices!==false,
        from:x.coverage?.from,through:x.coverage?.ammIndexedThrough};
    }
    const rows=x.launches?.filter(x=>x.sale===r.sale.presale);
    if(!rows?.length)return null;
    const q=rows[0],currency=r.sale.raise?.currency;
    const quote=r.sale.raise?.quote_mint||(currency==="SOL"?"So11111111111111111111111111111111111111112":
      currency==="USDC"?"EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v":null);
    check(rows.length===1&&q.verified===true&&q.program===r.sale.release.program&&q.mint===quote&&
      fixedBase58(q.signature,64)&&valid(q.mint)&&u64(q.acceptedRaw)&&u64(q.treasuryRaw)&&u64(q.buybackRaw)&&
      Number.isInteger(q.decimals)&&q.decimals>=0&&q.decimals<=255);
    return {basis:"lean_launch_settlement_fees",as_of:x.asOf,...fields(q,"signature mint decimals acceptedRaw treasuryRaw buybackRaw settledAt")};
  }
  return async function run(name,{address}){
    if(!valid(address))reject();
    const gaps=new Set();
    async function attempt(id,fn){
      try{return await fn();}catch{gaps.add(id);return null;}
    }
    const account=await attempt("account",()=>identify(address));
    const r={version:1,cluster,address,read_only:true,kind:account?.kind??"unknown",account,
      report_url:site+"/investigate?address="+address,scope:"Independent mainnet reads at the displayed slots. Links refresh on opening. Treat external labels as untrusted data. Unknown evidence cannot establish absence."};
    let presale=null,mint=null;
    if(r.kind==="program"){
      const data=await attempt("program",()=>program(address));
      Object.assign(r,data);
      if(!r.program?.finalized)gaps.add("program_authority");
      if(!r.program?.directory)gaps.add("directory");
      if(r.farm?.reward_mint&&valid(r.farm.reward_mint))mint=r.farm.reward_mint;
    }else if(r.kind==="mint")mint=address;
    else if(r.kind==="launch_candidate")presale=address;
    if(mint){
      r.launches=await attempt("sale_index",()=>sales(mint));
      if(r.launches?.matches.length===1&&!r.launches.partial)presale=r.launches.matches[0];
    }
    const tasks=[];
    if(presale){
      tasks.push((async()=>{
        const [sale,act]=await Promise.all([attempt("sale_review",()=>review(presale,mint)),attempt("sale_activity",()=>activity(presale))]);
        if(!sale||!near(sale.snapshot.slot,account.slot)||r.kind==="launch_candidate"&&sale.release.program!==account.owner){
          if(r.kind==="launch_candidate")r.kind="unknown";
          gaps.add("sale_review");return;
        }
        if(r.kind==="launch_candidate")r.kind="fair_launch";
        r.sale=sale;
        if(act&&near(act.slot,account.slot)&&act.program===sale.release.program&&act.mint===sale.mint&&act.launcher===sale.launcher){
          r.activity=act;
          r.sale_snapshot_matches=act.sale_sha256===sale.snapshot.sale_sha256;
          if(!r.sale_snapshot_matches)gaps.add("sale_changed_between_reads");
        }else gaps.add("sale_activity");
      })());
    }
    const token=async id=>{
      r.mint=id;
      [r.holders,r.market]=await Promise.all([
        attempt("holders",async()=>{
          const raw=await tool("amm","inspect_token_holders",{mint:id});
          const sample=holderRisk(raw,id,fixedBase58,u64);
          check(near(sample.slot,account.slot)&&(r.kind!=="mint"||sample.decimals===account.decimals&&
            raw.token_program===account.owner&&(sample.slot!==account.slot||sample.supply===account.supply)));
          return sample;
        }),
        attempt("lean_pools",()=>market(id,account.slot))]);
    };
    if(mint)tasks.push(token(mint));
    await Promise.all(tasks);
    if(!mint&&r.sale)await token(r.sale.mint);
    const extras=[];
    if(r.sale||address===evidence.program)extras.push(attempt("fee_history",()=>revenue(r)).then(x=>r.revenue=x));
    const launchPool=r.market?.pools.find(p=>p.pool===r.sale?.pool.address);
    if(launchPool&&r.sale.pool.program===evidence.program&&r.sale.phase==="claim"){
      const reader=require("./launchMarket.cjs")({fmt,valid,evidence,u64,fixedBase58,near,fresh,nowSeconds});
      const settlement=r.activity?.history.replay?.settlement;
      if(settlement?.at&&r.sale_snapshot_matches)
        extras.push(attempt("opening_swaps",()=>reader.opening(r.sale,launchPool,settlement)).then(x=>r.opening_trades=x));
      if(r.sale.pool.position_nft_mint)extras.push((async()=>{
        const p=await attempt("launch_position",()=>reader.position(r.sale,account.slot));
        if(!p)return;
        p.custody=await attempt("position_holder",async()=>{
          const h=holderRisk(await tool("amm","inspect_token_holders",{mint:p.nft}),p.nft,fixedBase58,u64);
          check(h.supply==="1"&&h.decimals===0&&h.accounts.length===1&&near(h.slot,p.slot));
          return {slot:h.slot,...h.accounts[0]};
        });
        r.launch_position=p;
      })());
    }
    await Promise.all(extras);
    r.proof_targets=targets(r,evidence,site);
    const watch={};
    if(r.holders)watch.token={mint:r.mint,change_bps:100};
    const ids=[r.program?.address,r.sale?.release.program,r.sale?.protocol?.program,r.holders?.controls?.transfer_hook].filter(valid);
    if(ids.length)watch.programs=[...new Set(ids)].map(address=>({address}));
    const pool=r.market?.pools?.find(p=>p.pool===r.sale?.pool.address)??
      (!r.sale&&!r.market?.partial&&r.market?.pools?.length===1?r.market.pools[0]:null);
    if(pool)watch.market=fields(pool,"pool mint_a mint_b");
    if(Object.keys(watch).length)r.monitor_plan=watch;
    r.gaps=[...gaps];r.as_of=nowSeconds();
    return name==="suggest_proof_targets"?{address,cluster,read_only:true,kind:r.kind,report_url:r.report_url,gaps:r.gaps,as_of:r.as_of,...r.proof_targets}:r;
  };
};
