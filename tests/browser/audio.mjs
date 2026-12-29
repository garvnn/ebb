/** Renders the soundscape offline and reports loudness, so levels are set by measurement, not by hope. */
import { writeFileSync } from "node:fs";
import { launch, watch } from "./browser.mjs";
const out = process.argv[2], b = await launch(), page = await b.newPage(), log = watch(page, "audio");
await page.goto((process.env.URL ?? "http://localhost:5173") + "/favicon.svg");
const res = await page.evaluate(async () => {
  const { Sound } = await import("/src/audio/audio.ts");
  const base = { speed: 30, slip: 0.2, brake: 0, mode: "ground", sail: 0, wet: 0, flow: 0.5, dust: 0, tod: 0.7, night: 0, tide: 0, kelp: 0, height: 0 };
  const scenes = {
    "music only": [{ speed: 0, slip: 0, flow: 0.2 }, () => {}, [0.7, 0]], cruising: [{}, () => {}], "hard carve": [{ slip: 0.9, speed: 36 }, () => {}], "in the air": [{ mode: "air", sail: 1, speed: 34 }, () => {}],
    "sand storm": [{ dust: 1, speed: 32 }, () => {}], "ghost tide": [{ wet: 1, tide: 1, night: 1, tod: 0, speed: 34 }, () => {}], "rail": [{ mode: "rail", speed: 28 }, () => {}],
    busy: [{ speed: 40, slip: 0.6, flow: 1 }, (s, i) => { if (i % 40 === 10) s.jump(1, true); if (i % 40 === 30) { s.land(18, true); s.trick(3); } if (i % 6 === 0) s.glass(i / 6, false); if (i === 100) s.lamp(); if (i === 140) s.chorus(); if (i % 50 === 20) s.bell(1, 0); if (i % 9 === 0) s.rib(i / 9, 0.5); if (i % 70 === 0) s.call([0, 2, 4], 0, 1); }],
  };
  const out = {};
  for (const [name, [o, f, vol]] of Object.entries(scenes)) {
    const sec = 12, ctx = new OfflineAudioContext(2, 44100 * sec, 44100), s = new Sound();
    s.build(ctx); s.setVolumes(...(vol ?? [0.7, 0.85]), false);
    for (let i = 1; i < sec * 20; i++) ctx.suspend(i / 20).then(() => { s.update({ ...base, ...o }, true); f(s, i); ctx.resume(); });
    const buf = await ctx.startRendering(), L = buf.getChannelData(0), R = buf.getChannelData(1);
    let sum = 0, peak = 0, clip = 0, bad = 0, n = 0;
    for (let i = 44100 * 2; i < L.length; i++) { const l = L[i], r = R[i]; if (!Number.isFinite(l + r)) bad++; sum += (l * l + r * r) / 2; n++; const p = Math.max(Math.abs(l), Math.abs(r)); peak = Math.max(peak, p); if (p > 0.999) clip++; }
    out[name] = { "rms dB": +(10 * Math.log10(sum / n)).toFixed(1), "peak dB": +(20 * Math.log10(peak)).toFixed(1), clipped: clip, bad };
  }
  return out;
});
console.table(res);
if (log.length) console.log(log.slice(0, 5).join("\n"));
await b.close();
const bad = Object.entries(res).filter(([, v]) => v.bad || v.clipped > 20 || v["rms dB"] < -45 || v["rms dB"] > -9);
console.log(bad.length ? `CHECK LEVELS: ${bad.map((x) => x[0])}` : "levels ok");
if (out) writeFileSync(out, JSON.stringify(res, null, 1));
