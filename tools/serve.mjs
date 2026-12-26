// Serves dist/local with the same headers vercel.json sets, on two different origins.
//   node tools/build.mjs && node tools/serve.mjs
import { readFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIST = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), "dist/local");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8" };

async function serve(name, port, url) {
  const folder = path.join(DIST, name);
  const rules = JSON.parse(await readFile(path.join(folder, "vercel.json"), "utf8")).headers.map(({ source, headers }) => ({ match: new RegExp(`^${source.replace(/\.(?!\*)/g, "\\.")}$`), headers }));
  http.createServer(async (request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, url).pathname);
    const file = path.join(folder, pathname.endsWith("/") ? `${pathname}index.html` : pathname);
    try {
      if (!file.startsWith(folder + path.sep)) throw new Error("outside");
      const body = await readFile(file);
      for (const rule of rules) if (rule.match.test(pathname)) for (const { key, value } of rule.headers) response.setHeader(key, value);
      response.setHeader("Content-Type", TYPES[path.extname(file)] ?? "application/octet-stream");
      response.setHeader("Cache-Control", "no-store");
      response.end(body);
    } catch { response.writeHead(404, { "Content-Type": "text/plain" }).end("Not found"); }
  }).listen(port, "127.0.0.1", () => console.log(`${name}: ${url}`));
}

await serve("guard", 8080, "http://127.0.0.1:8080/");
await serve("shop", 8081, "http://localhost:8081/");
