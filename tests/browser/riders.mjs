/**
 * Photographs riders mid-ride onto a contact sheet: node tests/browser/riders.mjs outDir 0.7 [ground|air|carve] [distance] [angle]
 * SET=riders (default) shows each rider on a different board, SET=boards shows every board from above.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { launch, watch } from "./browser.mjs";
const [out, tod = "0.7", want = "ground", dist = "3.4", ang = "2.3"] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const b = await launch(), page = await b.newPage({ viewport: { width: 660, height: 560 } }), log = watch(page, "riders");
await page.goto((process.env.URL ?? "http://localhost:5173") + "/r/MORELA?debug");
await page.waitForFunction(() => window.ebb?.frames > 3, null, { timeout: 60000 });
const RIDERS = ["oru", "ibbe", "tamsin", "nacre", "bram", "still"], BOARDS = ["drift", "long", "sprat", "marlin", "limpet", "manta", "glass"], boards = process.env.SET === "boards";
const MATCH = { oru: "drift", ibbe: "marlin", tamsin: "manta", nacre: "limpet", bram: "long", still: "sprat" };
const shots = boards ? BOARDS.map((b, i) => [b, "oru", b, i % 4]) : RIDERS.map((r, i) => [r, r, MATCH[r], i % 4]), ids = shots.map((s) => s[0]);
for (const [id, rider, board, paint] of shots) {
  await page.evaluate(([rider, board, paint, tod, want, dist, ang, boards]) => {
    const g = ebb, S = g.stage, e = S.eye;
    document.querySelector("#ui").style.display = "none";
    g.debug.time(+tod); g.auto = true; localStorage.clear(); g.wear({ rider, board, paint });
    e.update = () => {
      const v = g.view, a = Math.atan2(v.vx, -v.vz) + +ang;
      e.x = v.x + Math.sin(a) * dist; e.z = v.z - Math.cos(a) * dist; e.y = Math.max(v.y + (boards ? 2.6 : 1.1), S.world.height(e.x, e.z) + 0.4); e.yaw = a + Math.PI;
      const c = e.cam; c.fov = 40; c.aspect = innerWidth / innerHeight; c.updateProjectionMatrix();
      c.position.set(e.x - S.ox, e.y - S.oy, e.z - S.oz); c.lookAt(v.x - S.ox, v.y - S.oy + (boards ? 0.1 : 0.85), v.z - S.oz);
    };
    g.debug.step(200);
    if (want === "carve") {
      // A held hard turn, the way a player would carve one.
      const real = g.pilot.update.bind(g.pilot);
      g.pilot.update = (b, dt) => { const i = real(b, dt); i.steer = 1; i.press = false; i.pitch = 0; return i; };
      for (let i = 0; i < 900 && !(g.body.mode === "ground" && g.body.time > 0.7 && g.body.speed > 17); i++) g.debug.step(1);
      g.pilot.update = real;
    } else for (let i = 0; i < 1500 && !(g.body.mode === want && g.body.time > (want === "air" ? 0.55 : 0.8)); i++) g.debug.step(1);
    g.advance = () => {}; // hold the pose
    setTimeout(() => { delete g.advance; }, 260);
  }, [rider, board, paint, tod, want, dist, ang, boards]);
  await page.waitForTimeout(120);
  await page.screenshot({ path: `${out}/${id}.png` });
  await page.waitForTimeout(200);
}
console.log(log.slice(0, 5).join("\n") || "clean");
await b.close();
const cols = boards ? 4 : 3, at = ids.map((_, i) => `${(i % cols) * 660}_${Math.floor(i / cols) * 560}`).join("|");
execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...ids.flatMap((x) => ["-i", `${out}/${x}.png`]), "-filter_complex", ids.map((_, i) => `[${i}]`).join("") + `xstack=inputs=${ids.length}:fill=black:layout=${at}`, "-frames:v", "1", "-update", "1", `${out}/sheet.png`]);
