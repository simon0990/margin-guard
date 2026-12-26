// The margin arithmetic behind Margin Guard. No model, no network, no page: plain data in,
// plain data out. The page, the assistant and other sites' agents all call this one file.
//
// Money is held as whole minor units (cents) and rates as hundredths of a percent, so the
// same offer always gives the same answer.

/** Currencies and how many decimals each one uses. */
export const CURRENCIES = { USD: 2, EUR: 2, GBP: 2, CAD: 2, AUD: 2, KRW: 0, JPY: 0 };

/** The cost settings a check needs. None has a default: a missing one is reported, never guessed. */
export const REQUIRED_SETTINGS = {
  shipping_charged: "shipping you charge the customer",
  shipping_cost: "what shipping one order costs you",
  marketplace_fee_percent: "marketplace fee (%)",
  marketplace_fee_fixed: "marketplace fee per order",
  payment_fee_percent: "payment fee (%)",
  payment_fee_fixed: "payment fee per order",
  return_rate_percent: "share of orders returned (%)",
  target_margin_percent: "target margin (%)",
};

/** Needed only when some orders come back. */
const RETURN_SETTINGS = {
  return_shipping_cost: "what one return's shipping costs you",
  resellable_percent: "share of returned goods you can sell again (%)",
};

const OPTIONAL_MONEY = ["coupon_amount", "extra_item_shipping_cost", "marketplace_fee_per_item"];
const LABELS = {
  ...REQUIRED_SETTINGS, ...RETURN_SETTINGS,
  unit_price: "price", unit_cost: "your cost", quantity: "quantity", discount_percent: "discount", coupon_amount: "coupon",
  extra_item_shipping_cost: "shipping per extra item", marketplace_fee_per_item: "marketplace fee per item", sales_tax_percent: "sales tax",
};
/** A field's name in plain words, for the reasons people read. */
function label(field) {
  const [, item, key] = /^(?:items\[(\d+)\]\.)?(\w+)$/.exec(field);
  const words = LABELS[key] ?? key.replaceAll("_", " ");
  return item ? `${words} of product ${Number(item) + 1}` : words;
}
const sentence = text => `${text[0].toUpperCase()}${text.slice(1)}`;
const OPTIONAL_PERCENT = ["discount_percent", "sales_tax_percent"];
const FLAGS = ["free_shipping", "marketplace_fee_on_tax", "marketplace_fee_refunded", "payment_fee_refunded"];
const MAX_MONEY = 1000000000;
const MAX_UNITS = 1000;
// The most one order may add up to, in minor units. Above it, an amount times a rate no
// longer fits a whole number exactly, and an answer could be a cent off.
const MAX_ORDER = 10000000000;
const DISCOUNT_STEP = 50; // half a percent, in hundredths
/** Counteroffers this close in value to the customer (0.5% of list) count as equal. */
const NEAR_EQUAL = 0.005;
const MAX_TRIMS = 3;

class Refusal extends Error {
  constructor(field, reason, missing) {
    super(reason);
    this.result = { ok: false, field, reason, ...(missing ? { missing } : {}) };
  }
}

function number(value, field, max) {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Refusal(field, `${sentence(label(field))} must be a number.`);
  if (value < 0) throw new Refusal(field, `${sentence(label(field))} cannot be negative.`);
  if (value > max) throw new Refusal(field, `${sentence(label(field))} cannot be more than ${max}.`);
  return value;
}

