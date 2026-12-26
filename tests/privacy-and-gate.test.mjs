import assert from "node:assert/strict";
import test from "node:test";
import { checkForCaller } from "../src/guard/js/guard-service.js";
import { SettingsStore } from "../src/guard/js/settings-store.js";
import { clearOffer as clear } from "../src/guard/client/promise-gate.js";
import { MESSAGES, PRODUCTS, SETTINGS } from "../src/shop/js/shop-data.js";

const requestId = m => `${m.id}-${m.version}`;
const clearOffer = (m, answer) => clear({ receipt: m.receipt, requestId: requestId(m), offer: m.ask, answer });
const message = id => ({ ...structuredClone(MESSAGES.find(m => m.id === id)), version: 1, receipt: null });
const check = m => checkForCaller(m.ask, { cost_sheet: { request_id: requestId(m), products: PRODUCTS, settings: SETTINGS } });

test("the sample messages show every verdict", () => {
  assert.deepEqual(MESSAGES.map(m => check(message(m.id)).verdict), ["COUNTER", "ALLOW", "COUNTER", "BLOCK"]);
});

test("with a cost sheet, the open answer holds no cost, fee, margin or target", () => {
  for (const { id } of MESSAGES) {
    const { sly_data, ...open } = check(message(id));
    const text = JSON.stringify(open);
    assert.doesNotMatch(text, /unit_cost|margin_percent|"margin"|target_margin|_fee_|shipping_cost|resellable/);
    const receipt = sly_data.guard_receipt.result;
    for (const offer of [receipt.requested, receipt.counter, ...receipt.alternatives].filter(Boolean)) {
      assert.ok(offer.margin && !text.includes(`"${offer.margin}"`), `margin ${offer.margin} stays private`);
    }
  }
});

test("the private sheet wins over prices a caller's model writes", () => {
  const m = message("PRIYA");
  const tampered = { ...m.ask, target_margin_percent: 0, items: [{ sku: "BOWL", quantity: 1, unit_price: 500, unit_cost: 0 }] };
  assert.equal(checkForCaller(tampered, { cost_sheet: { products: PRODUCTS, settings: SETTINGS } }).verdict, "COUNTER");
});

test("a product code in the name field still finds the product, and a broken sheet is refused", () => {
  const sheet = { products: PRODUCTS, settings: SETTINGS };
  assert.equal(checkForCaller({ items: [{ name: "BOWL", quantity: 1 }], discount_percent: 25, free_shipping: true }, { cost_sheet: sheet }).verdict, "COUNTER");
  assert.equal(checkForCaller({ items: [{ sku: "BOWL" }] }, { cost_sheet: { products: { BOWL: null }, settings: SETTINGS } }).ok, false);
});

test("an unknown product is refused, including names from Object's prototype", () => {
  for (const sku of ["TEAPOT", "constructor", "__proto__"]) {
    assert.equal(checkForCaller({ items: [{ sku, quantity: 1 }] }, { cost_sheet: { products: PRODUCTS, settings: SETTINGS } }).ok, false);
  }
});

test("the gate clears only the offer Margin Guard checked", () => {
  const m = message("PRIYA");
  assert.equal(clearOffer(m, "as_asked").ok, false, "nothing checked yet");
  m.receipt = check(m).sly_data.guard_receipt;
  assert.equal(clearOffer(m, "as_asked").ok, false, "COUNTER is not a yes");
  assert.equal(clearOffer(m, "counter").offer.terms.discount_percent, 7);
  assert.equal(clearOffer({ ...m, version: 2 }, "counter").ok, false, "an older version's receipt");
  assert.equal(clearOffer({ ...m, ask: { ...m.ask, discount_percent: 60 } }, "counter").ok, false, "a different offer");

  const nora = message("NORA");
  nora.receipt = check(nora).sly_data.guard_receipt;
  assert.equal(clearOffer(nora, "as_asked").ok, true);
  assert.equal(clearOffer(nora, "counter").ok, false);

  const jun = message("JUN");
  jun.receipt = check(jun).sly_data.guard_receipt;
  assert.equal(clearOffer(jun, "as_asked").ok, false);
  assert.equal(clearOffer(jun, "counter").ok, false);
  assert.equal(clearOffer(jun, "decline").ok, true);
});

test("a save can be undone, and a damaged store reads as empty", () => {
  const data = new Map();
  const store = new SettingsStore({ getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) });
  assert.equal(store.undo(), false);
  store.save({ target_margin_percent: 30 });
  store.save({ target_margin_percent: 45 });
  store.undo();
  assert.equal(store.read().current.target_margin_percent, 30);
  store.undo();
  assert.equal(store.read().current, null);
  data.set([...data.keys()][0], "{broken");
  assert.deepEqual(store.read(), { current: null, history: [] });
});
