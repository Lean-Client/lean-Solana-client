// Shared by the Fair Launch detail and standalone investigation page.
// Callers verify the report's freshness and identity against the requested
// sale. This view needs no wallet, libraries, other stylesheets or requests.
const styles = `
:host{
  display:block;min-width:0;container-type:inline-size;
  --a:var(--activity-accent,#006758);--ink:var(--activity-ink,#182827);
  --muted:var(--activity-muted,#536260);--line:var(--activity-line,#dbe3df);
  --paper:var(--activity-paper,#fff);--tint:var(--activity-tint,#f5f7f3);
  font:14px/1.46 var(--sans,system-ui,sans-serif);font-variant-numeric:tabular-nums;
  color:var(--ink);text-align:left;overflow-wrap:anywhere
}
*{box-sizing:border-box;min-width:0}
button,select,a,summary{cursor:pointer;font:inherit}
button,select{border:1px solid var(--line);background:var(--paper);color:var(--ink);border-radius:9px}
a{color:var(--a);text-decoration:none;font-weight:600}
a:hover{text-decoration:underline}
:is(a,button,select,summary):focus-visible{outline:2px solid var(--a);outline-offset:2px}
p,ol,h4{margin:0}
h4,summary{font:650 16px/1.3 var(--display,var(--sans,system-ui,sans-serif));letter-spacing:-.01em}
p,.hint,time{color:var(--muted);font-size:13px}
.mono{font:550 13px/1.45 var(--mono,ui-monospace,monospace)}
section,details{padding:15px;border-radius:12px;border:1px solid var(--line);background:var(--paper)}
section+details{margin-top:8px}
.head,.facts,.pager,.row,.stamp,summary{display:flex;align-items:center;flex-wrap:wrap;gap:5px 12px;justify-content:space-between}
.head{margin-bottom:8px}
select{width:auto;max-width:100%;min-height:38px;font-size:14px;padding:4px 7px}
.facts{justify-content:flex-start;gap:3px 16px;margin-bottom:4px}
.facts strong{font-size:17px;line-height:1.2;letter-spacing:-.025em}
.chart{display:grid;align-items:center;gap:8px 14px;margin:10px 0}
.map{position:relative;isolation:isolate;justify-self:center;width:min(100%,284px);aspect-ratio:1}
.map.pair{aspect-ratio:2;width:min(100%,250px)}
.map.pair .center{height:68%}
.map svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.map line{stroke:var(--line);stroke-width:1.65;vector-effect:non-scaling-stroke}
.map line.active{stroke:var(--a);stroke-width:2.5}
.map circle{fill:none;stroke:var(--line);stroke-width:1;stroke-dasharray:2 4;vector-effect:non-scaling-stroke}
.center,.node{position:absolute;transform:translate(-50%,-50%);display:grid;place-items:center;border-radius:50%}
.center{top:50%;left:50%;height:34%;width:34%;align-content:center;
  background:var(--tint);border:1px solid var(--line);font-size:12px;color:var(--ink);font-weight:600}
.center span{font:500 11px/1.4 var(--mono,ui-monospace,monospace);color:var(--a)}
.node{width:clamp(30px,16%,44px);aspect-ratio:1;font-size:13px;padding:0;font-weight:650}
.node[aria-pressed=true]{border-color:var(--a);background:var(--a);color:var(--paper);box-shadow:0 0 0 4px var(--tint)}
.node:hover,.pager button:hover{border-color:var(--a)}
.evidence{border-radius:10px;background:var(--tint);padding:12px;display:grid;gap:7px}
.pager{flex-wrap:nowrap;font-weight:600;font-size:13px;gap:4px}
.pager button{height:38px;width:38px;flex-shrink:0;font-size:18px;line-height:1;color:var(--a)}
.sample{display:grid;gap:5px}
.sample button{min-height:38px;font-size:13px;padding:5px 8px;color:var(--a)}
.sample time{font-size:12px;margin-top:-5px}
.row{gap:0 6px;font-size:13px;color:var(--muted)}
.row b{color:var(--ink);font-size:14px;font-weight:600}
.stamp{font-size:12px;gap:0 10px;margin-top:3px}
.stamp a{font-size:13px}
.notes{margin:8px 0 0}
summary{list-style:none;gap:0}
summary::-webkit-details-marker{display:none}
summary::after{content:"+";font-size:20px;font-weight:500;color:var(--a)}
details[open] summary::after{content:"−"}
details p{margin-top:8px}
ol{list-style:none;padding:0;margin-top:13px}
li{position:relative;padding:2px 0 12px 19px;display:grid;gap:0 10px;align-items:baseline}
li:before{content:"";position:absolute;top:9px;left:1px;bottom:-10px;border-left:2px solid var(--line)}
li:last-child:before{display:none}
li:after{content:"";position:absolute;top:8px;left:-2px;width:8px;height:8px;border-radius:50%;background:var(--a)}
li.schedule:after{border:2px solid var(--muted);background:var(--paper);width:5px;height:5px}
li b{font-size:14px;font-weight:580}
li .stamp{margin:0}
.amounts{border-radius:8px;background:var(--tint);padding:10px 12px;display:grid;gap:4px}
@container (min-width:510px){
  .chart{grid-template-columns:minmax(0,1fr) minmax(227px,1fr);gap:clamp(8px,3cqw,32px)}
  li{grid-template-columns:minmax(0,1fr) auto}
  li .stamp{grid-column:1/-1;justify-content:flex-start}
}
@container (max-width:300px){
  section,details{padding:10px}.evidence{padding:9px}
  .center{font-size:11px}.center span{font-size:10px}
  .pager button{height:34px;width:34px}
  .pager span{font-size:12px;line-height:1.2;text-align:center}
  .sample time{font-size:11px}
}
`;