/** Turn an input object into whole-number units, or refuse with the field at fault. */
function normalize(input) {
  if (input === null || typeof input !== "object") throw new Refusal("items", "Add at least one item.", ["items"]);
  const currency = input.currency ?? "USD";
  if (!Object.hasOwn(CURRENCIES, currency)) throw new Refusal("currency", `currency must be one of ${Object.keys(CURRENCIES).join(", ")}.`);
  const scale = 10 ** CURRENCIES[currency];
  const money = (value, field) => {
    number(value, field, MAX_MONEY);
    if (scale === 1 && !Number.isInteger(value)) throw new Refusal(field, `${currency} has no decimals, so ${label(field)} must be a whole number.`);
    return Math.round(value * scale);
  };
  const percent = (value, field) => Math.round(number(value, field, 100) * 100);
  const absent = value => value === undefined || value === null || value === "";

  if (!Array.isArray(input.items) || !input.items.length) throw new Refusal("items", "Add at least one item.", ["items"]);
  if (input.items.length > 20) throw new Refusal("items", "Check at most 20 different items at once.");
  const missing = [];
  input.items.forEach((item, i) => {
    for (const key of ["unit_price", "unit_cost"]) if (absent(item?.[key])) missing.push(`items[${i}].${key}`);
  });
  for (const key of Object.keys(REQUIRED_SETTINGS)) if (absent(input[key])) missing.push(key);
  if (Number(input.return_rate_percent) > 0) {
    for (const key of Object.keys(RETURN_SETTINGS)) if (absent(input[key])) missing.push(key);
  }
  if (missing.length) {
    throw new Refusal(missing[0], `Cannot check this offer yet. Missing: ${missing.map(label).join(", ")}. Margin Guard never guesses a price, cost or fee.`, missing);
  }

  const offer = { currency, scale };
  offer.items = input.items.map((item, i) => {
    const quantity = item.quantity ?? 1;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_UNITS) {
      throw new Refusal(`items[${i}].quantity`, `Quantity must be a whole number from 1 to ${MAX_UNITS}.`);
    }
    return {
      ...(item.sku ? { sku: String(item.sku) } : {}),
      name: String(item.name || item.sku || `Item ${i + 1}`).slice(0, 80),
      quantity,
      price: money(item.unit_price, `items[${i}].unit_price`),
      cost: money(item.unit_cost, `items[${i}].unit_cost`),
    };
  });
  if (!offer.items.some(item => item.price > 0)) throw new Refusal("items[0].unit_price", "The price must be more than zero.");
  for (const key of ["shipping_charged", "shipping_cost", "marketplace_fee_fixed", "payment_fee_fixed"]) offer[key] = money(input[key], key);
  for (const key of ["marketplace_fee_percent", "payment_fee_percent", "return_rate_percent", "target_margin_percent"]) offer[key] = percent(input[key], key);
  for (const key of OPTIONAL_MONEY) offer[key] = absent(input[key]) ? 0 : money(input[key], key);
  for (const key of OPTIONAL_PERCENT) offer[key] = absent(input[key]) ? 0 : percent(input[key], key);
  for (const key of FLAGS) {
    if (!absent(input[key]) && typeof input[key] !== "boolean") throw new Refusal(key, `${sentence(label(key))} must be true or false.`);
    offer[key] = input[key] === true;
  }
  offer.return_shipping_cost = absent(input.return_shipping_cost) ? 0 : money(input.return_shipping_cost, "return_shipping_cost");
  offer.resellable_percent = absent(input.resellable_percent) ? 0 : percent(input.resellable_percent, "resellable_percent");
  const size = offer.items.reduce((sum, item) => sum + (item.price + item.cost + offer.marketplace_fee_per_item + offer.extra_item_shipping_cost) * item.quantity, 0)
    + offer.shipping_charged + offer.shipping_cost + offer.marketplace_fee_fixed + offer.payment_fee_fixed + offer.return_shipping_cost;
  if (size > MAX_ORDER) throw new Refusal("items", `This order is too large to check to the cent. Keep its prices, costs and fees under ${MAX_ORDER / scale} in total.`);
  return offer;
}

const share = (amount, rate) => Math.round(amount * rate / 10000);
const units = offer => offer.items.reduce((sum, item) => sum + item.quantity, 0);

/** Work out one order: what comes in, what each cost takes, what is left. */
function price(offer) {
  const list = offer.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const discount = share(list, offer.discount_percent);
  const coupon = Math.min(offer.coupon_amount, list - discount);
  const goods = list - discount - coupon;
  const shippingIn = offer.free_shipping ? 0 : offer.shipping_charged;
  const revenue = goods + shippingIn;
  const tax = share(revenue, offer.sales_tax_percent);
  const marketplaceFee = share(revenue + (offer.marketplace_fee_on_tax ? tax : 0), offer.marketplace_fee_percent) + offer.marketplace_fee_fixed + offer.marketplace_fee_per_item * units(offer);
  const paymentFee = share(revenue + tax, offer.payment_fee_percent) + offer.payment_fee_fixed;
  const productCost = offer.items.reduce((sum, item) => sum + item.cost * item.quantity, 0);
  const shippingCost = offer.shipping_cost + offer.extra_item_shipping_cost * (units(offer) - 1);
  // A return refunds the whole order. Some of the goods can be sold again, and some fees come back.
  const lossPerReturn = revenue + offer.return_shipping_cost
    - share(productCost, offer.resellable_percent)
    - (offer.marketplace_fee_refunded ? marketplaceFee : 0)
    - (offer.payment_fee_refunded ? paymentFee : 0);
  const expectedReturns = Math.max(0, share(lossPerReturn, offer.return_rate_percent));
  const margin = revenue - marketplaceFee - paymentFee - productCost - shippingCost - expectedReturns;
  return {
    list, discount, coupon, shippingIn, revenue, marketplaceFee, paymentFee, productCost, shippingCost, expectedReturns, margin,
    saving: discount + coupon + (offer.shipping_charged - shippingIn),
    // Compared as whole numbers, so rounding a displayed percentage never changes a verdict.
    meetsTarget: revenue > 0 && margin * 10000 >= offer.target_margin_percent * revenue,
  };
}

