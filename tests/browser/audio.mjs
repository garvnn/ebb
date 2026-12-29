/**
 * Renders the soundscape offline and reports loudness, so levels are set by measurement, not by hope.
 * Kinds of ground are measured without music, against "plain sand": each should differ in pitch or level.
 */
import { writeFileSync } from "node:fs";
import { launch, watch } from "./browser.mjs";
const out = process.argv[2], b = await launch(), page = await b.newPage(), log = watch(page, "audio");
await page.goto((process.env.URL ?? "http://localhost:5173") + "/favicon.svg");
const res = await page.evaluate(async () => {
  const { Sound } = await import("/src/audio/audio.ts");
  const base = { speed: 30, slip: 0.2, brake: 0, mode: "ground", sail: 0, wet: 0, flow: 0.5, dust: 0, tod: 0.7, night: 0, tide: 0, kelp: 0, height: 0, lean: 0.2, soft: 0, crust: 0, coral: 0, size: 0, beside: 0, side: 0 };
  const scenes = {
    "music only": [{ speed: 0, slip: 0, flow: 0.2 }, () => {}, [0.7, 0]], cruising: [{}, () => {}], "plain sand": [{ slip: 0.4 }, () => {}, [0, 0.85]], "hard carve": [{ slip: 0.9, speed: 36 }, () => {}], "soft sand": [{ soft: 1, slip: 0.4 }, () => {}, [0, 0.85]], "salt crust": [{ crust: 1, slip: 0.4 }, () => {}, [0, 0.85]], coral: [{ coral: 1, slip: 0.4 }, () => {}, [0, 0.85]], "held carve": [{ lean: 1, slip: 0.1, speed: 36, flow: 1 }, () => {}, [0, 0.85]], "short board": [{ size: -1 }, () => {}, [0, 0.85]], "long board": [{ size: 1 }, () => {}, [0, 0.85]], "friend beside": [{ beside: 1, side: -0.7 }, () => {}, [0, 0.85]],
    landings: [{ mode: "air" }, (s, i) => { const on = { soft: 0, crust: 0, coral: 0, wet: 0 }; on[["soft", "crust", "coral", "wet"][Math.floor(i / 15) % 4]] = 1; if (i % 15 === 0) s.land(16, true, 0, 1, on, 0.9); if (i % 15 === 7) s.jump(1, false, on, -1); }],
    "in the air": [{ mode: "air", sail: 1, speed: 34 }, () => {}],
    "sand storm": [{ dust: 1, speed: 32 }, () => {}], "ghost tide": [{ wet: 1, tide: 1, night: 1, tod: 0, speed: 34 }, () => {}], "rail": [{ mode: "rail", speed: 28 }, () => {}],
    busy: [{ speed: 40, slip: 0.6, flow: 1 }, (s, i) => { if (i % 40 === 10) s.jump(1, true); if (i % 40 === 30) { s.land(18, true); s.trick(3); } if (i % 6 === 0) s.glass(i / 6, false); if (i === 100) s.lamp(); if (i === 140) s.chorus(); if (i % 50 === 20) s.bell(1, 0); if (i % 9 === 0) s.rib(i / 9, 0.5); if (i % 70 === 0) s.call([0, 2, 4], 0, 1); }],
  };
  const out = {};
  await Promise.all(Object.entries(scenes).map(async ([name, [o, f, vol]]) => {
    const sec = 12, ctx = new OfflineAudioContext(2, 44100 * sec, 44100), s = new Sound();
    s.build(ctx); s.setVolumes(...(vol ?? [0.7, 0.85]), false);
    for (let i = 1; i < sec * 20; i++) ctx.suspend(i / 20).then(() => { s.update({ ...base, ...o }, true); f(s, i); ctx.resume(); });
    const buf = await ctx.startRendering(), L = buf.getChannelData(0), R = buf.getChannelData(1);
    let sum = 0, peak = 0, clip = 0, bad = 0, n = 0;
    for (let i = 44100 * 2; i < L.length; i++) { const l = L[i], r = R[i]; if (!Number.isFinite(l + r)) bad++; sum += (l * l + r * r) / 2; n++; const p = Math.max(Math.abs(l), Math.abs(r)); peak = Math.max(peak, p); if (p > 0.999) clip++; }
    let zc = 0; for (let i = 44100 * 2 + 1; i < L.length; i++) if (L[i] >= 0 !== L[i - 1] >= 0) zc++;
    // Energy above 2.5 kHz and between 400 and 1200 Hz: where brittle and hollow ground live.
    const band = (lo, hi) => { let a = 0, b = 0, e = 0; const ka = 1 - Math.exp(-2 * Math.PI * hi / 44100), kb = 1 - Math.exp(-2 * Math.PI * lo / 44100); for (let i = 44100 * 2; i < L.length; i++) { a += (L[i] - a) * ka; b += (a - b) * kb; e += (a - b) ** 2; } return +(10 * Math.log10(e / n)).toFixed(1); };
    out[name] = { "bright dB": band(2500, 20000), "mid dB": band(400, 1200), "pitch Hz": Math.round(zc / 2 / (sec - 2)), "rms dB": +(10 * Math.log10(sum / n)).toFixed(1), "peak dB": +(20 * Math.log10(peak)).toFixed(1), clipped: clip, bad };
  }));
  return out;
});
console.table(res);
if (log.length) console.log(log.slice(0, 5).join("\n"));
await b.close();
const bad = Object.entries(res).filter(([, v]) => v.bad || v.clipped > 20 || v["rms dB"] < -45 || v["rms dB"] > -9);
console.log(bad.length ? `CHECK LEVELS: ${bad.map((x) => x[0])}` : "levels ok");
if (out) writeFileSync(out, JSON.stringify(res, null, 1));
