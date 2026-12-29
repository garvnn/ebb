/** A long ride at many times normal speed, watching for leaks, errors and numbers that go bad: node tests/browser/soak.mjs [minutes] */
import { launch, watch } from "./browser.mjs";
const minutes = +(process.argv[2] ?? 15), b = await launch(), page = await b.newPage({ viewport: { width: 640, height: 360 } }), log = watch(page, "soak"), cdp = await page.context().newCDPSession(page);
await page.goto((process.env.URL ?? "http://localhost:5173") + "/?debug");
await page.waitForFunction(() => window.ebb?.frames > 3, null, { timeout: 60000 });
await page.evaluate(() => { ebb.stage.setSeed(4242); ebb.ride(); ebb.auto = true; });
const rows = [], parts = 6;
for (let i = 0; i < parts; i++) {
  const ms = await page.evaluate((n) => { const t = performance.now(); let bad = 0, worst = 0; for (let k = 0; k < n; k++) { const s = performance.now(); ebb.session.setClock((window.__c = (window.__c ?? 542) + 1 / 60)); ebb.debug.step(1); const W = (window.__w ??= { night: 0, tide: 0, dust: 0 }), S = ebb.stage; W.night = Math.max(W.night, S.atmo.night); W.tide = Math.max(W.tide, S.world.presence); W.dust = Math.max(W.dust, S.weather.dust); worst = Math.max(worst, performance.now() - s); if (k % 240 === 0) { const v = ebb.view; ebb.stage.draw(v.x, v.y, v.z, ebb.body.speed); } const B = ebb.body; if (!Number.isFinite(B.x + B.y + B.z + B.vx)) bad++; } if (bad) throw new Error("not finite"); return [(performance.now() - t) / n, worst]; }, Math.round((minutes * 3600) / parts));
  await cdp.send("HeapProfiler.collectGarbage");
  rows.push(await page.evaluate(([ms, worst]) => ({ km: +(-ebb.body.z / 1000).toFixed(1), clock: Math.round(ebb.session.clock), "ms/step": +ms.toFixed(2), "worst ms": +worst.toFixed(1), heapMB: +(performance.memory.usedJSHeapSize / 1e6).toFixed(1), geometries: ebb.stage.gl.info.memory.geometries, textures: ebb.stage.gl.info.memory.textures, cells: ebb.stage.places.cells.size, glass: document.querySelector(".glass span").textContent }), ms));
}
console.table(rows);
const a = rows[1], z = rows.at(-1), leak = z.heapMB > a.heapMB * 1.35 + 5 || z.geometries > a.geometries + 5 || z.textures > a.textures + 5;
const seen = await page.evaluate(() => window.__w);
console.log(`weather met: night ${seen.night.toFixed(2)}, tide ${seen.tide.toFixed(2)}, sandstorm ${seen.dust.toFixed(2)}`);
console.log(log.length ? log.slice(0, 6).join("\n") : "no console problems");
console.log(leak ? "LEAK SUSPECTED" : "soak ok");
await b.close();
process.exit(leak || log.length ? 1 : 0);
