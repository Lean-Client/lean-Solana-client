import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import core from "../web/api/mcp.js";
import { journal, transition } from "./history.mjs";

const seconds=()=>Math.floor(Date.now()/1000);
const cluster="mainnet-beta";

// Consume an optional approval durably before asking for an unsigned instruction.
// A lost lease, pause or deletion prevents publication of any in-flight result.
export async function sampleOne(db,job,cache,reader=core.monitor,clock=seconds) {
  const {draft,...rules}=job.config;
  let sample=null;
  try { sample=await reader.sample(cache,rules); } catch {}
  const now=clock();
  const {state,events,prepare}=transition(job.state,job.config,sample,now);
  if (!db.save(job,state,events,now,prepare) || !prepare) return;
  let event={kind:"draft_blocked",reason:"Preparation unavailable. Review current conditions."};
  try {
    const {launches,liquidity_change_bps,...limits}=rules;
    const result=await reader.run("prepare_guarded_swap",{...limits,draft});
    event=result.status==="unsigned" ? {kind:"draft",...result} :
      {kind:"draft_blocked",reason:result.reason};
  } catch {}
  db.save(job,state,[event],clock());
}

export function worker(db,clock=seconds) {
  const cache=new Map(),pending=new Set();
  let stopping=false,timer,healthy=false;
  function tick() {
    if (stopping) return;
    for (const [key,row] of cache) if (row.until<=Date.now()) cache.delete(key);
    try {
      while (pending.size<3) {
        const job=db.acquire(clock());
        if (!job) break;
        const task=sampleOne(db,job,cache,core.monitor,clock)
          .catch(()=>{healthy=false;})
          .finally(()=>pending.delete(task));
        pending.add(task);
      }
      healthy=true;
    } catch {healthy=false;}
  }

  // Enforce a process-wide ceiling even for requests that bypass the MCP
  // gateway. No proxy header, callback URL or user-supplied code is trusted.
  let minute=0,total=0,creates=0;
  const server=createServer({requestTimeout:10000,headersTimeout:5000,
    connectionsCheckingInterval:2000,maxHeaderSize:8192},async (req,res)=>{
    res.setHeader("Content-Type","application/json");
    res.setHeader("Cache-Control","no-store");
    res.setHeader("X-Content-Type-Options","nosniff");
    const send=(code,result)=>{
      res.statusCode=code;
      if (code!==200) res.setHeader("Connection","close");
      res.end(JSON.stringify(result));
    };
    const fail=(code,status)=>send(code,{cluster,status});
    if (req.method==="GET" && req.url==="/healthz") {
      return send(healthy?200:503,{ok:healthy});
    }
    if (req.method!=="POST" || req.url!=="/v1") return fail(404,"unavailable");
    if (req.headers.origin || req.headers["content-encoding"] ||
        !/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"]||""))
      return fail(400,"invalid");
    const epoch=Math.floor(clock()/60);
    if (epoch!==minute) {minute=epoch;total=0;creates=0;}
    if (++total>600) return send(200,{cluster,status:"rate_limited"});
    let name,args;
    try {
      let size=0;
      const pieces=[];
      for await (const chunk of req) {
        size+=chunk.length;
        if (size>32768) return fail(413,"too_large");
        pieces.push(chunk);
      }
      const body=JSON.parse(Buffer.concat(pieces).toString("utf8"));
      if (Object.keys(body).length!==2) return fail(400,"invalid");
      name=body.name;
      args=body.arguments;
      core.monitor.check(name,args);
    } catch {return fail(400,"invalid");}
    if (name==="create_monitor" && ++creates>10)
      return send(200,{cluster,status:"rate_limited"});
    try {
      send(200,db.request(name,args,clock()));
    } catch {fail(503,"unavailable");}
  });
  server.maxConnections=64;
  server.maxRequestsPerSocket=50;
  server.setTimeout(12000);
  server.on("clientError",(_err,socket)=>socket.destroy());
  function start(port=8080,host="0.0.0.0") {
    tick();
    timer=setInterval(tick,1000);
    return server.listen(port,host);
  }
  async function stop() {
    stopping=true;
    clearInterval(timer);
    await Promise.all([new Promise(done=>server.close(done)),...pending]);
    db.close();
  }
  return {start,stop};
}

if (import.meta.main) {
  // Refuse to silently keep monitors in a deployment's ephemeral filesystem.
  const mounted=readFileSync("/proc/self/mountinfo","utf8")
    .split("\n").some(line=>line.split(" ")[4]==="/data");
  if (!mounted) throw Error("Persistent storage unavailable");
  process.umask(0o077);
  const service=worker(journal("/data/monitors.sqlite"));
  service.start();
  process.once("SIGTERM",()=>service.stop());
}
