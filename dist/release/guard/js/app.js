// The offer check on the page. Every number shown comes from margin-engine.js.
import { CURRENCIES, REQUIRED_SETTINGS, checkOffer, marginWaterfall } from "./margin-engine.js";
import { FEE_SOURCES } from "./fee-sources.js";
import { SETTING_KEYS } from "./offer-schema.js";
import { SettingsStore } from "./settings-store.js";

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const FLAG_KEYS = ["marketplace_fee_on_tax", "marketplace_fee_refunded", "payment_fee_refunded"];
const ASK_KEYS = ["discount_percent", "coupon_amount"];

/** Made-up product and shop figures. The fee rates come from FEE_SOURCES and nowhere else. */
const EXAMPLE = {
  offer: { items: [{ name: "Ramen bowl", unit_price: 34, unit_cost: 11, quantity: 1 }], discount_percent: 25, coupon_amount: 0, free_shipping: true },
  settings: {
    ...FEE_SOURCES[0].settings,
    target_margin_percent: 30,
    shipping_charged: 7,
    shipping_cost: 6.4,
    extra_item_shipping_cost: 1.5,
    sales_tax_percent: 0,
    return_rate_percent: 4,
    return_shipping_cost: 6.4,
    resellable_percent: 50,
  },
};

const VERDICTS = {
  ALLOW: { title: "Allow this offer", icon: "M5 13l5 5L20 7" },
  COUNTER: { title: "Counter with this instead", icon: "M4 9h13l-4-5M20 15H7l4 5" },
  BLOCK: { title: "Block this offer", icon: "M6 6l12 12M18 6L6 18" },
};

const STEP_HELP = {
  list_price: "Price times quantity, before any discount.",
  shipping_charged: "Zero when the offer has free shipping.",
  marketplace_fee: "Percent of what the customer pays, shipping included, plus the fees per order and per item.",
  payment_fee: "Percent of what the customer pays, sales tax included, plus the fee per order.",
  expected_returns: "Return rate times what one return costs you.",
};

class OfferPage {
  constructor() {
    this.store = new SettingsStore(localStorage);
    this.buildChoices();
    this.fillOffer(EXAMPLE.offer);
    this.fillSaved();
    this.bind();
    this.render();
  }

  /** Fill the costs from what is saved. The example fills what is not, and the page says so. */
  fillSaved() {
    const saved = this.store.read().current;
    this.isExample = !saved || Object.keys(REQUIRED_SETTINGS).some(key => saved[key] === undefined);
    this.fillSettings(this.isExample ? { ...EXAMPLE.settings, ...saved } : saved);
  }

  // Operations: the form and the assistant both use these.

  /** What the page shows now, as plain data. */
  getState() {
    const offer = this.readOffer();
    return {
      offer_on_page: offer,
      costs_on_page: this.readSettings(),
      costs_are_example: this.isExample,
      saved_costs: this.store.read().current,
      can_undo_save: this.store.read().history.length > 0,
      published_fees: FEE_SOURCES.map(({ id, label, checked, settings, links, notes, unconfirmed }) => ({ id, label, checked, settings, links, notes, unconfirmed })),
      demo_shop: document.querySelector(".demo-link").href,
    };
  }

  /** Fill any cost the caller left out from the form on this page, and say which. */
  withPageCosts(input) {
    const page = this.readSettings();
    const full = { ...input };
    const used = [];
    // Amounts in one currency say nothing about costs in another.
    if (input.currency !== undefined && input.currency !== page.currency) return { full, used };
    for (const key of SETTING_KEYS) {
      if (full[key] === undefined && page[key] !== undefined) { full[key] = page[key]; if (key !== "currency") used.push(key); }
    }
    return { full, used };
  }

