// Run with node --test tests/routingDocs.mjs. No RPC or package install.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../web/docs.html", import.meta.url), "utf8");
const matches = (s, pattern) => [...s.matchAll(pattern)].map(m => m[1]);
const article = id => html.split('<article id="' + id + '"')[1].split("</article>")[0];
const routing = article("amm-routing");
const jupiter = article("jupiter-amm");
const block = (s, kind) => s.split('<pre data-kind="' + kind + '"><code>')[1].split("</code>")[0];

test("chapter order, link targets and section IDs agree with the docs sidebar", () => {
  const nav = html.match(/<nav id="doc-nav"[^>]*>([\s\S]*?)<\/nav>/)[1];
  assert.deepEqual(matches(nav, /href="#([^"]+)"/g), matches(html, /<article id="([^"]+)"/g));
  const ids = matches(html, /\bid="([^"]+)"/g);
  assert.equal(new Set(ids).size, ids.length);
  for (const target of matches(routing + jupiter, /href="#([^"]+)"/g)) assert.ok(ids.includes(target), target);
});

test("discovery filter encodes the v2 account header", () => {
  const {filters, withContext} = JSON.parse(block(routing, "JSON"));
  assert.equal(withContext, true);
  assert.equal(filters[0].dataSize, 1024);
  const {offset, bytes} = filters[1].memcmp;
  assert.equal(offset, 0);
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const n = [...bytes].reduce((n, c) => n * 58n + BigInt(alphabet.indexOf(c)), 0n);
  assert.equal(n, Buffer.from("LEANAMM2").readBigUInt64BE());
});

test("swap bytes encode the published debit and net minimum", () => {
  const raw = Buffer.from(block(routing, "Hex"), "hex");
  assert.equal(raw.length, 20);
  assert.deepEqual([raw[0], raw[1], raw[18], raw[19]], [3, 0, 0, 0]);
  const debit = raw.readBigUInt64LE(2), minOut = raw.readBigUInt64LE(10);
  const gross = debit * (5174829672n + 86482952088n) / (943541840472176n + debit);
  const fee = (gross * 500000n + 999999999n) / 1000000000n;
  assert.equal(minOut, gross - fee);
  const cells = matches(routing, /<td data-label="[^"]+">([\d,]+)<\/td>/g);
  assert.deepEqual(cells.slice(0, 3).map(c => BigInt(c.replaceAll(",", ""))), [debit, fee, minOut]);
});

test("replay commands and source links pin the same revision in each guide", () => {
  for (const page of [routing, jupiter]) {
    const rev = block(page, "Terminal").match(/checkout --detach ([a-f0-9]{40})\b/)[1];
    const refs = matches(page, /github\.com\/Lean-Client\/lean-amm\/(?:tree|blob)\/([^/]+)\//g);
    assert.deepEqual([...new Set(refs)], [rev]);
    if (page === jupiter) {
      const [adapter, upstream] = matches(block(page, "TOML"), /rev = "([a-f0-9]{40})"/g);
      assert.equal(adapter, rev);
      assert.deepEqual([...new Set(matches(page, /jup-ag\/jupiter-amm-interface\/tree\/([^/]+)\//g))], [upstream]);
    }
  }
});
