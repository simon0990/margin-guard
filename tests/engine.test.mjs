import assert from "node:assert/strict";
import test from "node:test";
import { checkOffer, marginWaterfall, REQUIRED_SETTINGS } from "../src/guard/js/margin-engine.js";

const FEES = {
  shipping_charged: 7, shipping_cost: 6.4, extra_item_shipping_cost: 1.5,
  marketplace_fee_percent: 6.5, marketplace_fee_fixed: 0, marketplace_fee_per_item: 0.2, payment_fee_percent: 3, payment_fee_fixed: 0.25,
  payment_fee_refunded: true, return_rate_percent: 4, return_shipping_cost: 6.4, resellable_percent: 50, target_margin_percent: 30,
};
const bowl = (extra = {}) => ({ items: [{ name: "Bowl", quantity: 1, unit_price: 34, unit_cost: 11 }], ...FEES, ...extra });
const dollars = text => Number(text.replace(/[$,]/g, ""));

// Worked by hand. 34.00 - 8.50 = 25.50. Marketplace 1.6575 -> 1.66 + 0.20. Payment 0.765 -> 0.77 + 0.25.
// Return loss 25.50 + 6.40 - 5.50 - 1.02 = 25.38, at 4% -> 1.02. 25.50 - 1.86 - 1.02 - 11 - 6.40 - 1.02 = 4.20.
test("a worked order matches the hand calculation, line by line", () => {
  const result = marginWaterfall(bowl({ discount_percent: 25, free_shipping: true }));
  const amounts = Object.fromEntries(result.steps.map(s => [s.id, s.amount]));
  assert.deepEqual(amounts, { list_price: 34, discount: -8.5, coupon: 0, shipping_charged: 0, marketplace_fee: -1.86, payment_fee: -1.02, product_cost: -11, shipping_cost: -6.4, expected_returns: -1.02 });
  assert.equal(result.margin.amount, 4.2);
  assert.equal(result.margin.percent, 16.4);
});

test("the three verdicts", () => {
  assert.equal(checkOffer(bowl()).verdict, "ALLOW");
  const counter = checkOffer(bowl({ discount_percent: 25, free_shipping: true }));
  assert.equal(counter.verdict, "COUNTER");
  assert.equal(counter.counter.terms.discount_percent, 7);
  assert.equal(counter.counter.terms.free_shipping, true);
  assert.equal(checkOffer({ ...bowl({ discount_percent: 30 }), items: [{ quantity: 1, unit_price: 14, unit_cost: 7 }] }).verdict, "BLOCK");
});

test("a missing cost is named and never guessed", () => {
  for (const key of Object.keys(REQUIRED_SETTINGS)) {
    const input = bowl();
    delete input[key];
    const result = checkOffer(input);
    assert.equal(result.ok, false);
    assert.deepEqual(result.missing, [key]);
    assert.equal(result.verdict, undefined);
  }
  assert.deepEqual(checkOffer({ ...FEES, items: [{ unit_price: 10 }] }).missing, ["items[0].unit_cost"]);
});

test("bad numbers are refused", () => {
  for (const bad of [{ discount_percent: -1 }, { discount_percent: 101 }, { coupon_amount: "5" }, { shipping_cost: NaN }, { shipping_cost: Infinity }, { free_shipping: "yes" }, { currency: "XXX" }]) {
    assert.equal(checkOffer(bowl(bad)).ok, false, JSON.stringify(bad));
  }
  assert.equal(checkOffer(bowl({ discount_percent: 100, free_shipping: true })).verdict !== "ALLOW", true);
});

test("a target just missed is not rounded up to met", () => {
  // Keeps 29.99% of 100.00 with only a product cost.
  const flat = Object.fromEntries(Object.keys(FEES).map(key => [key, typeof FEES[key] === "boolean" ? false : 0]));
  const result = checkOffer({ ...flat, target_margin_percent: 30, items: [{ unit_price: 100, unit_cost: 70.01 }] });
  assert.equal(result.verdict, "BLOCK");
  assert.equal(result.requested.margin_percent, 29.9);
});

