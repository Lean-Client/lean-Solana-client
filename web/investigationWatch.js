// Optional hosted monitor for one public investigation. All handle-bearing
// messages go through the caller's MCP POST transport. No URL or logging.
const css=`
:host{display:block;color:var(--activity-ink,#182827);font:14px/1.5 var(--sans,system-ui,sans-serif);
  --a:var(--activity-accent,#006758);--line:var(--activity-line,#dbe3df);--muted:var(--activity-muted,#536260);
  --bg:var(--activity-paper,#fff);--tint:var(--activity-tint,#f5f7f3);container-type:inline-size;overflow-wrap:anywhere}
*{box-sizing:border-box;min-width:0}
section{padding:20px;border:1px solid var(--line);border-radius:14px;background:var(--bg)}
h3,p,ol{margin:0}
h3{font:650 18px/1.3 var(--display,var(--sans,system-ui,sans-serif));letter-spacing:-.02em}
p,time{color:var(--muted);font-size:13px}
p{margin-top:6px}
small{font-size:12px;display:block;color:var(--muted);margin-top:8px}
.head,.buttons,li{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px 12px}
.buttons{justify-content:flex-start;gap:7px;margin-top:13px}
button,select{border:1px solid var(--line);background:var(--bg);color:inherit;padding:7px 12px;border-radius:8px;min-height:40px;
  font:inherit;font-weight:550;cursor:pointer}
button:hover,select:hover{border-color:var(--a)}
:focus-visible{outline:2px solid var(--a);outline-offset:2px}
button:disabled,select:disabled{opacity:.6;cursor:wait}
.primary{background:var(--a);color:var(--bg);border-color:var(--a)}
.remove{color:#9b3623}
.badge{font-weight:600;font-size:12px;border-radius:6px;padding:4px 9px;background:var(--tint);color:var(--a)}
.warn{color:#8c460a}
ol{list-style:none;padding:0;margin-top:10px}
li{padding:9px 0;border-top:1px solid var(--line);gap:2px 12px}
time{font-variant-numeric:tabular-nums;white-space:nowrap}
details{margin-top:9px}
summary{font-size:13px;cursor:pointer;color:var(--a);font-weight:600;width:fit-content}
[role=status]:empty{display:none}
@container(max-width:460px){section{padding:14px}.buttons{gap:6px}button,select{padding:7px 10px}li{display:grid}}
`;
const handle=id=>typeof id==="string"&&/^[a-f0-9]{64}$/.test(id);
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const validTime=n=>integer(n)&&n>0&&n<1e11;
const when=n=>validTime(n)?new Date(n*1000).toISOString().slice(0,16).replace("T"," ")+" UTC":"Unknown";
const quantity=n=>typeof n==="string"&&/^[0-9]{1,20}$/.test(n);
const addr=a=>typeof a==="string"&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a);
const short=a=>a.slice(0,4)+"…"+a.slice(-4);
const bps=n=>integer(n)&&n<=10000;
const statuses=new Map([["queued","Awaiting baseline"],["active","Monitoring"],["paused","Paused"],
  ["stale","Delayed"],["degraded","Partial coverage"]]);

