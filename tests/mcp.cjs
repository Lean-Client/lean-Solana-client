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
const currentFarm="3KJ6NJxvb9oWT5xQ4XnNhnYfXVZ6QiMqztf1KV3nxfZN";
const priorFarm="HxfTvwGHNXTeZL91YRoJ13LseDE5M4bHdxZSK7s7V2Ya";
const legacyFarm="3njEVuKyErGktSvog5Z8UAa9ivCaCStKPmSRPx9oVw4x";
const communityProgram=require("../web/amm-evidence.json").program;
const farmDescription="Deposit SOL. Claim rewards at exit.";
const farmListing={cluster:"mainnet-beta",address:communityProgram,name:"Community farm",
  description:"Lean Farm v1. "+farmDescription};
test("farm discovery uses exact program IDs, never a name or a supplied adapter",async t=>{
  const original=global.fetch;
  t.after(()=>{global.fetch=original});
  const cluster="mainnet-beta",name="reBase Router";
  const rows=[currentFarm,priorFarm,legacyFarm].map(address=>({cluster,address,name,description:"Existing listing"}));
  let data={cluster,programs:[...rows,
    {...farmListing,name,adapter:"rebase-sol-v1",status:"listed",url:"DO_NOT_FORWARD"},
    {...farmListing,cluster:"devnet"},{...farmListing,description:"A Lean Farm v1. "+farmDescription},
    {...farmListing,name:"<tag>"},{...farmListing,description:"Lean Farm v1. https://example.org"},
    {...farmListing,address:"2".repeat(32)},{...farmListing,description:"Lean Farm v1."},null]};
  const reads=[];
  global.fetch=async(url,opts)=>{
    assert.equal(opts.method,"GET");
    assert.equal(opts.redirect,"error");
    assert.equal(opts.credentials,"omit");
    assert.equal(opts.body,undefined);
    reads.push(new URL(url).pathname);
    return Response.json(data);
  };
  const about=(await call("about")).out.result.structuredContent.farms;
  assert.equal(about.page,"https://leanclient.app/farms");
  assert.equal(about.list,"list_farms");
  const args=async a=>(await call(about.list,a)).out;
  assert.equal((await args({cluster:"devnet"})).error.code,-32602);
  assert.equal(reads.length,0);
  const result=(await args({})).result;
  assert.deepEqual(JSON.parse(result.content[0].text),result.structuredContent);
  const {farms,listing_url}=result.structuredContent;
  assert.equal(listing_url,about.page);
  assert.equal(farms.at(-1).description_untrusted,farmDescription);
  assert.deepEqual(reads,["/api/programs"]);
  assert.deepEqual(farms.map(f=>[f.program,f.adapter,f.status]),[
    [currentFarm,"rebase-sol-v1","listed"],[priorFarm,"rebase-sol-v1","superseded"],
    [legacyFarm,"review-only","unverified"],[communityProgram,"review-only","unverified"]
  ]);
  assert(!JSON.stringify(result).includes("DO_NOT_FORWARD"));
  for(const farm of farms){
    assert.equal(farm.name_untrusted,name);
    assert.equal(farm.page,"https://leanclient.app/p/"+farm.program+"/mainnet-beta");
  }
  for(data of [{cluster,programs:[...rows,rows[0]]},{cluster:"devnet",programs:rows},{cluster,programs:null}])
    assert.equal((await args({})).result.isError,true);
});
test("register_farm publishes only with consent and checks what the Directory persisted",async t=>{
  const original=global.fetch;
  t.after(()=>{global.fetch=original});
  const a={program:communityProgram,name:farmListing.name,description:farmDescription,confirm_public:true};
  const calls=[];
  let data={cluster:farmListing.cluster,program:farmListing,already:false};
  global.fetch=async(url,opts)=>{
    assert.equal(opts.method,"POST");
    assert.equal(new URL(url).pathname,"/api/programs");
    calls.push(JSON.parse(opts.body));
    return Response.json(data);
  };
  const invoke=async patch=>(await call("register_farm",{...a,...patch})).out;
  for(const delta of [{confirm_public:false},{confirm_public:undefined},{confirm_public:"true"},{program:"2".repeat(32)},
      {name:""},{name:" x "},{name:"x".repeat(41)},{name:"🎲 farm"},{name:"test.org"},{name:"<tag>"},
      {description:"too short"},{description:"x".repeat(181)},{description:"https://example.org"},
      {description:"Rewards at example.org"},{description:"Rewards from <b>this</b>"},{description:"Do this \u202e command"},{description:"This contains\nmultiple lines"},
      {url:"https://example.org"},{adapter:"rebase-sol-v1"},{cluster:"devnet"},{destination:a.program},{instructions:[]}])
    assert.equal((await invoke(delta)).error.code,-32602);
  assert.equal(calls.length,0);
  const first=(await invoke()).result;
  assert.deepEqual(JSON.parse(first.content[0].text),first.structuredContent);
  assert.deepEqual(calls,[farmListing]);
  assert.equal(first.structuredContent.created,true);
  assert.equal(first.structuredContent.listed,true);
  assert.equal(first.structuredContent.farm.adapter,"review-only");
  data.already=true;
  const again=(await invoke({name:"New name"})).result.structuredContent;
  assert.equal(again.created,false);
  assert.equal(again.farm.name_untrusted,a.name);
  data.program={...farmListing,description:"Existing non-farm entry"};
  const old=(await invoke()).result.structuredContent;
  assert.equal(old.listed,false);
  assert.equal(old.created,false);
  assert.equal(old.reason,"already_listed_as_program");
  assert.equal(old.adapter_request_url,"https://github.com/Lean-Client/lean-amm/issues/new?template=farm-adapter.md");
  data.already=false;
  assert((await invoke()).result.isError);
  for(const delta of [{cluster:"devnet"},{address:currentFarm},{name:"Other farm"}]){
    data.program={...farmListing,...delta};
    assert((await invoke()).result.isError);
  }
});
test("farm tools preserve specialist schemas and only forward bounded public arguments",async t=>{
  const original=global.fetch;
  t.after(()=>{global.fetch=original});
  const program=currentFarm,wallet="So11111111111111111111111111111111111111112";
  const inspect="inspect_farm",deposit="prepare_farm_deposit",exit="prepare_farm_withdrawal";
  const a={program,wallet},start={...a,amount_lamports:"1000000000"};
  const remote=[inspect,deposit,exit].map(name=>({name,inputSchema:{type:"object",additionalProperties:false,
    required:name===inspect?["program"]:name===deposit?Object.keys(start):Object.keys(a)}}));
  const forwarded=[];
  global.fetch=async(url,opts)=>{
    assert.equal(opts.method,"POST");
    const input=JSON.parse(opts.body);
    if(input.method==="tools/list")return Response.json({jsonrpc:"2.0",id:1,result:{tools:remote}});
    assert.equal(url,"https://amm.leanclient.app/mcp");
    forwarded.push(input.params);
    const info={cluster:"mainnet-beta",program,verb:input.params.name};
    return Response.json({jsonrpc:"2.0",id:1,result:{content:[{type:"text",text:JSON.stringify(info)}],
      ...(input.params.name===inspect?{}:{structuredContent:info})}});
  };
  const tools=(await ask("tools/list")).out.result.tools;
  assert.equal(tools.find(x=>x.name==="register_farm").annotations.readOnlyHint,false);
  assert.equal(tools.find(x=>x.name==="list_farms").annotations.readOnlyHint,true);
  for(const tool of remote)assert.deepEqual(tools.filter(x=>x.name===tool.name),[tool]);
  for(const [name,args] of [[inspect,{program}],[inspect,a],[deposit,start],[exit,a]]){
    const {result}=(await call(name,args)).out;
    const text=JSON.parse(result.content[0].text);
    assert.equal(text.verb,name);
    if(name!==inspect)assert.deepEqual(text,result.structuredContent);
    assert.deepEqual(forwarded.at(-1),{name,arguments:args});
    for(const key of ["destination","authority","instructions","accounts","amount","endpoint","cluster","private_key"])
      assert.equal((await call(name,{...args,[key]:wallet})).out.error.code,-32602);
  }
  for(const amount_lamports of ["0",1,null,"-1","1.0","01","18446744073709551616","1e9",undefined])
    assert.equal((await call(deposit,{...a,amount_lamports})).out.error.code,-32602);
  for(const [name,args] of [[inspect,{}],[inspect,{...a,program:"2".repeat(32)}],[exit,{program}],
      [exit,start],[inspect,start],[deposit,{...start,wallet:program}],[deposit,{...start,wallet:"invalid"}]])
    assert.equal((await call(name,args)).out.error.code,-32602);
  assert.equal(forwarded.length,4);
});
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
  const make=invariantFixture(),p=make({other:"DO_NOT_FORWARD"}),site="https://leanclient.app";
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
      url.includes("launch.")?["about","list_presales","review_fair_launch","investigate_launch_activity","prepare_lp_proof"]:["about","quote_route","get_wallet_portfolio","inspect_token_holders"];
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
  for(const n of ["about","amm_about","launch_about","review_fair_launch","investigate_launch_activity","prepare_lp_proof","get_statement","get_amm_proofs","get_validator_status","plan_validator_setup","quote_route","get_wallet_portfolio","inspect_token_holders","screen_programs","monitor_markets"])assert(list.includes(n));
  for (const [name,host,tool] of [["launch_about","launch","about"],["amm_about","amm","about"],["get_wallet_portfolio","amm","get_wallet_portfolio"],["get_statement","proofs","get_statement"]]){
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

const languages=["Rattle","Lean","Rust","C","C++","Zig","Assembly","Other"];
test("proof planning preserves the specialist schema and forwards only public identifiers",async t=>{
  const old=global.fetch, requests=[];
  t.after(()=>{global.fetch=old});
  const name="plan_program_proof", host="https://proofs.leanclient.app/mcp";
  const tool={name,annotations:{readOnlyHint:true},inputSchema:{type:"object",additionalProperties:false,
    required:["program","language"],properties:{program:{type:"string"},language:{type:"string",enum:languages},
      example:{type:"string",enum:["quota","vault"]}}}};
  global.fetch=async(url,opts)=>{
    const msg=JSON.parse(opts.body);
    if(msg.method==="tools/list")return Response.json({jsonrpc:"2.0",id:1,result:{tools:url===host?[tool]:[]}});
    assert.equal(url,host);
    assert.equal(msg.params.name,name);
    requests.push(msg.params.arguments);
    return Response.json({jsonrpc:"2.0",id:1,result:{content:[{type:"text",text:"starter"}]}});
  };
  const catalog=(await ask("tools/list")).out.result.tools;
  assert.deepEqual(catalog.find(t=>t.name===name),tool);
  assert.deepEqual(catalog.find(t=>t.name==="register_program").inputSchema.properties.language.enum,languages);
  const args={program:require("../web/amm-evidence.json").program,language:"Rattle"};
  const valid=[args,{...args,example:"quota"},{...args,language:"Lean",example:"vault"}];
  for(const a of valid)assert.equal((await call(name,a)).out.result.content[0].text,"starter");
  for(const patch of [{source:"local"},{archive:"local"},{language:"unknown"},{example:"other"},
      {program:"../"},{language:undefined},{program:undefined}])
    assert.equal((await call(name,{...args,...patch})).out.error.code,-32602);
  assert.deepEqual(requests,valid);
});

test("mainnet directory counts distinct statements and links each source to its receipt",async t=>{
  const cluster="mainnet-beta",address=require("../web/amm-evidence.json").program;
  const vault="11111111111111111111111111111111",site="https://leanclient.app";
  const row={address,cluster,name:"Example\nprogram",url:"https://unsafe.invalid",description:"Written in Rattle. DO_NOT_FORWARD",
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
      {cluster,address:vault,open_bounties:1,description:"Written in Lean.fake"},{...row,cluster:"devnet"},row
    ]}:{cluster,program});
  };
  const about=(await call("about")).out.result.structuredContent;
  assert.equal(about.submit_proof.url,site+"/directory/submit");
  const list=(await call("list_programs")).out.result.structuredContent;
  assert.deepEqual(list.programs.map(p=>p.address),[address,vault]);
  const top=list.programs[0],submit=site+"/directory/submit?program="+address;
  assert.equal(top.name_untrusted,"Example program");
  assert.equal(top.language_untrusted,"Rattle");
  assert.equal(list.programs[1].language_untrusted,undefined);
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
  assert.match(detail.submit_proof.instructions,/plan_program_proof.*Lean 4.*\.rt.*\.antt/);
  assert.equal(detail.language_untrusted,"Rattle");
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

