// The two reads any site's agent may call. They run in a hidden frame on this origin, work
// only on what the caller sends, and keep nothing, so they are shared with every site.
import { checkForCaller } from "../js/guard-service.js";
import { marginWaterfall } from "../js/margin-engine.js";
import { CHECK_SCHEMA } from "../js/offer-schema.js";

const EVERY_SITE = ["*"];

export function registerActions(actions) {
  actions.register({
    name: "check_offer",
    description: "Decide whether a shop may promise an offer. Returns verdict ALLOW, COUNTER (with the best offer that keeps the seller's target margin) or BLOCK. Call it once for each request. Send the product codes, quantities, discount, coupon and free shipping exactly as the request says. If the request gives prices, costs or fees, pass them too. If it gives none, leave them out and still call: the shop usually sends them privately, and the result lists anything missing. Never make one up.",
    effect: "read",
    availability: "bridge",
    callerOrigins: EVERY_SITE,
    inputSchema: CHECK_SCHEMA,
    slyData: { reads: ["cost_sheet"], writes: ["guard_receipt"] },
    execute: (args, { slyData }) => checkForCaller(args, slyData),
  });
  actions.register({
    name: "margin_waterfall",
    description: "Show step by step how an order's money is spent, from list price to margin. Call it only when the request itself gives the prices, costs and fees and asks for the breakdown.",
    effect: "read",
    availability: "bridge",
    callerOrigins: EVERY_SITE,
    inputSchema: CHECK_SCHEMA,
    execute: args => marginWaterfall(args),
  });
}
