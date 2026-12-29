/** Where the time goes: startup, then CPU per frame split by stage, at full speed and with the CPU slowed like a phone. */
import { launch, watch } from "./browser.mjs";
const url = (process.env.URL ?? "http://localhost:5173") + "/r/MORELA?debug", q = process.argv[2] ?? "medium";
const b = await launch();
const one = async (slow) => {
  const ctx = await b.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2 });
  await ctx.addInitScript((q) => { localStorage.setItem("ebb.save.1", JSON.stringify({ quality: q, rides: 1 })); window.__t0 = performance.now(); }, q);
  const page = await ctx.newPage(), log = watch(page, "perf"), cdp = await ctx.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: slow });
  await page.goto(url);
  await page.waitForFunction(() => window.ebb?.frames > 3, null, { timeout: 60000 });
  const boot = await page.evaluate(() => Math.round(performance.now()));
  await page.evaluate(() => {
    const g = ebb, S = g.stage, T = (window.__T = {}), wrap = (o, k, n) => { const f = o[k].bind(o); o[k] = (...a) => { const t = performance.now(), r = f(...a); const e = (T[n] ??= [0, 0, 0]), d = performance.now() - t; e[0] += d; e[1]++; e[2] = Math.max(e[2], d); return r; }; };
    g.ride(); g.auto = true;
    wrap(g, "advance", "advance"); wrap(S, "draw", " draw"); wrap(S, "live", "  world"); wrap(g, "simulate", "  physics"); wrap(g.model, "update", "  rider"); wrap(g.wake, "flush", "  wake"); wrap(S.eye, "update", "  camera"); wrap(S.places, "update", "    places"); wrap(S.dunes, "update", "    dunes lod"); wrap(g, "overlay", "  overlay"); wrap(g, "findLights", "  lights"); wrap(g, "spindrift", "  spindrift"); wrap(g.sound, "update", "  sound"); wrap(g.fx, "ride", "  spray");
    window.__f0 = g.frames; window.__s0 = performance.now();
  });
  await page.waitForTimeout(6000);
  const r = await page.evaluate(() => ({ fps: +((ebb.frames - __f0) / ((performance.now() - __s0) / 1000)).toFixed(1), tris: ebb.stage.stats.triangles, calls: ebb.stage.stats.calls, scale: +ebb.stage.governor.scale.toFixed(2), T: Object.fromEntries(Object.entries(__T).map(([k, v]) => [k, `${(v[0] / v[1]).toFixed(2)} ms avg, ${v[2].toFixed(1)} max`])) }));
  console.log(`\nCPU slowed x${slow}, quality ${q}: ready in ${boot} ms, ${r.fps} fps at scale ${r.scale}, ${(r.tris / 1000).toFixed(0)}k triangles, ${r.calls} draws`);
  console.table(r.T);
  if (log.length) console.log(log.slice(0, 4).join("\n"));
  await ctx.close();
};
await one(1); await one(5);
await b.close();
