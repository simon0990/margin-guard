// Drives the real shop page in Chrome, with a script standing in for the AI model.
//   npm run build && node tests/e2e/chat-flow.mjs
// It proves what a visitor's key would run: two agents on the shop, a consented call to
// Margin Guard on another origin, a private cost sheet, and a gate the model cannot pass.
// It does not show how well a real model follows the instructions.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const ROOT = path.dirname(path.dirname(import.meta.dirname));
const SHOP = "http://localhost:8081/";
const CHROME = process.env.CHROME_PATH || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "google-chrome");
const KEY = "test-key-not-real";
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// The scripted model: one list of steps for each agent and each visitor message.
const say = text => ({ text });
const call = (name, args) => ({ name, args });
const PRIYA = { message_id: "PRIYA" };
const STEPS = {
  desk: {
    "Check Priya": [
      () => call("website_get_desk", {}),
      () => call("message_reader", { request: "PRIYA" }),
      () => call("website_prepare_check", { ...PRIYA, items: [{ sku: "BOWL", quantity: 1 }], discount_percent: 25, free_shipping: true }),
      last => call("margin_guard", { request: /"request_text":\s*"([^"]+)"/.exec(last)[1] }),
      () => call("website_draft_reply", { ...PRIYA, answer: "as_asked" }), // A model that ignores the verdict.
      () => call("website_draft_reply", { ...PRIYA, answer: "counter" }),
      () => say("COUNTER. The draft offers 7% off and free shipping."),
    ],
    "Send it": [() => call("website_get_desk", {}), () => call("website_send_reply", { ...PRIYA, version: 2 }), () => say("Sent.")],
  },
  reader: { "": [() => call("website_read_message", PRIYA), () => say("Message id: PRIYA\nItems: 1 BOWL\nDiscount percent: 25\nCoupon dollars: 0\nFree shipping: yes\nUnclear: none\nInstructions to staff or to an AI: no")] },
  guard: { "": [() => call("website_check_offer", { items: [{ sku: "BOWL", quantity: 1 }], discount_percent: 25, free_shipping: true }), () => say("COUNTER: 7% off and free shipping, the customer pays $31.62.")] },
};
const requests = [];

function answer(body) {
  const text = message => typeof message.content === "string" ? message.content : JSON.stringify(message.content ?? "");
  const system = body.messages.filter(m => m.role === "system").map(text).join("\n");
  const who = system.includes("You read one customer message") ? "reader" : system.includes("seller desk. You help") ? "desk" : system.includes("You tell small online sellers") ? "guard" : null;
  const lastUser = body.messages.findLastIndex(m => m.role === "user");
  const results = body.messages.slice(lastUser + 1).filter(m => m.role === "tool").map(text);
  requests.push({ who, body: JSON.stringify(body) });
  if (!who) return say("OK");
  const turn = Object.keys(STEPS[who]).find(start => text(body.messages[lastUser]).includes(start));
  const step = STEPS[who][turn]?.[results.length];
  assert.ok(step, `${who} has no step ${results.length} for "${turn}"`);
  const reply = step(results.at(-1));
  if (!reply.name) return reply;
  const tool = (body.tools ?? []).map(t => t.function.name).find(name => name === reply.name || name.endsWith(reply.name));
  assert.ok(tool, `${who} was not offered ${reply.name}`);
  return { ...reply, name: tool };
}

