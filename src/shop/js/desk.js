// The seller desk: an inbox, one check with Margin Guard, one reply.
// The buttons and the assistant call the same operations.
import { askMarginGuard, MARGIN_GUARD_URL } from "./margin-guard-client.js";
import { clearOffer } from "./promise-gate.js";
import { FEE_LINKS, MESSAGES, PRODUCTS, SETTINGS } from "./shop-data.js";

/** A new ask gets a new id, so an old receipt cannot clear it. */
const requestId = message => `${message.id}-${message.version}`;

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const dollars = amount => `$${amount.toFixed(2)}`;
const VERDICT_TEXT = { ALLOW: "ALLOW: promise it", COUNTER: "COUNTER: offer this instead", BLOCK: "BLOCK: no discount" };

const itemsText = items => items.map(item => `${item.quantity}\u00a0×\u00a0${PRODUCTS[item.sku].name}`).join(" and ");
function termsText(terms) {
  const parts = [];
  if (terms.discount_percent) parts.push(`${terms.discount_percent}% off`);
  if (terms.coupon_amount) parts.push(`a ${dollars(terms.coupon_amount)} coupon`);
  if (terms.free_shipping) parts.push("free shipping");
  return parts.length ? parts.join(", ").replace(/, ([^,]*)$/, " and $1") : "list price";
}

class Desk {
  constructor() {
    this.messages = MESSAGES.map(message => ({ ...structuredClone(message), version: 1, receipt: null, open: null, draft: null, sent: false }));
    this.selected = this.messages[0];
    this.trusted = false;
    this.buildStatic();
    this.render();
  }

  // Operations, shared by the buttons and the assistant.

  /** The desk as the front agent sees it: no cost, fee, margin or target, and no customer text. */
  getState() {
    return {
      messages: this.messages.map(m => ({
        id: m.id, from: m.from, version: m.version,
        status: m.sent ? "sent" : m.draft ? "drafted" : "waiting",
        draft: m.draft?.text ?? null,
      })),
      products: Object.entries(PRODUCTS).map(([sku, p]) => ({ sku, name: p.name, list_price: dollars(p.unit_price) })),
      margin_guard: MARGIN_GUARD_URL,
      note: "The shop, its products and its customers are made up. Costs and margins are kept from this assistant. message_reader reads what a customer wrote.",
    };
  }

  /** One customer's own words, for the reader agent only. Anyone could have written them. */
  readMessage(id) {
    const message = this.find(id);
    if (!message) return { ok: false, field: "message_id", reason: "There is no such message." };
    return { ok: true, id, from: message.from, customer_wrote: message.text, products: Object.entries(PRODUCTS).map(([sku, p]) => ({ sku, name: p.name })) };
  }

  find(id) { return this.messages.find(m => m.id === id); }

  /** Write down what the customer asks for. A new ask cancels the check and the draft. */
  setAsk(id, ask) {
    const message = this.find(id);
    if (!message) return { ok: false, field: "message_id", reason: "There is no such message." };
    if (message.sent) return { ok: false, field: "message_id", reason: `The reply to ${message.from} was already sent.` };
    if (!ask.items.length) return { ok: false, field: "items", reason: "Choose at least one product." };
    if (new Set(ask.items.map(item => item.sku)).size !== ask.items.length) return { ok: false, field: "items", reason: "List each product once, with its quantity." };
    // Hundredths, as Margin Guard counts them, so its receipt can match this ask.
    const round = value => Math.round(value * 100) / 100;
    ask = { ...ask, discount_percent: round(ask.discount_percent), coupon_amount: round(ask.coupon_amount) };
    Object.assign(message, { ask, version: message.version + 1, receipt: null, open: null, draft: null });
    this.selected = message;
    this.gate = "";
    this.render();
    return { ok: true, message };
  }

