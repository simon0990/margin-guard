// Review B: cases found by an outside reviewer. Each failed on commit 91bb80a.
import assert from "node:assert/strict";
import test from "node:test";
import { checkOffer, marginWaterfall } from "../src/guard/js/margin-engine.js";
import { checkForCaller } from "../src/guard/js/guard-service.js";
import { clearOffer } from "../src/guard/client/promise-gate.js";
import { PRODUCTS, SETTINGS } from "../src/shop/js/shop-data.js";

const sheet = { request_id: "PRIYA-2", products: PRODUCTS, settings: SETTINGS };
const ask = { items: [{ sku: "BOWL", quantity: 1 }], discount_percent: 25, coupon_amount: 0, free_shipping: true };
const receipt = () => checkForCaller(ask, { cost_sheet: sheet }).sly_data.guard_receipt;

// 946,616,947.61 x 932 at 11.19% off, fees 1.21% and 2.86%, cost 577,436,338.04 each.
// Worked in exact whole cents (BigInt) the margin is 213,463,480,613.45. The engine's
// numbers stop being exact above about 9e15, and it answered 213,463,480,613.44.
test("an order too large for exact cents is refused, not answered a cent off", () => {
  const input = {
    items: [{ unit_price: 946616947.61, unit_cost: 577436338.04, quantity: 932 }], discount_percent: 11.19,
    shipping_charged: 0, shipping_cost: 0, marketplace_fee_percent: 1.21, marketplace_fee_fixed: 0,
    payment_fee_percent: 2.86, payment_fee_fixed: 0, return_rate_percent: 0, target_margin_percent: 12.92,
  };
  const flow = marginWaterfall(input);
  if (flow.ok) assert.equal(flow.margin.amount, 213463480613.45);
  else assert.match(flow.reason, /too large/);
  const check = checkOffer(input);
  assert.ok(check.ok === false || check.requested.margin === "$213,463,480,613.45", JSON.stringify(check.requested ?? check));
});

test("a large but ordinary order is still checked", () => {
  const result = checkOffer({ ...SETTINGS, items: [{ unit_price: 34, unit_cost: 11, quantity: 1000 }], discount_percent: 10 });
  assert.equal(result.ok, true);
  const won = checkOffer({ currency: "KRW", items: [{ unit_price: 34000, unit_cost: 11000, quantity: 1000 }], shipping_charged: 3000, shipping_cost: 3000, marketplace_fee_percent: 6.5, marketplace_fee_fixed: 0, payment_fee_percent: 3, payment_fee_fixed: 0, return_rate_percent: 0, target_margin_percent: 30 });
  assert.equal(won.ok, true);
});

test("the gate answers 'not cleared' for a broken receipt or offer instead of throwing", () => {
  const good = receipt();
  const cases = [
    { receipt: good, requestId: "PRIYA-2", offer: null, answer: "counter" },
    { receipt: good, requestId: "PRIYA-2", offer: { discount_percent: 25, free_shipping: true }, answer: "counter" },
    { receipt: good, requestId: "PRIYA-2", offer: { ...ask, items: [null] }, answer: "counter" },
    { receipt: { request_id: "PRIYA-2" }, requestId: "PRIYA-2", offer: ask, answer: "counter" },
    { receipt: { request_id: "PRIYA-2", result: { ok: false, reason: "refused" } }, requestId: "PRIYA-2", offer: ask, answer: "as_asked" },
    { receipt: { ...good, result: { ...good.result, counter: null } }, requestId: "PRIYA-2", offer: ask, answer: "counter" },
  ];
  for (const [i, input] of cases.entries()) {
    let result;
    assert.doesNotThrow(() => { result = clearOffer(input); }, `case ${i}`);
    assert.equal(result.ok, false, `case ${i}`);
    assert.match(result.reason, /^Not cleared/, `case ${i}`);
  }
  assert.doesNotThrow(() => clearOffer());
  assert.equal(clearOffer().ok, false);
});

test("the gate matches a request id given as a number", () => {
  const numbered = checkForCaller(ask, { cost_sheet: { ...sheet, request_id: 42 } }).sly_data.guard_receipt;
  assert.equal(clearOffer({ receipt: numbered, requestId: 42, offer: ask, answer: "counter" }).ok, true);
  assert.equal(clearOffer({ receipt: numbered, requestId: 43, offer: ask, answer: "counter" }).ok, false);
});

test("the check refuses arguments that are not an offer instead of throwing", () => {
  for (const args of [{}, { items: "BOWL" }, { items: [null] }, { items: ["BOWL"] }, null]) {
    let result;
    assert.doesNotThrow(() => { result = checkForCaller(args, { cost_sheet: sheet }); }, JSON.stringify(args));
    assert.equal(result.ok, false, JSON.stringify(args));
    assert.equal(typeof result.reason, "string");
  }
  for (const input of [null, undefined, "BOWL", 5]) {
    let result;
    assert.doesNotThrow(() => { result = checkOffer(input); }, String(input));
    assert.equal(result.ok, false);
    assert.doesNotThrow(() => marginWaterfall(input));
  }
  assert.doesNotThrow(() => checkForCaller({ items: [{ sku: "BOWL" }] }, null));
});

// Proposal (not a bug fix): the ask in the private sheet wins over a model's arguments.
test("an ask in the private sheet wins over what a model typed", () => {
  const slipped = { items: [{ name: "Ramen bowl", quantity: 1 }], discount_percent: 0.25 };
  const result = checkForCaller(slipped, { cost_sheet: { ...sheet, offer: ask } });
  assert.equal(result.verdict, "COUNTER");
  assert.equal(clearOffer({ receipt: result.sly_data.guard_receipt, requestId: "PRIYA-2", offer: ask, answer: "counter" }).ok, true);
  // Without it, the same slip is refused, as before.
  assert.equal(checkForCaller(slipped, { cost_sheet: sheet }).ok, false);
});