  /** Add to a result which costs came from the page, and whether they are the example's. */
  withSource(result, used) {
    if (!used.length) return result;
    const costs_note = this.isExample
      ? "The visitor did not give every cost. The rest came from the form on this page, which starts as a made-up example shop. They should put in their own costs before they rely on this."
      : "The costs the visitor did not give came from the form on this page.";
    return { ...result, page_costs_used: used, costs_are_example: this.isExample, costs_note };
  }

  check(input) {
    const { full, used } = this.withPageCosts(input);
    return this.withSource(checkOffer(full), used);
  }

  waterfall(input) {
    const { full, used } = this.withPageCosts(input);
    return this.withSource(marginWaterfall(full), used);
  }

  /** Put an offer in the form. Fields left out keep their value. */
  showOffer(input) {
    const settings = Object.fromEntries(SETTING_KEYS.filter(key => input[key] !== undefined).map(key => [key, input[key]]));
    const result = checkOffer({ ...this.readSettings(), ...input });
    if (!result.ok) return result;
    this.fillOffer({ discount_percent: 0, coupon_amount: 0, free_shipping: false, ...input });
    this.fillSettings({ ...this.readSettings(), ...settings });
    this.render();
    return { ...result, shown_on_page: true };
  }

  /** What a save would store, and what it would change. Stores nothing. */
  previewSave(changes, whole = false) {
    const before = this.store.read().current ?? {};
    const after = whole ? changes : { ...before, ...changes };
    // Zeros stand in for costs not given yet, only to check the ones that are.
    const zeros = Object.fromEntries([...Object.keys(REQUIRED_SETTINGS), "return_shipping_cost", "resellable_percent"].map(key => [key, 0]));
    const check = checkOffer({ items: [{ unit_price: 1, unit_cost: 0 }], ...zeros, ...after });
    if (!check.ok) return check;
    const changed = SETTING_KEYS.filter(key => after[key] !== before[key]).map(key => ({ key, before: before[key] ?? null, after: after[key] ?? null }));
    if (!changed.length) return { ok: false, reason: "These costs are already saved." };
    return { ok: true, after, changed };
  }

  /** Save some values, or with `whole` replace all of them, so a cleared field is cleared. */
  saveSettings(changes, whole = false) {
    const preview = this.previewSave(changes, whole);
    if (!preview.ok) return preview;
    try { this.store.save(preview.after); } catch {
      return { ok: false, reason: "This browser does not allow the page to save. Your costs stay in the form until you leave." };
    }
    this.fillSaved();
    this.render();
    this.say(`Saved in this browser. ${preview.changed.length} ${preview.changed.length === 1 ? "value" : "values"} changed.`);
    return { ok: true, saved: preview.after, changed: preview.changed.map(c => c.key), can_undo: true };
  }

  undoSave() {
    if (!this.store.undo()) return { ok: false, reason: "There is no save to undo." };
    const current = this.store.read().current;
    this.fillSaved();
    this.render();
    this.say(current ? "Went back to the costs saved before." : "Removed the saved costs. The example is back.");
    return { ok: true, saved: current };
  }

  // Reading and filling the form.

  readNumber(input) {
    return input.value.trim() === "" ? undefined : Number(input.value);
  }

  readOffer() {
    const items = [...$("items").children].map(row => {
      const field = name => row.querySelector(`[data-field="${name}"]`);
      return { name: field("name").value.trim(), unit_price: this.readNumber(field("unit_price")), unit_cost: this.readNumber(field("unit_cost")), quantity: this.readNumber(field("quantity")) ?? NaN };
    });
    return { items, ...Object.fromEntries(ASK_KEYS.map(key => [key, this.readNumber($(key)) ?? 0])), free_shipping: $("free_shipping").checked };
  }

  readSettings() {
    const settings = {};
    for (const key of SETTING_KEYS) {
      const value = key === "currency" ? $(key).value : FLAG_KEYS.includes(key) ? $(key).checked : this.readNumber($(key));
      if (value !== undefined) settings[key] = value;
    }
    return settings;
  }

