import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const ROOT = path.dirname(import.meta.dirname);
const files = async folder => (await readdir(folder, { recursive: true, withFileTypes: true })).filter(e => e.isFile()).map(e => path.relative(folder, path.join(e.parentPath, e.name))).sort();

for (const site of ["guard", "shop"]) {
  const dist = path.join(ROOT, "dist/local", site);

  test(`${site}: runtime/ is the upstream runtime, byte for byte`, async () => {
    const upstream = path.join(ROOT, "vendor/agentify-website/runtime");
    const names = await files(upstream);
    assert.deepEqual(await files(path.join(dist, "runtime")), names);
    for (const name of names) assert.ok((await readFile(path.join(upstream, name))).equals(await readFile(path.join(dist, "runtime", name))), name);
  });

  test(`${site}: no unfilled token and nothing that looks like a key`, async () => {
    for (const name of await files(dist)) {
      if (name.startsWith("runtime/") || !/\.(html|js|json|hocon|css)$/.test(name)) continue;
      const text = await readFile(path.join(dist, name), "utf8");
      assert.doesNotMatch(text, /__[A-Z]+_(URL|ORIGIN)__/, name);
      assert.doesNotMatch(text, /\bsk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{30,}|gsk_[A-Za-z0-9]{20,}/, name);
    }
  });
}

test("customer text reaches only an agent that can do nothing but read", async () => {
  const network = JSON.parse(await readFile(path.join(ROOT, "dist/local/shop/pocket_kiln_desk.network.json"), "utf8"));
  const readers = network.tools.filter(agent => agent.tools?.includes("website_read_message"));
  assert.deepEqual(readers.map(agent => [agent.name, agent.tools]), [["message_reader", ["website_read_message"]]]);
});

test("every published fee has an https source and the day it was read", async () => {
  const { FEE_SOURCES } = await import("../src/guard/js/fee-sources.js");
  for (const source of FEE_SOURCES) {
    assert.match(source.checked, /^\d{4}-\d\d-\d\d$/);
    assert.ok(source.links.length && source.links.every(link => link.url.startsWith("https://")), source.id);
  }
});

test("every fee source sets every fee, so none is left over from another shop", async () => {
  const { FEE_SOURCES } = await import("../src/guard/js/fee-sources.js");
  const fees = ["marketplace_fee_percent", "marketplace_fee_fixed", "marketplace_fee_per_item", "marketplace_fee_on_tax", "marketplace_fee_refunded", "payment_fee_percent", "payment_fee_fixed", "payment_fee_refunded"];
  for (const source of FEE_SOURCES) for (const fee of fees) assert.notEqual(source.settings[fee], undefined, `${source.id} ${fee}`);
});
