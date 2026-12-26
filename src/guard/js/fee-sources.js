// Published fee rates, each with the page it came from and the day it was read.
// Rates change: the page shows both, and the seller can overwrite every value.
// A field the source does not settle is left out or named in `unconfirmed`, never filled in.

export const FEE_SOURCES = [
  {
    id: "etsy_us",
    label: "Etsy, US seller",
    checked: "2026-12-25",
    settings: {
      currency: "USD",
      marketplace_fee_percent: 6.5,
      marketplace_fee_fixed: 0,
      marketplace_fee_per_item: 0.2,
      marketplace_fee_on_tax: false,
      marketplace_fee_refunded: false,
      payment_fee_percent: 3,
      payment_fee_fixed: 0.25,
      payment_fee_refunded: true,
    },
    links: [
      { label: "Transaction and listing fee", url: "https://help.etsy.com/hc/en-us/articles/115014483627" },
      { label: "Payment processing fee", url: "https://help.etsy.com/hc/en-us/articles/115015628847" },
    ],
    notes: "6.5% of the order including shipping, a $0.20 listing fee for each item sold, and 3% + $0.25 for payment processing.",
    unconfirmed: "Whether the 6.5% comes back on a refund. This assumes it does not.",
  },
  {
    id: "ebay_us",
    label: "eBay.com, most categories",
    checked: "2026-12-25",
    settings: {
      currency: "USD",
      marketplace_fee_percent: 13.6,
      marketplace_fee_fixed: 0.4,
      marketplace_fee_per_item: 0,
      marketplace_fee_on_tax: true,
      marketplace_fee_refunded: false,
      payment_fee_percent: 0,
      payment_fee_fixed: 0,
      payment_fee_refunded: false,
    },
    links: [
      { label: "Selling fees", url: "https://www.ebay.com/help/selling/fees-credits-invoices/selling-fees?id=4822" },
    ],
    notes: "13.6% of the sale including shipping and sales tax, up to $7,500, plus $0.40 per order over $10 ($0.30 at $10 or less). It includes payment processing, so there is no separate payment fee.",
    unconfirmed: "How much comes back on a refund. This assumes none.",
  },
  {
    id: "stripe_us",
    label: "Own shop with Stripe, US cards",
    checked: "2026-12-25",
    settings: {
      currency: "USD",
      marketplace_fee_percent: 0,
      marketplace_fee_fixed: 0,
      marketplace_fee_per_item: 0,
      marketplace_fee_on_tax: false,
      marketplace_fee_refunded: false,
      payment_fee_percent: 2.9,
      payment_fee_fixed: 0.3,
      payment_fee_refunded: false,
    },
    links: [
      { label: "Pricing", url: "https://stripe.com/pricing" },
      { label: "Refunds", url: "https://docs.stripe.com/refunds" },
    ],
    notes: "2.9% + $0.30 per successful domestic card payment, not returned on a refund. No marketplace fee.",
    unconfirmed: "",
  },
];
