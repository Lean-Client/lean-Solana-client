// Offline route contracts. A main domain page must not redirect to a legacy
// host. A Directory API mapping must not take over RPC, MCP or validator calls.
const assert = require("node:assert/strict");
const test = require("node:test");
const {rewrites,redirects} = require("../web/vercel.json");
const byPath = new Map(rewrites.map(r=>[r.source,r.destination]));
const proof = "https://proofs.leanclient.app";
const amm = "https://amm.leanclient.app";
test("presale and proof deep links use the new site entries",()=>{
  assert.equal(byPath.size,rewrites.length);
  for(const path of ["/presales","/presales/:rest*"])
    assert.equal(byPath.get(path),proof+"/client-presales.html");
  for(const path of ["/proofs","/p/:address","/p/:address/:network","/proofs/:id","/bounties","/bounties/:address",
    "/directory/submit","/checker","/amm-v2","/invariants","/treasury"])
    assert.equal(byPath.get(path),proof+"/client-proofs.html");
  for(const path of ["/","/discover","/stake","/portfolio","/launch","/pairs"])
    assert.equal(byPath.get(path),amm+"/front.html");
  for (const asset of ["app.js","theme.js","ui.css","config.js","logo.svg","sky.svg","layers.svg","rocket.svg"])
    assert.equal(byPath.get("/proof-assets/"+asset),proof+"/"+asset);
  assert.equal(byPath.get("/agents"),amm+"/client-agents.html");
  assert.equal(byPath.get("/farms"),amm+"/farms.html");
  assert.equal(byPath.get("/docs/amm"),amm+"/client-docs.html");
  for(const section of ["proofs","presales"])
    assert.equal(byPath.get("/agents/"+section),proof+"/client-agents-"+section+".html");
  assert(!redirects.some(r=>r.source==="/agents"));
});
test("only named public Directory resources share its index",()=>{
  const base=new URL(byPath.get("/api/config")).origin;
  const mapped=rewrites.filter(r=>r.destination.startsWith(base+"/"));
  assert.equal(mapped.length,16);
  for(const {source,destination} of mapped) {
    assert.match(source,/^\/api\/(?:config|programs|bounties|statements|proofs|verdicts|invariants|rounds)(?:\/:[a-z]+(?:\/(?:mints|package|archive))?)?$/);
    assert.equal(destination,base+source);
  }
  assert.equal(byPath.get("/mcp"),"/api/mcp");
  assert.equal(byPath.get("/api/assess"),proof+"/api/assess");
  assert.equal(byPath.get("/api/proof-activity"),proof+"/api/proof-activity");
  assert.equal(byPath.get("/api/launch-activity"),"https://launch.leanclient.app/api/launch-activity");
  assert.equal(byPath.get("/presales.json"),"https://launch.leanclient.app/presales.json");
});

test("each external swap quote uses its own AMM handler",()=>{
  for (const path of ["/api/jupiter","/api/titan"]) {
    assert.equal(byPath.get(path),amm+path);
  }
});
