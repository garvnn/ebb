import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { attachGameServer, Rooms } from "../../server/rooms.ts";
import { cleanName, KIND_MOTION, makeCode, MOTION_BYTES, newMotion, PROTOCOL, readMotion, type ServerMsg, validCode, writeMotion } from "../../shared/protocol.ts";

const boot = async (grace = 60_000) => {
  const http = createServer(), rooms = attachGameServer(http, new Rooms(Date.now, grace));
  await new Promise<void>((r) => http.listen(0, r));
  const url = `ws://localhost:${(http.address() as AddressInfo).port}/ws`;
  const socks: WebSocket[] = [];
  const client = async (hello: object) => {
    const ws = new WebSocket(url), inbox: ServerMsg[] = [], bin: Buffer[] = [], waiters: (() => void)[] = [];
    socks.push(ws);
    ws.on("message", (d: Buffer, b: boolean) => { if (b) bin.push(d); else inbox.push(JSON.parse(d.toString())); waiters.splice(0).forEach((f) => f()); });
    await new Promise((r) => ws.on("open", r));
    ws.send(JSON.stringify({ t: "hello", v: PROTOCOL, name: "T", rider: "oru", board: "drift", paint: 0, ...hello }));
    const wait = async <K extends ServerMsg["t"]>(t: K, pred: (m: Extract<ServerMsg, { t: K }>) => boolean = () => true): Promise<Extract<ServerMsg, { t: K }>> => {
      const end = Date.now() + 2500;
      for (;;) {
        const i = inbox.findIndex((m) => m.t === t && pred(m as never));
        if (i >= 0) return inbox.splice(i, 1)[0] as never;
        if (Date.now() > end) throw new Error(`no "${t}" arrived; have ${inbox.map((m) => m.t)}`);
        await new Promise<void>((r) => { waiters.push(r); setTimeout(r, 100); });
      }
    };
    const say = (m: object) => ws.send(JSON.stringify(m));
    const move = (x: number, seq = 1) => { const b = new Uint8Array(MOTION_BYTES + 1); b[0] = KIND_MOTION; writeMotion(new DataView(b.buffer, 1), 0, { ...newMotion(), x, seq, t: 1 }); ws.send(b); };
    return { ws, inbox, bin, wait, say, move };
  };
  return { client, rooms, close: async () => { socks.forEach((s) => s.terminate()); http.closeAllConnections(); await new Promise((r) => http.close(r)); } };
};

test("motion survives packing", () => {
  const m = { ...newMotion(), seq: 65535, t: 1234.5678, x: -120345.678, y: -20000.25, z: -987654.321, vx: 41.5, vy: -20.25, vz: -55, qx: 0.5, qy: -0.5, qz: 0.5, qw: 0.5, flipV: 6.9, spinV: -8.2, lean: -1, crouch: 1, sail: 0.5, slip: 0.25, flow: 0.8, mode: 3 };
  const b = new DataView(new ArrayBuffer(MOTION_BYTES)), o = readMotion((writeMotion(b, 0, m), b), 0, newMotion());
  for (const k of Object.keys(m) as (keyof typeof m)[]) assert.ok(Math.abs(o[k] - m[k]) < 0.06, `${k}: ${o[k]} vs ${m[k]}`);
  assert.equal(o.x, m.x);
});

test("room codes are sayable and names are cleaned", () => {
  for (let i = 0; i < 500; i++) assert.ok(validCode(makeCode()));
  assert.equal(cleanName("  <b>Zed\u0000</b>  "), "bZed/b");
  assert.equal(cleanName(""), "Drifter");
});

test("two riders meet, see each other move, and part", async () => {
  const s = await boot();
  const a = await s.client({ name: "Ana" }), wa = await a.wait("welcome");
  assert.ok(validCode(wa.room));
  const b = await s.client({ name: "Bo", room: wa.room.toLowerCase() }), wb = await b.wait("welcome");
  assert.equal(wb.room, wa.room);
  assert.equal(wb.players[0].name, "Ana");
  assert.ok(Math.abs(wb.clock - wa.clock) < 1);
  assert.equal((await a.wait("join")).p.name, "Bo");
  a.move(42.5);
  while (!b.bin.length) await new Promise((r) => setTimeout(r, 10));
  const d = b.bin[0];
  assert.equal(d[2], wa.id);
  assert.equal(readMotion(new DataView(d.buffer, d.byteOffset + 3), 0, newMotion()).x, 42.5);
  assert.equal(a.bin.length, 0, "nobody is sent their own motion");
  b.say({ t: "bye" });
  assert.equal((await a.wait("leave")).id, wb.id);
  await s.close();
});