test("in 3000 random orders, every offer handed out meets the target and never exceeds the ask", () => {
  let seed = 7;
  const random = (max, step = 0.01) => { seed = (seed * 48271) % 2147483647; return Math.round((seed / 2147483647) * max / step) * step; };
  const round = value => Math.round(value * 100) / 100;
  const seen = { ALLOW: 0, COUNTER: 0, BLOCK: 0 };
  for (let i = 0; i < 3000; i += 1) {
    const price = round(5 + random(120));
    const input = {
      items: Array.from({ length: 1 + random(2, 1) }, () => ({ quantity: 1 + random(3, 1), unit_price: price, unit_cost: round(price * random(0.7)) })),
      sales_tax_percent: random(1, 1) ? random(12, 1) : 0, marketplace_fee_on_tax: random(1, 1) === 1, marketplace_fee_refunded: random(1, 1) === 1, payment_fee_refunded: random(1, 1) === 1,
      discount_percent: random(60, 1), coupon_amount: random(1, 1) ? round(random(10)) : 0, free_shipping: random(1, 1) === 1,
      shipping_charged: round(random(9)), shipping_cost: round(random(9)), extra_item_shipping_cost: round(random(3)),
      marketplace_fee_percent: round(random(15)), marketplace_fee_fixed: round(random(1)), marketplace_fee_per_item: round(random(0.5)), payment_fee_percent: round(random(4)), payment_fee_fixed: round(random(0.5)),
      return_rate_percent: random(20, 1), return_shipping_cost: round(random(9)), resellable_percent: random(100, 1), target_margin_percent: random(50, 1),
    };
    const result = checkOffer(input);
    assert.equal(result.ok, true);
    seen[result.verdict] += 1;
    const flow = marginWaterfall(input);
    assert.equal(flow.meets_target, result.verdict === "ALLOW");
    assert.ok(Math.abs(flow.steps.reduce((sum, step) => sum + step.amount, 0) - flow.margin.amount) < 0.001, "steps add up");
    for (const offer of [result.counter, ...result.alternatives].filter(Boolean)) {
      const again = marginWaterfall({ ...input, ...offer.terms, items: input.items.map((item, k) => ({ ...item, quantity: offer.terms.items[k].quantity })) });
      assert.ok(again.meets_target, "a suggested offer meets the target when checked again");
      assert.equal(again.margin.display, offer.margin);
      assert.ok(offer.terms.discount_percent <= input.discount_percent);
      assert.ok(offer.terms.coupon_amount <= input.coupon_amount);
      assert.ok(!offer.terms.free_shipping || input.free_shipping);
      assert.ok(dollars(offer.customer_saves) > 0);
    }
  }
  assert.ok(Math.min(...Object.values(seen)) > 100, JSON.stringify(seen));
});

test("no smaller ask beats the counter by more than one step, against a full search", () => {
  let seed = 11;
  const random = max => { seed = (seed * 48271) % 2147483647; return seed % (max + 1); };
  let compared = 0;
  for (let i = 0; i < 400; i += 1) {
    const unit_price = 15 + random(60);
    const input = { ...FEES, target_margin_percent: 20 + random(25), items: [{ quantity: 1 + random(1), unit_price, unit_cost: Math.round(unit_price * (15 + random(35))) / 100 }], discount_percent: random(20), coupon_amount: random(12), free_shipping: random(1) === 1 };
    const result = checkOffer(input);
    if (result.verdict === "ALLOW") continue;
    const sameSize = [result.counter, ...result.alternatives].filter(o => o && o.terms.items[0].quantity === input.items[0].quantity);
    const offered = Math.max(0, ...sameSize.map(o => dollars(o.customer_saves)));
    let best = 0;
    for (const free_shipping of input.free_shipping ? [true, false] : [false]) {
      for (let discount_percent = 0; discount_percent <= input.discount_percent; discount_percent += 1) {
        for (let coupon_amount = 0; coupon_amount <= input.coupon_amount; coupon_amount += 1) {
          const tried = checkOffer({ ...input, free_shipping, discount_percent, coupon_amount });
          if (tried.verdict === "ALLOW") best = Math.max(best, dollars(tried.requested.customer_saves));
        }
      }
    }
    const step = Math.max(0.5, input.items[0].quantity * unit_price * 0.005);
    assert.ok(best <= offered + step + 0.01, `${JSON.stringify(input)} offered ${offered}, found ${best}`);
    compared += 1;
  }
  assert.ok(compared > 100, String(compared));
});

test("a coupon is trimmed rather than dropped", () => {
  assert.equal(checkOffer(bowl({ coupon_amount: 9.5 })).counter.terms.coupon_amount, 9);
});

test("a coupon alone is tried when no discount fits beside it", () => {
  const result = checkOffer({ ...FEES, items: [{ quantity: 1, unit_price: 200, unit_cost: 111.79 }], discount_percent: 20, coupon_amount: 3 });
  assert.equal(result.verdict, "COUNTER");
  assert.equal(result.counter.terms.discount_percent, 0);
  assert.equal(result.counter.terms.coupon_amount, 0.5);
});

test("the summary names the coupon that applies, and says when tax is left out", () => {
  const summary = checkOffer(bowl({ discount_percent: 0, coupon_amount: 500, free_shipping: false, sales_tax_percent: 10 })).requested.summary;
  assert.match(summary, /a \$34\.00 coupon/);
  assert.match(summary, /before sales tax$/);
});

test("a currency without decimals refuses a fraction instead of rounding it", () => {
  assert.equal(checkOffer(bowl({ currency: "KRW" })).ok, false);
});

test("a fee per item is charged for every unit", () => {
  const fee = quantity => marginWaterfall({ ...bowl(), items: [{ unit_price: 0.01, unit_cost: 0, quantity }], shipping_charged: 0, marketplace_fee_percent: 0 }).steps.find(s => s.id === "marketplace_fee").amount;
  assert.equal(fee(1), -0.2);
  assert.equal(fee(3), -0.6);
});

test("reasons use plain words, not field names", () => {
  for (const bad of [{ discount_percent: 101 }, { shipping_cost: undefined }, { currency: "KRW" }]) assert.doesNotMatch(checkOffer(bowl(bad)).reason, /_/);
});