  /** The private part of a check. It goes to Margin Guard's code and to no AI model. */
  costSheet(message) {
    return { request_id: requestId(message), offer: message.ask, products: PRODUCTS, settings: SETTINGS };
  }

  /** The open part of a check, short enough to show whole on the consent card. */
  requestText({ ask }) {
    const items = ask.items.map(item => `${item.quantity} ${item.sku}`).join(" + ");
    const terms = [`${ask.discount_percent}% off`, ...(ask.coupon_amount ? [`${dollars(ask.coupon_amount)} coupon`] : []), ask.free_shipping ? "free shipping" : "no free shipping"];
    return `Check offer: ${items}, ${terms.join(", ")}.`;
  }

  draftReply(id, answer, receipt) {
    const message = this.find(id);
    if (!message) return { ok: false, reason: "There is no such message." };
    if (message.sent) return { ok: false, reason: `The reply to ${message.from} was already sent.` };
    if (receipt && receipt.request_id === requestId(message)) message.receipt = receipt;
    this.selected = message;
    const cleared = this.clear(message, answer);
    this.gate = cleared.ok ? "" : cleared.reason;
    if (cleared.ok) {
      message.draft = { answer, offer: cleared.offer, text: this.replyText(message, answer, cleared.offer) };
    }
    this.render();
    return cleared.ok ? { ok: true, draft: message.draft.text, version: message.version, sent: false } : cleared;
  }

  clear(message, answer) {
    return clearOffer({ receipt: message.receipt, requestId: requestId(message), offer: message.ask, answer });
  }

  /** Code writes every promise. No model types a number into a reply. */
  replyText(message, answer, offer) {
    if (answer === "decline") {
      const list = message.ask.items.reduce((sum, item) => sum + PRODUCTS[item.sku].unit_price * item.quantity, 0);
      return `Hi ${message.from}, thank you for asking. I can’t offer a discount on this one. ${itemsText(message.ask.items)} comes to ${dollars(list)} plus ${dollars(SETTINGS.shipping_charged)} shipping.`;
    }
    const start = answer === "as_asked" ? "yes, happy to." : "I can’t go quite that far, but here is what I can do.";
    return `Hi ${message.from}, ${start} ${itemsText(offer.terms.items)} with ${termsText(offer.terms)} comes to ${offer.customer_pays}${offer.terms.free_shipping ? "" : ", shipping included"}. Shall I set that aside for you?`;
  }

  /** Check a send without sending. The dialog shows what this returns. */
  checkSend({ message_id, version }) {
    const message = this.find(message_id);
    if (!message) return { ok: false, reason: "There is no such message." };
    if (message.sent) return { ok: false, reason: `The reply to ${message.from} was already sent.` };
    if (!message.draft) return { ok: false, reason: "There is no draft to send." };
    if (version !== message.version) return { ok: false, reason: "The request changed after this draft. Read the desk again." };
    const cleared = this.clear(message, message.draft.answer);
    if (!cleared.ok) return cleared;
    return { ok: true, message, to: message.from, offer: message.draft.offer ? termsText(message.draft.offer.terms) : "No discount", text: message.draft.text };
  }

  sendReply(args) {
    const check = this.checkSend(args);
    if (!check.ok) return check;
    check.message.sent = true;
    this.selected = check.message;
    this.render();
    return { ok: true, to: check.to, sent_text: check.text, note: "Demo: marked as sent on this page. Nothing left it." };
  }

  // The keyless check, straight from this page's code to Margin Guard's.

  async check() {
    const message = this.selected;
    const asked = this.setAsk(message.id, this.readAsk());
    if (!asked.ok) { this.gate = asked.reason; this.renderAnswer(); return; }
    const id = requestId(message);
    this.busy = true;
    this.gate = "";
    this.render();
    try {
      const { answer, receipt, declined } = await askMarginGuard({ offer: message.ask, costSheet: this.costSheet(message), confirm: () => this.askSeller(message) });
      if (declined) this.gate = "Margin Guard was not contacted, so nothing is cleared.";
      else if (!answer.ok) this.gate = answer.reason;
      else if (requestId(message) === id) Object.assign(message, { receipt, open: answer });
    } catch (error) {
      this.gate = `${error.message} Check that ${new URL(MARGIN_GUARD_URL).host} is reachable, then try again.`;
    }
    this.busy = false;
    this.render();
    $("verdict").focus();
  }

