// Run with node --test tests/lpProofDocs.mjs. No hosted calls or wallet.
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const html=readFileSync(new URL("../web/docs.html",import.meta.url),"utf8");
const chapter=html.split('<article id="lp-proofs"')[1].split("</article>")[0];
const snippet=id=>chapter.split('<code id="'+id+'">')[1].split("</code>")[0]
  .replaceAll("&amp;","&").replaceAll("&gt;",">");

test("LP documentation links the form, discoverable tools and complete chapter",()=>{
  const ids=new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]));
  for(const [,target] of html.matchAll(/href="#(lp-[^"]+)"/g))assert.ok(ids.has(target),target);
  assert.match(chapter,/href="\/directory\/submit"/);
  assert.match(chapter,/href="\/agents#lp-proofs"/);
  assert.match(chapter,/https:\/\/leanclient\.app\/mcp/);
  assert.deepEqual([...chapter.matchAll(/name="lp-policy" value="([^"]+)"/g)].map(m=>m[1]),["no-sign","fees"]);
  assert.deepEqual(JSON.parse(snippet("lp-request")),{name:"prepare_lp_proof",arguments:{presale:"[sale address]",policy:"no-sign"}});
  assert.deepEqual(JSON.parse(snippet("lp-review")),{name:"review_fair_launch",arguments:{presale:"[sale address]",require_proven_lp_custody:true}});
  assert.ok(chapter.includes("require_locked_lp"));
});

test("local proof recipe pins the kit and builds the exact statement before the solution",()=>{
  const kit=snippet("lp-kit");
  assert.match(kit,/checkout --detach 490190a5da8e195a93a172203863c15a6e5abf7f/);
  assert.match(kit,/ELAN_TOOLCHAIN=leanprover\/lean4:v4\.36\.0/);
  assert.match(kit,/lake build Kit Spec/);
  const steps=snippet("lp-build").split("\n");
  assert.ok(steps.includes('node "$KIT/scripts/spec-gen.mjs" program.so prog > Bounty/Built.lean'));
  assert.deepEqual(steps.slice(-2),["lean -j 2 -o Bounty/Built.olean Bounty/Built.lean","lean -j 2 -o Bounty.olean Bounty.lean"]);
  assert.equal(snippet("lp-check"),"lean -j 2 -o Solution.olean Solution.lean");
});
