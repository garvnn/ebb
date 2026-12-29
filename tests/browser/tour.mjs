/**
 * Photographs landmarks and riders at any hour, onto one contact sheet.
 *   node tests/browser/tour.mjs outDir 0.72 light:70:6:0.6:12 ribs:40 ...
 * Each item is kind:distance:height:side:lookHeight:nth. Needs the dev server running.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { launch, watch } from "./browser.mjs";
const [out, tod, ...list] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const b = await launch(), page = await b.newPage({ viewport: { width: 1000, height: 600 } }), log = watch(page, "tour");
await page.goto((process.env.URL ?? "http://localhost:5173") + (process.env.ROOM ?? "/r/MORELA") + "?debug");
await page.waitForFunction(() => window.ebb?.frames > 3, null, { timeout: 60000 });
await page.evaluate((t) => { ebb.debug.time(+t); document.querySelector("#ui").style.display = "none"; }, tod);
const names = [];
for (const it of list) {
  const [kind, dist = "34", up = "7", side = "0.5", lh = "4", nth = "0"] = it.split(":");
  const ok = await page.evaluate(([kind, dist, up, side, lh, nth]) => {
    const g = ebb, D = g.debug;
    let f = D.find(kind);
    for (let i = 0; i < 24 && f.length <= +nth; i++) { D.go(((i % 3) - 1) * 700, -900 - i * 900); D.step(60); f = D.find(kind); }
    const p = f[+nth];
    if (!p) return null;
    const a = p.yaw + Math.PI + +side, px = p.x + Math.sin(a) * dist, pz = p.z - Math.cos(a) * dist;
    D.go(px, pz, 0, 2, p.yaw); D.step(100); D.go(px, pz, 0, 0.1, p.yaw); D.step(4);
    const S = g.stage, e = S.eye;
    S.draw0 ??= S.draw.bind(S);
    e.update = () => {
      e.x = px; e.z = pz; e.y = Math.max(S.world.height(px, pz) + +up, p.y + 1);
      const c = e.cam; c.fov = 50; c.aspect = innerWidth / innerHeight; c.updateProjectionMatrix();
      c.position.set(px - S.ox, e.y - S.oy, pz - S.oz); c.lookAt(p.x - S.ox, p.y - S.oy + +lh, p.z - S.oz);
    };
    return p.name || kind;
  }, [kind, dist, up, side, lh, nth]);
  await page.waitForTimeout(200);
  const n = it.replace(/[:.]/g, "_");
  names.push(n);
  await page.screenshot({ path: `${out}/${n}.png` });
  console.log(it, ok);
}
console.log(log.slice(0, 6).join("\n") || "clean");
await b.close();
const cols = names.length < 3 ? names.length : 3, w = 660, h = 396;
execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...names.flatMap((x) => ["-i", `${out}/${x}.png`]), "-filter_complex",
  names.map((_, i) => `[${i}]scale=${w}:${h}[a${i}]`).join(";") + ";" + names.map((_, i) => `[a${i}]`).join("") + (names.length > 1 ? `xstack=inputs=${names.length}:layout=${names.map((_, i) => `${(i % cols) * w}_${Math.floor(i / cols) * h}`).join("|")}:fill=black` : "null"), "-frames:v", "1", "-update", "1", `${out}/sheet.png`]);
