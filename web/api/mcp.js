// One public MCP catalog. Route tool calls only to reviewed, fixed services.
// No wallet, deployment credential, host command, remote URL or arbitrary RPC.
const evidence = require("../amm-evidence.json");
const endpoints = Object.freeze({
  amm:"https://amm.leanclient.app/mcp",
  launch:"https://launch.leanclient.app/mcp",
  proofs:"https://proofs.leanclient.app/mcp"
});
const groups = {
  proofs: "check_eligibility list_bounties list_practice get_bounty get_statement prepare_submission get_submission reveal_submission",
  amm: "about list_pools get_pool quote_swap build_swap list_v2_pools get_v2_pool quote_v2_swap build_v2_swap preview_v2_launch get_token list_new_pairs quote_route build_route preview_v2_pool get_v2_position quote_v2_liquidity build_v2_liquidity",
  launch: "about list_presales check_presale check_programs proof_status replay_proofs my_presales build_buy build_claim build_refund build_finalize build_lock_lp build_claim_fees plan_presale build_create_token build_announce"
};
const routes = new Map();
for (const [host,names] of Object.entries(groups)) {
  for (const name of names.split(" ")) routes.set(name==="about" ? host+"_about" : name, {host,name});
}
const supported = ["2025-11-25","2025-06-18","2025-03-26","2024-11-05"];
const schema = (name,description,properties={},required=[]) => ({
  name, description, inputSchema:{type:"object",properties,required,additionalProperties:false},
  annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:true}
});
const cluster = {type:"string",enum:["mainnet-beta","devnet"],default:"mainnet-beta"};
const publicKey = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const tools = [
  schema("about","Start here. Discover Lean MCP, wallet boundaries, proof evidence and the specialist servers."),
  schema("list_programs","Browse Solana programs in Lean Proofs. Includes coverage and build status, even when a program has no proofs.",{cluster}),
  schema("get_program_proofs","Read recorded program facts, upgrade authority, build status and evidence for each standard property.",{address:{type:"string",pattern:publicKey.source},cluster},["address"]),
  schema("get_amm_proofs","Inspect Lean AMM v2 proof claims, assumptions, executable hash and pinned replay commands. Optionally provide a claim ID for detail.",{claim:{type:"string",maxLength:128}}),
  schema("get_validator_status","Read the public Lean validator's replay position, mainnet vote status and lag. Local execution and network votes can differ."),
  schema("plan_validator_setup","Get build and test commands for a non-voting Linux x86-64 node, plus a checklist for operators. This only returns instructions.")
];
const obj = x => !!x && typeof x==="object" && !Array.isArray(x);
const entry = (x,k) => Object.prototype.hasOwnProperty.call(x,k);
const reject = () => {throw new RangeError("Invalid arguments")};
const reply = data => ({content:[{type:"text",text:JSON.stringify(data)}],structuredContent:data});
const failure = msg => ({isError:true,content:[{type:"text",text:msg}]});
const site = "https://leanclient.app";
const proofSite = "https://proofs.leanclient.app";
const fmt = async (url,body) => {
  const r = await fetch(url,{method:body?"POST":"GET",headers:body?
    {"Content-Type":"application/json","Accept":"application/json, text/event-stream"}:{"Accept":"application/json"},
    body:body?JSON.stringify(body):undefined,redirect:"error",credentials:"omit",cache:"no-store",
    signal:AbortSignal.timeout(body?.method==="tools/list"?5500:24000)});
  if(!r.ok || !r.body) throw Error("Service unavailable");
  const chunks=[]; let bytes=0;
  for await (const part of r.body) {
    bytes+=part.length;
    if(bytes>4*1024*1024) throw Error("Response too large");
    chunks.push(part);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
};
const upstream = async (host,method,params) => {
  const r=await fmt(endpoints[host],{jsonrpc:"2.0",id:1,method,params});
  if (r?.jsonrpc!=="2.0" || r.id!==1 || !obj(r.result)) throw Error("Unexpected response");
  return r.result;
};
async function catalog(){
  const blocks=await Promise.all(Object.keys(groups).map(async host=>{
    try {
      const remote=(await upstream(host,"tools/list",{})).tools;
      const items=[];
      for (const [label,t] of routes) if (t.host===host) {
        const match=remote.find(s=>s.name===t.name);
        if(match && obj(match.inputSchema)) items.push({...match,name:label});
      }
      return items;
    } catch {return [];}
  }));
  return tools.concat(...blocks);
}
const select=(o,names)=>Object.fromEntries(names.split(" ").filter(n=>o && entry(o,n)).map(n=>[n,o[n]]));
async function local(name,a) {
  const spec=tools.find(t=>t.name===name);
  if(!spec || !obj(a) || Object.keys(a).some(k=>!entry(spec.inputSchema.properties,k)) ||
     spec.inputSchema.required.some(k=>!entry(a,k))) reject();
  if (name==="about") return {name:"Lean MCP", url:site+"/mcp",guide:site+"/agents",specialists:endpoints,
    proofs:"Start with list_programs, get_program_proofs and get_amm_proofs. For bounties use list_bounties and check_eligibility before committing.",
    markets:"Call amm_about for pool programs and launch_about for presales. Private keys stay in your wallet. Review and simulate all unsigned instructions before signing.",
    validator:"get_validator_status reads the public node. plan_validator_setup returns steps for a separate non-voting machine."};
  if (name==="plan_validator_setup") return {
    mode:"non-voting", platform:"Linux x86-64", prerequisites:["Git","Make"], guide:site+"/docs#validator",
    instructions:"Review these commands and run them on your own machine. The final command joins mainnet gossip and opens the dashboard.",
    commands:["git clone https://github.com/Lean-Client/lean-Solana-client","cd lean-Solana-client","make","make test","./build/leansol"],
    limits:["This tool does not provision a server or start a process.","Review the source revision and test results before joining the network.","Keep vote keys local. Before voting, verify the snapshot and signing history and ensure only one instance can sign."]};
  if (name==="get_validator_status") {
    const [node,vote]=await Promise.all([fmt(site+"/api/summary.json"),fmt(site+"/api/validator")]);
    if(!Number.isSafeInteger(node?.tipSlot) || !Number.isSafeInteger(vote?.slot)) throw Error("Missing node data");
    return {dashboard:site+"/node",tip_slot:node.tipSlot,replay:select(node.replay,"slot behind stopped executed savedSlot at"),
      local_voter:select(node.vote,"root sending shadow connected"),network:select(vote,"slot vote lastVote delinquent rootSlot"),
      note:"Use the network vote account to determine whether mainnet sees recent votes."};
  }
  if (name==="get_amm_proofs") {
    const {claims,handlers,...meta}=evidence;
    if (entry(a,"claim") && (typeof a.claim!=="string" || a.claim.length>128 || !claims.some(c=>c.id===a.claim))) reject();
    return {...meta,archive:proofSite+meta.archive,guide:proofSite+"/amm-v2",
      claims:entry(a,"claim") ? claims.filter(c=>c.id===a.claim) : claims.map(c=>select(c,"id kind title statement"))};
  }
  if(entry(a,"cluster") && !cluster.enum.includes(a.cluster)) reject();
  if(name==="get_program_proofs" && (typeof a.address!=="string" || !publicKey.test(a.address))) reject();
  const network=a.cluster||"mainnet-beta";
  const list=(await fmt("https://lpm-api-production.up.railway.app/api/programs")).programs;
  if(!Array.isArray(list)) throw Error("Directory unavailable");
  const rows=list.filter(x=>x.cluster===network && publicKey.test(x.address));
  // Avoid forwarding arbitrary project links, markup or owner-provided descriptions.
  const brief=x=>({...select(x,"address cluster build_match tier counts"),facts:select(x.facts,"frozen last_deploy_slot")});
  if(name==="list_programs") return {cluster:network,directory:proofSite,programs:rows.map(brief)};
  const row=rows.find(x=>x.address===a.address);
  if(!row) return {address:a.address,cluster:network,listed:false,directory:proofSite};
  return {...brief(row),listed:true,directory:proofSite,
    facts:select(row.facts,"loader frozen authority last_deploy_slot programdata code_sha256 code_length"),
    properties:Object.fromEntries(Object.entries(row.slots||{}).filter(([k])=>/^P\d+$/.test(k)).map(([k,x])=>[k,select(x,"level statement_hash record bounty")])),
    note:"Directory data is a snapshot. Compare the deployed bytes, authority and exact statement before relying on an entry."};
}
module.exports=async function handler(req,res){
  res.setHeader("Cache-Control","no-store");
  res.setHeader("X-Content-Type-Options","nosniff");
  let id=null;
  const error=(http,code,message)=>res.status(http).json({jsonrpc:"2.0",id,error:{code,message}});
  const answer=result=>res.status(200).json({jsonrpc:"2.0",id,result});
  if(req.method!=="POST"){res.setHeader("Allow","POST");return res.status(405).end();}
  if(req.headers.origin && ![site,"https://amm.leanclient.app"].includes(req.headers.origin)) return error(403,-32600,"Origin refused");
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"]||"")) return error(415,-32600,"Expected JSON");
  const protocol=req.headers["mcp-protocol-version"];
  if(protocol && !supported.includes(protocol)) return error(400,-32600,"Unknown protocol version");
  let msg;
  try{
    const raw=Buffer.isBuffer(req.body)?req.body.toString("utf8"):typeof req.body==="string"?req.body:JSON.stringify(req.body);
    const size=Buffer.byteLength(raw);
    if(size>3*1024*1024) return error(413,-32600,"Request too large");
    msg=JSON.parse(raw);
    if(size>32768 && !(msg?.method==="tools/call" && msg.params?.name==="reveal_submission")) return error(413,-32600,"Request too large");
  } catch{return error(400,-32700,"Invalid JSON");}
  if(!obj(msg)||msg.jsonrpc!=="2.0"||typeof msg.method!=="string")return error(400,-32600,"Invalid request");
  if(!entry(msg,"id") && msg.method.startsWith("notifications/"))return res.status(202).end();
  if(!(typeof msg.id==="string" && msg.id.length<=256 || Number.isSafeInteger(msg.id)))return error(400,-32600,"Invalid request id");
  id=msg.id;
  const p=msg.params===undefined?{}:msg.params;
  if(!obj(p)) return error(200,-32602,"Invalid params");
  try {
    if(msg.method==="initialize") return answer({protocolVersion:supported.includes(p.protocolVersion)?p.protocolVersion:supported[0],
      capabilities:{tools:{}},serverInfo:{name:"lean-mcp",title:"Lean MCP",version:"1.0.0"},
      instructions:"Start with about. Distinguish proof claims from executable hashes. Check eligibility and the live vault before committing. Never send keys. Wallet approval is required for transactions."});
    if(msg.method==="ping")return answer({});
    if(msg.method==="tools/list")return answer({tools:await catalog()});
    if(msg.method!=="tools/call")return error(200,-32601,"Method not found");
    const name=p.name,args=p.arguments===undefined?{}:p.arguments;
    if(typeof name!=="string" || !obj(args))return error(200,-32602,"Invalid tool call");
    if(routes.has(name)){
      const t=routes.get(name);
      const result=await upstream(t.host,"tools/call",{name:t.name,arguments:args});
      if(!Array.isArray(result.content))throw Error("Invalid tool response");
      return answer(result);
    }
    if(!tools.some(t=>t.name===name))return error(200,-32602,"Unknown tool");
    return answer(reply(await local(name,args)));
  } catch(e) {
    if(e instanceof RangeError)return error(200,-32602,"Invalid tool arguments");
    return answer(failure("The service could not confirm this request. Check its current state before retrying."));
  }
};