const count=n=>Number.isSafeInteger(n)&&n>=0;
const units=s=>typeof s==="string"&&/^(?:0|[1-9][0-9]{0,23})$/.test(s);
const short=s=>s.slice(0,4)+"…"+s.slice(-4);
const utc=s=>typeof s==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(s)&&
  Number.isFinite(Date.parse(s))?new Date(s).toISOString().slice(0,19).replace("T"," "):null;
const pct=n=>count(n)&&n<=10000?(n===0?"<0.01":n/100)+"%":null;
const plural=(n,word)=>n+" "+word+(n===1?"":"s");
function amount(s,decimals,symbol){
  if(!units(s)||!count(decimals)||decimals>255||!["SOL","USDC","SPL"].includes(symbol))return null;
  const v=s.padStart(decimals+1,"0");
  const whole=(decimals?v.slice(0,-decimals):v).replace(/\B(?=(\d{3})+(?!\d))/g,",");
  const fraction=decimals?("."+v.slice(-decimals)).replace(/\.?0+$/,""):"";
  return whole+fraction+" "+symbol;
}
function elapsed(n){
  if(!count(n))return null;
  const hours=Math.floor(n/3600), mins=Math.floor(n%3600/60), secs=n%60;
  return [hours?hours+"h":"",mins?mins+"m":"",secs||!n?secs+"s":""].filter(Boolean).join(" ");
}
// Validate the exact decoded byte length before deriving any explorer URL.
function base58(s,bytes){
  if(typeof s!=="string"||s.length<bytes||s.length>Math.ceil(bytes*1.37))return false;
  let n=0n;
  for(const c of s){
    const digit="123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".indexOf(c);
    if(digit<0)return false;
    n=n*58n+BigInt(digit);
  }
  return s.match(/^1*/)[0].length+(n?Math.ceil(n.toString(16).length/2):0)===bytes;
}
function add(parent,tag,text,cls){
  const el=document.createElement(tag);
  if(text!=null)el.textContent=text;
  if(cls)el.className=cls;
  parent.append(el);
  return el;
}
function link(parent,kind,key,text,cls){
  if(!base58(key,kind==="tx"?64:32))return;
  const a=add(parent,"a",text,cls);
  a.href="https://solscan.io/"+kind+"/"+key;
  a.target="_blank";
  a.rel="noopener noreferrer";
  a.title=key;
  return a;
}
function row(parent,label,value){
  const r=add(parent,"div",null,"row");
  add(r,"span",label);
  if(value!=null)add(r,"b",value);
  return r;
}
function receipt(parent,ref,label){
  if(!ref||!base58(ref.signature,64))return;
  const r=add(parent,"div",null,"stamp");
  const a=link(r,"tx",ref.signature,label+" ↗");
  a.setAttribute("aria-label",label+" on Solscan · "+short(ref.signature));
  if(count(ref.slot))add(r,"span","Slot "+ref.slot,"hint");
}

