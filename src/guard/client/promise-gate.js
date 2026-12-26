// The rule that makes an answer binding: no offer goes into a reply unless Margin Guard
// cleared exactly that offer for exactly that request. Code checks the receipt, so an agent
// cannot talk its way past it. One file, no dependencies. Apache-2.0. Copy it into your shop.
//
//   const cleared = clearOffer({ receipt, requestId: "42", offer, answer: "counter" });
//   if (cleared.ok) writeReply(cleared.offer); else tell(cleared.reason);
//
// Give every request its own id, change the id when the customer's ask changes, and send it
// as `request_id` in the cost sheet. Keep the receipt in your code: it holds your margin.
// The receipt is not signed. It stops an agent, not a person who edits their own page.

const same = (a, b) => (a.discount_percent ?? 0) === (b.discount_percent ?? 0) && (a.coupon_amount ?? 0) === (b.coupon_amount ?? 0)
  && (a.free_shipping ?? false) === (b.free_shipping ?? false) && a.items.length === b.items.length
  && a.items.every((item, i) => item && b.items[i] && item.sku === b.items[i].sku && (item.quantity ?? 1) === (b.items[i].quantity ?? 1));
const BROKEN = { ok: false, reason: "Not cleared. The receipt or the offer is incomplete. Ask Margin Guard about this request again." };

/**
 * Give the offer a reply may make, or the reason it may not.
 * `answer` is "as_asked", "counter" or "decline". A decline needs no receipt.
 */
export function clearOffer({ receipt, requestId, offer, answer } = {}) {
  if (answer === "decline") return { ok: true, offer: null };
  // The receipt's id is text, so an id given as a number still matches.
  if (!receipt || !requestId || receipt.request_id !== String(requestId)) {
    return { ok: false, reason: "Not cleared. Ask Margin Guard about this request first." };
  }
  const { verdict, requested, counter } = receipt.result ?? {};
  if (!Array.isArray(requested?.terms?.items) || !Array.isArray(offer?.items)) return BROKEN;
  if (!same(requested.terms, offer)) return { ok: false, reason: "Not cleared. Margin Guard checked a different offer. Ask again with exactly what the customer wants." };
  if (answer === "as_asked") {
    if (verdict === "ALLOW") return { ok: true, offer: requested };
    return { ok: false, reason: verdict === "COUNTER" ? "Not cleared. Margin Guard answered COUNTER, so offer the counter instead." : "Not cleared. Margin Guard answered BLOCK, so no discount can be promised here." };
  }
  if (answer !== "counter") return { ok: false, reason: "Not cleared. The answer must be as_asked, counter or decline." };
  if (verdict === "COUNTER") return counter?.terms ? { ok: true, offer: counter } : BROKEN;
  return { ok: false, reason: verdict === "ALLOW" ? "There is no counter. Margin Guard allowed the offer as asked." : "There is no counter. Margin Guard answered BLOCK." };
}
