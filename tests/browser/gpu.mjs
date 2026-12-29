/**
 * What a frame really costs the graphics chip, free of the display's 60 Hz: draws many frames back to back and
 * waits for each. Also lists where the triangles go. node tests/browser/gpu.mjs [1280x720] [dpr]
 */
import { launch } from "./browser.mjs";
const [w, h] = (process.argv[2] ?? "1280x720").split("x").map(Number), dpr = +(process.argv[3] ?? 1), b = await launch(), rows = {};
let where;
for (const q of ["low", "medium", "high"]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
  await ctx.addInitScript((q) => localStorage.setItem("ebb.save.1", JSON.stringify({ quality: q, rides: 1 })), q);
  const page = await ctx.newPage();
  await page.goto((process.env.URL ?? "http://localhost:5173") + "/?debug");
  await page.waitForFunction(() => window.ebb?.frames > 3, null, { timeout: 60000 });
  const r = await page.evaluate(async () => {
    const g = ebb, S = g.stage, gl = S.gl.getContext(), px = new Uint8Array(4), T = [], tri = [];
    S.setSeed(4242); g.debug.go(0, -600, 2, 20); g.ride(); g.auto = true;
    g.frame = () => {}; // the display loop stops; this one takes over
    await new Promise((r) => setTimeout(r, 200));
    for (let i = 0; i < 420; i++) {
      g.debug.step(6);
      const v = g.view, t = performance.now();
      S.draw(v.x, v.y, v.z, g.body.speed);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      if (i > 20) { T.push(performance.now() - t); tri.push(S.stats.triangles); }
    }
    T.sort((a, b) => a - b); tri.sort((a, b) => a - b);
    const by = {};
    S.scene.traverseVisible((o) => { const G = o.geometry; if (!G) return; const n = (G.drawRange.count !== Infinity ? G.drawRange.count : (G.index ?? G.attributes.position).count) / 3 * (o.isInstancedMesh ? o.count : G.isInstancedBufferGeometry ? G.instanceCount : 1); if (n > 9000) by[o.name || o.material.name || o.type] = (by[o.name || o.material.name || o.type] ?? 0) + Math.round(n / 1000); });
    return { row: { "ms typical": +T[T.length >> 1].toFixed(1), "ms worst 1%": +T[Math.floor(T.length * 0.99)].toFixed(1), "k triangles": Math.round(tri[tri.length >> 1] / 1000), "k most": Math.round(tri.at(-1) / 1000), draws: S.stats.calls, pixels: `${S.gl.domElement.width}x${S.gl.domElement.height}` }, by };
  });
  rows[q] = r.row; where = r.by;
  await ctx.close();
}
console.table(rows);
console.log("k triangles by thing, high:", where);
await b.close();
