// Ask Margin Guard from any web page, with no AI model, no key and no server.
// One file, no dependencies. Apache-2.0. Copy it from a running Margin Guard, at
// /client/margin-guard-client.js, where its address is filled in below.
//
//   import { askMarginGuard } from "./margin-guard-client.js";
//   const { answer, receipt } = await askMarginGuard({
//     offer: { items: [{ sku: "MUG", quantity: 2 }], discount_percent: 20, free_shipping: true },
//     costSheet: { request_id: "42", products: { MUG: { name, unit_price, unit_cost } }, settings: { ... } },
//     confirm: ({ origin }) => myOwnDialog(`Ask ${origin}?`),
//   });
//   if (answer?.verdict === "ALLOW") promise(answer.requested);
//   else if (answer?.verdict === "COUNTER") promise(answer.counter);
//   else promiseNothing();   // BLOCK, declined, or answer.ok is false: see answer.reason
//
// The check runs in a hidden frame on Margin Guard's origin, inside the visitor's browser.
// `answer` has no cost or margin in it. `receipt` has the full working, for the seller only.

const PROTOCOL = "nsdeploy-actions-v1";
export const MARGIN_GUARD_URL = "https://margin-guard-agent.vercel.app";

export async function askMarginGuard({ offer, costSheet, confirm, guardUrl = MARGIN_GUARD_URL, timeoutMs = 10000 }) {
  const url = new URL("bridge/action-bridge.html", `${guardUrl.replace(/\/$/, "")}/`);
  if (typeof confirm !== "function") throw new TypeError("Pass confirm(): people must agree before another site is contacted.");
  if (await confirm({ origin: url.origin, offer }) !== true) return { answer: null, receipt: null, declined: true };
  const result = await callBridge(url, "check_offer", offer, costSheet ? { cost_sheet: costSheet } : {}, timeoutMs);
  const { sly_data: privateData, ...answer } = result;
  return { answer, receipt: privateData?.guard_receipt ?? null, declined: false };
}

function callBridge(url, name, args, slyData, timeoutMs) {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    let port;
    const finish = (settle, value) => {
      clearTimeout(timer);
      removeEventListener("message", onReady);
      port?.close();
      frame.remove();
      settle(value);
    };
    const timer = setTimeout(() => finish(reject, new Error("Margin Guard did not answer. Promise nothing yet.")), timeoutMs);
    const onReady = event => {
      if (port || event.source !== frame.contentWindow || event.origin !== url.origin) return;
      if (event.data?.protocol !== PROTOCOL || event.data?.type !== "ready") return;
      const channel = new MessageChannel();
      port = channel.port1;
      port.onmessage = ({ data }) => data?.ok ? finish(resolve, data.value) : finish(reject, new Error(data?.error || "Margin Guard could not check this offer."));
      frame.contentWindow.postMessage({ protocol: PROTOCOL, type: "connect" }, url.origin, [channel.port2]);
      port.postMessage({ id: 1, type: "execute", name, args, slyData, requestId: crypto.randomUUID() });
    };
    addEventListener("message", onReady);
    frame.hidden = true;
    frame.title = "Margin Guard check";
    frame.sandbox = "allow-scripts allow-same-origin";
    frame.src = url.href;
    document.body.append(frame);
  });
}