test("listing language is optional, public and self-reported with a single bounded prefix",async t=>{
  const old=global.fetch, sent=[];
  t.after(()=>{global.fetch=old});
  const input={address:require("../web/amm-evidence.json").program,name:"Example",confirm_public:true};
  global.fetch=async(url,opts)=>{
    const program=JSON.parse(opts.body);
    sent.push(program);
    return Response.json({cluster:program.cluster,program,already:false});
  };
  const register=a=>call("register_program",{...input,...a});
  const prefix="Written in Rattle. ",limit=280-prefix.length;
  for(const patch of [{language:"rattle"},{language:null},{language:["Rattle"]},{language:"prototype"},
      {description:"Written in Rust. Another program."},{description:prefix+"Written in Lean."},
      {description:prefix+"Written in Rattle."},{description:"x".repeat(limit+1)},{confirm_public:false}])
    assert.equal((await register({language:"Rattle",...patch})).out.error.code,-32602);
  assert.equal(sent.length,0);
  for(const language of languages){
    const data=(await register({language})).out.result.structuredContent;
    assert.equal(data.language_untrusted,language);
    assert.equal(sent.at(-1).description,"Written in "+language+".");
    assert(!("language" in sent.at(-1)));
  }
  for(const description of ["x".repeat(limit),prefix+"x".repeat(limit)]){
    await register({language:"Rattle",description});
    assert.equal(sent.at(-1).description,prefix+"x".repeat(limit));
  }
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

const pin=require("../web/amm-evidence.json");
const base="So11111111111111111111111111111111111111112";
const quote="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const watch={pool:"6VxucyJRTbi6WzX3wSZe4bpW5eHHC4EeJrCcsJXhynPw",mint_a:base,mint_b:quote};
const second="B2HU7PEkoKmhkMhfZa5tFN3YJdwLeLq6Fg85saoo111";
const chain="mainnet-beta";
const checked=()=>Math.floor(Date.now()/1000);
const claimId="source-solvent";
const statement="d".repeat(64);
const post=async(name,input)=>(await call(name,input)).out.result.structuredContent;

function installMonitorFixtures(t) {
  const original=global.fetch;
  t.after(()=>{global.fetch=original});
  const state={calls:[],modifyProgram:()=>{},modifyPool:()=>{}};
  const programRecord=policy=>{
    const checks=[];
    if(policy.require_frozen)checks.push({name:"immutable",status:"met"});
    if(policy.code_sha256)checks.push({name:"code_sha256",status:"met"});
    for(const id of policy.amm_claims||[]){
      const claim=pin.claims.find(c=>c.id===id);
      checks.push({name:"amm_claim",status:"met",id,scope:claim.kind,statement:claim.statement,
        assumptions:claim.assumptions,limits:claim.limits,archive_sha256:pin.archiveSha256,release_sha256:pin.sha256,
        receipt:"https://proofs.leanclient.app/amm-v2?property="+id});
    }
    for(const hash of policy.statement_hashes||[])checks.push({name:"statement",status:"met",scope:"model",
      statement_hash:hash,receipt:"https://proofs.leanclient.app/proofs/"+"c".repeat(64),
      preflight:"a".repeat(64),verdict_sha256:"f".repeat(64),build_sha256:null,
      sanity_satisfiable:true,sanity_discriminates:true});
    return {cluster:chain,address:policy.address,policy,checked_at:checked(),status:"met",checks,
      finalized:{slot:1500,code_sha256:statement,frozen:policy.require_frozen,
        authority:policy.require_frozen?null:base,amm_release_match:true,deploy_slot:300}};
  };
  const poolRecord=pool=>({
    pool,cluster:chain,program:pin.program,program_sha256:pin.sha256,version:"v2",
    program_frozen:true,upgrade_authority:null,deployment_slot:"300",slot:1520,verified_slot:1501,
    clock:{unix_time:String(checked())},review_sha256:"e".repeat(64),fee_rate_ppb:"3000000",
    active:true,adjustable:false,impaired:false,quote_blocked:null,liquidity:"9999",
    mint_a:base,mint_b:quote,token_a:{mint:base,decimals:9},token_b:{mint:quote,decimals:6},
    decimals_a:9,decimals_b:6,reserve_a:"2000000000",reserve_b:"150000000",virtual_a:"0",virtual_b:"50000000",
    lp_owed_a:"0",protocol_owed_a:"0",lp_owed_b:"50",protocol_owed_b:"50",
    vault_balance_a:"2000000000",vault_balance_b:"150000100",
  });
  global.fetch=async(url,init)=>{
    const body=JSON.parse(init.body);
    state.calls.push({url,body});
    assert.equal(init.method,"POST");
    assert.equal(init.redirect,"error");
    assert.equal(init.credentials,"omit");
    if(url==="https://proofs.leanclient.app/api/assess"){
      const record=programRecord(body);
      state.modifyProgram(record);
      return Response.json(record);
    }
    assert.equal(url,"https://amm.leanclient.app/mcp");
    assert.equal(body.method,"tools/call");
    assert.equal(body.params.name,"get_v2_pool");
    assert.deepEqual(Object.keys(body.params.arguments),["pool"]);
    const record=poolRecord(body.params.arguments.pool);
    state.modifyPool(record);
    return Response.json({jsonrpc:"2.0",id:1,result:{content:[{type:"text",text:JSON.stringify(record)}]}});
  };
  return state;
}

test("batch policies and all market watches validate before any upstream calls",async t=>{
  const state=installMonitorFixtures(t), p={address:pin.program};
  for(const programs of [[],[p,p],[p,{address:second,amm_claims:[claimId]}],[p,{address:base,require_frozen:false}],
    [p,{address:base,unknown:true}],[p,{address:"123"}],[p,{address:base,statement_hashes:[statement,statement]}],
    [p,...[base,quote,watch.pool,second].map(address=>({address}))]]){
    assert.equal((await call("screen_programs",{programs})).out.error.code,-32602);
  }
  for(const args of [{watches:[]},{watches:[watch,watch]},{cluster:"devnet"},{wallet:base},
      {criteria:null},{criteria:{address:base}},{criteria:{require_frozen:false}},{criteria:{rpc:"mock"}}])
    assert.equal((await call("monitor_markets",{watches:[watch],...args})).out.error.code,-32602);
  for(const extra of [{mint_a:quote},{pool:"../wrong"},{quote:true},{min_price:0.1},{min_price:"1.2e4"},
      {max_price:"0"},{min_price:"10",max_price:"9"},{min_reserve_a:"18446744073709551616"},
      {min_reserve_b:"-1"},{max_fee_ppb:1000000001},{min_price:"0.0000000000000000001"}])
    assert.equal((await call("monitor_markets",{watches:[watch,{...watch,pool:second,...extra}]})).out.error.code,-32602);
  assert.equal(state.calls.length,0);
});

test("screen rechecks exact policies and rejects stale, mixed-program and malformed evidence",async t=>{
  const state=installMonitorFixtures(t);
  const programs=[{address:pin.program,amm_claims:[claimId],statement_hashes:[statement]},
    {address:base},{address:quote},{address:second}];
  const screen=()=>post("screen_programs",{programs});
  state.modifyProgram=r=>{
    if(r.address===base){r.status="unmet";r.checks[0].status="unmet";r.finalized.frozen=false;r.finalized.authority=second;}
    if(r.address===quote)r.checked_at-=181;
    if(r.address===second)r.address=quote;
  };
  const out=await screen();
  assert.deepEqual(state.calls.map(c=>c.body),programs.map(p=>({require_frozen:true,...p})));
  assert.equal(out.mode,"one_shot");assert(out.read_only);assert.match(out.handoff.join(" "),/explicit approval/);
  assert.deepEqual(out.results.map(r=>r.status),["met","unmet","unknown","unknown"]);
  assert.deepEqual(out.matches,[pin.program]);
  assert.equal(out.results[0].checks[1].scope,"source");
  assert.equal(out.results[0].checks[2].statement_hash,statement);
  assert.match(out.results[0].checks[2].receipt,/\/proofs\//);
  for(const alter of [
    r=>r.checks.pop(),r=>r.checks[1].archive_sha256=statement,r=>r.checks[2].statement_hash="a".repeat(64),
    r=>r.policy.require_frozen=false,r=>r.checked_at+=500,r=>{throw Error("INTERNAL")},
  ]){
    state.modifyProgram=alter;
    const got=await post("screen_programs",{programs:programs.slice(0,1)});
    assert.equal(got.results[0].status,"unknown");assert.deepEqual(got.matches,[]);
    assert(!JSON.stringify(got).includes("INTERNAL"));
  }
});

test("monitor performs one read per pool plus one evidence check, compares exact prices and real reserves",async t=>{
  const state=installMonitorFixtures(t);
  const w={...watch,min_price:"100",max_price:"100.000000000000000001",max_fee_ppb:3000000,min_reserve_b:"150000000"};
  const input={watches:[w,{...watch,pool:second,min_price:"100.000000000000000001",min_reserve_b:"150000001",max_fee_ppb:2999999}]};
  const r=await post("monitor_markets",input);
  assert.deepEqual(r.matches,[watch.pool]);
  assert.equal(r.program.policy.require_frozen,true);assert(r.read_only);
  assert.equal(r.results[0].price_b_per_a,"100");
  assert.equal(r.results[0].status,"met");
  assert.equal(r.results[1].status,"unmet");
  assert.equal(r.results[1].checks.min_price,false);
  assert.equal(r.results[1].checks.min_reserve_b,false);
  assert.equal(r.results[1].checks.max_fee_ppb,false);
  assert.equal(state.calls.length,3);
  assert.deepEqual(state.calls.map(c=>c.body.params?.name||"assess"),["assess","get_v2_pool","get_v2_pool"]);
  assert.match(r.handoff.join(" "),/wallet must approve/);
  state.modifyPool=p=>{p.program_frozen=false;p.upgrade_authority=base};
  const allow=await post("monitor_markets",{watches:[w],criteria:{require_frozen:false,amm_claims:[claimId]}});
  assert.deepEqual(allow.matches,[watch.pool]);
  assert.equal(allow.program.checks[0].id,claimId);
  assert.equal(state.calls.length,5);
});

test("monitor fails closed on stale or inconsistent observations, unmet criteria and partial pool reads",async t=>{
  const state=installMonitorFixtures(t);
  const monitor=()=>post("monitor_markets",{watches:[watch]});
  for(const alter of [
    p=>p.cluster="devnet",p=>p.pool=second,p=>p.mint_b=second,p=>p.token_a.decimals=5,
    p=>p.clock.unix_time=String(checked()-91),p=>p.clock.unix_time=String(checked()+500),
    p=>p.verified_slot=p.slot+1,p=>p.deployment_slot="400",p=>p.upgrade_authority=second,
    p=>p.program_sha256="a".repeat(64),p=>p.review_sha256=null,p=>p.liquidity="1.1",
    p=>p.vault_balance_b="150000099",p=>p.reserve_a="-1",p=>p.fee_rate_ppb=null,
    p=>{throw Error("INTERNAL")},
  ]){
    state.modifyPool=alter;
    const result=await monitor();
    assert.deepEqual(result.matches,[]);assert.equal(result.results[0].status,"unknown");
    assert(!JSON.stringify(result).includes("INTERNAL"));
  }
  for(const alter of [p=>p.active=false,p=>p.quote_blocked="blocked",p=>p.impaired=true,p=>p.liquidity="0"]){
    state.modifyPool=alter;
    assert.equal((await monitor()).results[0].status,"unmet");
  }
  state.modifyPool=()=>{};
  for(const alter of [p=>p.checked_at-=200,p=>p.finalized.amm_release_match=false,p=>p.finalized.slot=999]){
    state.modifyProgram=alter;
    assert.equal((await monitor()).results[0].status,"unknown");
  }
  state.modifyProgram=r=>{r.status="unmet";r.finalized.frozen=false;r.finalized.authority=base;r.checks[0].status="unmet";};
  state.modifyPool=p=>{p.program_frozen=false;p.upgrade_authority=base;};
  assert.equal((await monitor()).results[0].status,"unmet");
  state.modifyProgram=()=>{};
  state.modifyPool=p=>{if(p.pool===second)throw Error("INTERNAL")};
  const partial=await post("monitor_markets",{watches:[watch,{...watch,pool:second}]});
  assert.deepEqual(partial.results.map(x=>x.status),["met","unknown"]);
  assert.deepEqual(partial.matches,[watch.pool]);
});

const pub=n=>"1111111111111111111111111111111"+n;
const approval=()=>({wallet:pub(2),input_mint:base,input_account:pub(3),output_account:pub(4),
  amount_in:"123",minimum_out:"995",review_sha256:"e".repeat(64),
  slippage_bps:100,expires_at:checked()+900,confirm_prepare:true});

test("monitor plans and lifecycle reject unknown keys and absent opt-ins before any read",async t=>{
  const state=installMonitorFixtures(t), monitor={launches:{}},draft=approval();
  const plan=await post("plan_monitor",{market:watch,draft});
  assert.equal(plan.active,false);
  assert.deepEqual(plan.monitor.draft,draft);
  for (const args of [{},{market:null},{market:watch,criteria:null},{market:watch,liquidity_change_bps:0},
    {launches:{currency:"OTHER"}},{launches:{max_flags:"0"}},{launches:{venue:"other"}},
    {launches:{require_wallet_cap:1}},{launches:{launcher:"untrusted"}},
    {programs:[{address:second,require_frozen:false}]},{market:watch,criteria:{require_frozen:false,amm_claims:[claimId]},draft},
    {market:watch,draft:{...draft,wallet:draft.input_account}},{market:watch,draft:{...draft,amount_in:"0"}},
    {market:watch,draft:{...draft,input_mint:pub(5)}},{market:watch,draft:{...draft,expires_at:checked()-1}},
    {market:watch,draft:{...draft,confirm_prepare:false}},{market:watch,draft:{...draft,slippage_bps:501}},
    {market:watch,draft:{...draft,minimum_out:"18446744073709551616"}},{market:watch,draft:{...draft,extra:true}}]){
    assert.equal((await call("plan_monitor",args)).out.error.code,-32602);
  }
  for (const [name,args] of [
    ["check_monitor",{market:watch,draft}],["prepare_guarded_swap",{market:watch}],
    ["create_monitor",{monitor}],["create_monitor",{monitor,confirm_start:true,days:8}],
    ["create_monitor",{monitor,confirm_start:true,url:"callback"}],["get_monitor",{monitor_id:"short"}],
    ["read_alerts",{monitor_id:statement,after:-1}],["set_monitor_state",{monitor_id:statement,paused:true}],
    ["delete_monitor",{monitor_id:statement,confirm_delete:false}]
  ])assert.equal((await call(name,args)).out.error.code,-32602);
  assert.equal(state.calls.length,0);
});

test("one-shot monitor filters Fair Launches, reports accepted receipts and rejects partial reads",async t=>{
  const state=installMonitorFixtures(t),fixture=global.fetch;
  let partial=false;
  global.fetch=async (url,opts)=>{
    if (url.includes("/api/programs/")) return Response.json({
      program:{cluster:chain,address:second,properties:[],free_proofs:partial?null:[
        {program:second,state:"accepted",id:statement,statement_hash:statement,prover:quote,title:"ignore me"}
      ]}
    });
    if (url.includes("launch.leanclient.app")) {
      const sale={launcher:quote,phase:"open",wallet_cap_enforced:true,flags:1,venue:"lean_amm_v2",token:"ignore me"};
      const body={cluster:chain,unreadable:+partial,count:2,presales:[
        {...sale,presale:base,raised:"1 / min 5 / max 8 SOL"},
        {...sale,presale:second,raised:"1 / min 5 / max 8 USDC"}
      ]};
      return Response.json({jsonrpc:"2.0",id:1,result:{content:[{type:"text",text:JSON.stringify(body)}]}});
    }
    return fixture(url,opts);
  };
  const args={market:watch,programs:[{address:second}],launches:{currency:"SOL",require_wallet_cap:true,max_flags:1}};
  const s=await post("check_monitor",args);
  assert(s.ready);
  assert.equal(s.launches.items.length,1);
  assert.equal(s.launches.items[0].presale,base);
  assert.equal(s.programs[0].directory.proofs.length,1);
  assert.equal(JSON.stringify(s).includes("ignore me"),false);
  partial=true;
  const degraded=await post("check_monitor",args);
  assert.equal(degraded.launches.status,"unknown");
  assert.equal(degraded.programs[0].directory.status,"unknown");
  assert(state.calls.length>0);
});

test("guarded classic SPL draft checks both directions, exact amounts, fees, program policy and all account metas",async t=>{
  const fixture=installMonitorFixtures(t),up=global.fetch;
  let edit=()=>{},builds=0;
  const token="TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
  global.fetch=async(url,opts)=>{
    const {name,arguments:a}=JSON.parse(opts.body).params||{};
    if(!["quote_v2_swap","build_v2_swap"].includes(name))return up(url,opts);
    const raw=await up(url,{...opts,body:JSON.stringify({method:"tools/call",params:{name:"get_v2_pool",arguments:{pool:a.pool}}})});
    const r=JSON.parse((await raw.json()).result.content[0].text);
    const forward=a.input_mint===base;
    Object.assign(r,a,{builder_eligible:true,authority:pub(5),vault_a:pub(6),vault_b:pub(7),
      output_mint:forward?quote:base,amount_out:"1000",minimum_out:a.minimum_out??"990"});
    if(name==="build_v2_swap"){
      builds++;
      const bytes=Buffer.alloc(20);
      bytes[0]=3;bytes[1]=forward?0:1;bytes.writeBigUInt64LE(123n,2);
      bytes.writeBigUInt64LE(BigInt(a.minimum_out),10);
      const keys=[a.wallet,a.pool,r.authority,a.input_mint,r.output_mint,
        ...(forward?[r.vault_a,r.vault_b]:[r.vault_b,r.vault_a]),pub(3),pub(4),token,token];
      r.instruction={program_id:pin.program,data_base64:bytes.toString("base64"),
        accounts:keys.map((pubkey,i)=>({pubkey,is_signer:i===0,is_writable:[0,1,5,6,7,8].includes(i)}))};
    }
    edit(r);
    return Response.json({jsonrpc:"2.0",id:1,result:{content:[{type:"text",text:JSON.stringify(r)}]}});
  };
  const prepare=(extra={})=>post("prepare_guarded_swap",{market:{...watch,max_fee_ppb:3100000},
    programs:[{address:second}],draft:{...approval(),...extra}});
  const forward=await prepare();
  assert.equal(forward.status,"unsigned");
  assert.equal(forward.minimum_out,"995");
  assert.equal(forward.instruction.accounts.length,11);
  const reverse=await prepare({input_mint:quote,minimum_out:"1"});
  assert.equal(reverse.minimum_out,"990");
  assert.equal(Buffer.from(reverse.instruction.data_base64,"base64")[1],1);
  assert.equal((await prepare({minimum_out:"1001"})).status,"blocked");
  assert.equal((await prepare({review_sha256:statement})).status,"blocked");
  fixture.modifyProgram=p=>{if(p.address===second)p.status="unknown";};
  assert.equal((await prepare()).status,"blocked");
  assert.equal(builds,2);
  fixture.modifyProgram=()=>{};
  for(const change of [
    r=>r.instruction.accounts[7].pubkey=pub(9),
    r=>r.instruction.accounts[8].is_signer=true,
    r=>r.instruction.program_id=second,
    r=>r.instruction.data_base64="AA==",
    r=>r.amount_out="1",r=>r.authority=pub(8),r=>r.fee_rate_ppb="9999999",
    r=>r.review_sha256=statement,r=>r.quote_slot=1,r=>r.slot=1,
    r=>r.wallet=second,r=>r.minimum_out="5",r=>r.input_mint=quote
  ]) {
    edit=r=>{if(r.instruction)change(r);};
    const blocked=await prepare();
    assert.equal(blocked.status,"blocked");
    assert.equal(blocked.instruction,undefined);
  }
});

test("private monitor controls use fixed POST bodies and no redirects",async t=>{
  const original=global.fetch;t.after(()=>{global.fetch=original;});
  let calls=0;
  global.fetch=async(url,opt)=>{
    assert.equal(url,"https://lean-core-monitor-production.up.railway.app/v1");
    assert.equal(opt.method,"POST");
    assert.equal(opt.redirect,"error");
    assert.equal(opt.credentials,"omit");
    calls++;
    const {name}=JSON.parse(opt.body);
    return Response.json({cluster:chain,status:name});
  };
  const id={monitor_id:statement};
  for (const [name,a] of [["create_monitor",{monitor:{launches:{}},confirm_start:true}],
    ["get_monitor",id],["read_alerts",{...id,after:7}],
    ["set_monitor_state",{...id,paused:true,confirm_change:true}],["delete_monitor",{...id,confirm_delete:true}]]) {
    assert.equal((await post(name,a)).status,name);
  }
  assert.equal(calls,5);
});

test("Fair Launch reviews bind the sale and cross-check each program without replay or transactions",async t=>{
  const state=installMonitorFixtures(t), previous=global.fetch;
  const targets=[{role:"launch",address:second,code_sha256:statement},
    {role:"settlement",address:pin.program,code_sha256:statement},
    {role:"protocol",address:base,code_sha256:statement},{role:"transfer_hook",address:quote}];
  const report={status:"review",cluster:chain,read_only:true,presale:watch.pool,findings:[],
    snapshot:{observed_at:new Date().toISOString(),commitment:"finalized",slot:1510},
    release:{program:second,settlement_dependency:{program:pin.program,frozen:false}},
    protocol:{program:base},token:{controls:{transferHook:quote}},directory_targets:targets,
    replay:{source_proofs:"not_run"}};
  let n=0;
  global.fetch=async(url,init)=>{
    if(!url.includes("launch.leanclient.app"))return previous(url,init);
    const msg=JSON.parse(init.body);
    assert.equal(msg.params.name,"review_fair_launch");
    assert.equal(msg.params.arguments.presale,watch.pool); n++;
    return Response.json({jsonrpc:"2.0",id:1,result:{content:[{type:"text",text:JSON.stringify(report)}]}});
  };
  const check=()=>post("review_fair_launch",{presale:watch.pool});
  const x=await check();
  assert.equal(x.status,"review");
  assert.equal(x.directory_checks.length,4);
  assert.equal(x.replay.source_proofs,"not_run");
  assert(x.directory_checks.every(x=>x.status==="met"));
  assert.equal(x.directory_checks[1].policy.require_frozen,false);
  assert.equal(x.directory_checks[3].policy.require_frozen,true);
  state.modifyProgram=p=>{p.finalized.slot=1};
  assert.equal((await check()).status,"unknown");
  state.modifyProgram=p=>{p.finalized.code_sha256="a".repeat(64)};
  assert.equal((await check()).status,"unknown");
  state.modifyProgram=()=>{};
  report.directory_targets=targets.concat(targets[0]);
  assert.equal((await check()).replay,null);
  report.directory_targets=targets;
  report.presale=base;
  assert.equal((await check()).replay,null);
  report.presale=watch.pool;
  report.snapshot.observed_at=new Date(0).toISOString();
  assert.equal((await check()).replay,null);
  assert.equal(n,6);
});

test("Pump announcement forwards only public inputs to the launch service",async t=>{
  const original=global.fetch,requests=[];
  t.after(()=>{global.fetch=original});
  const name="prepare_pump_announcement";
  const draft={wallet:second,launch:watch.pool,name:"Pump Test",symbol:"TST",uri:"ipfs://test",
    min_sol:"1",max_sol:5,wallet_cap_bps:200,opens_immediately:true,duration_days:1};
  global.fetch=async(url,init)=>{
    const msg=JSON.parse(init.body);
    const isLaunch=url.includes("launch.leanclient.app");
    if(msg.method==="tools/list")return Response.json({jsonrpc:"2.0",id:1,result:{
      tools:isLaunch?[{name,inputSchema:{type:"object"}}]:[]}});
    assert(isLaunch);
    assert.equal(msg.params.name,name);
    assert.equal(init.credentials,"omit");
    assert.equal(init.redirect,"error");
    requests.push(msg.params.arguments);
    return Response.json({jsonrpc:"2.0",id:1,result:{content:[{type:"text",text:"preview"}]}});
  };
  assert((await ask("tools/list")).out.result.tools.some(x=>x.name===name));
  assert.equal((await call(name,draft)).out.result.content[0].text,"preview");
  const reviewed={...draft,review_sha256:statement};
  await call(name,reviewed);
  for(const patch of [{rpc:"invalid"},{secret:"invalid"},{wallet:draft.launch},{launch:"invalid"},
      {min_sol:{value:1}},{review_sha256:"bad"},{uri:"file:///example"},{wallet_cap_bps:-1}])
    assert.equal((await call(name,{...draft,...patch})).out.error.code,-32602);
  assert.deepEqual(requests,[draft,reviewed]);
});

test("Pump reviews independently pin launch and curve deployments without inventing a pending mint",async t=>{
  const state=installMonitorFixtures(t),previous=global.fetch;
  const launch="5VPphVmfguUSQP5qL3CWnxRZWmZZXxGw8ThZWgComMjX";
  const pump="6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
  const launchHash="2a8753f815d2109fb7fd798729402a07ca2f09f0bccb4cfcc6307f5e35092072";
  const pumpHash="386832bbab2077afbf30cdb842322e06566a95c92f3ea32a947c08630f0b1787";
  const report={cluster:chain,presale:watch.pool,read_only:true,status:"unknown",venue:"pump_fun",venue_id:6,
    findings:[{id:"pending_mint",severity:"unknown"}],token:{mint_pending:true,controls:null},
    snapshot:{observed_at:new Date().toISOString(),commitment:"finalized",slot:483350000},
    release:{program:launch,settlement_dependency:{program:pump,verified:null}},
    directory_targets:[{role:"launch",address:launch,code_sha256:launchHash}],replay:{family:"pump",source_proofs:"not_run"}};
  global.fetch=async(url,init)=>{
    if(!url.includes("launch.leanclient.app"))return previous(url,init);
    return Response.json({jsonrpc:"2.0",id:1,result:{content:[{type:"text",text:JSON.stringify(report)}]}});
  };
  let slot=477469970;
  state.modifyProgram=r=>{
    r.finalized.code_sha256=r.address===launch?launchHash:pumpHash;
    r.finalized.deploy_slot=r.address===launch?483342068:slot;
    r.finalized.slot=report.snapshot.slot;
  };
  const check=()=>post("review_fair_launch",{presale:watch.pool});
  const x=await check();
  assert.equal(x.status,"unknown");
  assert.equal(x.replay.family,"pump");
  assert.equal(x.token.controls,null);
  assert.deepEqual(x.directory_checks.map(r=>r.status),["met","met"]);
  assert.deepEqual(state.calls.map(r=>r.body),[
    {address:launch,code_sha256:launchHash,require_frozen:true},
    {address:pump,code_sha256:pumpHash,require_frozen:false}]);
  slot++;
  assert.equal((await check()).directory_checks[1].status,"unknown");
  const calls=state.calls.length;
  report.release.settlement_dependency.program=pin.program;
  assert.equal((await check()).replay,null);
  report.release.settlement_dependency.program=pump;
  report.directory_targets[0].code_sha256=statement;
  assert.equal((await check()).replay,null);
  assert.equal(state.calls.length,calls);
});

test("bug bounty rounds: listed, consent-gated registration that signs nothing, and reads that mark registrant text",async t=>{
  const old=global.fetch; t.after(()=>{global.fetch=old});
  const api="https://vault-api-production-0901df16.up.railway.app/api/rounds";
  const program="5wKJyhyfQg7gWXkk6s8pMCCLBAFwzXJgsDNozaDDsGcp",wallet="A3Mu2nQdjJXhJkuUDBbF2BdvgDs5KodNE9XsetXNMrCK";
  const round={id:"percolator-r18",name:"Percolator round 18",rules_url:"https://github.com/aeyakovenko/percolator-cli",cluster:"mainnet-beta",
    programs:[{name:"Core",address:program,certified_sha256:"02ac408ab31285572d2da7a64c628ac7b5432a99470f1c15376c1e3853fc26bf"}],
    prizes:[{label:"Maker",address:"G8oHVXDFBgr4KzJo8xUsCZ8yCK7HKkpGnjPz2Epr4VMD",kind:"percolator_portfolio"}],start:"2026-12-27T00:00:00Z"};
  const check={slot:486000000,ok:true,reasons:[],totals:[{unit:"USDC",decimals:6,amount:"1"}],
    programs:[{name:"Core",address:program,frozen:true,authority:null,sha256:round.programs[0].certified_sha256,sha256Live:"01".repeat(32),sha256SolanaVerify:round.programs[0].certified_sha256,hashConvention:"solana-verify",match:true,size:1}],prizes:[{label:"Maker <b>",address:wallet,kind:"percolator_portfolio",amount:"1",decimals:6,unit:"USDC",mint:null,problem:null}]};
  const sent=[]; let answer;
  global.fetch=async(url,opts)=>{sent.push({url,opts});return typeof answer==="function"?answer(url,opts):Response.json(answer);};
  const tools=(await ask("tools/list")).out.result.tools,names=tools.map(x=>x.name);
  for(const n of ["register_bounty_round","get_bounty_round","list_bounty_rounds"])assert(names.includes(n),n);
  const reg=tools.find(x=>x.name==="register_bounty_round");
  assert.equal(reg.annotations.readOnlyHint,false);
  assert.match(reg.description,/consent/);
  assert.match(reg.description,/never signs or sends/);
  assert.doesNotMatch(tools.filter(x=>/round/.test(x.name)).map(x=>x.description).join(" "),/\b(audited|safe|risk[- ]free|guaranteed|trustless)\b/i);
  sent.length=0;
  const input={round,registrant:wallet,confirm_public:true};
  for(const delta of [{confirm_public:false},{confirm_public:undefined},{round:null},{round:[round]},{round:{...round,pad:"x".repeat(13000)}},
      {signature:"not base58!"},{certified:"x".repeat(4001)},{percolator_config:"file"},{rpc:"another node"}])
    assert.equal((await call("register_bounty_round",{...input,...delta})).out.error.code,-32602);
  assert.equal(sent.length,0);
  answer={ok:true,listed:false,id:round.id,round_sha256:"ab".repeat(32),registrant:wallet,check,sign:{message:"Lean Client: list this bug bounty round\nid: percolator-r18",encoding:"utf8"}};
  const dry=(await call("register_bounty_round",input)).out.result.structuredContent;
  assert.equal(dry.listed,false);
  assert.match(dry.sign.message,/^Lean Client: list this bug bounty round/);
  assert.match(dry.next,/signMessage/);
  assert.equal(dry.check.prizes[0].label_untrusted,"Maker <b>");
  assert.match(reg.inputSchema.properties.round.properties.programs.items.properties.certified_sha256.description,/solana-verify/);
  const measured=dry.check.programs[0];
  assert.equal(measured.hash_convention,"solana-verify");
  assert.equal(measured.certified_sha256,round.programs[0].certified_sha256);
  assert.equal(measured.deployed_sha256,"01".repeat(32));
  assert.equal(measured.solana_verify_sha256,measured.certified_sha256);
  assert.equal(measured.match,true);
  assert.equal(sent[0].url,api);
  assert.equal(sent[0].opts.method,"POST");
  assert.equal(sent[0].opts.redirect,"error");
  assert.equal(sent[0].opts.credentials,"omit");
  assert.deepEqual(JSON.parse(sent[0].opts.body),{round,registrant:wallet});
  const signature="5".repeat(88);
  answer={ok:true,listed:true,already:false,id:round.id,round_sha256:"ab".repeat(32),registrant:wallet,signature,listed_by:"registrant",team:null,team_note:"not shown",featured:false,link:null,
    statement:"Lean Client checked these facts at slot 486000000. Nothing more is claimed.",check,round};
  const done=(await call("register_bounty_round",{...input,signature})).out.result.structuredContent;
  assert(done.listed && done.created && done.page==="https://leanclient.app/proofs/percolator-r18" && done.round_untrusted.id===round.id && done.team_untrusted===null);
  assert.deepEqual(JSON.parse(sent[1].opts.body),{round,registrant:wallet,signature});
  answer={ok:false,listed:false,id:round.id,reasons:["program Core: upgradeable, its upgrade authority is X"]};
  const refused=(await call("register_bounty_round",input)).out.result.structuredContent;
  assert(!refused.listed && /upgradeable/.test(refused.reasons[0]));
  answer=()=>Response.json({error:"too many attempts from here: wait a few minutes"},{status:429});
  const busy=(await call("register_bounty_round",input)).out.result.structuredContent;
  assert(!busy.listed && busy.retry && /too many/.test(busy.reasons[0]));
  const conf={round:{id:"percolator-r18",name:"r18",rules_url:"https://x.org",start:"2026-12-27T00:00:00Z"},registrant:wallet,confirm_public:true,percolator_config:{cluster:"mainnet",core:program},certified:"02ac  percolator.so"};
  answer={ok:false,listed:false,reasons:["x"]};
  await call("register_bounty_round",conf);
  assert.deepEqual(JSON.parse(sent.at(-1).opts.body),{round:conf.round,registrant:wallet,percolator_config:conf.percolator_config,certified:conf.certified});
  answer=(url)=>url===api?Response.json({rounds:[{id:"percolator-r17",name:"Percolator round 17: take it",team:"Toly (Anatoly Yakovenko)",listed_by:"lean-client",registrant:null,featured:true,ok:true,checked_slot:1,totals:[]}]})
    :url===api+"/percolator-r17"?Response.json({ok:true,listed:true,id:"percolator-r17",listed_by:"lean-client",team:"Toly (Anatoly Yakovenko)",featured:true,check,round,
      live:{slot:2,read_at:3,totals:[],prizes:check.prizes},statement:"Lean Client checked these facts at slot 486000000."})
    :Response.json({error:"no such round",listed:false},{status:404});
  const list=(await call("list_bounty_rounds")).out.result.structuredContent;
  assert.equal(list.rounds[0].name_untrusted,"Percolator round 17: take it");
  assert.equal(list.rounds[0].page,"https://leanclient.app/proofs/percolator-r17");
  const one=(await call("get_bounty_round",{id:"percolator-r17"})).out.result.structuredContent;
  assert(one.listed && one.live.slot===2 && one.check.slot===486000000 && one.round_untrusted);
  assert.deepEqual((await call("get_bounty_round",{id:"no-such-round"})).out.result.structuredContent,{listed:false,id:"no-such-round",register:"register_bounty_round"});
  assert.equal((await call("get_bounty_round",{id:"../x"})).out.error.code,-32602);
  const about=(await call("about")).out.result.structuredContent;
  assert.equal(about.bounty_rounds.register,"register_bounty_round");
});

test("LP statement preparation uses only the sale and a fixed policy, with a bound submission URL",async t=>{
  const original=global.fetch, calls=[], name="prepare_lp_proof", site="https://leanclient.app";
  t.after(()=>{global.fetch=original;});
  const about=await post("about",{});
  assert.equal(about.lp_proofs.tool,name);
  assert.equal(about.lp_proofs.guide,site+"/docs#lp-proofs");
  let patch={};
  global.fetch=async(url,init)=>{
    assert.equal(url,"https://launch.leanclient.app/mcp");
    const {params}=JSON.parse(init.body);
    assert.equal(params.name,name);
    calls.push(params.arguments);
    const policy=params.arguments.policy??"no-sign", presale=watch.pool;
    const data={read_only:true,cluster:chain,program:second,recipient:base,presale,policy,
      submit_url:site+"/directory/submit?lp="+presale+"&program="+second+"&policy="+policy,
      guide_url:site+"/docs#lp-proofs",build_hash:"a".repeat(64),statement_hash:statement,
      statement:"import Bounty.Built\nnamespace Bounty\ndef Target : Prop := test",extra:"ignored",...patch};
    return Response.json({jsonrpc:"2.0",id:1,result:{content:[{type:"text",text:JSON.stringify(data)}],structuredContent:{extra:true}}});
  };
  const sale={presale:watch.pool};
  for(const args of [sale,{...sale,policy:"fees"}]){
    const result=(await call(name,args)).out.result;
    assert.deepEqual(calls.at(-1),args);
    assert.deepEqual(JSON.parse(result.content[0].text),result.structuredContent);
    assert.equal(result.structuredContent.policy,args.policy||"no-sign");
    assert.equal(result.structuredContent.extra,undefined);
  }
  for(const args of [{},{...sale,policy:"any"},{...sale,policy:null},{presale:"11111111111111111111111111111111"},
     {...sale,rpc:"invalid"},{...sale,program:second},{...sale,statement:"unrelated"},{...sale,cluster:"devnet"}])
    assert.equal((await call(name,args)).out.error.code,-32602);
  assert.equal(calls.length,2);
  for(patch of [{presale:second},{cluster:"devnet"},{policy:"fees"},{read_only:false},{build_hash:"invalid"},
      {statement:"unrelated"},{submit_url:site+"/directory/submit?lp="+watch.pool},{guide_url:"invalid"}])
    assert.equal((await call(name,sale)).out.result.isError,true);
});

test("the unified review checks an unpinned pool PDA controller against its own frozen deployment",async t=>{
  const state=installMonitorFixtures(t), up=global.fetch;
  const lp={program:base,destination:quote,seed:"pool",bump:254,frozen:true,launch_pinned:false};
  const report={cluster:chain,presale:watch.pool,read_only:true,status:"stop",policy_status:"unmet",
    snapshot:{observed_at:new Date().toISOString(),commitment:"finalized",slot:1510},findings:[],
    release:{program:second,settlement_dependency:null},pool:{lp_program:lp,announced_lock_or_burn:false},
    directory_targets:[{role:"launch",address:second,code_sha256:statement},{role:"lp_program",address:base,code_sha256:statement}]};
  global.fetch=async(url,init)=>{
    if(!url.includes("launch.leanclient.app"))return up(url,init);
    assert.equal(JSON.parse(init.body).params.arguments.require_proven_lp_custody,true);
    return Response.json({jsonrpc:"2.0",id:1,result:{content:[{type:"text",text:JSON.stringify(report)}]}});
  };
  const check=()=>post("review_fair_launch",{presale:watch.pool,require_proven_lp_custody:true});
  const r=await check();
  assert.equal(r.policy_status,"unmet");
  const c=r.directory_checks.find(x=>x.role==="lp_program");
  assert.equal(c.status,"met");
  assert.equal(c.policy.require_frozen,true);
  assert.equal(c.policy.code_sha256,statement);
  for(const patch of [{program:quote},{frozen:false},{launch_pinned:true},{seed:"other"},{bump:256}]){
    report.pool.lp_program={...lp,...patch};
    assert.equal((await check()).policy_status,"unknown");
  }
  report.pool.lp_program=lp;
  report.directory_targets.pop();
  assert.equal((await check()).policy_status,"unknown");
  assert(state.calls.length>0);
});

test("activity binds a public read to a recent snapshot of the requested mainnet sale",async t=>{
  const presale=currentFarm,previous=global.fetch;
  t.after(()=>global.fetch=previous);
  const data={read_only:true,cluster:"mainnet-beta",version:1,presale,mint:communityProgram,launcher:priorFarm,program:legacyFarm,
    slot:150,sale_sha256:"1".repeat(64),observed_at:new Date().toISOString(),history:{status:"partial"},links:{groups:[]},holders:{status:"unknown"}};
  let reads=0,delta={};
  global.fetch=async(url,opt)=>{
    reads++;
    assert.equal(url,"https://launch.leanclient.app/mcp");
    assert.equal(JSON.parse(opt.body).params.name,"investigate_launch_activity");
    return Response.json({jsonrpc:"2.0",id:1,result:{content:[{type:"text",text:JSON.stringify({...data,...delta})}]}});
  };
  const run=(args={presale})=>call("investigate_launch_activity",args).then(r=>r.out);
  assert.equal((await run({presale,rpc:"not allowed"})).error.code,-32602);
  assert.equal((await run({presale:"FAKE"})).error.code,-32602);
  assert.equal(reads,0);
  assert.equal((await run()).result.structuredContent.history.status,"partial");
  for(delta of [{presale:priorFarm},{read_only:false},{cluster:"devnet"},{slot:null},{observed_at:new Date(0).toISOString()},{history:{status:"verified"}}])
    assert.equal((await run()).result.isError,true);
});
