// The inputs of a check, described once for the page's own assistant and for other sites.

const money = description => ({ type: "number", minimum: 0, maximum: 1000000000, description });
const percent = description => ({ type: "number", minimum: 0, maximum: 100, description });
const flag = description => ({ type: "boolean", description });

/** What one customer is asking for. */
export const OFFER_PROPERTIES = {
  items: {
    type: "array",
    minItems: 1,
    maxItems: 20,
    description: "What the customer wants to buy.",
    items: {
      type: "object",
      additionalProperties: false,
      properties: {
        sku: { type: "string", maxLength: 40, description: "Product code, as the request writes it." },
        name: { type: "string", maxLength: 80, description: "Product name." },
        quantity: { type: "integer", minimum: 1, maximum: 1000, description: "How many. Default 1." },
        unit_price: money("List price of one, before any discount."),
        unit_cost: money("What one costs the seller to make or buy."),
      },
    },
  },
  discount_percent: percent("Discount asked for, such as 20 for 20% off."),
  coupon_amount: money("Coupon amount off the order."),
  free_shipping: flag("True when the customer wants free shipping."),
};

/** The seller's costs and target. */
export const SETTING_PROPERTIES = {
  currency: { type: "string", enum: ["USD", "EUR", "GBP", "CAD", "AUD", "KRW", "JPY"], description: "Currency. Default USD." },
  target_margin_percent: percent("Lowest margin the seller accepts, as a share of what the customer pays."),
  shipping_charged: money("Shipping the customer normally pays per order."),
  shipping_cost: money("What shipping one order costs the seller."),
  extra_item_shipping_cost: money("Added shipping cost for each item after the first."),
  marketplace_fee_percent: percent("Marketplace fee."),
  marketplace_fee_fixed: money("Marketplace fee per order."),
  marketplace_fee_per_item: money("Marketplace fee for each item sold."),
  payment_fee_percent: percent("Payment fee."),
  payment_fee_fixed: money("Payment fee per order."),
  sales_tax_percent: percent("Sales tax collected at checkout. Only its effect on fees is counted."),
  return_rate_percent: percent("Share of orders returned."),
  return_shipping_cost: money("What shipping one return costs the seller."),
  resellable_percent: percent("Share of returned goods that can be sold again."),
  marketplace_fee_on_tax: flag("True when the marketplace fee is also charged on sales tax."),
  marketplace_fee_refunded: flag("True when the marketplace fee comes back on a refund."),
  payment_fee_refunded: flag("True when the payment fee comes back on a refund."),
};

export const SETTING_KEYS = Object.keys(SETTING_PROPERTIES);

export const CHECK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: { ...OFFER_PROPERTIES, ...SETTING_PROPERTIES },
};
