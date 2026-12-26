// The page's own operations, as tools for the assistant on this page.
// Other sites get the two reads in bridge/bridge-actions.js instead.
import { App } from "./js/app.js";
import { confirmSave } from "./js/confirm-save.js";
import { CHECK_SCHEMA, SETTING_PROPERTIES } from "./js/offer-schema.js";

const NOTHING = { type: "object", properties: {}, additionalProperties: false };

export function registerActions(actions) {
  actions.register({
    name: "check_offer",
    description: "Decide whether an offer keeps the seller's target margin. Returns verdict ALLOW, COUNTER (with the best offer that does) or BLOCK. Call it whenever the visitor asks if a discount, coupon, bundle or free shipping is fine. Pass only what the visitor said and call it even when they gave no fees: the costs on this page fill the rest, and costs_note says so. If the result lists missing values, ask for them. Changes nothing.",
    effect: "read",
    inputSchema: CHECK_SCHEMA,
    execute: args => App.page.check(args),
  });
  actions.register({
    name: "margin_waterfall",
    description: "Show step by step how an order's money is spent, from list price to margin. Call it when the visitor asks why an offer fails or where the money goes. Same input and rules as check_offer. Changes nothing.",
    effect: "read",
    inputSchema: CHECK_SCHEMA,
    execute: args => App.page.waterfall(args),
  });
  actions.register({
    name: "get_costs",
    description: "Read the offer and costs on this page, the costs saved in this browser, and published marketplace and payment fees with their source links. Call it before talking about any of these, in each turn that needs them. When costs_are_example is true, the figures on the page are a made-up example, not the visitor's.",
    effect: "read",
    inputSchema: NOTHING,
    execute: () => App.page.getState(),
  });
  actions.register({
    name: "show_offer",
    description: "Put an offer in the form on this page, so the visitor sees its answer and chart. Call it only when the visitor asks to see or try an offer on the page. It replaces the offer in the form and saves nothing.",
    effect: "write",
    inputSchema: CHECK_SCHEMA,
    execute: args => App.page.showOffer(args),
  });
  actions.register({
    name: "save_costs",
    description: "Save the seller's costs, fees or target margin in this browser. Call it only when the visitor asks to save, with values they gave or a published fee from get_costs they picked. Send only the values to change. The page shows them and asks first. It can be undone.",
    effect: "write",
    inputSchema: { type: "object", additionalProperties: false, properties: SETTING_PROPERTIES },
    execute: async (args, { signal }) => {
      const preview = App.page.previewSave(args);
      if (!preview.ok) return preview;
      if (!await confirmSave(preview.changed, signal)) return { ok: false, reason: "The visitor kept the old costs. Nothing was saved." };
      return App.page.saveSettings(args);
    },
  });
  actions.register({
    name: "undo_save",
    description: "Go back to the costs saved before the last save. Call it only when the visitor asks to undo.",
    effect: "write",
    inputSchema: NOTHING,
    execute: () => App.page.undoSave(),
  });
}
