/**
 * Company for testing alone: riders with the real physics, talking the real protocol.
 *   npm run bots -- MORELA 5
 * joins room MORELA with five of them. They wait for you, then ride near you. Ctrl+C sends them home.
 */
import { WebSocket } from "ws";
import { KIND_MOTION, KIND_SNAPSHOT, MOTION_BYTES, newMotion, PROTOCOL, readMotion, SEND_HZ, type ServerMsg, writeMotion } from "../shared/protocol.ts";
import { hashString } from "../src/core/math.ts";
import { Autopilot, Body, STEP } from "../src/rider/body.ts";
import { BOARDS } from "../src/rider/boards.ts";
import { CAST } from "../src/rider/cast.ts";
import { tuneFor } from "../src/rider/loadout.ts";
import { Terrain } from "../src/world/terrain.ts";

const [code = "MORELA", count = "3"] = process.argv.slice(2), room = code.toUpperCase(), seconds = Number(process.env.SECONDS ?? 0);
const url = (process.env.URL ?? "http://localhost:5173").replace(/^http/, "ws") + "/ws";
const NAMES = ["Wren", "Tamsin", "Bo", "Ilse", "Marlow", "Juno", "Pike"], ground = new Terrain(hashString(room)), MODE = { ground: 0, air: 1, rail: 2, tumble: 3 } as const;

const ride = (i: number) => new Promise<void>((done) => {
  const ws = new WebSocket(url), rider = CAST[(i + 1) % CAST.length], board = BOARDS[(i * 2 + 1) % BOARDS.length], b = new Body(ground, tuneFor(rider.id, board.id)), pilot = new Autopilot(0.5 + 0.5 * ((i * 7) % 5) / 4, i + 1), m = newMotion(), seen = newMotion();
  const out = new Uint8Array(MOTION_BYTES + 1), view = new DataView(out.buffer, 1), bots = new Set<number>();
  let clock = 0, at = 0, lead: { x: number; z: number; vx: number; vz: number } | null = null, riding = false, acc = 0, last = performance.now(), me = 0;
  out[0] = KIND_MOTION;
  const now = () => clock + (performance.now() - at) / 1000;
  const label = (id: number, name: string) => { if (NAMES.includes(name)) bots.add(id); else bots.delete(id); };
  ws.on("open", () => ws.send(JSON.stringify({ t: "hello", v: PROTOCOL, room, name: NAMES[i % NAMES.length], rider: rider.id, board: board.id, paint: i % 4 })));
  ws.on("message", (raw: Buffer, binary: boolean) => {
    if (binary) {
      if (raw[0] !== KIND_SNAPSHOT) return;
      for (let k = 0; k < raw[1]; k++) {
        const o = 2 + k * (MOTION_BYTES + 1);
        if (bots.has(raw[o])) continue;
        const f = readMotion(new DataView(raw.buffer, raw.byteOffset + o + 1, MOTION_BYTES), 0, seen);
        lead = { x: f.x, z: f.z, vx: f.vx, vz: f.vz };
      }
      return;
    }
    const s = JSON.parse(raw.toString()) as ServerMsg;
    if (s.t === "no") { console.error(`Room ${room} said no: ${s.why}`); ws.close(); }
    if (s.t === "welcome") { me = s.id; clock = s.clock; at = performance.now(); s.players.forEach((p) => label(p.id, p.name)); console.log(`${NAMES[i % NAMES.length]} is in ${s.room}`); }
    if (s.t === "join" || s.t === "look") label(s.p.id, s.p.name);
    if (s.t === "call" && !bots.has(s.id)) setTimeout(() => ws.readyState === 1 && ws.send(JSON.stringify({ t: "call", n: i % 5 })), 500 + i * 260);
  });
  const tick = setInterval(() => {
    const t = performance.now(), dt = Math.min(0.25, (t - last) / 1000);
    last = t;
    if (!me || !lead || ws.readyState !== 1) return;
    const side = ((i % 2 ? 1 : -1) * (1 + (i >> 1))) * 11;
    if (!riding || Math.hypot(b.x - lead.x, b.z - lead.z) > 420) { b.spawn(lead.x + side, lead.z + 24 + i * 7, 0, 3, Math.max(12, Math.hypot(lead.vx, lead.vz))); riding = true; }
    for (acc += dt; acc >= STEP; acc -= STEP) {
      pilot.targetX = lead.x + side;
      const a = pilot.update(b, STEP), ahead = lead.z - b.z;
      a.brake = b.mode === "ground" && ahead > 45;
      if (a.brake) a.press = false;
      b.step(a);
      b.events.length = 0;
    }
    Object.assign(m, { t: now(), x: b.x, y: b.y, z: b.z, vx: b.vx, vy: b.vy, vz: b.vz, qx: b.q.x, qy: b.q.y, qz: b.q.z, qw: b.q.w, flipV: b.flipV, spinV: b.spinV, lean: b.lean, crouch: b.crouch, sail: b.sail, slip: b.slip, brake: b.brake, flow: b.flow, mode: MODE[b.mode] });
    m.seq = (m.seq + 1) & 0xffff;
    writeMotion(view, 0, m);
    ws.send(out);
  }, 1000 / SEND_HZ);
  const leave = () => { if (ws.readyState === 1) ws.send(JSON.stringify({ t: "bye" })); };
  process.on("SIGINT", leave);
  if (seconds) setTimeout(leave, seconds * 1000);
  ws.on("error", (e) => console.error(`Could not reach ${url}: ${e.message}`));
  ws.on("close", () => { clearInterval(tick); done(); });
});
await Promise.all(Array.from({ length: Math.min(7, Math.max(1, Number(count))) }, (_, i) => ride(i)));
process.exit(0);