  fillOffer(offer) {
    $("items").replaceChildren(...offer.items.map(item => this.itemRow(item)));
    this.labelRows();
    for (const key of ASK_KEYS) $(key).value = offer[key] ?? 0;
    $("discount_range").value = offer.discount_percent ?? 0;
    $("free_shipping").checked = offer.free_shipping === true;
  }

  fillSettings(settings) {
    for (const key of SETTING_KEYS) {
      if (FLAG_KEYS.includes(key)) $(key).checked = settings[key] === true;
      else if (key === "currency") $(key).value = settings[key] ?? "USD";
      else $(key).value = settings[key] ?? "";
    }
  }

  itemRow(item = {}) {
    const field = (name, label, props) => {
      const input = el("input", { type: "number", min: 0, step: "0.01", inputMode: "decimal", ...props });
      input.dataset.field = name;
      input.value = item[name] ?? "";
      return el("label", {}, label, input);
    };
    const row = el("div", { className: "item" },
      field("name", "Product", { type: "text", maxLength: 80, step: "", inputMode: "text" }),
      field("unit_price", "Price", {}),
      field("unit_cost", "Your cost", {}),
      field("quantity", "Quantity", { min: 1, step: 1, inputMode: "numeric" }));
    const remove = el("button", { type: "button", className: "plain remove", textContent: "Remove" });
    remove.addEventListener("click", () => { row.remove(); this.labelRows(); this.render(); $("add-item").focus(); });
    row.append(remove);
    return row;
  }

  labelRows() {
    const rows = [...$("items").children];
    rows.forEach((row, i) => {
      const remove = row.querySelector(".remove");
      remove.hidden = rows.length === 1;
      remove.setAttribute("aria-label", `Remove product ${i + 1}`);
    });
    $("add-item").hidden = rows.length >= 20;
  }

  buildChoices() {
    $("currency").append(...Object.keys(CURRENCIES).map(code => el("option", { value: code, textContent: code })));
    $("fee-source").append(...FEE_SOURCES.map(source => el("option", { value: source.id, textContent: source.label })));
    $("sources").append(...FEE_SOURCES.map(source => el("div", {}, el("strong", { textContent: source.label }), el("p", { textContent: source.notes }), this.sourceLinks(source))));
  }

  sourceLinks(source) {
    const line = el("p", {}, `Read ${source.checked}: `);
    source.links.forEach((link, i) => line.append(i ? ", " : "", el("a", { href: link.url, target: "_blank", rel: "noopener", textContent: link.label })));
    if (source.unconfirmed) line.append(`. Not stated there: ${source.unconfirmed[0].toLowerCase()}${source.unconfirmed.slice(1)}`);
    return line;
  }