  askSeller(message) {
    if (this.trusted) return true;
    const dialog = $("consent");
    $("consent-request").textContent = this.requestText(message);
    dialog.returnValue = "";
    dialog.showModal();
    return new Promise(resolve => dialog.addEventListener("close", () => {
      this.trusted = dialog.returnValue === "yes";
      resolve(this.trusted);
    }, { once: true }));
  }

  // Page.

  buildStatic() {
    for (const [sku, product] of Object.entries(PRODUCTS)) {
      $("ask-items").append(el("label", {}, `${product.name}`, Object.assign(el("input", { type: "number", min: 0, max: 50, step: 1, id: `qty-${sku}` }))));
      document.querySelector(`[data-sku="${sku}"]`).append(el("b", { textContent: product.name }), el("span", { textContent: dollars(product.unit_price) }), el("small", { textContent: `costs you ${dollars(product.unit_cost)}` }));
    }
    const facts = [
      ["Lowest margin", `${SETTINGS.target_margin_percent}%`],
      ["Marketplace fee", `${SETTINGS.marketplace_fee_percent}% + ${dollars(SETTINGS.marketplace_fee_per_item)} per item`],
      ["Payment fee", `${SETTINGS.payment_fee_percent}% + ${dollars(SETTINGS.payment_fee_fixed)}`],
      ["Shipping", `charge ${dollars(SETTINGS.shipping_charged)}, pay ${dollars(SETTINGS.shipping_cost)}, ${dollars(SETTINGS.extra_item_shipping_cost)} per extra item`],
      ["Returns", `${SETTINGS.return_rate_percent}% of orders, ${dollars(SETTINGS.return_shipping_cost)} each, ${SETTINGS.resellable_percent}% resold`],
    ];
    for (const [label, value] of facts) $("sheet").append(el("dt", { textContent: label }), el("dd", { textContent: value }));
    FEE_LINKS.forEach((link, i) => $("fee-links").append(i ? " and " : "", el("a", { href: link.url, target: "_blank", rel: "noopener", textContent: link.label })));
    $("ask-form").addEventListener("submit", event => { event.preventDefault(); this.check(); });
    $("ask-form").addEventListener("change", () => {
      const result = this.setAsk(this.selected.id, this.readAsk());
      if (result.ok) return;
      // An ask that makes no sense clears the old answer, so nothing stale is on screen.
      Object.assign(this.selected, { receipt: null, open: null, draft: null, version: this.selected.version + 1 });
      this.gate = result.reason;
      this.renderAnswer();
    });
    for (const button of document.querySelectorAll("[data-answer]")) button.addEventListener("click", () => this.draftReply(this.selected.id, button.dataset.answer));
    $("send").addEventListener("click", () => {
      this.sendReply({ message_id: this.selected.id, version: this.selected.version });
      $("sent-note").focus();
    });
  }

  readAsk() {
    const amount = id => Math.max(0, Number($(id).value) || 0);
    return {
      items: Object.keys(PRODUCTS).map(sku => ({ sku, quantity: Math.min(50, Math.floor(amount(`qty-${sku}`))) })).filter(item => item.quantity > 0),
      discount_percent: Math.min(100, amount("ask-discount")),
      coupon_amount: Math.round(amount("ask-coupon") * 100) / 100,
      free_shipping: $("ask-free").checked,
    };
  }

