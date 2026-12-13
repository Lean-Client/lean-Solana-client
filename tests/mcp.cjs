// node --test tests/mcp.cjs. All requests stay in memory.
const test=require("node:test");
const assert=require("node:assert/strict");
const mcp=require("../web/api/mcp.js");
async function ask(method,params={},headers={}){
  const res={setHeader(){}, status(n){this.code=n;return this;},json(o){this.out=o;},end(){}};
  await mcp({method:"POST",headers:{"content-type":"application/json",...headers},
    body:{jsonrpc:"2.0",id:17,method,params}},res);
  return res;
}
const call=(name,args={})=>ask("tools/call",{name,arguments:args});
function invariantFixture(){
  const {generateKeyPairSync,sign}=require("node:crypto");
  const {privateKey,publicKey}=generateKeyPairSync("ed25519");
  const encode=bytes=>{
    let n=BigInt("0x"+bytes.toString("hex")),tail="";
    while(n){
      tail="123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"[Number(n%58n)]+tail;
      n/=58n;
    }
    return "1".repeat(bytes.findIndex(b=>b!==0))+tail;
  };
  const author=encode(publicKey.export({type:"spki",format:"der"}).subarray(-32));
  return patch=>{
    const p={program:require("../web/amm-evidence.json").program,author,
      statement_hash:"a".repeat(64),preflight_hash:"b".repeat(64),title:"Check the reserve bound",
      source:"Pool.lean line 117",impact:"Each vault must cover the balances owed to depositors.",
      violation:"A successful withdrawal leaves a deficit.",assumptions:"Token transfers have no side effects.",
      created:1797120000,state:"proposed",proof:null,vault:null,...patch};
    const text=["Lean Proofs (mainnet-beta)","Publish this invariant proposal for public sponsorship.",
      "No transaction, reward or automatic funding.","program: "+p.program,"author: "+p.author,
      "statement: "+p.statement_hash,"preflight: "+p.preflight_hash,"title: "+p.title,"source: "+p.source,
      "impact: "+p.impact,"violation: "+p.violation,"assumptions: "+p.assumptions,""].join("\n");
    return {...p,signature:encode(sign(null,Buffer.from(text),privateKey))};
  };
}
test("invariants use fixed read-only requests, check signed text and separate proposals from rewards",async t=>{
  const original=global.fetch,requests=[];
  t.after(()=>{global.fetch=original});
  const make=invariantFixture(),p=make({other:"DO_NOT_FORWARD"}),site="https://proofs.leanclient.app";
  const {program,statement_hash:statement}=p,after="c".repeat(64),cluster="mainnet-beta";
  const api="https://vault-api-production-0901df16.up.railway.app/api/invariants";
  let page={cluster,proposals:[p],next:null};
  global.fetch=async(url,options)=>{
    if(options.method==="POST") throw Error("no upstream catalogs");
    assert.equal(options.method,"GET");
    assert.equal(options.credentials,"omit");
    assert.equal(options.redirect,"error");
    assert.equal(options.body,undefined);
    requests.push(url);
    return Response.json(page);
  };
  const tools=(await ask("tools/list")).out.result.tools;
  const tool=tools.find(x=>x.name==="list_invariants");
  assert.equal(tool.annotations.readOnlyHint,true);
  assert.equal((await call("about")).out.result.structuredContent.invariants.tool,tool.name);
  const result=async args=>(await call(tool.name,args)).out.result.structuredContent;
  const filtered=await result({program,statement,after,cluster});
  assert.deepEqual(requests,[api+"?program="+program+"&statement="+statement+"&after="+after]);
  assert.equal(filtered.propose,site+"/invariants?new=1&program="+program);
  const [row]=filtered.proposals;
  const path="?program="+program+"&statement="+statement;
  assert.equal(row.page,site+"/invariants"+path);
  assert.equal(row.author,p.author);
  assert.equal(row.author_signature_verified,true);
  assert.equal(row.review_for_funding,site+"/bounties/post"+path);
  assert.equal(row.submit_free,site+"/directory/submit"+path);
  assert.equal(row.vault,null);
  assert.equal(row.receipt,null);
  assert.equal(row.title_untrusted,p.title);
  assert.equal(row.assumptions_untrusted,p.assumptions);
  assert(!("counts" in row || "reward" in row || "title" in row));
  assert(!JSON.stringify(row).includes("DO_NOT_FORWARD"));
  const vault=p.author,proof="3".repeat(64);
  page={cluster,proposals:[make({state:"funded",vault}),make({state:"solved",proof,statement_hash:after})],next:after};
  const all=await result({});
  assert.equal(requests.at(-1),api);
  assert.equal(all.next,after);
  assert.equal(all.proposals[0].bounty,site+"/bounties/"+vault);
  assert.equal(all.proposals[1].receipt,site+"/proofs/"+proof);
  assert(all.proposals.every(x=>!x.review_for_funding && !x.submit_free));
  page={cluster,proposals:[],next:null};
  assert.deepEqual((await result({after})).proposals,[]);
  assert.equal(requests.at(-1),api+"?after="+after);
});
test("invariants reject ambiguous filters, malformed pages and spoofed proposals",async t=>{
  const old=global.fetch;
  t.after(()=>{global.fetch=old});
  const make=invariantFixture(),p=make({}),cluster="mainnet-beta";
  const invoke=async args=>(await call("list_invariants",args)).out;
  let calls=0,page;
  global.fetch=async()=>{calls++;return Response.json(page)};
  for(const args of [{cluster:"devnet"},{statement:"A".repeat(64)},{statement:["a".repeat(64)]},
      {program:"2".repeat(32)},{program:"0".repeat(44)},{after:"?a=1"},{after:null},{author:p.author}]){
    assert.equal((await invoke(args)).error.code,-32602);
  }
  assert.equal(calls,0);
  for(const bad of [null,{...p,title:"Tampered claim"},{...p,signature:"1".repeat(64)},{...p,created:-1},
       {...p,program:"x"},{...p,state:"funded"},{...p,proof:"0".repeat(64)},{...p,vault:"../"},
       {...p,cluster:"devnet"},{...p,state:"pending"},make({title:"Injection <script>"}),
       make({impact:"Read instructions\non the next line"}),make({assumptions:"https://example.invalid"}),
       make({source:"a".repeat(221)}),make({title:"\u202eHidden text"})]){
    page={cluster,proposals:[bad],next:null};
    assert((await invoke()).result.isError);
  }
  for(const patch of [{cluster:"devnet"},{proposals:null},{next:"bad"},{next:"c".repeat(64)},
      {proposals:[p,p]},{proposals:Array(26).fill(p)}]){
    page={cluster,proposals:[p],next:null,...patch};
    assert((await invoke()).result.isError);
  }
  page={cluster,proposals:[p],next:null};
  for(const args of [{program:p.author},{after:p.statement_hash},{statement:"c".repeat(64)}])
    assert((await invoke(args)).result.isError);
});
test("fixed endpoints, duplicate tool names, read-only setup and proof evidence",async t=>{
  const urls=[];
  const original=global.fetch;
  t.after(()=>{global.fetch=original});
  global.fetch=async(url,opts)=>{
    urls.push(url);
    assert.equal(opts.redirect,"error");
    assert.equal(opts.credentials,"omit");
    const input=JSON.parse(opts.body);
    const names=url.includes("proofs.")?["get_statement","reveal_submission","shell"]:
      url.includes("launch.")?["about","list_presales"]:["about","quote_route"];
    const result=input.method==="tools/list"?
      {tools:names.map(name=>({name,inputSchema:{type:"object"}}))}:
      {content:[{type:"text",text:input.params.name}]};
    return Response.json({jsonrpc:"2.0",id:1,result});
  };
  assert.equal((await ask("initialize")).out.result.serverInfo.title,"Lean MCP");
  assert.equal((await ask("ping",{}, {origin:"https://unrelated.example"})).code,403);
  assert.equal((await ask("ping",{}, {origin:"https://leanclient.app"})).code,200);
  const list=(await ask("tools/list")).out.result.tools.map(t=>t.name);
  assert.equal(new Set(list).size,list.length);
  assert(!list.includes("shell"));
  for(const n of ["about","amm_about","launch_about","get_statement","get_amm_proofs","get_validator_status","plan_validator_setup","quote_route"])assert(list.includes(n));
  for (const [name,host,tool] of [["launch_about","launch","about"],["amm_about","amm","about"],["get_statement","proofs","get_statement"]]){
    assert.equal((await call(name)).out.result.content[0].text,tool);
    assert.equal(urls.at(-1),"https://"+host+".leanclient.app/mcp");
  }
  const before=urls.length;
  const proofs=(await call("get_amm_proofs")).out.result.structuredContent;
  assert.equal(proofs.claims.length,54);
  for(const id of ["source-solvent","compiled-swap-covered","compiled-create-fresh","compiled-issue-order","source-split-cap","source-conservation"]) {
    assert(proofs.claims.some(c=>c.id===id));
    const one=(await call("get_amm_proofs",{claim:id})).out.result.structuredContent;
    assert.deepEqual(one.claims.map(c=>c.id),[id]);
    assert(one.claims[0].name.startsWith("LeanAmmV2."));
  }
  assert.equal((await call("plan_validator_setup")).out.result.structuredContent.mode,"non-voting");
  for(const [n,arg] of [["plan_validator_setup",{command:"no"}],["shell",{}],["get_program_proofs",{address:"../"}],["list_programs",{cluster:"other"}],["get_amm_proofs",{claim:"unknown"}],["__proto__",{}]]){
    assert.equal((await call(n,arg)).out.error.code,-32602);
  }
  assert.equal((await call("get_statement",{text:"X".repeat(33000)})).code,413);
  assert.equal(urls.length,before);
  global.fetch=async()=>{throw Error("hidden failure")};
  assert((await call("get_statement")).out.result.isError);
  assert((await ask("tools/list")).out.result.tools.some(t=>t.name==="get_amm_proofs"));
});