function transferSamples(report){
  const groups=report.links?.groups, n=report.history?.wallets;
  if(!Array.isArray(groups)||report.history?.status!=="reconciled"||!count(n))return [];
  return groups.slice(0,6).flatMap(g=>{
    const recipients=g?.recipients??g?.wallets?.length;
    const type=g?.kind==="creator"?"Creator":g?.kind==="participant"?"Contributor":g?.kind==="shared"?"Shared source":null;
    if(!type||!base58(g.source,32)||(g.kind==="creator"&&g.source!==report.launcher)||
      !Array.isArray(g.transfers)||!Array.isArray(g.wallets)||g.wallets.length>100||
      !count(recipients)||recipients>n||g.wallets.length>recipients)return [];
    const seen=new Set(), samples=[];
    for(const t of g.transfers.slice(0,12)){
      if(t?.from!==g.source||t.to===g.source||!g.wallets.includes(t.to)||!base58(t.to,32)||
        !base58(t.signature,64)||!units(t.lamports)||BigInt(t.lamports)<10000000n||seen.has(t.to))continue;
      seen.add(t.to);
      samples.push(t);
    }
    return samples.length?[{...g,type,recipients,samples}]:[];
  });
}

function groupNotes(group,replay){
  const e=group.evidence, notes=[];
  if(group.batch_transfers===true)notes.push("One transaction reached several recipients.");
  if(e&&group.recipients>1){
    if(count(e.first_deposit_span_seconds)){
      const span=e.first_deposit_span_seconds;
      notes.push(span?"First deposits spanned "+elapsed(span)+".":"First deposits shared the same block time.");
    }
    if(e.similar_first_amounts===true)notes.push("First deposits were within 1% of the largest initial amount.");
    if(e.above_single_wallet_cap===true){
      const cap=amount(e.single_wallet_cap_base_units,replay?.quote_decimals,replay?.currency);
      const combined=amount(e.combined_base_units,replay?.quote_decimals,replay?.currency);
      notes.push("Combined deposits"+(combined?" ("+combined+")":"")+" exceeded the highest observed one-wallet limit"+(cap?" ("+cap+")":"")+". This alone does not show a violation.");
    }
    if(count(e.overlap_wallets)&&e.overlap_wallets>0&&e.overlap_wallets<=group.recipients)
      notes.push(plural(e.overlap_wallets,"recipient")+(e.overlap_wallets===1?" appears":" appear")+" in other groups.");
  }
  return notes.join(" ");
}