// Construct only the three supported read-only rules. Never forward arbitrary
// report fields, including a draft, outside callbacks or wallet instructions.
function rules(plan){
  if(!plan||typeof plan!=="object")return null;
  const monitor={};
  if(plan.token){
    const {mint,change_bps=100}=plan.token;
    if(!addr(mint)||!bps(change_bps)||!change_bps)return null;
    monitor.token={mint,change_bps};
  }
  if(plan.programs){
    if(!Array.isArray(plan.programs)||!plan.programs.length||plan.programs.length>4||
      !plan.programs.every(p=>addr(p?.address)))return null;
    monitor.programs=plan.programs.map(({address})=>({address}));
    if(new Set(monitor.programs.map(p=>p.address)).size!==monitor.programs.length)return null;
  }
  if(plan.market){
    const {pool,mint_a,mint_b}=plan.market;
    if(![pool,mint_a,mint_b].every(addr)||new Set([pool,mint_a,mint_b]).size!==3)return null;
    monitor.market={pool,mint_a,mint_b};
  }
  return Object.keys(monitor).length?monitor:null;
}
function scope(plan){
  const lines=[];
  if(plan.token)lines.push("Token "+short(plan.token.mint)+" · supply, controls and sampled holdings. Balance alerts start at "+plan.token.change_bps/100+"% of supply.");
  if(plan.programs)lines.push("Code, authority and proof records for "+plan.programs.map(p=>short(p.address)).join(", ")+".");
  if(plan.market)lines.push("Lean v2 pool "+short(plan.market.pool)+" · terms and changes of at least 5% in either reserve.");
  return lines.join(" ");
}
function tokenAmount(n,d){
  if(!quantity(n)||!integer(d)||d>18)return null;
  const s=n.padStart(d+1,"0");
  return d?s.slice(0,-d)+("."+s.slice(-d)).replace(/\.?0+$/,""):s;
}
function reserveDelta(name,old,next){
  if(!quantity(old)||!quantity(next)||BigInt(old)===0n)return null;
  const diff=(BigInt(next)-BigInt(old))*10000n/BigInt(old);
  return name+" "+(diff>0?"+":"")+Number(diff)/100+"%";
}
function describe(e){
  const target=addr(e.address)?" · "+short(e.address):"";
  switch(e.kind){
    case "baseline":return "Monitoring started. First readings set a baseline.";
    case "sampling_gap":return "Gap in observations since "+when(e.since);
    case "unavailable":return "A data source became unavailable";
    case "recovered":return "A data source recovered";
    case "program_changed":return "Program deployment changed"+target;
    case "authority_changed":return (e.frozen===true?"Upgrade authority revoked":"Upgrade authority changed")+target;
    case "program_policy":return "Program check changed"+target;
    case "directory_changed":return "Directory record changed"+target;
    case "new_proof":return "New proof record"+target;
    case "proofs_removed":return "Proof records removed"+(integer(e.count)?" · "+e.count:"")+target;
    case "token_controls_changed":return "Token controls changed";
    case "supply_changed":{
      const from=tokenAmount(e.previous,e.decimals),to=tokenAmount(e.current,e.decimals);
      return "Token supply changed"+(from&&to?" · "+from+" → "+to:"");
    }
    case "concentration_changed":return "Largest sampled owner share changed"+
      (bps(e.previous_bps)&&bps(e.current_bps)?" · "+e.previous_bps/100+"% → "+e.current_bps/100+"%":"");
    case "account_controls_changed":return "Sampled account permissions changed";
    case "large_balance_changed":return "Large account balance changed";
    case "sample_membership_changed":return "Top token accounts changed";
    case "pool_terms":return "Pool terms changed";
    case "market_policy":return "Pool check changed";
    case "liquidity_changed":{
      const deltas=[reserveDelta("A",e.previous?.a,e.reserve_a),reserveDelta("B",e.previous?.b,e.reserve_b)].filter(Boolean);
      return "Pool reserves changed"+(deltas.length?" · "+deltas.join(", "):"");
    }
    case "criteria_met":return "Monitor criteria now met. Review the latest report.";
    default:return "Monitor updated";
  }
}
function add(parent,tag,text,cls){
  const item=document.createElement(tag);
  if(cls)item.className=cls;
  if(text!=null)item.textContent=text;
  parent.append(item);
  return item;
}
function action(parent,name,fn,cls){
  const b=add(parent,"button",name,cls);
  b.type="button";
  b.onclick=fn;
  return b;
}
function events(parent,changes){
  const list=add(parent,"ol");
  for(const event of changes){
    const item=add(list,"li");
    add(item,"span",describe(event));
    add(item,"time",when(event.at));
  }
}


