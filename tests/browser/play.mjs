/** Drives the running dev server from a small JSON script: node tests/browser/play.mjs outDir script.json [1280x720] [/path?debug] */
import { launch, watch } from "./browser.mjs";
import { mkdirSync, readFileSync } from "node:fs";
const [out, file, size = "1280x720", path = "/?debug"] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const [w, h] = size.split("x").map(Number);
const b = await launch(), ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: +(process.env.DPR ?? 1), ...(process.env.TOUCH ? { hasTouch: true, isMobile: true } : {}) });
ctx.setDefaultTimeout(5000);
const page = await ctx.newPage(), log = watch(page, "p");
await page.goto((process.env.URL ?? "http://localhost:5173") + path);
await (path.includes("debug") ? page.waitForFunction(() => window.ebb?.frames > 3, null, { timeout: 30000 }) : page.locator(".title:not(.hide)").waitFor({ timeout: 30000 })).catch((e) => log.push("BOOT TIMEOUT " + e.message));
for (const s of JSON.parse(readFileSync(file, "utf8"))) {
  if (s.eval) { const r = await page.evaluate(s.eval).catch((e) => "ERR " + e.message); if (r !== undefined && r !== null) console.log(s.tag ?? "", JSON.stringify(r)); }
  if (s.key) { await page.keyboard.down(s.key); await page.waitForTimeout(s.ms ?? 100); await page.keyboard.up(s.key); }
  if (s.down) await page.keyboard.down(s.down);
  if (s.up) await page.keyboard.up(s.up);
  if (s.click) await page.locator("button:visible").filter({ hasText: s.exact ? new RegExp(`^${s.click}$`) : s.click }).first().click();
  if (s.wait) await page.waitForTimeout(s.wait);
  if (s.shot) await page.screenshot({ path: `${out}/${s.shot}.png` });
}
console.log(log.slice(0, 12).join("\n") || "no console problems");
await b.close();