  bind() {
    $("offer-form").addEventListener("submit", event => event.preventDefault());
    $("offer-form").addEventListener("input", event => {
      if (event.target.id === "discount_range") $("discount_percent").value = event.target.value;
      if (event.target.id === "discount_percent") $("discount_range").value = event.target.value;
      if (event.target.id !== "fee-source") this.render();
    });
    $("add-item").addEventListener("click", () => {
      const row = this.itemRow({ quantity: 1 });
      $("items").append(row);
      this.labelRows();
      this.render();
      row.querySelector("input").focus();
    });
    $("fee-source").addEventListener("change", event => {
      const source = FEE_SOURCES.find(s => s.id === event.target.value);
      $("source-note").replaceChildren();
      if (!source) return;
      this.fillSettings({ ...this.readSettings(), ...source.settings });
      $("source-note").append(source.notes, " ", ...this.sourceLinks(source).childNodes);
      this.render();
    });
    $("save-settings").addEventListener("click", () => {
      const settings = this.readSettings();
      const missing = Object.keys(REQUIRED_SETTINGS).filter(key => settings[key] === undefined);
      const result = missing.length ? { ok: false, reason: "Fill in the marked fields first. Enter 0 if you have no such cost." } : this.saveSettings(settings, true);
      if (!result.ok) this.say(result.reason);
    });
    $("undo-settings").addEventListener("click", () => this.undoSave());
    let [formSeen, ticketSeen] = [false, true];
    const watch = new IntersectionObserver(entries => {
      for (const entry of entries) { if (entry.target.id === "ticket") ticketSeen = entry.isIntersecting; else formSeen = entry.isIntersecting; }
      $("verdict-bar").hidden = !formSeen || ticketSeen;
    });
    watch.observe($("ticket"));
    watch.observe($("offer-form"));
    for (const button of document.querySelectorAll("[data-copy]")) {
      const label = button.textContent;
      button.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText($(button.dataset.copy).textContent); button.textContent = "Copied"; } catch { button.textContent = "Select and copy it"; }
        setTimeout(() => { button.textContent = label; }, 2000);
      });
    }
  }

  say(text) { $("settings-status").textContent = text; }

  // Showing the answer.

  render() {
    const input = { ...this.readSettings(), ...this.readOffer() };
    const result = checkOffer(input);
    const symbol = new Intl.NumberFormat("en-US", { style: "currency", currency: input.currency }).formatToParts(0).find(part => part.type === "currency").value;
    for (const mark of document.querySelectorAll("[data-currency]")) mark.textContent = symbol;
    $("example-note").textContent = this.costNote(input);
    $("undo-settings").disabled = !this.store.read().history.length;
    this.markInvalid(result);
    this.renderTicket(result);
    this.renderOptions(result);
    this.renderChart(result, input);
  }

  costNote(input) {
    const saved = this.store.read().current;
    if (this.isExample && saved) return "Some costs are saved in this browser. The rest are from the made-up example. Fill in yours and save.";
    if (this.isExample) return "Example with a made-up product and shop. The fee rates are published ones, linked below. Change any value.";
    const edited = SETTING_KEYS.some(key => (input[key] ?? null) !== (saved[key] ?? (FLAG_KEYS.includes(key) ? false : key === "currency" ? "USD" : null)));
    return edited ? "You changed the costs saved in this browser. Save them to keep the change." : "Using the costs saved in this browser.";
  }

  markInvalid(result) {
    for (const input of document.querySelectorAll("#offer-form [aria-invalid]")) input.removeAttribute("aria-invalid");
    if (result.ok) return;
    for (const path of result.missing ?? [result.field]) {
      const match = /^items\[(\d+)\]\.(\w+)$/.exec(path);
      const input = match ? $("items").children[match[1]]?.querySelector(`[data-field="${match[2]}"]`) : $(path);
      input?.setAttribute("aria-invalid", "true");
      const closed = input?.closest("details:not([open])");
      if (closed) closed.open = true;
    }
  }

  renderTicket(result) {
    const ticket = $("ticket");
    this.renderBar(result);
    if (!result.ok) {
      ticket.className = "ticket waiting";
      const text = result.missing ? "Fill in the marked fields to check this offer. Nothing is assumed for you." : result.reason;
      ticket.replaceChildren(el("p", { textContent: text }));
      return;
    }
    const verdict = VERDICTS[result.verdict];
    const shown = result.counter ?? result.requested;
    ticket.className = `ticket ${result.verdict.toLowerCase()}`;
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    for (const [name, value] of Object.entries({ d: verdict.icon, fill: "none", stroke: "currentColor", "stroke-width": 3.2, "stroke-linecap": "round", "stroke-linejoin": "round" })) path.setAttribute(name, value);
    icon.append(path);
    const terms = shown.summary.split(":")[0];
    ticket.replaceChildren(
      el("div", { className: "verdict" }, icon, verdict.title),
      el("div", { className: "pay" },
        el("div", { className: "price" }, el("small", { textContent: `${terms[0].toUpperCase()}${terms.slice(1)}` }), shown.customer_pays),
        el("div", { className: "kept" }, el("small", { textContent: "You keep" }), `${shown.margin}${shown.margin_percent === null ? "" : `, ${shown.margin_percent}%`}`)),
      el("p", { textContent: result.verdict === "COUNTER" ? `As asked, you would keep ${result.requested.margin} (${result.requested.margin_percent ?? 0}%), below your ${result.target_margin_percent}% target.` : result.reason }));
  }

  /** On a phone the form sits below the answer, so a one-line copy follows the reader. */
  renderBar(result) {
    const bar = $("verdict-bar");
    bar.className = `verdict-bar ${result.ok ? result.verdict.toLowerCase() : "waiting"}`;
    const shown = result.counter ?? result.requested;
    bar.replaceChildren(el("b", { textContent: result.ok ? result.verdict : "Not checked" }),
      result.ok ? ` ${result.counter ? `${shown.summary.split(" on ")[0]}, keep` : "keep"} ${shown.margin} (${shown.margin_percent ?? 0}%)` : " fill in the marked fields");
  }

  renderOptions(result) {
    const box = $("options");
    box.replaceChildren();
    if (!result.ok || result.verdict !== "COUNTER") return;
    const list = el("ul");
    for (const option of [result.counter, ...result.alternatives]) {
      const use = el("button", { type: "button", className: "plain", textContent: "Try it" });
      use.setAttribute("aria-label", `Try ${option.summary}`);
      use.addEventListener("click", () => {
        const items = this.readOffer().items.map((item, i) => ({ ...item, quantity: option.terms.items[i].quantity }));
        this.fillOffer({ ...option.terms, items });
        this.render();
        $("discount_percent").focus();
      });
      const [terms, pays] = option.summary.split(": ");
      list.append(el("li", {}, el("div", {}, el("b", { textContent: `${terms[0].toUpperCase()}${terms.slice(1)}` }), `${pays[0].toUpperCase()}${pays.slice(1)}. You keep ${option.margin}, ${option.margin_percent}%.`), use));
    }
    box.append(el("h2", { textContent: result.alternatives.length ? "Offers you can make" : "The offer you can make" }), list);
  }

  renderChart(result, input) {
    const box = $("chart");
    box.replaceChildren();
    if (!result.ok) return;
    const flow = marginWaterfall(input);
    const steps = flow.steps.filter(step => step.amount !== 0);
    let level = 0;
    const bars = steps.map(step => {
      const from = level;
      level += step.amount;
      return { ...step, low: Math.min(from, level), high: Math.max(from, level), kind: step.amount > 0 ? "in" : "out" };
    });
    const margin = flow.margin.amount;
    bars.push({ label: "You keep", display: flow.margin.display, low: Math.min(0, margin), high: Math.max(0, margin), kind: flow.meets_target ? "keep" : "lose", total: true });
    const min = Math.min(...bars.map(bar => bar.low));
    const span = Math.max(...bars.map(bar => bar.high)) - min || 1;
    const at = value => `${(value - min) / span * 100}%`;
    const body = el("tbody");
    for (const bar of bars) {
      const mark = el("span", { className: bar.kind });
      mark.style.left = at(bar.low);
      mark.style.width = `${(bar.high - bar.low) / span * 100}%`;
      const track = el("div", { className: "track" }, mark);
      if (bar.total && flow.target.amount > 0) {
        const line = el("em");
        line.style.left = at(flow.target.amount);
        track.append(line);
      }
      const row = el("tr", { className: bar.total ? "total" : "", title: STEP_HELP[bar.id] ?? "" },
        el("th", { scope: "row", textContent: bar.label }), el("td", { ariaHidden: "true" }, track), el("td", { className: "amount", textContent: bar.display }));
      body.append(row);
    }
    box.append(
      el("h2", { textContent: "Where the money goes in the offer as asked" }),
      el("table", {}, body),
      el("p", { className: "target-note", textContent: `The dashed line is your ${flow.target.percent}% target: ${flow.target.display} of ${flow.customer_pays}.` }));
  }
}

export class App {
  static page = new OfferPage();
}
