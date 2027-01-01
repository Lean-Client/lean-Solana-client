import { createHash, randomUUID, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const digest = value => createHash("sha256").update(value).digest("hex");
const statusOK = value => ["met","unmet"].includes(value);
const delta = (x,y) => BigInt(x)>BigInt(y) ? BigInt(x)-BigInt(y) : BigInt(y)-BigInt(x);
const moved = (base,next,bps) => base!==next && delta(base,next)*10000n>=BigInt(base)*BigInt(bps);

// Read failures have their own lifecycle. Do not erase a previous observation
// or turn a recovery, a restart after a gap, or an initial match into a draft.
export function transition(previous,config,sample,now) {
  const state=structuredClone(previous || {last:{},missing:{}});
  const events=[];
  const emit=(kind,details={})=>events.push({kind,...details});
  function observe(id,value,compare) {
    if (!value) {
      if (!state.missing[id]) emit("unavailable",{source:id});
      state.missing[id]=true;
      return;
    }
    const old=state.last[id];
    if (state.missing[id]) emit("recovered",{source:id});
    delete state.missing[id];
    if (old) compare(old,value);
    state.last[id]=value;
  }
  function program(id,p) {
    const live=p?.finalized;
    const data=live && {address:p.address,status:p.status,code_sha256:live.code_sha256,
      deploy_slot:live.deploy_slot,authority:live.authority,frozen:live.frozen,page:p.page};
    observe("policy/"+id,statusOK(p?.status)&&{status:p.status},()=>{});
    observe(id,data,(old,next)=>{
      if (old.code_sha256!==next.code_sha256 || old.deploy_slot!==next.deploy_slot)
        emit("program_changed",{previous_sha256:old.code_sha256,...next});
      if (old.authority!==next.authority || old.frozen!==next.frozen)
        emit("authority_changed",{previous_authority:old.authority,...next});
      if (old.status!==next.status) emit("program_policy",{previous:old.status,...next});
    });
  }
  const gap=previous&&now-previous.checked_at>180;
  if (gap) emit("sampling_gap",{since:previous.checked_at});
  state.checked_at=now;
  if (!previous) emit("baseline");
  observe("core",sample&&{as_of:sample.as_of},()=>{});
  if (!sample) {
    state.ready=null;
    return {state,events,prepare:false};
  }
  for (const [i,rule] of (config.programs||[]).entries()) {
    const p=sample.programs[i], address=rule.address;
    program(address,p);
    const dir=p.directory;
    observe("proofs/"+address,dir.status==="unknown"?null:dir,(old,next)=>{
      if (old.status!==next.status) emit("directory_changed",{address,status:next.status});
      const known=new Set(old.proofs?.map(r=>r.id));
      for (const proof of next.proofs||[]) {
        if (!known.has(proof.id)) emit("new_proof",{address,...proof});
        known.delete(proof.id);
      }
      if (known.size) emit("proofs_removed",{address,count:known.size});
    });
  }
  if (config.token) {
    const {mint,change_bps:bps=100}=config.token;
    const t=sample.token,oldSlot=state.last.token?.slot??0;
    const good=t?.status==="sampled"&&t.mint===mint&&t.slot>=oldSlot;
    observe("token",good?t:null,(old,next)=>{
      const at={mint,slot:next.slot,previous_slot:old.slot};
      const controls=Object.keys(next.controls).filter(k=>old.controls[k]!==next.controls[k])
        .map(field=>({field,previous:old.controls[field],current:next.controls[field]}));
      if(controls.length)emit("token_controls_changed",{...at,controls});
      if(old.supply!==next.supply)emit("supply_changed",{...at,previous:old.supply,current:next.supply,decimals:next.decimals});
      if(Math.abs(state.concentration.bps-next.largest_bps)>=bps){
        emit("concentration_changed",{...at,previous_slot:state.concentration.slot,previous_bps:state.concentration.bps,
          current_bps:next.largest_bps,owner:next.by_owner[0].owner,coverage_bps:next.coverage_bps});
        state.concentration=null;
      }
      const changed=[],permissions=[],seen=new Set();
      for(const row of next.accounts){
        seen.add(row.address);
        const earlier=old.accounts.find(x=>x.address===row.address);
        const base=state.tracked[row.address];
        if(earlier&&(earlier.owner!==row.owner||earlier.delegate!==row.delegate||earlier.frozen!==row.frozen))
          permissions.push({account:row.address,previous:earlier,current:row});
        if(base&&delta(base.balance,row.balance)*10000n>=BigInt(next.supply)*BigInt(bps)){
          changed.push({account:row.address,previous:base.balance,previous_slot:base.slot,current:row.balance});
          delete state.tracked[row.address];
        }
      }
      const left=old.accounts.filter(r=>!seen.has(r.address)).map(r=>r.address);
      const entered=next.accounts.filter(r=>!state.tracked[r.address]&&!old.accounts.some(x=>x.address===r.address)).map(r=>r.address);
      if(permissions.length)emit("account_controls_changed",{...at,permissions});
      if(changed.length)emit("large_balance_changed",{...at,changed,decimals:next.decimals});
      if(left.length||entered.length)emit("sample_membership_changed",{...at,left,entered});
    });
    if(good){
      state.concentration??={slot:t.slot,bps:t.largest_bps};
      state.tracked=Object.fromEntries(t.accounts.map(r=>[r.address,state.tracked?.[r.address]??{slot:t.slot,balance:r.balance}]));
    }
  }
  if (config.launches) {
    observe("launches",sample.launches.status==="ok"?sample.launches.items:null,(old,items)=>{
      const seen=new Map(old.map(item=>[item.presale,item]));
      for (const item of items) {
        const last=seen.get(item.presale);
        if (!last) emit("new_launch",item);
        else if (last.phase!==item.phase) emit("launch_phase",{previous:last.phase,...item});
        seen.delete(item.presale);
      }
      for (const {presale} of seen.values()) emit("launch_left_filter",{presale});
    });
  }
  if (config.market) {
    const m=sample.market,pool=config.market.pool;
    // A separate policy for the AMM may already be reporting its deployment.
    if (!config.programs?.some(p=>p.address===sample.amm.address)) program("amm",sample.amm);
    const current=statusOK(m.status)&&{pool,status:m.status,slot:m.slot,price_b_per_a:m.price_b_per_a,
      fee_rate_ppb:m.fee_rate_ppb,reserve_a:m.reserve_a,reserve_b:m.reserve_b,review_sha256:m.review_sha256,
      checks:m.checks,page:m.market_page};
    observe("market",current,(old,next)=>{
      if (old.review_sha256!==next.review_sha256) emit("pool_terms",next);
      if (old.status!==next.status || Object.keys(next.checks).some(k=>old.checks[k]!==next.checks[k]))
        emit("market_policy",{previous:old.status,...next});
      const base=state.reserves,bps=config.liquidity_change_bps??500;
      if (moved(base.a,next.reserve_a,bps)||moved(base.b,next.reserve_b,bps)) {
        emit("liquidity_changed",{previous:base,...next});
        state.reserves=null;
      }
    });
    if (current&&!state.reserves) state.reserves={a:m.reserve_a,b:m.reserve_b};
  }
  const known=config.market && statusOK(sample.market.status) && (sample.programs||[]).every(p=>statusOK(p.status));
  const ready=known?sample.ready:null;
  const crossing=!gap && state.ready===false && ready===true;
  if (crossing) emit("criteria_met",{pool:config.market.pool});
  state.ready=ready;
  if (config.draft && !state.consumed && now>=config.draft.expires_at) {
    emit("approval_expired");
    state.consumed=true;
  }
  const prepare=!!(config.draft && crossing && !state.consumed);
  if (prepare) state.consumed=true;
  return {state,events,prepare};
}

const cluster="mainnet-beta";
const missing={cluster,status:"not_found",reason:"No active record for that handle. It may have expired."};

// The only persistent identifier is the hash of a random handle. Local ids
// avoid leaking another monitor's activity through the alert sequence.
export function journal(path,capacity=60) {
  const db=new DatabaseSync(path);
  db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; PRAGMA foreign_keys=ON;");
  db.exec("CREATE TABLE IF NOT EXISTS monitors ("+
    "id TEXT PRIMARY KEY, spec TEXT NOT NULL, expires INTEGER NOT NULL, paused INTEGER NOT NULL DEFAULT 0,"+
    "state TEXT, due INTEGER NOT NULL, lease TEXT, seq INTEGER NOT NULL DEFAULT 0);"+
    "CREATE TABLE IF NOT EXISTS events (monitor TEXT REFERENCES monitors(id) ON DELETE CASCADE,"+
    "seq INTEGER, at INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(monitor,seq))");
  function transaction(fn) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result=fn();
      db.exec("COMMIT");
      return result;
    } catch(e) { db.exec("ROLLBACK");throw e; }
  }
  const expire=now=>db.prepare("DELETE FROM monitors WHERE expires<=?").run(now);
  function alerts(row,after,now) {
    const rows=db.prepare("SELECT * FROM events WHERE monitor=? AND seq>? ORDER BY seq LIMIT 26").all(row.id,after);
    const oldest=db.prepare("SELECT min(seq) AS n FROM events WHERE monitor=?").get(row.id).n;
    const items=rows.slice(0,25).map(r=>{
      const event=JSON.parse(r.payload);
      if (event.kind==="draft" && (row.paused||event.review_until<=now)) {
        delete event.instruction;
        event.expired=true;
      }
      return {id:r.seq,at:r.at,...event};
    });
    return {alerts:items,next:items.at(-1)?.id??after,more:rows.length>25,
      history_gap:oldest!==null&&oldest>after+1};
  }
  function request(name,a,now) {
    expire(now);
    if (name==="create_monitor") {
      if (db.prepare("SELECT count(*) AS n FROM monitors").get().n>=capacity)
        return {cluster,status:"capacity",reason:"Monitor capacity reached. Retry later."};
      const monitor_id=randomBytes(32).toString("hex"),expires_at=now+(a.days??7)*86400;
      db.prepare("INSERT INTO monitors(id,spec,expires,due) VALUES(?,?,?,?)")
        .run(digest(monitor_id),JSON.stringify(a.monitor),expires_at,now);
      return {cluster,status:"queued",monitor_id,expires_at,interval_seconds:60,
        instructions:"Keep the handle private. Save it to read_alerts, get_monitor, set_monitor_state or delete_monitor. First successful reads establish baselines. A monitor expires automatically."};
    }
    const id=digest(a.monitor_id);
    const row=db.prepare("SELECT * FROM monitors WHERE id=?").get(id);
    if (!row) return missing;
    if (name==="delete_monitor") {
      db.prepare("DELETE FROM monitors WHERE id=?").run(id);
      return {cluster,status:"deleted"};
    }
    const state=JSON.parse(row.state);
    if (name==="set_monitor_state" && a.paused!==Boolean(row.paused)) {
      if (state) state.ready=null;
      row.paused=Number(a.paused);
      db.prepare("UPDATE monitors SET paused=?,due=?,lease=NULL,state=? WHERE id=?")
        .run(row.paused,now,JSON.stringify(state),id);
    }
    const status=row.paused?"paused":!state?"queued":now-state.checked_at>180?"stale":
      Object.keys(state.missing).length?"degraded":"active";
    const meta={cluster,status,expires_at:row.expires,checked_at:state?.checked_at??null,
      latest_id:row.seq,missing_sources:Object.keys(state?.missing||{})};
    if (name==="read_alerts") return {...meta,...alerts(row,a.after??0,now)};
    const monitor=JSON.parse(row.spec);
    return {...meta,monitor,last_observations:state?.last??{},
      draft_used_or_expired:!!state?.consumed||!!monitor.draft&&monitor.draft.expires_at<=now,
      scope:"Last observations may predate outages or a pause. Only fresh, confirmed checks can prepare a draft."};
  }
  function acquire(now) {
    return transaction(()=>{
      expire(now);
      const row=db.prepare("SELECT * FROM monitors WHERE paused=0 AND due<=? ORDER BY due,rowid LIMIT 1").get(now);
      if (!row) return null;
      const lease=randomUUID();
      db.prepare("UPDATE monitors SET due=?,lease=? WHERE id=?").run(now+150,lease,row.id);
      return {lease,id:row.id,state:JSON.parse(row.state),config:JSON.parse(row.spec)};
    });
  }
  function save(job,state,events,now,hold=false) {
    return transaction(()=>{
      const row=db.prepare("SELECT seq FROM monitors WHERE id=? AND lease=? AND expires>? AND paused=0")
        .get(job.id,job.lease,now);
      if (!row) return false;
      let seq=row.seq;
      const insert=db.prepare("INSERT INTO events(monitor,seq,at,payload) VALUES(?,?,?,?)");
      for (const event of events) insert.run(job.id,++seq,now,JSON.stringify(event));
      db.prepare("DELETE FROM events WHERE monitor=? AND seq<=?").run(job.id,seq-250);
      db.prepare("UPDATE monitors SET state=?,seq=?,due=?,lease=? WHERE id=?")
        .run(JSON.stringify(state),seq,now+(hold?150:60),hold?job.lease:null,job.id);
      return true;
    });
  }
  return {request,acquire,save,close:()=>db.close()};
}