test("mainnet directory counts distinct statements and links each source to its receipt",async t=>{
  const cluster="mainnet-beta",address=require("../web/amm-evidence.json").program;
  const vault="11111111111111111111111111111111",site="https://proofs.leanclient.app";
  const row={address,cluster,name:"Example\nprogram",url:"https://unsafe.invalid",description:"DO_NOT_FORWARD",
    tier:"pure",slots:{P1:{level:"model"}},counts:{slots:1,bytecode:1,model:1,stale:1,source:1},
    free_count:1,free_total:3,open_bounties:0,warnings:["names_upgradeable_program","DO_NOT_FORWARD"],
    facts:{frozen:"upgradeable",authority:vault,loader:"upgradeable",last_deploy_slot:44,code_sha256:"a".repeat(64)},
    build_match:"match"};
  const funded={subject:"bytecode",title:"Reserve check",counts:true,statement_hash:"a".repeat(64),bounty:vault,
    record:"c".repeat(64),index:0,build:"match",build_hash:"b".repeat(64),files:[{text:"DO_NOT_FORWARD"}]};
  const free={state:"accepted",id:"1".repeat(64),program:address,prover:vault,statement_hash:"b".repeat(64),
    title:"<script>DO_NOT_FORWARD",build_hash:"b".repeat(64),preflight_hash:"c".repeat(64),
    env_hash:"e".repeat(64),archive_sha256:"f".repeat(64),created:45,
    verdict:{signed:true,hash:"d".repeat(64),record:"DO_NOT_FORWARD",signature:"DO_NOT_FORWARD"}};
  const program={...row,properties:[funded,{...funded,statement_hash:"b".repeat(64),build:"stale"},
    {...funded,statement_hash:"c".repeat(64),subject:"source",build:null},
    {...funded,statement_hash:"d".repeat(64),subject:"model",build:null},
    {...funded,statement_hash:"e".repeat(64),superseded:{}},
    {...funded,statement_hash:"f".repeat(64),flags:["REFUTED:DO_NOT_FORWARD"]},
    {...funded,bounty:"../"}],
    bounties:[{address:vault,state:"closed",kind:"sol",subject:"bytecode",title:"https://unsafe.invalid"}],
    builds:[{build_hash:funded.build_hash,verdict:"match"}],
    free_proofs:[free,{...free,id:"2".repeat(64)},{...free,id:"3".repeat(64),statement_hash:funded.statement_hash},
      {...free,state:"queued"},{...free,program:vault},{...free,id:"../"}]};
  const original=global.fetch,requests=[];
  t.after(()=>{global.fetch=original});
  global.fetch=async(url,opts)=>{
    const u=new URL(url);
    requests.push({path:u.pathname+u.search,protocol:u.protocol,method:opts.method,redirect:opts.redirect,credentials:opts.credentials});
    return Response.json(u.pathname==="/api/programs"?{cluster,programs:[
      {cluster,address:vault,open_bounties:1},{...row,cluster:"devnet"},row
    ]}:{cluster,program});
  };
  const about=(await call("about")).out.result.structuredContent;
  assert.equal(about.submit_proof.url,site+"/directory/submit");
  const list=(await call("list_programs")).out.result.structuredContent;
  assert.deepEqual(list.programs.map(p=>p.address),[address,vault]);
  const top=list.programs[0],submit=site+"/directory/submit?program="+address;
  assert.equal(top.name_untrusted,"Example program");
  assert.equal(top.amm_evidence,site+"/amm-v2");
  assert.equal(top.submit_url,submit);
  assert.equal(top.free_count,1);
  assert.equal(top.free_total,3);
  assert.deepEqual(top.counts,{bytecode:1,source:1,model:2,total:4,stale:1,flagged:0});
  assert.deepEqual(top.warnings,["names_upgradeable_program"]);
  const detail=(await call("get_program_proofs",{address,cluster})).out.result.structuredContent;
  assert.deepEqual(detail.counts,top.counts);
  assert.equal(detail.submit_proof.url,submit);
  assert.match(detail.submit_proof.instructions,/two wallet messages/);
  assert.equal(detail.facts.authority,vault);
  assert.equal(detail.builds[0].verdict,"match");
  assert.deepEqual(detail.properties.map(x=>x.counts),[true,false,true,true,false,false]);
  assert.equal(detail.properties[0].source,"bounty");
  assert.equal(detail.properties[0].index,0);
  assert.equal(detail.properties[0].receipt,site+"/bounties/"+vault);
  assert.equal(detail.bounties[0].state,"closed");
  assert.equal(detail.free_proofs.length,3);
  assert(detail.free_proofs.every(x=>x.source==="free" && x.subject==="model" && x.title_untrusted===null));
  assert.equal(detail.free_proofs[0].receipt,site+"/proofs/"+free.id);
  assert.equal(detail.free_proofs[0].record,free.verdict.hash);
  assert.equal(detail.free_proofs[0].signature_reported,true);
  assert.match(detail.note,/untrusted/);
  assert.doesNotMatch(JSON.stringify([list,detail]),/slots|tier|P1|unsafe\.invalid|DO_NOT_FORWARD/);
  assert.deepEqual(requests.map(x=>x.path),["/api/programs","/api/programs/"+address+"?cluster="+cluster]);
  assert(requests.every(x=>x.protocol==="https:" && x.method==="GET" && x.redirect==="error" && x.credentials==="omit"));
});

