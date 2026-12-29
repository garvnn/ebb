/**
 * Rides every rider on every board down the same dunes and compares what comes out. A pairing should be good
 * at something and bad at something else: this fails if one is better than another at everything, if any of
 * them cannot be ridden, or if a stat on a card does not show up on the sand.
 */
import { Autopilot, Body, type GroundSample, newInput, STEP, type Tune } from "../../src/rider/body.ts";
import { BOARDS } from "../../src/rider/boards.ts";
import { CAST } from "../../src/rider/cast.ts";
import { tuneFor } from "../../src/rider/loadout.ts";
import { Terrain } from "../../src/world/terrain.ts";

const minutes = Number(process.argv[2] ?? 1.5), seeds = [7, 42, 1337], worlds = seeds.map((s) => new Terrain(s));
interface Row { rider: string; board: string; speed: number; top: number; air: number; tricks: number; clean: number; falls: number; stall: number; carve: number; hold: number; climb: number; start: number; hop: number; whirl: number; save: number; soft: number; crust: number; coral: number; wet: number }

const flat = (slope: number, b = 0, wet = 0) => ({ sample: (_x: number, z: number, o: GroundSample) => { o.y = slope * z; o.dx = 0; o.dz = slope; o.h = 0; o.a = 0; o.b = b; o.wet = wet; return o; } });
/** Speed after eight seconds on one kind of ground. */
const glide = (t: Tune, slope: number, b: number, wet: number) => { const r = new Body(flat(slope, b, wet), t), i = newInput(); r.spawn(0, 0, 0, 0, 15); for (let k = 0; k < 8 / STEP; k++) r.step(i); return r.speed; };

const ride = (rider: string, board: string): Row => {
  const t = tuneFor(rider, board), sp: number[] = [];
  let air = 0, tricks = 0, clean = 0, lands = 0, falls = 0, stall = 0, dist = 0;
  worlds.forEach((w, k) => {
    const b = new Body(w, t), pilot = new Autopilot(1, seeds[k]);
    b.spawn((seeds[k] * 37) % 4000, 0, 0, 0, 10);
    for (let i = 0, n = Math.round((minutes * 60) / STEP); i < n; i++) {
      b.step(pilot.update(b, STEP));
      if (i % 24 === 0) sp.push(b.speed);
      if (b.speed < 5) stall += STEP;
      if (b.mode === "air") air += STEP;
      for (const e of b.events) { if (e.t === "tumble") falls++; if (e.t === "land") { lands++; if (e.clean) clean++; tricks += e.flips + e.spins; } }
      b.events.length = 0;
      if (!Number.isFinite(b.x + b.y + b.z + b.yaw)) throw new Error(`${rider}+${board} went non-finite`);
    }
    dist -= b.z;
  });
  sp.sort((a, b) => a - b);
  const total = minutes * 60 * seeds.length;
  // On a plain slope: turn 60 degrees across it at 24 m/s. How long does the motion take to follow, and what is left?
  const c = new Body(flat(0.2), t), i = newInput();
  c.spawn(0, 0, 0, 0, 24);
  i.steer = 1;
  let carve = 0;
  while (carve < 4 && Math.atan2(c.vx, -c.vz) < 1.05) { c.step(i); carve += STEP; }
  const hold = c.speed / 24;
  // Coast up a rise from 24 m/s and see how far it carries.
  const u = new Body(flat(-0.22), t);
  u.spawn(0, 0, 0, 0, 24);
  while (u.vz < -8) u.step(newInput());
  const climb = -u.z;
  // From a crawl, how long to 22 m/s down a good face?
  const a = new Body(flat(0.34), t);
  a.spawn(0, 0, 0, 0, 3);
  let start = 0;
  while (start < 15 && a.speed < 22) { a.step(newInput()); start += STEP; }
  // One full spring off a plain slope: seconds in the air, and how much of a turn fits in it.
  const j = new Body(flat(0.2), t), p = newInput();
  j.spawn(0, 0, 0, 0, 24);
  p.press = true;
  for (let k = 0; k < 0.7 / STEP; k++) j.step(p);
  p.press = false; p.pitch = -1;
  let hop = 0;
  j.step(p);
  while (j.mode === "air" && hop < 5) { j.step(p); hop += STEP; }
  const whirl = (hop - 0.2) * (t.flipRate + t.spinRate) / 2 / 6.283;
  return { rider, board, hop, whirl, save: t.landSoft, soft: glide(t, 0.52, 0, 0), crust: glide(t, 0.2, -0.6, 0), coral: glide(t, 0.2, 0.6, 0), wet: glide(t, 0.2, 0, 1), speed: dist / total, top: sp[Math.floor(sp.length * 0.95)], air: air / total, tricks: tricks / (minutes * seeds.length), clean: clean / lands, falls: falls / (minutes * seeds.length), stall: stall / total, carve, hold, climb, start };
};

