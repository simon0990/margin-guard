// The check other sites call through the bridge. A caller may send its prices, costs and
// fees as ordinary arguments, or keep them from every AI model by sending a cost sheet as
// private context (sly_data). With a cost sheet, the answer has no cost or margin in it, and
// the full working goes back to the caller as a private receipt.
import { checkOffer, marginWaterfall } from "./margin-engine.js";
import { SETTING_KEYS } from "./offer-schema.js";

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

/** Read an offer against the caller's private cost sheet. The sheet's prices always win. */
function applySheet(args, sheet) {
  const products = isObject(sheet.products) ? sheet.products : {};
  const settings = isObject(sheet.settings) ? sheet.settings : {};
  const items = [];
  for (const item of args.items) {
    // A model sometimes writes the product code in `name`.
    const sku = isObject(item) && [item.sku, item.name].find(code => code && Object.hasOwn(products, code) && isObject(products[code]));
    if (!sku) {
      return { refusal: { ok: false, field: "items", reason: `The private cost sheet has no product "${item?.sku || item?.name || "without a code"}". Use the product codes from the request.` } };
    }
    const product = products[sku];
    items.push({ sku, name: product.name, quantity: item.quantity ?? 1, unit_price: product.unit_price, unit_cost: product.unit_cost });
  }
  const input = { items, discount_percent: args.discount_percent, coupon_amount: args.coupon_amount, free_shipping: args.free_shipping };
  for (const key of SETTING_KEYS) if (settings[key] !== undefined) input[key] = settings[key];
  return { input };
}

/** An offer as the customer may see it: the seller's margin is left out. */
function withoutMargin(offer) {
  if (!offer) return null;
  const { margin, margin_percent, ...open } = offer;
  return open;
}

const OPEN_REASONS = {
  ALLOW: "This offer is within the seller's limits.",
  COUNTER: "This offer is outside the seller's limits. The counter is inside them.",
  BLOCK: "No discount, coupon or free shipping is within the seller's limits for this order.",
};

export function checkForCaller(args, slyData = {}) {
  const sheet = slyData?.cost_sheet;
  if (!isObject(sheet)) return checkOffer(args);
  // A caller's code may put the exact ask in the sheet. It then wins over what a model
  // typed, as the sheet's prices do, so a model's slip cannot make the receipt miss the ask.
  if (isObject(sheet.offer) && Array.isArray(sheet.offer.items) && sheet.offer.items.length) args = sheet.offer;
  if (!isObject(args) || !Array.isArray(args.items) || !args.items.length) return { ok: false, field: "items", reason: "Add at least one item.", missing: ["items"] };
  const { input, refusal } = applySheet(args, sheet);
  if (refusal) return refusal;
  const result = checkOffer(input);
  if (!result.ok) return result;
  const best = result.counter && { ...input, ...result.counter.terms, items: input.items.map((item, i) => ({ ...item, quantity: result.counter.terms.items[i].quantity })) };
  return {
    ok: true,
    verdict: result.verdict,
    reason: OPEN_REASONS[result.verdict],
    requested: withoutMargin(result.requested),
    counter: withoutMargin(result.counter),
    alternatives: result.alternatives.map(withoutMargin),
    note: "Costs and margin were kept private and are not in this answer.",
    sly_data: {
      guard_receipt: {
        version: 1,
        request_id: String(sheet.request_id ?? ""),
        checked_at: new Date().toISOString(),
        result,
        waterfall: marginWaterfall(input),
        counter_waterfall: best ? marginWaterfall(best) : null,
      },
    },
  };
}