/** Rounded down to one decimal, so a margin just under the target never reads as on target. */
const marginPercent = p => p.revenue > 0 ? Math.floor(p.margin * 1000 / p.revenue) / 10 : null;

function format(offer, amount) {
  const digits = CURRENCIES[offer.currency];
  return new Intl.NumberFormat("en-US", { style: "currency", currency: offer.currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount / offer.scale);
}

function describe(offer, p) {
  const count = units(offer);
  const terms = [];
  if (offer.discount_percent) terms.push(`${offer.discount_percent / 100}% off`);
  if (p.coupon) terms.push(`a ${format(offer, p.coupon)} coupon`);
  if (offer.free_shipping) terms.push("free shipping");
  const what = terms.length ? terms.join(", ").replace(/, ([^,]*)$/, " and $1") : "list price";
  return `${what} on ${count} ${count === 1 ? "item" : "items"}: the customer pays ${format(offer, p.revenue)}${offer.sales_tax_percent ? " before sales tax" : ""}`;
}

function report(offer, p) {
  return {
    summary: describe(offer, p),
    terms: {
      items: offer.items.map(({ sku, name, quantity }) => ({ ...(sku ? { sku } : {}), name, quantity })),
      discount_percent: offer.discount_percent / 100,
      coupon_amount: offer.coupon_amount / offer.scale,
      free_shipping: offer.free_shipping,
    },
    customer_pays: format(offer, p.revenue),
    customer_saves: format(offer, p.saving),
    margin: format(offer, p.margin),
    margin_percent: marginPercent(p),
  };
}

/** The most the discount can be, at or below what was asked, with these other terms. */
function largestDiscount(offer) {
  const steps = [offer.discount_percent];
  for (let d = Math.ceil(offer.discount_percent / DISCOUNT_STEP - 1) * DISCOUNT_STEP; d >= 0; d -= DISCOUNT_STEP) steps.push(d);
  for (const discount_percent of steps) {
    const candidate = { ...offer, discount_percent };
    const p = price(candidate);
    if (p.meetsTarget) return { offer: candidate, p };
  }
  return null;
}

/** The most the coupon can be, in steps of half a dollar (or 100 won or yen), with these other terms. */
function largestCoupon(offer) {
  const step = offer.scale === 1 ? 100 : offer.scale / 2;
  const at = n => { const candidate = { ...offer, coupon_amount: n * step }; return { offer: candidate, p: price(candidate) }; };
  // A smaller coupon always keeps a larger share, so halve the range until one step is left.
  const goods = price({ ...offer, coupon_amount: 0 }).list;
  let low = 0;
  let high = Math.floor(Math.min(offer.coupon_amount, goods) / step);
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (at(middle).p.meetsTarget) low = middle; else high = middle - 1;
  }
  const best = at(low);
  return best.p.meetsTarget ? best : null;
}

/** How much of the ask an offer keeps besides its value: free shipping and the coupon in full. */
const perks = (offer, asked) => (offer.free_shipping ? 1 : 0) + (offer.coupon_amount && offer.coupon_amount === asked.coupon_amount ? 1 : 0);

/** Every way to trim the ask at the same quantity, best for the customer first. */
function trims(asked) {
  const found = [];
  for (const free_shipping of asked.free_shipping ? [true, false] : [false]) {
    const base = { ...asked, free_shipping };
    const tries = [largestDiscount(base)];
    if (asked.coupon_amount) tries.push(largestCoupon(base), largestCoupon({ ...base, discount_percent: 0 }), largestDiscount({ ...base, coupon_amount: 0 }));
    for (const best of tries) {
      const same = f => f.offer.free_shipping === free_shipping && f.offer.discount_percent === best.offer.discount_percent && f.offer.coupon_amount === best.offer.coupon_amount;
      if (best && best.p.saving > 0 && !found.some(same)) found.push(best);
    }
  }
  if (!found.length) return found;
  const top = Math.max(...found.map(f => f.p.saving));
  const near = f => f.p.saving >= top - f.p.list * NEAR_EQUAL;
  return found.sort((a, b) => near(b) - near(a) || (near(a) ? perks(b.offer, asked) - perks(a.offer, asked) : 0) || b.p.saving - a.p.saving).slice(0, MAX_TRIMS);
}

