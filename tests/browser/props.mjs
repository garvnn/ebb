/** Triangles in each prop at each level of detail, and how long they take to sculpt. Needs the dev server running. */
import { launch } from "./browser.mjs";
const b = await launch(), p = await b.newPage();
await p.goto((process.env.URL ?? "http://localhost:5173") + "/?debug");
await p.waitForFunction(() => window.ebb?.frames > 3, null, { timeout: 60000 });
console.log(await p.evaluate(async () => {
  const m = await import("/src/world/props.ts"), t = performance.now(), L = m.buildLods(), ms = performance.now() - t;
  return Object.entries(L).map(([k, v]) => `${k.padEnd(10)} ${v.map((g) => Math.round(g.index.count / 3)).join("  ")}`).join("\n") + `\nbuilt in ${Math.round(ms)} ms`;
}));
await b.close();