// A single tab can keep separate watches for different investigation targets.
// Closing the tab can discard access; server expiry remains authoritative.
export function mountWatch(container,report,call){
  container.replaceChildren();
  if(!addr(report?.address)||report.cluster&&report.cluster!=="mainnet-beta")return ()=>{};
  const key="lean.watch.v1."+report.address;
  const proposed=rules(report.monitor_plan);
  let storage=true, id=null, plan=proposed;
  try{
    const saved=JSON.parse(sessionStorage.getItem(key));
    if(handle(saved?.id)&&rules(saved.plan)){id=saved.id;plan=rules(saved.plan);}
  }catch{storage=false;}
  if(!plan)return ()=>{};
  const host=add(container,"div");
  const root=host.attachShadow({mode:"open"});
  add(root,"style",css);
  const view=add(root,"section");
  const content=add(view,"div");
  const feedback=add(view,"p",null,"warn");
  feedback.setAttribute("role","status");
  let disposed=false,busy=false,confirming=false,timer,days=1;
  let status=null,expires,checked,missing,after=0,gap=false,more=false,items=[];
  function remember(){
    try{sessionStorage.setItem(key,JSON.stringify({id,plan}));}
    catch{storage=false;}
  }
  function forget(){
    try{sessionStorage.removeItem(key);}catch{storage=false;}
    id=null;plan=proposed;status=null;expires=checked=missing=null;
    items=[];after=0;more=gap=confirming=false;
  }
  function render(){
    if(disposed)return;
    const focused=root.activeElement?.textContent;
    const expanded=content.querySelector("details")?.open;
    content.replaceChildren();
    const heading=add(content,"div",null,"head");
    add(heading,"h3","Watch for changes");
    if(!id){
      if(!plan)return;
      add(content,"p",scope(plan));
      add(content,"p","Lean checks about once a minute. Alerts appear here only. No wallet or trades.");
      add(content,"small","This tab holds your private access. Closing it can lose access while checks continue until expiry.");
      if(!storage){add(content,"p","Enable session storage to start a watch.","warn");return;}
      const controls=add(content,"div",null,"buttons");
      const duration=add(controls,"select");
      duration.setAttribute("aria-label","Watch duration");
      for(const n of [1,7])add(duration,"option",n===1?"1 day":"7 days").value=String(n);
      duration.value=String(days);
      duration.onchange=()=>{days=duration.value==="7"?7:1;};
      action(controls,"Start watch",()=>run("create_monitor"),"primary");
    }else{
      const delayed=status==="active"&&validTime(checked)&&Date.now()/1000-checked>180;
      add(heading,"span",delayed?"Delayed":statuses.get(status)??"Checking status",
        "badge"+(delayed||["degraded","stale"].includes(status)?" warn":""));
      add(content,"p",scope(plan));
      add(content,"p",(validTime(checked)?"Last check "+when(checked):"No confirmed check yet")+
        (validTime(expires)?" · Expires "+when(expires):""));
      if(!storage)add(content,"p","Private access couldn’t be saved. Keep this page open or delete the watch now.","warn");
      if(missing)add(content,"p",missing+" data source"+(missing===1?" is":"s are")+" unavailable.","warn");
      if(gap)add(content,"p","Older history is missing. Some changes may be absent.","warn");
      if(more)add(content,"p","Newer changes are waiting. Load the next page to catch up.");
      if(items.length){
        events(content,items.slice(0,4));
        if(items.length>4){
          const older=add(content,"details");
          older.open=!!expanded;
          add(older,"summary","Earlier alerts ("+(items.length-4)+")");
          events(older,items.slice(4));
        }
      }else if(status==="queued")add(content,"p","The first reading sets your baseline.");
      if(confirming)add(content,"p","Permanently delete this watch and its alert history?","warn");
      const controls=add(content,"div",null,"buttons");
      if(confirming){
        action(controls,"Cancel",()=>{confirming=false;render();schedule();});
        action(controls,"Confirm delete",()=>run("delete_monitor"),"remove");
      }else{
        action(controls,more?"Load next page":"Refresh",()=>run("read_alerts"));
        if(status)action(controls,status==="paused"?"Resume":"Pause",()=>run("set_monitor_state"));
        action(controls,"Delete watch",()=>{confirming=true;render();},"remove");
      }
      add(content,"small","Alerts stay in this tab. Checks can miss changes between samples.");
    }
    if(focused)[...content.querySelectorAll("button,select")].find(b=>b.textContent===focused)?.focus({preventScroll:true});
  }
  function schedule(){
    clearTimeout(timer);
    if(!disposed&&id&&document.visibilityState==="visible")
      timer=setTimeout(()=>{if(confirming||busy)schedule();else run("read_alerts");},60000);
  }
  function update(result){
    if(!statuses.has(result.status)||!validTime(result.expires_at))throw Error();
    status=result.status;expires=result.expires_at;
    checked=result.checked_at;
    missing=Array.isArray(result.missing_sources)?result.missing_sources.length:0;
  }
  function read(result){
    const page=result.alerts;
    if(!Array.isArray(page)||page.length>25||!integer(result.next)||typeof result.more!=="boolean"||
        typeof result.history_gap!=="boolean"||page.some((e,i)=>!integer(e?.id)||e.id<=(page[i-1]?.id??after)||
        !validTime(e.at)||typeof e.kind!=="string")||(page.at(-1)?.id??after)!==result.next)throw Error();
    update(result);
    after=result.next;gap=gap||result.history_gap;more=result.more;
    items=page.slice().reverse().concat(items).slice(0,250);
  }
  async function run(name){
    if(disposed||busy||(!id)!==(name==="create_monitor"))return;
    if(name==="read_alerts"&&document.visibilityState!=="visible")return;
    busy=true;
    clearTimeout(timer);
    for(const el of content.querySelectorAll("button,select"))el.disabled=true;
    feedback.textContent="";
    try{
      let args;
      if(name==="create_monitor"){
        // Fail before creating a watch that the tab has no way to retain.
        try{
          if(sessionStorage.getItem(key))throw Error();
          sessionStorage.setItem(key,"{}");
          sessionStorage.removeItem(key);
        }catch{
          feedback.textContent="Private storage unavailable or already in use. Reopen the report.";
          return;
        }
        args={monitor:plan,days,confirm_start:true};
      }else if(name==="read_alerts")args={monitor_id:id,after};
      else if(name==="set_monitor_state")args={monitor_id:id,paused:status!=="paused",confirm_change:true};
      else if(name==="delete_monitor"&&confirming)args={monitor_id:id,confirm_delete:true};
      else return;
      const result=await call(name,args);
      if(result?.cluster!=="mainnet-beta")throw Error();
      if(name==="create_monitor"){
        if(result.status==="capacity"){
          feedback.textContent="Watch capacity is full. Try again later.";
          return;
        }
        if(result.status!=="queued"||!handle(result.monitor_id))throw Error();
        id=result.monitor_id;
        remember();
        update(result);
      }else if(result.status==="not_found"||name==="delete_monitor"&&result.status==="deleted"){
        forget();
        feedback.textContent=result.status==="deleted"?"Watch and alert history deleted.":"This watch expired or could not be found.";
      }else if(name==="read_alerts")read(result);
      else if(name==="set_monitor_state"&&args.paused===(result.status==="paused"))update(result);
      else throw Error();
    }catch{
      feedback.textContent=name==="read_alerts"?"Couldn’t refresh alerts. Previous readings may be stale.":
        "The watch change could not be confirmed. Check its status before retrying.";
    }finally{
      busy=false;
      render();schedule();
    }
  }
  function visible(){
    if(id&&document.visibilityState==="visible"&&!confirming)run("read_alerts");
    else clearTimeout(timer);
  }
  render();
  document.addEventListener("visibilitychange",visible);
  visible();
  return ()=>{
    disposed=true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange",visible);
    host.remove();
  };
}