const rows = CAST.flatMap((r) => BOARDS.map((b) => ride(r.id, b.id)));
const f = (v: number, d = 1) => v.toFixed(d).padStart(6);
console.log("rider   board     m/s   p95   air%  trick/m clean% fall/m stall%  60deg s  kept%  climb m  0-22 s   hop s  turns  tilt   soft crust coral   wet");
for (const r of rows) console.log(`${r.rider.padEnd(7)} ${r.board.padEnd(7)}${f(r.speed)}${f(r.top)} ${f(r.air * 100, 0)} ${f(r.tricks)} ${f(r.clean * 100, 0)} ${f(r.falls, 2)} ${f(r.stall * 100)}   ${f(r.carve, 2)}  ${f(r.hold * 100, 0)}  ${f(r.climb, 0)}  ${f(r.start, 2)}  ${f(r.hop, 2)} ${f(r.whirl, 2)} ${f(r.save, 2)} ${f(r.soft)}${f(r.crust)}${f(r.coral)}${f(r.wet)}`);

let bad = 0;
const fail = (m: string) => { bad++; console.log("  ! " + m); };
// Higher is better in every column. A lead has to be worth noticing to count.
const good = (r: Row) => [r.speed / 30, r.top / 45, r.air / 0.35, r.tricks / 12, r.clean / 0.8, 1 - r.falls * 0.2, 1.4 / r.carve, r.climb / 70, 5 / r.start, r.hop / 2, r.whirl / 2, r.save * 2, r.soft / 40, r.crust / 30, r.coral / 30, r.wet / 30];
const beats = (a: Row, b: Row) => { const A = good(a), B = good(b); return A.every((v, i) => v >= B[i] - 0.004) && A.some((v, i) => v > B[i] + 0.02); };
for (const a of rows) for (const b of rows) if (a !== b && beats(a, b)) fail(`${a.rider}+${a.board} is better than ${b.rider}+${b.board} at everything`);
for (const r of rows) { if (r.stall > 0.03) fail(`${r.rider}+${r.board} stalls`); if (r.falls > 2.2) fail(`${r.rider}+${r.board} falls too often`); if (r.air < 0.14) fail(`${r.rider}+${r.board} hardly leaves the ground`); }
const mean = (k: "rider" | "board", id: string) => { const m = rows.filter((r) => r[k] === id).map(good); return m[0].map((_, i) => m.reduce((s, v) => s + v[i], 0) / m.length); };
for (const [k, ids] of [["rider", CAST.map((c) => c.id)], ["board", BOARDS.map((b) => b.id)]] as const) {
  console.log(`\nby ${k}   speed   top   air trick clean  safe  turn climb start   hop whirl  tilt  soft crust coral   wet`);
  const M = ids.map((id) => mean(k, id));
  ids.forEach((id, i) => console.log(`${id.padEnd(8)}${M[i].map((v) => f(v, 2)).join("")}   ${M[i].map((v, c) => (M.every((m) => m[c] <= v) ? "best" : "")).filter(Boolean).length} firsts`));
  ids.forEach((a, i) => ids.forEach((b, j) => { if (i !== j && M[i].every((v, c) => v >= M[j][c])) fail(`${a} outclasses ${b}`); }));
}
// Distance covered is what most people will compare. Keep the spread worth choosing over, but not decisive.
const v = rows.map((r) => r.speed), lo = Math.min(...v), hi = Math.max(...v);
console.log(`\ndownhill speed ${lo.toFixed(1)} to ${hi.toFixed(1)} m/s across ${rows.length} pairings`);
if (hi / lo > 1.42) fail("the fastest pairing leaves the slowest too far behind to ride together");
if (bad) { console.log(`\n${bad} check(s) failed`); process.exit(1); }
console.log("\nbalance checks passed");
