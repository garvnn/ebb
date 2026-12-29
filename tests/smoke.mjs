/** Boots the production build and treats it badly: `npm run build && npm run test:build`. */
import { PROTOCOL } from "../shared/protocol.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { connect } from "node:net";
import { WebSocket } from "ws";

const PORT = 18000 + Math.floor(Math.random() * 2000), base = `http://127.0.0.1:${PORT}`;
const srv = spawn(process.execPath, ["dist/server/index.js"], { env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1" }, stdio: ["ignore", "pipe", "pipe"] });
let err = "", exited = false;
srv.stderr.on("data", (d) => (err += d));
srv.on("exit", () => (exited = true));
await new Promise((ok, no) => { srv.stdout.once("data", ok); srv.once("exit", () => no(new Error("server did not start: " + err))); });

/** A raw request, because fetch tidies up exactly the paths worth testing. */
const raw = (text, ms = 700) => new Promise((ok) => { const s = connect(PORT, "127.0.0.1", () => s.write(text)); let r = ""; s.on("data", (d) => (r += d)); s.on("close", () => ok({ r, closed: true })); s.on("error", () => ok({ r, closed: true })); setTimeout(() => { ok({ r, closed: false }); s.destroy(); }, ms); });
const socket = () => new Promise((ok, no) => { const w = new WebSocket(`ws://127.0.0.1:${PORT}/ws`); w.msgs = []; w.on("message", (d, b) => { if (!b) w.msgs.push(JSON.parse(d)); }); w.on("open", () => ok(w)); w.on("error", no); });
const until = async (f, what) => { for (let i = 0; i < 60; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 25)); } assert.fail("timed out: " + what); };
const pass = (t) => console.log("ok  " + t);
try {
  const home = await fetch(base + "/"), html = await home.text();
  assert.equal(home.status, 200); assert.match(html, /<canvas id="view"/); pass("serves the page");
  const js = html.match(/\/assets\/[^"]+\.js/)[0], script = await fetch(base + js, { headers: { "accept-encoding": "br" } });
  assert.equal(script.status, 200); assert.match(script.headers.get("cache-control"), /immutable/); assert.equal(script.headers.get("content-encoding"), "br"); pass("compresses and caches the script");
  const link = await fetch(base + "/r/MORELA");
  assert.equal(await link.text(), html); pass("a room link opens the game");
  assert.equal((await fetch(base + "/nope.js")).status, 404);
  assert.equal((await (await fetch(base + "/healthz")).json()).ok, true); pass("reports its health");
  for (const path of ["//", "/%E0%A4%A", "/../package.json", "/..%2f..%2fpackage.json", "http://[bad", "/ws"]) { const { r } = await raw(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`); assert.ok(!/"dependencies"/.test(r), path + " leaked a file"); assert.ok(!exited, path + " stopped the server"); }
  pass("survives broken and prying paths");
  for (const path of ["/other", "//"]) { const u = await raw(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`); assert.ok(u.closed, "left a stray socket open"); }
  pass("closes sockets it does not serve");

  const a = await socket(), hello = (room) => JSON.stringify({ t: "hello", v: PROTOCOL, room, name: "A", rider: "oru" });
  a.send(hello("MORELA")); await until(() => a.msgs.some((m) => m.t === "welcome"), "welcome");
  const trap = { toString: 1, valueOf: 1 };
  for (const bad of ["{", "null", "[]", "7", JSON.stringify({ t: "hello", v: PROTOCOL, room: trap, name: trap }), JSON.stringify({ t: "hello", v: 99 })]) { const w = await socket(); w.on("error", () => {}); w.send(bad); }
  for (const bad of [{ t: "lit", key: trap }, { t: "call", n: trap }, { t: "race", from: null, to: 3 }, { t: "raceDone", id: trap, time: trap }, { t: "look", name: trap, rider: trap }]) { const w = await socket(); w.on("error", () => {}); w.send(hello("MORELB")); await until(() => w.msgs.length, "second welcome"); w.send(JSON.stringify(bad)); w.send(Buffer.alloc(58, 255)); w.send(Buffer.alloc(3)); }
  const big = await socket(); big.on("error", () => {}); big.send("x".repeat(9000));
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(!exited, "a bad message stopped the server: " + err);
  a.send(JSON.stringify({ t: "ping", c: 5 })); await until(() => a.msgs.some((m) => m.t === "pong" && m.c === 5), "pong after abuse");
  pass("bad messages cost only their sender");
  a.close();
} finally { srv.kill("SIGTERM"); }
await until(() => exited, "shutdown");
assert.equal(err, ""); pass("shuts down cleanly");
process.exit(0);