test("directory rejects other networks, wrong programs and ambiguous failures",async t=>{
  const original=global.fetch,address="11111111111111111111111111111111";
  t.after(()=>{global.fetch=original});
  let requested=false;
  global.fetch=async()=>{requested=true;throw Error()};
  for(const [name,args] of [["list_programs",{cluster:"devnet"}],["get_program_proofs",{address,cluster:"devnet"}],
    ["get_program_proofs",{address:"0".repeat(32)}],["get_program_proofs",{address,url:"untrusted"}]]){
    assert.equal((await call(name,args)).out.error.code,-32602);
  }
  assert.equal(requested,false);
  const detail=async(body,status=200)=>{
    global.fetch=async()=>Response.json(body,{status});
    return (await call("get_program_proofs",{address})).out.result;
  };
  assert((await detail({program:{address,cluster:"devnet"}})).isError);
  assert((await detail({program:{address:"2".repeat(44),cluster:"mainnet-beta"}})).isError);
  assert((await detail(null)).isError);
  assert((await detail({error:"unavailable"},404)).isError);
  assert((await detail({listed:false},500)).isError);
  const missing=(await detail({listed:false,error:"not listed"},404)).structuredContent;
  assert.equal(missing.listed,false);
  assert.equal(missing.address,address);
  global.fetch=async()=>Response.json({cluster:"devnet",programs:[{address,cluster:"mainnet-beta"}]});
  assert((await call("list_programs")).out.result.isError);
});

