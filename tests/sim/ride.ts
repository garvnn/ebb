/**
 * Headless ride: sends autopilots down several seeds and reports whether the terrain and physics tuning
 * still produce a good run. This is the fast feedback loop for feel: change a constant, run, compare.
 */
import { Autopilot, Body, STEP } from "../../src/rider/body.ts";
import { Terrain } from "../../src/world/terrain.ts";

const minutes = Number(process.argv[2] ?? 4);
const seeds = [1, 7, 42, 1337, 90210, 555];
const pct = (a: number[], p: number) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
let failed = 0;

for (const skill of [1, 0]) {
  console.log(skill ? "\n-- plays with the button (pump, pop, tricks)" : "\n-- only steers");
  for (const seed of seeds) {
    const t = new Terrain(seed);
    const b = new Body(t);
    b.spawn(seed * 37 % 4000, 0, 0, 0, 10);
    const pilot = new Autopilot(skill, seed);
    const speeds: number[] = [], airs: number[] = [];
    let stall = 0, tumbles = 0, jumps = 0, airTotal = 0, flow = 0, maxGap = 0, clean = 0, tricks = 0, maxImpact = 0;
    const n = Math.round((minutes * 60) / STEP);
    for (let i = 0; i < n; i++) {
      b.step(pilot.update(b, STEP));
      if (i % 12 === 0) speeds.push(b.speed);
      if (b.speed < 5) stall += STEP;
      if (b.mode === "air") { airTotal += STEP; maxGap = Math.max(maxGap, b.y - t.height(b.x, b.z)); }
      flow += b.flow;
      for (const e of b.events) {
        if (e.t === "tumble") tumbles++;
        if (e.t === "jump") jumps++;
        if (e.t === "land") { airs.push(e.air); maxImpact = Math.max(maxImpact, e.impact); if (e.clean) clean++; if (e.flips + e.spins > 0) tricks++; }
      }
      b.events.length = 0;
      if (!Number.isFinite(b.x + b.y + b.z + b.vx + b.yaw)) throw new Error("simulation went non-finite, seed " + seed);
    }
    speeds.sort((a, b) => a - b);
    airs.sort((a, b) => a - b);
    const big = airs.filter((a) => a > 1).length;
    console.log(
      `seed ${String(seed).padEnd(6)} speed p5/50/95/max ${[0.05, 0.5, 0.95, 1].map((p) => pct(speeds, p).toFixed(0)).join("/")} m/s` +
      `  air ${(100 * airTotal / (minutes * 60)).toFixed(0)}%  >1s hops/min ${(big / minutes).toFixed(1)}  longest ${(airs.at(-1) ?? 0).toFixed(1)}s  peak ${maxGap.toFixed(0)}m` +
      `  impact ${maxImpact.toFixed(0)}  jumps ${jumps} tricks ${tricks} clean ${(100 * clean / Math.max(1, airs.length)).toFixed(0)}%  tumbles ${tumbles}  stall ${stall.toFixed(1)}s  flow ${(flow / n).toFixed(2)}  ${(-b.z / 1000).toFixed(1)}km`,
    );
    if (stall > minutes * 60 * 0.03) { failed++; console.log("  ! stalls too much"); }
    if (tumbles > minutes * 3) { failed++; console.log("  ! crashes too much"); }
    if (skill && big / minutes < 2) { failed++; console.log("  ! not enough air"); }
  }
}
if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nride checks passed");
