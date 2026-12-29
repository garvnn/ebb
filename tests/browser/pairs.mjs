/** Every rider on every board in every paint, ridden for a moment in the real game: nothing may break, vanish or fly apart. */
import { launch, watch } from "./browser.mjs";
const b = await launch(), page = await b.newPage({ viewport: { width: 640, height: 360 } }), log = watch(page, "pairs");
await page.goto((process.env.URL ?? "http://localhost:5173") + "/?debug");
await page.waitForFunction(() => window.ebb?.frames > 3, null, { timeout: 60000 });
const r = await page.evaluate(async () => {
  const thumbs = [...document.querySelectorAll(".thumb")].map((n) => n.getAttribute("aria-label")), bad = [], g = ebb;
  g.ride(); g.auto = true;
  const ids = (k) => [...g.ui.picker.thumbs.keys()].filter((x) => x.startsWith(k)).map((x) => x.split(":")[1]);
  let pairs = 0, frames = 0, worst = 0, widest = 0;
  const start = g.stage.gl.info.memory.geometries;
  for (const rider of ids("rider")) for (const board of ids("board")) {
    for (let paint = 0; paint < 4; paint++) {
      const t = performance.now();
      g.wear({ rider, board, paint });
      worst = Math.max(worst, performance.now() - t);
      if (g.model.def.id !== rider || g.model.deck.id !== board || g.model.paint !== paint) bad.push(`${rider}+${board}: not worn`);
      g.debug.step(paint ? 3 : 45); frames += paint ? 3 : 45;
      const m = g.model, d = Math.hypot(m.headPos.x + g.stage.ox - g.view.x, m.headPos.y + g.stage.oy - g.view.y, m.headPos.z + g.stage.oz - g.view.z);
      if (!(d > 0.4 && d < 2.8)) bad.push(`${rider}+${board}: head is ${d.toFixed(2)} m from the board`);
      for (const { c } of m.cloths) { const p = c.mesh.geometry.attributes.position.array; for (let i = 0; i < p.length; i++) { if (!Number.isFinite(p[i])) { bad.push(`${rider}+${board}: cloth broke`); break; } widest = Math.max(widest, Math.abs(p[i])); } }
    }
    const v = g.view; g.stage.draw(v.x, v.y, v.z, g.body.speed);
    pairs++;
  }
  return { cards: thumbs.length, pairs, frames, "slowest change ms": Math.round(worst), "farthest cloth m": +widest.toFixed(2), "geometries left behind": g.stage.gl.info.memory.geometries - start, bad: [...new Set(bad)].slice(0, 8) };
});
console.log(r, log.slice(0, 6).join("\n") || "no console problems");
await b.close();
const pass = r.pairs === 42 && !r.bad.length && !log.length && r["farthest cloth m"] < 5;
console.log(pass ? "pairs ok" : "PAIRS FAILED");
process.exit(pass ? 0 : 1);
