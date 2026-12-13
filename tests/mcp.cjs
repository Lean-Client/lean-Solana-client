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
  assert.equal((await call("get_amm_proofs")).out.result.structuredContent.claims.length,40);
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
