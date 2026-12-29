/** Photographs each rider mid-ride onto a contact sheet: node tests/browser/riders.mjs outDir 0.7 [want: ground|air] [distance] [angle] */
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { launch, watch } from "./browser.mjs";
const [out, tod = "0.7", want = "ground", dist = "3.4", ang = "2.3"] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const b = await launch(), page = await b.newPage({ viewport: { width: 660, height: 560 } }), log = watch(page, "riders");
await page.goto((process.env.URL ?? "http://localhost:5173") + "/r/MORELA?debug");
await page.waitForFunction(() => window.ebb?.frames > 3, null, { timeout: 60000 });
const ids = ["oru", "tamsin", "bram", "nacre", "ibbe", "still"];
for (const id of ids) {
  await page.evaluate(([id, tod, want, dist, ang]) => {
    const g = ebb, S = g.stage, e = S.eye;
    document.querySelector("#ui").style.display = "none";
    g.debug.time(+tod); g.auto = true; g.setRider(id);
    e.update = () => {
      const v = g.view, a = Math.atan2(v.vx, -v.vz) + +ang;
      e.x = v.x + Math.sin(a) * dist; e.z = v.z - Math.cos(a) * dist; e.y = Math.max(v.y + 1.2, S.world.height(e.x, e.z) + 0.4); e.yaw = a + Math.PI;
      const c = e.cam; c.fov = 40; c.aspect = innerWidth / innerHeight; c.updateProjectionMatrix();
      c.position.set(e.x - S.ox, e.y - S.oy, e.z - S.oz); c.lookAt(v.x - S.ox, v.y - S.oy + 0.85, v.z - S.oz);
    };
    g.debug.step(200);
    for (let i = 0; i < 1500 && !(g.body.mode === want && g.body.time > (want === "air" ? 0.55 : 0.8)); i++) g.debug.step(1);
    g.advance = () => {}; // hold the pose
    setTimeout(() => { delete g.advance; }, 260);
  }, [id, tod, want, dist, ang]);
  await page.waitForTimeout(120);
  await page.screenshot({ path: `${out}/${id}.png` });
  await page.waitForTimeout(200);
}
console.log(log.slice(0, 5).join("\n") || "clean");
await b.close();
execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...ids.flatMap((x) => ["-i", `${out}/${x}.png`]), "-filter_complex", ids.map((_, i) => `[${i}]`).join("") + "xstack=inputs=6:layout=0_0|660_0|1320_0|0_560|660_560|1320_560", "-frames:v", "1", "-update", "1", `${out}/sheet.png`]);