test("a dropped rider keeps their seat and comes back as themselves", async () => {
  const s = await boot();
  const a = await s.client({}), w = await a.wait("welcome");
  const b = await s.client({ room: w.room, name: "Bo" }), wb = await b.wait("welcome");
  b.move(9);
  b.ws.terminate();
  assert.equal((await a.wait("away")).id, wb.id);
  const b2 = await s.client({ room: w.room, name: "Bo", token: wb.token }), w2 = await b2.wait("welcome");
  assert.equal(w2.id, wb.id);
  assert.equal(w2.resumed, true);
  assert.equal((await a.wait("join", (m) => !!m.back)).p.id, wb.id);
  assert.equal(s.rooms.rooms.get(w.room)!.players.size, 2);
  await s.close();
});

test("the old socket of a resumed rider cannot mark them away", async () => {
  const s = await boot();
  const a = await s.client({}), w = await a.wait("welcome");
  const b = await s.client({ room: w.room }), wb = await b.wait("welcome");
  const b2 = await s.client({ room: w.room, token: wb.token });
  await b2.wait("welcome");
  await new Promise((r) => setTimeout(r, 150));
  assert.ok(!a.inbox.some((m) => m.t === "away"));
  assert.ok(s.rooms.rooms.get(w.room)!.players.get(wb.id)!.ws);
  await s.close();
});

test("riders who never return are released", async () => {
  const s = await boot(300);
  const a = await s.client({}), w = await a.wait("welcome");
  const b = await s.client({ room: w.room }), wb = await b.wait("welcome");
  b.ws.terminate();
  assert.equal((await a.wait("leave", undefined)).id, wb.id);
  await s.close();
});

test("a ninth rider is turned away, but not if a seat is only being kept warm", async () => {
  const s = await boot();
  const a = await s.client({}), w = await a.wait("welcome"), rest = [];
  for (let i = 0; i < 7; i++) { const c = await s.client({ room: w.room }); await c.wait("welcome"); rest.push(c); }
  const x = await s.client({ room: w.room });
  assert.equal((await x.wait("no")).why, "full");
  rest[0].ws.terminate();
  await a.wait("away");
  const y = await s.client({ room: w.room });
  await y.wait("welcome");
  await s.close();
});

test("lamps light once, and a second voice makes a chorus", async () => {
  const s = await boot();
  const a = await s.client({}), w = await a.wait("welcome"), b = await s.client({ room: w.room });
  const wb = await b.wait("welcome");
  a.say({ t: "lit", key: "0,1" });
  assert.equal((await b.wait("lit")).key, "0,1");
  a.say({ t: "lit", key: "0,1" });
  b.say({ t: "lit", key: "0,1" });
  assert.deepEqual((await a.wait("chorus")).ids, [w.id, wb.id]);
  b.say({ t: "lit", key: "nonsense" });
  const c = await s.client({ room: w.room });
  assert.deepEqual((await c.wait("welcome")).lit, ["0,1"]);
  await s.close();
});

test("races gather, start and are timed by the server", async () => {
  const s = await boot();
  const a = await s.client({}), w = await a.wait("welcome"), b = await s.client({ room: w.room });
  const wb = await b.wait("welcome");
  a.say({ t: "race", from: [0, 0], to: [0, -20], name: "too short" });
  a.say({ t: "race", from: [0, 0], to: [10, -1200], name: "Quill Light" });
  const r = (await b.wait("race")).race!;
  assert.equal(r.name, "Quill Light");
  b.say({ t: "raceIn", id: r.id });
  assert.deepEqual((await a.wait("race", (m) => m.race?.riders.length === 2)).race!.riders, [w.id, wb.id]);
  s.rooms.rooms.get(w.room)!.race!.go -= 40; // skip ahead
  b.say({ t: "raceDone", id: r.id, time: 1 }); // a lie: the server's own clock wins
  const done = (await a.wait("race", (m) => m.race?.results.length === 1)).race!;
  assert.ok(done.results[0].time > 25, String(done.results[0].time));
  await s.close();
});

test("garbage does not hurt", async () => {
  const s = await boot();
  const a = await s.client({}), w = await a.wait("welcome"), b = await s.client({ room: w.room });
  await b.wait("welcome");
  a.ws.send("{");
  a.ws.send("null");
  a.ws.send(JSON.stringify({ t: "race", from: null, to: "x" }));
  a.ws.send(new Uint8Array([1, 2, 3]));
  const bad = new Uint8Array(MOTION_BYTES + 1); bad[0] = KIND_MOTION; new DataView(bad.buffer).setFloat64(11, NaN); a.ws.send(bad);
  a.say({ t: "call", n: 3 });
  assert.equal((await b.wait("call")).n, 3);
  assert.equal(b.bin.length, 0);
  await s.close();
});

test("a room reborn after a restart takes its clock from the returning rider", async () => {
  const s = await boot();
  const a = await s.client({ room: "MORELA", clock: 3000 });
  assert.ok(Math.abs((await a.wait("welcome")).clock - 3000) < 1);
  await s.close();
});