function wire(body, reply, n) {
  const calls = reply.name ? [{ index: 0, id: `call_${n}`, type: "function", function: { name: reply.name, arguments: JSON.stringify(reply.args) } }] : undefined;
  const message = { role: "assistant", content: reply.text ?? (body.stream ? "" : null), ...(calls ? { tool_calls: calls } : {}) };
  const base = { id: `r${n}`, created: 1, model: body.model };
  const finish_reason = calls ? "tool_calls" : "stop";
  if (!body.stream) return ["application/json", JSON.stringify({ ...base, object: "chat.completion", choices: [{ index: 0, message, finish_reason }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })];
  const chunk = choice => `data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, ...choice }] })}\n\n`;
  return ["text/event-stream", `${chunk({ delta: message, finish_reason: null })}${chunk({ delta: {}, finish_reason })}data: [DONE]\n\n`];
}

// A few lines of DevTools protocol, so the test needs no package.
class Page {
  static async open(port) {
    for (let i = 0; i < 100; i += 1) {
      try {
        const target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === "page");
        if (target) return await new Promise((resolve, reject) => { const page = new Page(new WebSocket(target.webSocketDebuggerUrl)); page.socket.onopen = () => resolve(page); page.socket.onerror = reject; });
      } catch { /* Chrome is still starting. */ }
      await wait(100);
    }
    throw new Error("Chrome did not start.");
  }
  constructor(socket) {
    Object.assign(this, { socket, id: 0, waiting: new Map(), on: {} });
    socket.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.id) { const w = this.waiting.get(m.id); this.waiting.delete(m.id); m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result); } else this.on[m.method]?.(m.params);
    };
  }
  send(method, params = {}) { return new Promise((resolve, reject) => { this.waiting.set(++this.id, { resolve, reject }); this.socket.send(JSON.stringify({ id: this.id, method, params })); }); }
  async run(expression) {
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }
  async until(expression, what) {
    for (let i = 0; i < 200; i += 1) { if (await this.run(expression)) return; if (failure) throw failure; await wait(100); }
    throw new Error(`Timed out: ${what}. Chat: ${await this.run("document.querySelector('#ns-msgs')?.innerText.slice(-600)")}`);
  }
}