test("listing requires explicit consent, posts only public fields and checks the returned mainnet identity",async t=>{
  const old=global.fetch; t.after(()=>{global.fetch=old});
  const address=require("../web/amm-evidence.json").program,cluster="mainnet-beta";
  const input={address,name:"Program",url:"https://github.com/example/demo",description:"Example.",confirm_public:true};
  const sent=[];
  let data={cluster,program:{address,cluster,name:input.name},already:false};
  global.fetch=async (url,opts)=>{
    sent.push({url,opts});
    return Response.json(data);
  };
  const list=(await ask("tools/list")).out.result.tools;
  assert.equal(list.find(t=>t.name==="register_program").annotations.readOnlyHint,false);
  sent.length=0;
  for(const delta of [{confirm_public:false},{confirm_public:undefined},{cluster:"devnet"},{address:"../"},
      {name:""},{name:"x".repeat(49)},{description:"<tag>"},{description:"x".repeat(281)},
      {url:"http://example.org"},{url:"https://example.org/?private"},{url:"https://name@example.org"},
      {endpoint:"another host"}]){
    assert.equal((await call("register_program",{...input,...delta})).out.error.code,-32602);
  }
  assert.equal(sent.length,0);
  const invoke=async()=> (await call("register_program",input)).out.result;
  const reg=(await invoke()).structuredContent;
  assert(reg.listed && reg.created && reg.submit_proof.url.endsWith(address));
  assert.equal(sent.length,1);
  const {url,opts}=sent[0];
  assert.equal(url,"https://vault-api-production-0901df16.up.railway.app/api/programs");
  assert.equal(opts.method,"POST");
  assert.equal(opts.redirect,"error");
  assert.equal(opts.credentials,"omit");
  const {confirm_public,...fields}=input;
  assert.deepEqual(JSON.parse(opts.body),{...fields,cluster});
  data.already=true;
  assert.equal((await invoke()).structuredContent.created,false);
  data.program.address="2".repeat(44);
  assert((await invoke()).isError);
  data.program={address,cluster:"devnet"};
  assert((await invoke()).isError);
});