function graph(root,groups,report){
  const section=add(root,"section");
  const head=add(section,"div",null,"head");
  add(head,"h4","Funding map");
  const host=add(section,"div");
  let select;
  if(groups.length>1){
    select=add(head,"select");
    select.setAttribute("aria-label","Funding source");
    groups.forEach((g,i)=>{
      add(select,"option",g.type+" · "+short(g.source)+" · "+plural(g.recipients,"wallet")).value=i;
    });
    select.onchange=()=>draw(groups[select.selectedIndex]);
  }
  function draw(g){
    host.replaceChildren();
    const facts=add(host,"div",null,"facts");
    const countLabel=add(facts,"div");
    add(countLabel,"strong",g.recipients);
    countLabel.append(g.recipients===1?" recipient":" recipients");
    const share=pct(g.combined_bps);
    if(share){
      const text=add(facts,"div");
      add(text,"strong",share);
      text.append(" of deposits");
    }
    const n=g.samples.length;
    add(host,"p",g.type+" · "+n+" of "+g.recipients+" "+(g.recipients===1?"recipient":"recipients")+" shown."+
      (n>1?" Pick a number to inspect a transfer.":""));
    const chart=add(host,"div",null,"chart");
    const pair=n<=2, centerX=n===1?26:50, centerY=pair?25:50;
    const map=add(chart,"div",null,pair?"map pair":"map");
    map.setAttribute("role","group");
    map.setAttribute("aria-label","Sample transfers from "+short(g.source)+" to contributors");
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox",pair?"0 0 100 50":"0 0 100 100");
    svg.setAttribute("aria-hidden","true");
    map.append(svg);
    function shape(tag,attrs){
      const el=document.createElementNS(svg.namespaceURI,tag);
      for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
      svg.append(el);
      return el;
    }
    if(!pair)shape("circle",{cx:50,cy:50,r:40});
    const center=link(map,"account",g.source,"Sender","center");
    center.style.left=centerX+"%";
    center.setAttribute("aria-label",g.type+" "+g.source+" on Solscan");
    add(center,"span",g.source.slice(0,3)+"…"+g.source.slice(-3));
    const nodes=g.samples.map((t,i)=>{
      const angle=2*Math.PI*i/n;
      const x=pair?(n===1?78:i?90:10):50+40*Math.sin(angle);
      const y=pair?25:50-40*Math.cos(angle);
      const line=shape("line",{x1:centerX,y1:centerY,x2:x,y2:y});
      const button=add(map,"button",i+1,"node");
      button.type="button";
      button.style.left=x+"%";
      button.style.top=(pair?50:y)+"%";
      button.title=t.to+" · "+amount(t.lamports,9,"SOL");
      button.setAttribute("aria-label","Recipient "+(i+1)+" · "+short(t.to)+" · "+amount(t.lamports,9,"SOL"));
      button.onclick=()=>pick(i);
      button.onkeydown=event=>{
        const jump={ArrowLeft:i-1,ArrowRight:i+1,ArrowDown:i+1,ArrowUp:i-1,Home:0,End:n-1}[event.key];
        if(!Number.isInteger(jump))return;
        event.preventDefault();
        pick(jump);
        nodes[selected].button.focus();
      };
      return {line,button};
    });
    const evidence=add(chart,"div",null,"evidence");
    let selected=0, page;
    if(n>1){
      const pager=add(evidence,"div",null,"pager");
      const move=(label,step,arrow)=>{
        const btn=add(pager,"button",arrow);
        btn.type="button";
        btn.setAttribute("aria-label",label+" transfer");
        btn.onclick=()=>pick(selected+step);
      };
      move("Previous",-1,"←");
      page=add(pager,"span");
      move("Next",1,"→");
    }
    const sample=add(evidence,"div",null,"sample");
    sample.setAttribute("aria-live","polite");
    sample.setAttribute("aria-atomic","true");
    function pick(index){
      selected=(index+n)%n;
      nodes.forEach(({button,line},i)=>{
        button.setAttribute("aria-pressed",String(i===selected));
        button.tabIndex=i===selected?0:-1;
        line.classList.toggle("active",i===selected);
      });
      const t=g.samples[selected];
      if(page)page.textContent="Transfer "+(selected+1)+"/"+n;
      sample.replaceChildren();
      link(row(sample,"Sender"),"account",g.source,short(g.source)+" ↗","mono");
      link(row(sample,"Recipient "+(selected+1)),"account",t.to,short(t.to)+" ↗","mono");
      row(sample,"Received",amount(t.lamports,9,"SOL"));
      if(utc(t.at))add(sample,"time",utc(t.at)+" UTC").dateTime=t.at;
      const replay=report.history.replay;
      const first=amount(t.first_deposit_base_units,replay?.quote_decimals,replay?.currency);
      if(first){
        row(sample,"First deposit",first);
        if(utc(t.first_deposit_at))add(sample,"time",utc(t.first_deposit_at)+" UTC").dateTime=t.first_deposit_at;
      }
      if(units(t.deposit_lamports))row(sample,"Total deposited",amount(t.deposit_lamports,9,"SOL"));
      receipt(sample,t,"View transfer");
      const largest=report.history.largest;
      const credit=Array.isArray(largest)&&largest.slice(0,10).find(entry=>entry?.wallet===t.to)?.first;
      const ref=credit?.signature===t.first_deposit_signature||!t.first_deposit_signature?credit:{signature:t.first_deposit_signature};
      if(ref)receipt(sample,ref,"View first deposit");
      const other=groups.findIndex(o=>o!==g&&o.samples.some(x=>x.to===t.to));
      if(other>=0){
        const cross=add(sample,"button","Also received from "+short(groups[other].source)+" →");
        cross.type="button";
        cross.onclick=()=>{
          select.selectedIndex=other;
          const dest=groups[other];
          draw(dest);
          const target=host.querySelectorAll(".node")[dest.samples.findIndex(x=>x.to===t.to)];
          target.click();
          target.focus();
        };
      }
    }
    pick(0);
    const notes=groupNotes(g,report.history.replay);
    if(notes)add(host,"p",notes,"notes");
  }
  draw(groups[0]);
  const links=report.links;
  const total=count(links.group_count)&&links.group_count>groups.length?"Showing "+groups.length+" of "+links.group_count+" sources. ":"";
  add(section,"p",total+"Largest direct transfer observed per recipient, at least 0.01 SOL in the 24h before their first deposit. Shares count recipients’ gross deposits and may overlap. Fees and exchange withdrawals can link unrelated wallets.","notes");
}


