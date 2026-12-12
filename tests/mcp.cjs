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
