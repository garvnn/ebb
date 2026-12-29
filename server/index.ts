/** Production server: the built client and the multiplayer socket on one port. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { attachGameServer, Rooms } from "./rooms.ts";

const PORT = Number(process.env.PORT ?? 8080), HOST = process.env.HOST ?? "0.0.0.0";
const ROOT = resolve(process.env.CLIENT_DIR ?? join(fileURLToPath(new URL(".", import.meta.url)), "../client"));
const PUBLIC_URL = (process.env.PUBLIC_URL ?? "").replace(/[/\s"<>]+$/, "").replace(/["<>\s]/g, "");
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".woff": "font/woff", ".json": "application/json", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8" };

// The client is small, so it is read and compressed once at boot and served from memory.
interface Asset { body: Buffer; br: Buffer | null; gz: Buffer | null; type: string; immutable: boolean }
const assets = new Map<string, Asset>();
const load = (dir: string) => {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) { load(p); continue; }
    const raw = readFileSync(p);
    // Link previews need an absolute picture address, which only the deployment knows.
    const body = PUBLIC_URL && f === "index.html" ? Buffer.from(raw.toString().replace('content="/share.jpg"', `content="${PUBLIC_URL}/share.jpg"`)) : raw;
    const url = "/" + p.slice(ROOT.length + 1).split(sep).join("/"), ext = extname(p), text = /\.(html|js|css|svg|json|webmanifest|txt)$/.test(p);
    assets.set(url, { body, type: TYPES[ext] ?? "application/octet-stream", immutable: url.startsWith("/assets/"), br: text ? brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }) : null, gz: text ? gzipSync(body) : null });
  }
};
try { load(ROOT); } catch { console.error(`No client build at ${ROOT}. Run "npm run build" first.`); process.exit(1); }

const rooms = new Rooms();
const server = createServer((req, res) => {
  const path = decodeURIComponentSafe((req.url ?? "/").split("?")[0]);
  if (path === "/healthz") { res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ ok: true, ...rooms.stats })); return; }
  if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405).end(); return; }
  let a = assets.get(path);
  if (!a && !extname(path)) a = assets.get("/index.html"); // "/" and "/r/CODE"
  if (!a) { res.writeHead(404, { "content-type": "text/plain" }).end("Not found"); return; }
  const accept = String(req.headers["accept-encoding"] ?? "");
  const enc = a.br && /\bbr\b/.test(accept) ? "br" : a.gz && /\bgzip\b/.test(accept) ? "gzip" : "";
  const body = enc === "br" ? a.br! : enc === "gzip" ? a.gz! : a.body;
  res.writeHead(200, {
    "content-type": a.type, "content-length": body.length, vary: "accept-encoding", ...(enc ? { "content-encoding": enc } : {}),
    "cache-control": a.immutable ? "public, max-age=31536000, immutable" : "no-cache",
    "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin",
  });
  res.end(req.method === "HEAD" ? undefined : body);
});
const decodeURIComponentSafe = (s: string) => { try { return decodeURIComponent(s); } catch { return "/404"; } };
attachGameServer(server, rooms);
server.listen(PORT, HOST, () => console.log(`Ebb is running at http://localhost:${PORT}`));
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { server.close(); setTimeout(() => process.exit(0), 300).unref(); server.closeAllConnections?.(); process.exit(0); });