function timeline(root,h,expanded){
  const replay=h.replay||{};
  const full=h.status==="reconciled";
  const details=add(root,"details");
  details.open=expanded;
  add(details,"summary","Launch timeline");
  const state=({settled:"Settled",refundable:"Refundable",reclaimed:"Reclaimed",pending:"Pending"})[replay.outcome];
  const status=replay.status==="reconciled"?"Sale counters matched":
    replay.status==="pending"?"Deposits pending":replay.status==="partial"?"Partial history":"History unavailable";
  add(details,"p",(typeof state==="string"?state+" · ":"")+status+". Times are UTC. Block times are approximate.");
  if(replay.status==="partial")add(details,"p","Only observed transactions are shown. Events may be missing and counts are lower bounds.");
  const list=add(details,"ol");
  function event(title,ref,at,extra,schedule=false){
    const tx=base58(ref?.signature,64), date=utc(at)??utc(ref?.at);
    if(!tx&&!date)return;
    const li=add(list,"li",null,schedule?"schedule":"");
    add(li,"b",title);
    if(date)add(li,"time",date).dateTime=typeof at==="string"&&utc(at)?at:ref.at;
    if(tx)receipt(li,ref,"Transaction");
    if(extra)add(li,"span",extra,"hint");
  }
  event("Announced",replay.announcement??h.announcement,replay.announced_at);
  event("Scheduled opening",null,replay.opens_at,null,true);
  if(full){
    // One credit can hit several milestones. Group by exact instruction, so
    // neither repeated signatures nor adjacent slots imply extra deposits.
    const credits=new Map();
    const credit=(ref,label)=>{
      if(!base58(ref?.signature,64))return;
      const key=ref.signature+"-"+String(ref.instruction);
      if(!credits.has(key))credits.set(key,{ref,labels:[]});
      const entry=credits.get(key);
      if(count(ref.seconds))entry.seconds=ref.seconds;
      entry.labels.push(label);
    };
    credit(replay.first_credit??h.first_credit,"First deposit");
    const firstCome=h.capacity_rule==="stop_at_hard_cap";
    for(const p of [10,50,100]){
      const m=h.cap_milestones?.[p];
      credit(m,p===100&&firstCome?"Full":p+"% of hard cap");
    }
    credit(replay.last_credit??h.last_credit,"Latest observed deposit");
    for(const {ref,labels,seconds} of credits.values()){
      const duration=elapsed(seconds);
      const notes=duration?[duration+" from opening"]:[];
      if(labels.includes("100% of hard cap")&&h.capacity_rule==="continue_and_refund_excess")
        notes.push("Pro rata contributions can continue past the hard cap.");
      event(labels.join(" · "),ref,null,notes.join(" · "));
    }
  }
  const after=[];
  if(utc(replay.scheduled_end_at))after.push(["Scheduled end",null,replay.scheduled_end_at,null,true]);
  if(replay.outcome==="settled")after.push(["Settlement",replay.settlement,replay.settled_at]);
  if(replay.outcome==="reclaimed")after.push(["Reclaim",replay.reclaim]);
  if(count(replay.claims_observed)&&replay.claims_observed>0)
    after.push(["First observed claim",replay.first_claim,null,plural(replay.claims_observed,"claim")+" observed"]);
  if(count(replay.refunds_observed)&&replay.refunds_observed>0)
    after.push(["First observed refund",replay.first_refund,null,plural(replay.refunds_observed,"refund")+" observed"]);
  after.sort((a,b)=>{
    if(count(a[1]?.slot)&&count(b[1]?.slot))return a[1].slot-b[1].slot||
      (a[1].transaction_index??0)-(b[1].transaction_index??0);
    const x=utc(a[2])??utc(a[1]?.at), y=utc(b[2])??utc(b[1]?.at);
    return x&&y?x.localeCompare(y):0;
  });
  for(const args of after)event(...args);
  if(!list.childElementCount)list.remove();
  const fmt=s=>amount(s,replay.quote_decimals,replay.currency);
  const gross=fmt(replay.gross_base_units);
  if(gross){
    const rows=add(details,"div",null,"amounts");
    if(replay.currency==="SPL"&&base58(replay.quote_mint,32))
      link(row(rows,"Quote token"),"account",replay.quote_mint,short(replay.quote_mint)+" ↗","mono");
    row(rows,"Gross deposits",gross);
    const accepted=fmt(replay.accepted_base_units), excess=fmt(replay.excess_base_units);
    if(replay.outcome==="settled"&&accepted&&excess&&
        BigInt(replay.accepted_base_units)+BigInt(replay.excess_base_units)===BigInt(replay.gross_base_units)){
      row(rows,"Accepted before fees",accepted);
      row(rows,"Excess before rounding",excess);
      add(details,"p","Excess returns with claims. Actual amounts depend on per-receipt rounding.");
    }
    const back=fmt(replay.recorded_quote_back_base_units);
    if(back)row(rows,"Returns recorded",back);
    if(units(replay.receipts_open))row(rows,"Open receipts",replay.receipts_open);
    add(details,"p","Returns reflect the program’s counters. Wallet balances can differ after transfers and fees.");
  }
}

// Mount into a dedicated, empty container. The caller owns loading, retries and
// report validation. Retiring a mount leaves no window handlers or timers.
export function mountActivityGraph(container,report){
  const host=document.createElement("div");
  const root=host.attachShadow({mode:"open"});
  add(root,"style",styles);
  if(report?.cluster!=="mainnet-beta"||report.read_only!==true||!report.history){
    add(root,"p","Launch activity unavailable.");
  }else{
    const groups=transferSamples(report);
    if(groups.length)graph(root,groups,report);
    else add(root,"p",report.links?.wallets_checked||report.links?.sources_checked?
      "No funding links to display in this sample. Other links may exist.":"Funding links could not be checked.");
    timeline(root,report.history,!groups.length);
  }
  container.replaceChildren(host);
  return ()=>host.remove();
}
