// Builds both sites into dist/<name>/{guard,shop}.
//   node tools/build.mjs                       local addresses, for trying it here
//   node tools/build.mjs --release --guard https://a.example --shop https://b.example
// The two addresses must be different sites: the demo shows one calling the other.
import { execFileSync } from "node:child_process";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SKILL = path.join(ROOT, "vendor/agentify-website");
const args = process.argv.slice(2);
const option = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
const release = args.includes("--release");
const guard = option("--guard", release ? "https://margin-guard-agent.vercel.app" : "http://127.0.0.1:8080").replace(/\/$/, "");
const shop = option("--shop", release ? "https://pocket-kiln.vercel.app" : "http://localhost:8081").replace(/\/$/, "");
const out = path.join(ROOT, "dist", release ? "release" : "local");

for (const url of [guard, shop]) {
  if (release && new URL(url).protocol !== "https:") throw new Error(`${url} must be https in a release build.`);
}
if (new URL(guard).origin === new URL(shop).origin) throw new Error("The guard and the shop need different origins.");

const TOKENS = { __GUARD_URL__: guard, __GUARD_ORIGIN__: new URL(guard).origin, __SHOP_URL__: shop };
const TEXT = new Set([".html", ".js", ".json", ".hocon", ".css", ".txt"]);

async function fill(folder) {
  for (const entry of await readdir(folder, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !TEXT.has(path.extname(entry.name))) continue;
    const file = path.join(entry.parentPath, entry.name);
    const before = await readFile(file, "utf8");
    const after = before.replace(/__[A-Z]+_(?:URL|ORIGIN)__/g, token => {
      if (!TOKENS[token]) throw new Error(`Unknown token ${token} in ${file}`);
      return TOKENS[token];
    });
    if (after !== before) await writeFile(file, after);
  }
}

/** Response headers for Vercel, also used by tools/serve.mjs so local checks match. */
function vercel(network, partner) {
  const local = release ? "" : ` ${guard} ${shop}`;
  const csp = [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self'",
    `connect-src 'self' https:${local}`, `frame-src 'self' ${partner}`, "worker-src 'self' blob:", "object-src 'none'", "base-uri 'none'", "form-action 'self'",
  ];
  const cors = [{ key: "Access-Control-Allow-Origin", value: "*" }];
  const publicFiles = ["/agent-manifest.json", `/${network}.network.json`, "/links.json", "/agent-mcp.json", "/.well-known/nsdeploy.json", "/.well-known/nsdeploy-agent.json", ...(network === "margin_guard" ? ["/client/margin-guard-client.js", "/client/promise-gate.js"] : [])];
  const always = [{ key: "X-Content-Type-Options", value: "nosniff" }, { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }];
  return {
    $schema: "https://openapi.vercel.sh/vercel.json",
    headers: [
      { source: "/(.*)", headers: always },
      // Other sites load bridge/ in a frame, and the worker has its own policy.
      { source: "/((?!bridge/|runtime/sandbox-worker).*)", headers: [{ key: "Content-Security-Policy", value: [...csp, "frame-ancestors 'none'"].join("; ") }] },
      { source: "/bridge/(.*)", headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'" }] },
      { source: "/runtime/sandbox-worker.js", headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'" }] },
      ...publicFiles.map(source => ({ source, headers: cors })),
    ],
  };
}

async function build(name, network, partner) {
  const target = path.join(out, name);
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  await cp(path.join(ROOT, "src", name), target, { recursive: true });
  if (name === "shop") {
    for (const file of ["margin-guard-client.js", "promise-gate.js"]) await cp(path.join(ROOT, "src/guard/client", file), path.join(target, "js", file));
  }
  await fill(target);
  await cp(path.join(SKILL, "runtime"), path.join(target, "runtime"), { recursive: true });
  await cp(path.join(ROOT, "LICENSE"), path.join(target, "LICENSE.txt"));
  await writeFile(path.join(target, "vercel.json"), `${JSON.stringify(vercel(network, partner), null, 2)}\n`);
  execFileSync(process.execPath, [path.join(SKILL, "scripts/build_network.mjs"), path.join(target, `${network}.hocon`), "--manifest", path.join(target, "agent-manifest.json")], { stdio: "inherit" });
}

await build("guard", "margin_guard", "");
await build("shop", "pocket_kiln_desk", new URL(guard).origin);
console.log(`\nBuilt ${path.relative(ROOT, out)}: ${guard} and ${shop}`);