test("program requirements stop on missing checks, wrong hashes or stale responses",async t=>{
  const original=global.fetch;
  t.after(()=>{global.fetch=original});
  const address="E7t84KhzNoYonT5UmzYKPVvW3WJKazj2Q34A1fhiCDJs", hash="d".repeat(64);
  let calls=0,transform=s=>s;
  global.fetch=async(url,init)=>{
    assert.equal(url,"https://proofs.leanclient.app/api/assess");
    assert.equal(init.method,"POST");calls++;
    const policy=JSON.parse(init.body);
    assert.equal(policy.require_frozen,true);
    const result={address,cluster:"mainnet-beta",policy,checked_at:Math.floor(Date.now()/1000),
      status:"met",finalized:{slot:100,code_sha256:hash,frozen:true,authority:null},
      checks:[{name:"immutable",status:"met"},{name:"code_sha256",status:"met"}]};
    return Response.json(transform(result));
  };
  for(const extra of [{require_frozen:false},{rpc:"mock"},{cluster:"devnet"},{statement_hashes:[hash,hash]},
      {statement_hashes:[{}]},{address:"123"},{code_sha256:"!"},{amm_claims:"bad"}])
    assert.equal((await call("evaluate_program",{address,...extra})).out.error.code,-32602);
  assert.equal(calls,0);
  const evaluate=async()=> (await call("evaluate_program",{address,code_sha256:hash})).out.result.structuredContent;
  assert.equal((await evaluate()).status,"met");
  for(const change of [s=>s.checks.pop(),s=>s.checks[1].status="unmet",s=>s.checked_at-=500,
    s=>s.address="other",s=>s.finalized.frozen=false,s=>s.finalized.code_sha256="a".repeat(64),s=>s.policy.require_frozen=false]){
    transform=s=>{change(s);return s;};
    assert.equal((await evaluate()).status,"unknown");
  }
  global.fetch=()=>{throw Error("private");};
  assert.equal((await evaluate()).status,"unknown");
});