  render() {
    const message = this.selected;
    $("inbox").replaceChildren(...this.messages.map(m => {
      const status = m.sent ? "Sent" : m.draft ? "Draft ready" : m.receipt ? m.receipt.result.verdict : "Waiting";
      const button = el("button", { type: "button" }, el("b", { textContent: m.from }), el("span", { textContent: status }), el("small", { textContent: m.text }));
      if (m === message) button.setAttribute("aria-current", "true");
      button.addEventListener("click", () => { this.selected = m; this.gate = ""; this.render(); $("inbox").querySelector("[aria-current]").focus(); });
      return el("li", {}, button);
    }));
    $("from").textContent = `${message.from} asks`;
    $("text").textContent = message.text;
    $("text-note").textContent = message.note ?? "";
    for (const sku of Object.keys(PRODUCTS)) $(`qty-${sku}`).value = message.ask.items.find(item => item.sku === sku)?.quantity ?? 0;
    $("ask-discount").value = message.ask.discount_percent;
    $("ask-coupon").value = message.ask.coupon_amount;
    $("ask-free").checked = message.ask.free_shipping;
    $("ask-fields").disabled = message.sent || this.busy === true;
    $("check").textContent = this.busy ? "Asking Margin Guard…" : message.receipt ? "Ask again" : "Ask Margin Guard";
    this.renderAnswer();
  }

  renderAnswer() {
    const { receipt, open, draft, sent } = this.selected;
    const box = $("answer");
    box.className = receipt ? `answer ${receipt.result.verdict.toLowerCase()}` : "answer";
    $("verdict").textContent = receipt ? VERDICT_TEXT[receipt.result.verdict] : "Nothing cleared yet";
    $("detail").replaceChildren();
    if (receipt) {
      const { requested, counter, alternatives, target_margin_percent } = receipt.result;
      const line = (label, offer) => el("tr", { className: offer.margin_percent >= target_margin_percent ? "fits" : "short" },
        el("th", { scope: "row", textContent: label }), el("td", { textContent: `${termsText(offer.terms)}, ${itemsText(offer.terms.items)}` }), el("td", { textContent: offer.customer_pays }), el("td", { textContent: `${offer.margin} (${offer.margin_percent ?? 0}%)` }));
      $("detail").append(
        el("table", {}, el("thead", {}, el("tr", {}, ...["", "Offer", "Customer pays", "You keep"].map(text => el("th", { scope: "col", textContent: text })))),
          el("tbody", {}, line("Asked", requested), ...(counter ? [line("Counter", counter)] : []), ...alternatives.map(offer => line("Or", offer)))),
        ...(receipt.result.verdict === "BLOCK" ? [el("p", { textContent: receipt.result.reason })] : []),
        el("p", { className: "small", textContent: `Only you see “You keep”. It came back as a private receipt. Your lowest margin is ${target_margin_percent}%.` }));
      if (open) $("detail").append(el("details", {}, el("summary", { textContent: "What Margin Guard’s open answer says" }), el("pre", { textContent: JSON.stringify(open, null, 2) })));
    } else {
      $("detail").append(el("p", { textContent: "Try to promise what they asked. The desk refuses until Margin Guard clears it." }));
    }
    $("gate").textContent = this.gate ?? "";
    for (const button of document.querySelectorAll("[data-answer]")) {
      const { answer } = button.dataset;
      button.disabled = sent || this.busy === true;
      // Every button stays usable, so the refusal can be seen. The one that fits stands out.
      button.classList.toggle("plain", receipt ? answer !== { ALLOW: "as_asked", COUNTER: "counter", BLOCK: "decline" }[receipt.result.verdict] : true);
    }
    $("draft").hidden = !draft;
    $("draft-text").textContent = draft?.text ?? "";
    $("send").hidden = sent;
    $("sent-note").textContent = sent ? "Marked as sent. This is a demo, so nothing left this page." : "Code wrote this from the cleared offer.";
  }
}

export class App {
  static page = new Desk();
}