/** The smallest larger order at which every term asked for fits the target. */
function bundle(asked) {
  const single = asked.items.length === 1;
  const start = asked.items[0].quantity;
  const limit = single ? Math.max(6, start * 3) : 4;
  for (let n = single ? start + 1 : 2; n <= limit; n += 1) {
    const items = asked.items.map(item => ({ ...item, quantity: single ? n : item.quantity * n }));
    if (items.some(item => item.quantity > MAX_UNITS)) return null;
    const candidate = { ...asked, items };
    const p = price(candidate);
    if (p.meetsTarget) return { offer: candidate, p };
  }
  return null;
}

function refusable(run) {
  try { return run(); } catch (error) {
    if (error instanceof Refusal) return error.result;
    throw error;
  }
}

/**
 * Decide one offer: ALLOW, COUNTER or BLOCK.
 *
 * ALLOW: the offer as asked meets the target margin. COUNTER: it does not, but `counter` does,
 * and `alternatives` lists other offers that do. BLOCK: no discount, coupon, free shipping or
 * larger order in range meets it.
 */
export function checkOffer(input) {
  return refusable(() => {
    const offer = normalize(input);
    const asked = price(offer);
    const target = `${offer.target_margin_percent / 100}%`;
    const base = {
      ok: true,
      currency: offer.currency,
      target_margin_percent: offer.target_margin_percent / 100,
      requested: report(offer, asked),
    };
    const have = asked.revenue > 0 ? `${marginPercent(asked)}%` : "nothing";
    if (asked.meetsTarget) {
      return { ...base, verdict: "ALLOW", counter: null, alternatives: [], reason: `This offer keeps ${have}, at or above your ${target} target.` };
    }
    const options = trims(offer);
    const bigger = bundle(offer);
    if (bigger) options.push(bigger);
    if (options.length) {
      const [counter, ...alternatives] = options.map(o => report(o.offer, o.p));
      return { ...base, verdict: "COUNTER", counter, alternatives, reason: `This offer keeps ${have}, below your ${target} target. ${counter.summary[0].toUpperCase()}${counter.summary.slice(1)}, and you keep ${counter.margin_percent}%.` };
    }
    const plain = { ...offer, discount_percent: 0, coupon_amount: 0, free_shipping: false };
    const full = price(plain);
    const reason = full.meetsTarget
      ? `This offer keeps ${have}, below your ${target} target. List price keeps ${marginPercent(full)}%, which leaves no room for a discount.`
      : `Even at list price this order keeps ${marginPercent(full)}%, below your ${target} target. Raise the price or cut a cost first.`;
    return { ...base, verdict: "BLOCK", counter: null, alternatives: [], reason };
  });
}

/** Show where the money goes, one step at a time. The steps add up to the last one. */
export function marginWaterfall(input) {
  return refusable(() => {
    const offer = normalize(input);
    const p = price(offer);
    const rows = [
      ["list_price", "List price", p.list],
      ["discount", "Discount", -p.discount],
      ["coupon", "Coupon", -p.coupon],
      ["shipping_charged", "Shipping the customer pays", p.shippingIn],
      ["marketplace_fee", "Marketplace fee", -p.marketplaceFee],
      ["payment_fee", "Payment fee", -p.paymentFee],
      ["product_cost", "Product cost", -p.productCost],
      ["shipping_cost", "Shipping cost", -p.shippingCost],
      ["expected_returns", "Expected returns", -p.expectedReturns],
    ];
    const targetAmount = Math.ceil(offer.target_margin_percent * p.revenue / 10000);
    return {
      ok: true,
      currency: offer.currency,
      customer_pays: format(offer, p.revenue),
      steps: rows.map(([id, label, amount]) => ({ id, label, amount: (amount || 0) / offer.scale, display: format(offer, amount || 0) })),
      margin: { amount: p.margin / offer.scale, display: format(offer, p.margin), percent: marginPercent(p) },
      target: { percent: offer.target_margin_percent / 100, amount: targetAmount / offer.scale, display: format(offer, targetAmount) },
      meets_target: p.meetsTarget,
    };
  });
}
