/** The dunes exist twice: in TypeScript for physics, in GLSL for drawing. This checks that they are the same dunes. */
import { launch, watch } from "./browser.mjs";
const b = await launch(), page = await b.newPage({ viewport: { width: 320, height: 200 } }), log = watch(page, "parity");
await page.goto((process.env.URL ?? "http://localhost:5173") + "/r/MORELA?debug");
await page.waitForFunction(() => window.ebb?.frames > 3, null, { timeout: 40000 });
const rows = await page.evaluate(() => [[0, 0], [300, -5000], [-2600, -48000], [9000, -400000]].map(([x, z]) => {
  ebb.debug.go(x, z); ebb.debug.step(3);
  const { heights, wx, wz, n } = ebb.stage.probe(64, 900);
  let worst = 0, sum = 0;
  const lo = Math.min(...heights), hi = Math.max(...heights);
  for (let i = 0; i < n * n; i++) { const e = Math.abs(heights[i] - ebb.stage.terrain.sample(wx[i], wz[i], { y: 0, dx: 0, dz: 0, h: 0, a: 0, b: 0 }).h); worst = Math.max(worst, e); sum += e; }
  return { at: `${x},${z}`, relief: `${lo.toFixed(1)}..${hi.toFixed(1)} m`, worstCm: +(worst * 100).toFixed(3), meanCm: +((sum / n / n) * 100).toFixed(3) };
}));
console.table(rows);
if (log.length) console.log(log.join("\n"));
await b.close();
const pass = rows.every((r) => r.worstCm < 3 && r.relief !== "0.0..0.0 m");
console.log(pass ? "parity ok" : "PARITY FAILED");
process.exit(pass ? 0 : 1);
