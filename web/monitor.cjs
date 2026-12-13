// Hosted tools are stateless. A monitor runner owns scheduling, history and consent.
module.exports=function monitorTools({
  schema,addr,criteria,watch,group,bounded,statementKey,reserve,fieldsOnly,distinctBatch,
  validateWatch,validatePolicy,reject,fixedBase58,u64,integer,hash,nowSeconds,
  screenPrograms,monitorMarkets,marketResult,directory,upstream,evidence,site
}) {
  const cluster="mainnet-beta";
  const phases=["notice","open","filled","finalize","claim","refund","reclaimed"];
  const venues=["lean_amm_v2","lean_amm","raydium","meteora"];
  const sale=bounded({
    currency:{type:"string",enum:["SOL","USDC"]},venue:{type:"string",enum:venues},
    launcher:addr,require_wallet_cap:{type:"boolean"},max_flags:{type:"integer",minimum:0,maximum:100}
  },[]);
  const rules={
    programs:group(bounded({address:addr,...criteria},["address"])),
    launches:sale, market:watch, criteria:bounded(criteria,[]),
    liquidity_change_bps:{type:"integer",minimum:1,maximum:10000,default:500,
      description:"Notify on a cumulative change in either real reserve since the last alert."}
  };
  const exact={...addr,description:"Public address. Never provide signing material."};
  const amount={...reserve,description:"Exact positive quantity in raw token units."};
  const approval={
    wallet:exact,input_mint:addr,input_account:addr,output_account:addr,
    amount_in:amount,minimum_out:amount,review_sha256:statementKey,
    slippage_bps:{type:"integer",minimum:0,maximum:500},
    expires_at:{type:"integer",description:"Unix seconds. At most 24 hours ahead."},
    confirm_prepare:{type:"boolean",const:true,description:"User approved preparation of this exact unsigned instruction."}
  };
  const draft=bounded(approval,Object.keys(approval));
  const tools=[
    schema("plan_monitor","Validate a portable mainnet monitor. Choose programs, one v2 market or Fair Launch filters ({} for all). Call create_monitor separately to start it. An optional draft requires explicit approval. Planning alone does not start a monitor.",{...rules,draft}),
    schema("check_monitor","Sample a monitor once. Get program changes, proof identities, market conditions and matching Fair Launches for a single read. Unknown readings preserve the last good baseline. No draft or trading.",rules),
    schema("prepare_guarded_swap","Only after approval for this exact draft. Recheck the pinned Lean v2 market and every required program, quote and verify one unsigned classic SPL instruction. Price and proof criteria are off-chain filters. Simulate and obtain separate wallet approval.",{
      market:watch,criteria:rules.criteria,programs:rules.programs,draft
    },["market","draft"])
  ];
  const validKey=k=>fixedBase58(k,32)&&k!=="11111111111111111111111111111111";
  const within=(n,min,max)=>integer(n)!==null&&n>=min&&n<=max;
  function validate(a){
    fieldsOnly(a,tools[0].inputSchema.properties);
    const {programs,market,criteria:policy,launches,liquidity_change_bps:bps,draft:d}=a;
    if(programs!==undefined){
      distinctBatch(programs,"address");
      for(const p of programs){fieldsOnly(p,rules.programs.items.properties);validatePolicy(p);}
    }
    if(market!==undefined){
      validateWatch(market);
      fieldsOnly(policy===undefined?{}:policy,criteria);
      validatePolicy({address:evidence.program,...policy});
    } else if(policy!==undefined||bps!==undefined||d!==undefined)reject();
    if(bps!==undefined&&!within(bps,1,10000))reject();
    if(launches!==undefined){
      fieldsOnly(launches,sale.properties);
      const {currency,venue,launcher,require_wallet_cap:cap,max_flags:flags}=launches;
      if(currency!==undefined&&!["SOL","USDC"].includes(currency)||
         venue!==undefined&&!venues.includes(venue)||launcher!==undefined&&!validKey(launcher)||
         cap!==undefined&&typeof cap!=="boolean"||flags!==undefined&&!within(flags,0,100))reject();
    }
    if(!programs&&!market&&!launches)reject();
    if(d!==undefined){
      fieldsOnly(d,approval);
      const keys=[d.wallet,d.input_account,d.output_account,market.pool,market.mint_a,market.mint_b];
      if(!keys.every(validKey)||new Set(keys).size!==keys.length||
        ![market.mint_a,market.mint_b].includes(d.input_mint)||
        !u64(d.amount_in)||!BigInt(d.amount_in)||!u64(d.minimum_out)||!BigInt(d.minimum_out)||
        !hash(d.review_sha256)||!within(d.slippage_bps,0,500)||
        !within(d.expires_at,nowSeconds()+1,nowSeconds()+86400)||d.confirm_prepare!==true||
        policy?.require_frozen===false&&!policy.code_sha256)reject();
    }
  }

  async function tool(host,name,args){
    const r=await upstream(host,"tools/call",{name,arguments:args});
    if(r.isError||r.content?.length!==1||r.content[0].type!=="text")throw Error();
    return JSON.parse(r.content[0].text);
  }
  async function sales(filters){
    try {
      const r=await tool("launch","list_presales",{cluster});
      if(r.cluster!==cluster||r.unreadable!==0||!Array.isArray(r.presales)||
         r.count!==r.presales.length||r.count>1000)throw Error();
      const seen=new Set(),items=[];
      for(const row of r.presales){
        const {presale,launcher,phase,venue,wallet_cap_enforced:cap,flags}=row;
        const currency=typeof row.raised==="string"&&/ (SOL|USDC)$/.exec(row.raised)?.[1];
        if(!validKey(presale)||seen.has(presale)||!validKey(launcher)||!currency||
           !phases.includes(phase)||!venues.includes(venue)||typeof cap!=="boolean"||integer(flags)===null)throw Error();
        seen.add(presale);
        if(filters.currency&&currency!==filters.currency||filters.venue&&venue!==filters.venue||
           filters.launcher&&launcher!==filters.launcher||filters.require_wallet_cap&&!cap||flags>filters.max_flags)continue;
        items.push({presale,launcher,phase,currency,venue,wallet_cap_enforced:cap,flags,page:site+"/presales/"+presale});
      }
      return {status:"ok",items};
    } catch {return {status:"unknown"};}
  }
  async function receipts(address){
    try {
      const d=await directory(address,true);
      if(!d.listed)return {status:"unlisted"};
      const proofs=[
        ...d.free_proofs.map(p=>({id:p.id,statement_hash:p.statement_hash,source:"free",receipt:p.receipt})),
        ...d.properties.filter(p=>p.counts).map(p=>({
          id:p.record||p.bounty,statement_hash:p.statement_hash,source:"bounty",receipt:p.receipt
        }))
      ];
      if(proofs.length>512)throw Error();
      return {status:"ok",proofs};
    }catch{return {status:"unknown"};}
  }
  async function sample(a,discovery=true){
    const [screen,records,markets,launches]=await Promise.all([
      a.programs&&screenPrograms(a),discovery&&a.programs&&Promise.all(a.programs.map(p=>receipts(p.address))),
      a.market&&monitorMarkets({watches:[a.market],criteria:a.criteria}),a.launches&&sales(a.launches)
    ]);
    const programs=screen?.results.map((r,i)=>({...r,directory:records?.[i]}));
    const market=markets?.results[0],amm=markets?.program;
    const ready=!!market&&market.status==="met"&&(!programs||programs.every(p=>p.status==="met"));
    return {cluster,as_of:nowSeconds(),programs,launches,market,amm,ready,
      scope:"Launch and Directory discovery are informational. Only the market and explicit program checks gate a draft. Review proof scope and simulate separately."};
  }

  const token="TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
  function instruction(b,q,d,min){
    const forward=d.input_mint===q.mint_a;
    const vaults=forward?[q.vault_a,q.vault_b]:[q.vault_b,q.vault_a];
    const keys=[d.wallet,q.pool,q.authority,d.input_mint,q.output_mint,...vaults,d.input_account,d.output_account,token,token];
    // The two token program metas intentionally share an address. All
    // remaining metas and both program addresses must be distinct.
    if(!keys.every(validKey)||new Set([...keys,evidence.program]).size!==keys.length)throw Error();
    const data=Buffer.alloc(20);
    data[0]=3;data[1]=forward?0:1;
    data.writeBigUInt64LE(BigInt(d.amount_in),2);
    data.writeBigUInt64LE(BigInt(min),10);
    const data_base64=data.toString("base64");
    const ix=b.instruction;
    if(ix?.program_id!==evidence.program||ix.data_base64!==data_base64||
       !Array.isArray(ix.accounts)||ix.accounts.length!==keys.length)throw Error();
    const accounts=keys.map((pubkey,i)=>{
      const is_signer=i===0,is_writable=[0,1,5,6,7,8].includes(i),acc=ix.accounts[i];
      if(acc.pubkey!==pubkey||acc.is_signer!==is_signer||acc.is_writable!==is_writable)throw Error();
      return {pubkey,is_signer,is_writable};
    });
    return {program_id:evidence.program,data_base64,accounts};
  }
  async function prepare(a){
    const {market:w,draft:d}=a;
    const stop=reason=>({cluster,status:"blocked",reason});
    const report=await sample(a,false);
    if(!report.ready||report.market.review_sha256!==d.review_sha256)return stop("Market or program checks failed. Review current pool terms.");
    const args={pool:w.pool,input_mint:d.input_mint,amount_in:d.amount_in};
    const output=d.input_mint===w.mint_a?w.mint_b:w.mint_a;
    const acceptable=(r,slot)=>marketResult(w,r,report.amm,nowSeconds()).status==="met"&&
      r.builder_eligible===true&&r.review_sha256===d.review_sha256&&r.slot>=slot&&
      r.input_mint===d.input_mint&&r.output_mint===output&&r.amount_in===d.amount_in&&u64(r.amount_out);
    try {
      const q=await tool("amm","quote_v2_swap",{...args,slippage_bps:d.slippage_bps});
      if(!acceptable(q,report.market.slot)||q.slippage_bps!==d.slippage_bps)throw Error();
      const tolerance=BigInt(q.amount_out)*BigInt(10000-d.slippage_bps)/10000n;
      if(tolerance===0n||q.minimum_out!==String(tolerance)||BigInt(q.amount_out)<BigInt(d.minimum_out))
        return stop("Quote does not meet the minimum output.");
      const min=tolerance>BigInt(d.minimum_out)?String(tolerance):d.minimum_out;
      const b=await tool("amm","build_v2_swap",{...args,wallet:d.wallet,quote_slot:q.slot,
        review_sha256:d.review_sha256,minimum_out:min});
      if(!acceptable(b,q.slot)||b.wallet!==d.wallet||b.quote_slot!==q.slot||b.minimum_out!==min||
         BigInt(b.amount_out)<BigInt(min)||["authority","vault_a","vault_b"].some(k=>b[k]!==q[k]))throw Error();
      const ix=instruction(b,q,d,min);
      const now=nowSeconds();
      if(now>=d.expires_at||now-report.as_of>60||[report.amm,...(report.programs||[])].some(p=>now-p.checked_at>180)||!acceptable(b,q.slot))throw Error();
      return {cluster,status:"unsigned",...args,output_mint:output,minimum_out:min,amount_out:b.amount_out,
        quote_slot:q.slot,slot:b.slot,review_sha256:d.review_sha256,prepared_at:now,
        review_until:Math.min(now+60,d.expires_at),instruction:ix,
        review:"Decode and simulate independently. Only input and minimum output are encoded as trade limits. Off-chain criteria and the review deadline are not enforced on chain. Recheck before wallet approval."};
    }catch{return stop("Quote, account, timing or instruction validation failed. Review current terms and balances.");}
  }

  async function call(name,a){
    const spec=tools.find(t=>t.name===name)?.inputSchema;
    if(!spec)reject();
    fieldsOnly(a,spec.properties);
    if(spec.required.some(k=>!Object.hasOwn(a,k)))reject();
    validate(a);
    if(name==="plan_monitor")return {
      cluster,monitor:a,active:false,guide:site+"/agents#monitor",
      start:"create_monitor",alerts:"read_alerts",
      next:"Review the rules, get consent and pass monitor to create_monitor. The first read sets a baseline. Only an approved draft can prepare an unsigned swap on a later transition. Never signs or submits."
    };
    if(name==="check_monitor")return sample(a);
    return prepare(a);
  }
  return {tools,call,validate};
};