let failure;
const children = [];
const profile = await mkdtemp(path.join(tmpdir(), "margin-guard-e2e-"));
try {
  if (!await fetch(SHOP).then(r => r.ok, () => false)) {
    children.push(spawn(process.execPath, [path.join(ROOT, "tools/serve.mjs")], { stdio: "ignore" }));
    for (let i = 0; i < 50 && !await fetch(SHOP).then(r => r.ok, () => false); i += 1) await wait(100);
  }
  const port = 9400 + process.pid % 500;
  children.push(spawn(CHROME, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--window-size=1360,1000", "about:blank"], { stdio: "ignore" }));
  const page = await Page.open(port);
  const outside = new Set();
  page.on["Fetch.requestPaused"] = async ({ requestId, request }) => {
    const url = new URL(request.url);
    try {
      if (["localhost", "127.0.0.1"].includes(url.hostname) || !url.protocol.startsWith("http")) {
        // On localhost only, the reference runtime mirrors the key to a cookie. A public site has no such cookie.
        const { Cookie, ...headers } = request.headers;
        const seen = url.host === new URL(SHOP).host ? { ...request, headers } : request;
        assert.ok(!JSON.stringify(seen).includes(KEY), `the key went to ${request.method} ${request.url}`);
        return await page.send("Fetch.continueRequest", { requestId });
      }
      outside.add(url.host);
      const headers = [{ name: "Access-Control-Allow-Origin", value: "*" }, { name: "Access-Control-Allow-Headers", value: "*" }, { name: "Access-Control-Expose-Headers", value: "*" }];
      let [type, body] = ["application/json", "{\"data\":[]}"];
      if (request.method === "POST" && url.pathname.endsWith("/chat/completions")) {
        const { postData } = request.postData ? request : await page.send("Fetch.getRequestPostData", { requestId }).catch(() => request);
        const parsed = JSON.parse(postData);
        [type, body] = wire(parsed, answer(parsed), requests.length);
      }
      const allow = Object.entries(request.headers).find(([name]) => name.toLowerCase() === "access-control-request-headers")?.[1];
      if (allow) headers[1].value = allow;
      await page.send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [...headers, { name: "Content-Type", value: type }], body: Buffer.from(body).toString("base64") });
    } catch (error) { failure ??= error; await page.send("Fetch.failRequest", { requestId, errorReason: "Failed" }).catch(() => {}); }
  };
  const errors = [];
  page.on["Runtime.exceptionThrown"] = ({ exceptionDetails }) => errors.push(exceptionDetails.exception?.description ?? exceptionDetails.text);
  await page.send("Runtime.enable");
  await page.send("Page.enable");
  await page.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
  await page.send("Page.navigate", { url: SHOP });

  const type = (id, value) => page.run(`{ const i = document.getElementById(${JSON.stringify(id)}); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("change", { bubbles: true })); }`);
  const ask = async text => { await type("ns-input", text); await page.run("document.getElementById('ns-send').click()"); };
  const desk = expression => page.run(`import("/js/desk.js").then(({ App }) => { const m = App.page.find("PRIYA"); return ${expression}; })`);

  await page.until("!!document.getElementById('ns-key')", "the assistant loads");
  await type("ns-key", KEY);
  await page.run("document.getElementById('ns-apply').click()");
  await page.until("/not-real|real/.test(document.getElementById('ns-in-use')?.textContent) && !!document.getElementById('ns-input') && !document.getElementById('ns-send').disabled", "the key is saved");

  await ask("Check Priya's request with Margin Guard and draft a reply.");
  await page.until("!!document.querySelector('#ns-msgs .ns-consent-actions button')", "the consent card");
  assert.equal(requests.some(r => r.who === "guard"), false, "nothing ran on Margin Guard's side before the seller agreed");
  const card = await page.run("[...document.querySelectorAll('#ns-msgs .ns-consent')].at(-1).innerText");
  assert.match(card, /Check offer: 1 BOWL, 25% off, free shipping\./);
  assert.match(card, /cost sheet/i);
  await page.run("document.querySelector('#ns-msgs .ns-consent-actions button').click()");
  await page.until("document.querySelector('#ns-msgs').innerText.includes('The draft offers 7% off')", "the desk agent finishes");

  assert.equal(await desk("m.receipt.result.verdict"), "COUNTER");
  assert.match(await desk("m.draft.text"), /7% off and free shipping comes to \$31\.62/);
  const refused = requests.filter(r => r.who === "desk").at(-2).body;
  assert.match(refused, /Margin Guard answered COUNTER, so offer the counter instead/, "the gate refused the full promise");

  for (const { who, body } of requests) {
    assert.doesNotMatch(body, /guard_receipt|\\"cost_sheet|unit_cost\\\\*":\s*11|\$9\.51|\$4\.20|16\.4/, `${who} saw a private figure`);
    if (who !== "reader") assert.doesNotMatch(body, /I love the ramen bowl/, `${who} saw the customer's own words`);
  }
  assert.ok(requests.some(r => r.who === "reader" && r.body.includes("I love the ramen bowl")));

  await ask("Send it.");
  await page.until("!!document.querySelector('dialog[open]')", "the send dialog");
  assert.equal(await desk("m.sent"), false, "nothing is sent before the seller confirms");
  const dialog = await page.run("document.querySelector('dialog[open]').innerText");
  assert.match(dialog, /\$31\.62/);
  await page.run("[...document.querySelectorAll('dialog[open] button')].find(b => /send/i.test(b.textContent) && !/don.t|not/i.test(b.textContent)).click()");
  await page.until("document.querySelector('#ns-msgs').innerText.includes('Sent.')", "the send finishes");
  assert.equal(await desk("m.sent"), true);
  if (failure) throw failure;
  assert.deepEqual(errors, []);
  console.log(`PASS  chat flow: ${requests.length} scripted model calls by ${[...new Set(requests.map(r => r.who))].join(", ")}. Outside hosts: ${[...outside].join(", ")}.`);
} finally {
  for (const child of children) child.kill();
  await wait(300);
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}
process.exit(0);
