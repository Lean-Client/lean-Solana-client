import {mountActivityGraph} from "./launchActivityGraph.js";
import {mountWatch} from "./investigationWatch.js";
const $=id=>document.getElementById(id);
const esc=x=>String(x??"").replace(/[&<>"']/g,k=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[k]);
const key=x=>typeof x==="string"&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const short=x=>x.slice(0,5)+"…"+x.slice(-5);
const account=x=>key(x)?`<a class="mono" title="${x}" href="https://explorer.solana.com/address/${x}" rel="noreferrer" target="_blank">${short(x)} ↗</a>`:"Unknown";
const tx=(x,label)=>typeof x==="string"&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x)?`<a href="https://explorer.solana.com/tx/${x}" rel="noreferrer" target="_blank">${esc(label)} ↗</a>`:"Unknown";
const date=x=>Number.isFinite(Date.parse(x))?new Date(x).toISOString().slice(0,19).replace("T"," ")+" UTC":"Unknown";
const pct=b=>Number.isInteger(b)&&b>=0&&b<=10000?(b/100).toFixed(2)+"%":"Unknown";
function units(v,n){
  if(!/^\d{1,36}$/.test(v)||!Number.isInteger(n)||n<0||n>255)return "Unknown";
  const s=String(v).padStart(n+1,"0"),dec=n?s.slice(-n).replace(/0+$/,""):"";
  return (n?s.slice(0,-n):s).replace(/\B(?=(\d{3})+(?!\d))/g,",")+(dec?"."+dec:"");
}
const interval=s=>!Number.isSafeInteger(s)||s<0?"Unknown":s===0?"Instant":[s>=3600?Math.floor(s/3600)+"h":"",s%3600>=60?Math.floor(s%3600/60)+"m":"",s%60?s%60+"s":""].filter(Boolean).join(" ");
const stats=items=>`<dl class="stats">${items.map(([k,v])=>`<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>`;
const line=(k,v)=>`<div class="line"><span>${esc(k)}</span><b>${v}</b></div>`;
const detail=(k,v)=>`<details><summary>${esc(k)}</summary>${v}</details>`;
const box=(id,title,body)=>`<section id="${id}" class="box"><h3>${esc(title)}</h3>${body}</section>`;
const label=k=>({lean_amm_v2:"Lean AMM v2",lean_amm:"Lean AMM",meteora_dlmm:"Meteora DLMM",pump_fun:"Pump.fun",claim:"Settled",notice:"Announced",refund:"Refunding"})[k]||
  String(k||"Unknown").replaceAll("_"," ").replace(/^\w/,x=>x.toUpperCase());
const sampleLink=(id,title)=>key(id)?`<a href="/investigate?address=${id}">${esc(title)} →</a>`:"";
const rows=xs=>xs.map(([k,v])=>line(k,v)).join("");
const publicReceipt=x=>typeof x==="string"&&/^https:\/\/leanclient\.app\/(?:proofs\/[a-f0-9]{64}|bounties\/[1-9A-HJ-NP-Za-km-z]{32,44})$/.test(x);
const usdc="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const symbol=x=>x==="So11111111111111111111111111111111111111112"?"SOL":x===usdc?"USDC":account(x);
async function call(name,args){
  const res=await fetch("/mcp",{method:"POST",credentials:"omit",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(58000),
    headers:{"Content-Type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})});
  if(!res.ok)throw Error();
  const m=await res.json(),out=m.result;
  if(m.id!==1||m.error||!out||out.isError)throw Error();
  return out.structuredContent??JSON.parse(out.content[0].text);
}
function programPanel(r){
  const p=r.program;
  if(!p)return "";
  const d=p.directory,f=p.finalized,c=d?.counts;
  const receipts=(d?.receipts||[]).filter(t=>publicReceipt(t.receipt));
  return box("code","Program controls and proof coverage",
    `<p>${account(p.address)} · ${d?.listed?"In the Directory":d?.listed===false?"Unlisted":"Directory unavailable"}</p>`+
    (f?`<p class="${f.frozen?"explain":"flag"}">${f.frozen?"The finalized deployment has no upgrade authority.":"The upgrade authority can replace the deployed code. Review it before relying on existing evidence."}</p>
    ${line("Upgrade authority",f.frozen?"None":account(f.authority))}
    ${line("Last deployment slot",esc(f.deploy_slot??"Unknown"))}
    ${line("Directory code hash",`<span class="mono">${esc(f.code_sha256)}</span>`)}
    <p class="sub">Finalized slot ${esc(f.slot)}. Upgrade status alone cannot rule out privileges inside the program.</p>`:
    '<p class="flag">Could not confirm the current deployment and upgrade authority.</p>')+
    (c?stats([["Model proofs",c.model],["Source proofs",c.source],["Bytecode proofs",c.bytecode],["Build comparison",label(d.build_match||"unknown")]]):"")+
    (p.pinned_claims?.length?`<p><a href="/amm-v2">Review ${p.pinned_claims.length} release-specific Lean AMM claims →</a> These are separate from Directory counts.</p>`:"")+
    (receipts.length?detail("Proof records · "+receipts.length,receipts.map(t=>line(t.title_untrusted||t.subject||"Statement",`<a href="${t.receipt}">${esc(t.subject||"Receipt")} ↗</a>`)).join("")):"")+
    `<p>Inspect the assumptions and replay the exact claim. A model proof may cover only a subset of the deployed code.</p>
    <a href="/p/${r.address}">Program in Directory →</a>`);
}
function farmPanel(r){
  if(!r.farm)return "";
  const f=r.farm,h=f.reward_warmup?.history,n=f.reward_decimals;
  if(h?.status!=="sampled")return box("farm","Early farm rewards","<p>Opening history could not be reconciled for this deployment.</p>");
  return box("farm","Did the first staker earn more?",
    `<p>The first ${tx(h.first_deposit?.signature,"deposit")} held ${units(h.first_deposit?.net_lamports,9)} net SOL alone for ${interval(h.first_stake_only_seconds)} before the ${tx(h.second_deposit?.signature,"second deposit")}.</p>
     <p class="explain">Modeled rewards per existing net SOL of stake. Each row compares the opening period with the next period of equal length.</p>
     <div class="chart"><b>Period</b><b>First</b><b>Next</b></div>`+
    ["1h","24h","48h"].map(k=>`<div class="chart"><span>${k}</span><span>${units(h.windows?.[k]?.first_per_sol_base_units,n)}</span><span>${units(h.windows?.[k]?.next_per_sol_base_units,n)}</span></div>`).join("")+
    `<p class="sub">Reward token ${account(f.reward_mint)}. Based on ${esc(h.coverage?.checkpoints)} historical checkpoints and the farm index. Individual payouts depend on stake timing and claims.</p>
    <a href="/farms">Inspect farm mechanics →</a>`);
}
function salePanel(r){
  const s=r.sale;
  if(!s)return r.launches?box("launch","Fair Launch history",
    (r.launches.matches.length?r.launches.matches.map(id=>line(short(id),sampleLink(id,"Open this sale"))).join(""):"<p>No exact mint match in the current Fair Launch index.</p>")+
    (r.launches.partial?"<p>The sale index is incomplete.</p>":"")):"";
  const a=r.activity,h=a?.history,f=s.fairness,z=h?.replay;
  const issue=a?.issuance;
  const mode={pro_rata:"Pro rata",first_come:"First come"}[f.allocation_mode]||"Unknown";
  return box("launch","Launch conditions",
    `<p>${account(s.presale)} · ${esc(label(s.phase))} · ${esc(label(s.pool?.venue||"unknown venue"))}</p>`+
    stats([["Advance notice",interval(f.notice_seconds)],["Scheduled window",interval(f.scheduled_window_seconds)],["Allocation",mode],["Wallet cap",s.raise?.wallet_cap_enforced?"Enabled":s.raise?.wallet_cap_enforced===false?"Off":"Unknown"]])+
    `<p class="${f.notice_seconds!=null&&f.notice_seconds<86400?"flag":"explain"}">${f.notice_seconds!=null&&f.notice_seconds<86400?"Less than a day of notice. ":""}${s.phase==="claim"&&f.allocation_mode==="pro_rata"?"Equal credited deposits earned equal shares, subject to rounding. Crossing the cap did not close contributions.":esc(f.early_access)}</p>
    ${line("Creator",account(s.launcher))}${line("Launch program",account(s.release.program))}
    ${s.protocol?line("Protocol allocation controller",account(s.protocol.program)):""}
    ${line("Opened or scheduled",esc(date(s.window?.opens)))}${line("Contribution deadline",esc(date(s.window?.closes)))}`+
    (s.findings?.length?detail("Review findings · "+s.findings.length,s.findings.map(x=>`<h4>${esc(label(x.id))}</h4><p>${esc(x.detail_untrusted)}</p>`).join("")):"")+
    `<p><a href="/presales/${s.presale}">Full sale terms and verification →</a></p>`)+
    (a?box("replay","Launch replay",
    (r.sale_snapshot_matches?"":'<p class="flag">Sale state changed between reads. Compare the two slots or refresh before combining figures.</p>')+
    `<p class="sub">Slot ${esc(a.slot)} · ${esc(date(a.observed_at))}</p>`+
    (h.status==="reconciled"?stats([["Wallets",h.wallets],["Credits",h.credits],["First 5 minutes",pct(h.first_5m_bps)],["Top 10 wallets",pct(h.top_10_bps)]])+
    "<p>Shares use gross credited deposits before refunds. Several addresses can belong to one person.</p>":"<p>Deposit history is pending or incomplete. Shares are unavailable.</p>")+
    (z?.status==="partial"?'<p class="flag">Payout history is partial. Only observed events are shown.</p>':"")+
    (issue?.status==="matched"||issue?.status==="mismatch"?detail("Issuance at announcement · "+issue.status,
      line("Supply before the transaction",units(issue.before_announcement_tx,issue.decimals))+
      line("Minted through announcement",units(issue.minted,issue.decimals))+
      line("Burned",units(issue.burned,issue.decimals))+
      line("In escrow afterward",units(issue.escrow_after_announcement_tx,issue.decimals))+
      `<p>${tx(issue.initialized.signature,"Mint")} · ${tx(issue.announcement.signature,"Announcement")}</p><p>Earlier minting can be routine setup. This check cannot establish earlier trading access.</p>`):
      `<p>Pre-announcement issuance ${issue?.status==="curve"?"is outside the scope of this curve review":"could not be confirmed"}.</p>`)+
    `<div id="activity"></div>`):"");
}
function mintPanel(r){
  if(!r.mint)return "";
  const h=r.holders;
  const summary=h?stats([["Sample coverage",pct(h.coverage_bps)],["Largest owner",pct(h.largest_bps)],["Accounts sampled",h.accounts.length],["Owner addresses",h.by_owner.length]])+
    `<p class="sub">Share of total minted supply at finalized slot ${h.slot}. A vault or exchange can hold assets for many people. One person can control several wallets.</p>`+
    h.by_owner.slice(0,8).map(x=>`<div class="bar">${account(x.owner)}<div class="track"><i style="width:${Math.max(0.3,Math.min(100,x.share_bps/100))}%"></i></div><b>${pct(x.share_bps)}</b></div>`).join("")+
    detail("Account permissions and balances",h.accounts.map(a=>line(short(a.address),`${account(a.address)} · ${units(a.balance,h.decimals)}${a.frozen?" · Frozen":""}${a.delegate?" · Delegate "+account(a.delegate):""}`)).join(""))+
    `<h4>Who has control?</h4><div class="pair">${rows(Object.entries(h.controls).map(([k,v])=>[label(k),v===null?"None":account(v)]))}</div>`+
    `<h4>Recent transfers between holders</h4>
     <p>Check direct SOL transfers and shared senders for up to four large owner addresses. This sample covers up to ten successful transactions per address over seven days.</p>
     <button type="button" id="trace">Check recent transfers</button>
     <div id="transfers" role="status"></div>`:
    `<p class="flag">Current supply concentration could not be verified. Review token support and account availability.</p>`;
  return box("holders","Supply and control",`<p>${r.farm?"Reward mint":"Mint"} ${account(r.mint)} · <a href="https://v2.bubblemaps.io/map?address=${r.mint}&amp;chain=solana" rel="noreferrer" target="_blank">Bubblemaps ↗</a> · <a href="https://app.insightx.network/atlas?network=sol" rel="noreferrer" target="_blank">InsightX Atlas ↗</a></p>`+summary);
}
function launchMarketPanel(r){
  const p=r.launch_position,o=r.opening_trades;
  let result="";
  if(p){
    const c=p.custody;
    result+=`<h4>Original launch position</h4>
    <p>${account(p.position)} · slot ${esc(p.slot)} · raw liquidity units</p>`+
    stats([["Permanently locked",units(p.permanent,0)],["Unlocked",units(p.unlocked,0)],["Vesting",units(p.vesting,0)]])+
    line("Position NFT",account(p.nft))+line("Current NFT holder",account(c?.owner))+
    (c?.delegate?line("NFT delegate",account(c.delegate)):"")+
    (c?`<p class="sub">Holder checked at finalized slot ${esc(c.slot)}. ${c.frozen?"The token account is frozen.":""}</p>`:"")+
    `<p class="sub">This covers one position under current program rules. Vesting can include releasable units. An NFT can carry fee rights while principal stays locked.</p>`;
  }
  if(o?.status==="indexed"){
    result+=`<h4>The first hour of trading</h4>`+stats([["Swaps",o.swaps],["In first minute",o.first_minute],["Buys",o.buys],["Sells",o.sells]])+
      `<p>Finalized swaps in the launch pool from ${date(new Date(o.start*1000).toISOString())}. One transaction may include several swaps.</p>`+
      line("Quote in on buys",units(o.quote_in,o.quote_decimals)+" "+symbol(o.quote_mint))+
      line("Gross quote out on sells",units(o.quote_gross_out,o.quote_decimals)+" "+symbol(o.quote_mint))+
      (o.examples.length?detail("Opening transactions",o.examples.map(x=>line("+"+(x.time-o.start)+"s · "+label(x.side),tx(x.signature,units(x.quote_base_units,o.quote_decimals)+" · instruction "+x.instruction))).join("")):"");
  }else if(o)result+=`<p>${o.status==="pending"?"Waiting for the completed first hour and index update.":"The opening trade history exceeded the review limit. Counts are unavailable."}</p>`;
  return result;
}
function liquidityPanel(r){
  if(!r.market&&!r.sale)return "";
  const m=r.market,p=r.sale?.pool;
  return box("liquidity","Liquidity and custody",
    (p?`<p>Launch venue · ${esc(label(p.venue||"Unknown"))} ${p.address?account(p.address):""}</p>
     <p>${esc(p.lp||"Current LP rights could not be determined.")}</p>
     ${p.original_recipient?line("Initial recipient",account(p.original_recipient)):""}
     <p class="sub">The initial terms may differ from the current position. Check the current owner and any upgrades.</p>`:"")+
    launchMarketPanel(r)+
    (!m?"<p>Lean pool readings are unavailable.</p>":
      `<h4>Lean AMM v2 reserves</h4>`+
      (m.pools.length?m.pools.map(x=>`<div class="line">${account(x.pool)}<b>${units(x.reserve_a,x.decimals_a)} ${symbol(x.mint_a)} + ${units(x.reserve_b,x.decimals_b)} ${symbol(x.mint_b)}</b>${x.impaired?"<span>Impaired</span>":x.active?"":"<span>Inactive</span>"}</div>`).join(""):"<p>No matching pool returned.</p>")+
      `<p class="sub">Confirmed slot ${esc(m.slot)}. ${m.partial?"Partial pool list. ":""}Other venues and virtual reserves are excluded.</p>`));
}
function revenuePanel(r){
  const v=r.revenue;
  if(!v&&!r.sale&&!r.program)return "";
  return box("fees","Revenue evidence",(!v?"<p>No verified revenue series available for this address.</p>":
    (v.basis==="lean_v2_protocol_fees"?`${line("Lean AMM v2 fees",v.usd.toLocaleString("en-US",{style:"currency",currency:"USD"}))}<p>From ${esc(date(v.from))} through ${esc(date(v.through))}. ${v.partial_prices?"Some prices may be missing.":""}</p>`:
      `${line("Accepted in settlement",units(v.acceptedRaw,v.decimals)+" "+symbol(v.mint))}
       ${line("Lean treasury fee",units(v.treasuryRaw,v.decimals)+" "+symbol(v.mint))}
       ${line("Lean buyback fee",units(v.buybackRaw,v.decimals)+" "+symbol(v.mint))}
       <p>${tx(v.signature,"Settlement receipt")} · These fees went to Lean. They do not measure the project’s recurring income.</p>`)+
    `<p class="sub">As of ${esc(date(v.as_of))} · <a href="/revenue">Protocol revenue →</a></p>`)+
    `<p>These observations cannot establish whether future earnings will cover obligations.</p>`);
}
function proofPanel(r){
  const ps=r.proof_targets.proposals;
  return box("questions","What should be proven next?",
    (ps.length?`<p>Proposed checks for this deployment. Review existing statements and assumptions before opening a bounty. Similar wording alone cannot establish coverage.</p>`+
    ps.map((p,i)=>detail(`${i+1}. ${p.topic}`,`<p><strong>${esc(p.statement)}</strong></p><p>${esc(p.why)} ${esc(p.assumptions)}</p><p>Program ${account(p.program)} · <a href="/p/${p.program}">Review proofs</a> · <a href="/invariants?new=1&amp;program=${p.program}">Propose an invariant →</a></p>`+
      p.related.filter(x=>/^[a-z0-9-]+$/.test(x.id)).map(x=>`<p>Related ${esc(x.scope)} claim · <a href="/amm-v2?property=${x.id}">${x.id}</a></p>`).join(""))).join(""):
    `<p>No project program was identified for scoped suggestions. Enter the executable address to check its deployment and Directory receipts.</p>`));
}
let cleanup=[],serial=0;
function clear(){for(const stop of cleanup.splice(0))if(typeof stop==="function")stop();}
async function trace(r,btn,node){
  btn.disabled=true;node.textContent="Checking signed transfers…";
  try{
    const t=await call("trace_holder_transfers",{mint:r.mint});
    if(!node.isConnected)return;
    if(t.mint!==r.mint||t.cluster!=="mainnet-beta"||t.read_only!==true||!["sampled","partial"].includes(t.status)||!Array.isArray(t.transfers))throw Error();
    node.innerHTML=`<p>${esc(t.coverage.owners_checked)} owners checked · ${esc(t.coverage.transactions_returned)} transactions returned · ${esc(label(t.status))}.</p>`+
      (t.transfers.length?t.transfers.map(x=>`<div class="line"><span>${account(x.from)} → ${account(x.to)}</span>${tx(x.signature,units(x.lamports,9)+" SOL")} <b>${esc(label(x.kind))}</b></div>`).join(""):"<p>No qualifying link was observed in this sample.</p>")+
      `<p class="sub">Transfers can be service payouts or fees. They do not establish shared control. This check excludes token transfers, indirect calls and unsupported transaction formats.</p>`;
    r.recent_transfers=t;
  }catch{node.textContent="Transfer history is unavailable. Try again later.";}
  finally{btn.disabled=false;}
}
function render(r){
  const el=$("report"),title={program:r.farm?"Farm program":"Solana program",mint:"Token mint",fair_launch:"Fair Launch",missing:"Account unavailable",unsupported:"Unsupported account",unknown:"Evidence unavailable"}[r.kind];
  const bad=["missing","unsupported","unknown"].includes(r.kind);
  el.innerHTML=`<div class="headline"><h2>${esc(title)}</h2>
    <div class="actions"><button id="copy">Copy live link</button><button id="download">Save JSON</button>${r.monitor_plan?'<a href="#watch">Watch changes ↓</a>':""}</div></div>
    <div class="stamp">${account(r.address)} · Solana mainnet · ${date(new Date(r.as_of*1000).toISOString())}</div>
    ${bad?'<p class="flag">Enter an existing token mint, executable program or Lean Fair Launch address. Wallets and token accounts are outside this review.</p>':""}
    ${r.gaps.length?`<p class="flag">Missing or inconsistent evidence · ${esc(r.gaps.map(label).join(", "))}. Refresh to retry.</p>`:""}
    <div id="jump"></div>`+(bad?"":programPanel(r)+farmPanel(r)+salePanel(r)+mintPanel(r)+liquidityPanel(r)+revenuePanel(r)+proofPanel(r))+
    `<section id="watch"></section><p class="note">This link refreshes on each visit. Save JSON to keep this reading. <a href="/docs#investigations">Method and limits →</a></p>`;
  el.hidden=false;
  const sections=[...el.querySelectorAll("section.box")];
  const titles={code:"Program",farm:"Farm",launch:"Launch",replay:"Wallets & replay",holders:"Supply",liquidity:"Liquidity",fees:"Fees",questions:"Proof ideas"};
  if(sections.length)$("jump").innerHTML=`<nav class="jump" aria-label="Report sections">${sections.map(s=>`<a href="#${s.id}">${titles[s.id]}</a>`).join("")}</nav>`;
  if($("activity")){
    try{cleanup.push(mountActivityGraph($("activity"),r.activity));}
    catch{$("activity").textContent="The transfer map is unavailable for this sample.";}
  }
  if($("trace"))$("trace").onclick=()=>trace(r,$("trace"),$("transfers"));
  cleanup.push(mountWatch($("watch"),r,call));
  $("copy").onclick=async e=>{
    const b=e.currentTarget;
    try{await navigator.clipboard.writeText(location.origin+"/investigate?address="+r.address);b.textContent="Link copied";}
    catch{b.textContent="Copy from address bar";}
  };
  $("download").onclick=()=>{
    const link=document.createElement("a");link.download=`lean-${r.address}-${r.as_of}.json`;
    link.href=URL.createObjectURL(new Blob([JSON.stringify(r,null,2)],{type:"application/json"}));
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1500);
  };
}
async function load(address,update){
  clear();const run=++serial;
  $("report").hidden=true;$("report").replaceChildren();$("address").value=address;
  if(!key(address)||address==="11111111111111111111111111111111"){
    $("status").className="";$("status").textContent=address?"Enter a complete public Solana address.":"";
    $("top").classList.remove("open");$("examples").hidden=false;$("submit").disabled=false;return;
  }
  if(update)history.pushState(null,"","/investigate?address="+address);
  $("top").classList.add("open");$("examples").hidden=true;
  const status=$("status");status.className="busy";status.textContent="Reading mainnet accounts and checking evidence…";$("submit").disabled=true;
  try{
    const r=await call("investigate",{address});
    if(run!==serial)return;
    if(r.address!==address||r.cluster!=="mainnet-beta"||r.read_only!==true||r.version!==1)throw Error();
    status.textContent="";render(r);
  }catch{
    if(run!==serial)return;
    status.textContent="The report could not load. Retry this address or choose an example.";
    $("examples").hidden=false;
  }finally{if(run===serial){status.className="";$("submit").disabled=false;}}
}
$("find").onsubmit=e=>{e.preventDefault();load($("address").value.trim(),true);};
const openPage=()=>load(new URLSearchParams(location.search).get("address")||"",false);
addEventListener("popstate",()=>{if((new URLSearchParams(location.search).get("address")||"")!==$("address").value)openPage();});
openPage();
