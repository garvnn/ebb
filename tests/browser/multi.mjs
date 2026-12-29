/**
 * Two real browser clients in one room: join by link, watch each other move under added latency, call, light a
 * lamp together, race, drop the line, come back, change clothes. Needs the dev (or production) server running.
 * ONLY=together runs one part.
 */
import { launch, watch } from "./browser.mjs";
const URL0 = process.env.URL ?? "http://localhost:5173", out = process.argv[2];
const b = await launch(["--disable-background-timer-throttling", "--disable-renderer-backgrounding"]), log = [], results = [];
const ok = (name, pass, detail = "") => { results.push(pass); console.log(`${pass ? "ok  " : "FAIL"} ${name}${detail !== "" ? `  (${detail})` : ""}`); };
const open = async (tag, path, name) => {
  const ctx = await b.newContext({ viewport: { width: 800, height: 480 } });
  await ctx.addInitScript((n) => {
    localStorage.setItem("ebb.save.1", JSON.stringify({ name: n, rider: n === "Ada" ? "tamsin" : "oru", quality: "low", rides: 3, seen: ["h:steer", "h:jump", "h:trick", "h:sail", "h:light"] }));
    // Added one-way delay with jitter, to feel like two homes on different continents.
    const W = window.WebSocket;
    window.WebSocket = class extends W {
      constructor(...a) { super(...a); window.__ws = this; if (String(a[0]).endsWith("/ws")) this.__q = 0; }
      send(d) { const at = Math.max(this.__q ?? 0, performance.now() + 45 + Math.random() * 25); this.__q = at; setTimeout(() => { if (this.readyState === 1) super.send(d); }, at - performance.now()); }
      set onmessage(f) { let q = 0; super.onmessage = f && ((e) => { const at = Math.max(q, performance.now() + 45 + Math.random() * 25); q = at; setTimeout(() => f(e), at - performance.now()); }); }
      get onmessage() { return super.onmessage; }
    };
  }, name);
  const page = await ctx.newPage();
  watch(page, tag, log);
  await page.goto(URL0 + path + "?debug");
  await page.waitForFunction(() => window.ebb?.frames > 3, null, { timeout: 40000 });
  return page;
};
const until = (p, f, a, ms = 9000) => p.waitForFunction(f, a, { timeout: ms, polling: 50 }).then(() => true, () => false);

const pair = async () => {
  const A = await open("ada", "/", "Ada");
  await A.evaluate(() => ebb.host());
  await until(A, () => ebb.session.status === "live");
  await A.evaluate(() => ebb.ride());
  const link = await A.evaluate(() => location.pathname), B = await open("ben", link, "Ben");
  await B.getByRole("button", { name: `Join ${link.slice(3)}` }).click();
  await until(B, () => ebb.session.status === "live" && ebb.friends.all.size === 1);
  await until(A, () => ebb.friends.all.size === 1);
  return { A, B, link };
};

/** Joining through the interface, then how faithfully motion travels. */
const joining = async () => {
  const A = await open("ada", "/", "Ada");
  await A.getByRole("button", { name: "Ride with friends" }).click();
  await A.getByRole("button", { name: "Open a room" }).click();
  ok("host opens a room", await until(A, () => ebb.session.status === "live"));
  const link = await A.evaluate(() => location.pathname);
  ok("address bar becomes the invite link", /^\/r\/[A-Z]{6}$/.test(link), link);
  await A.getByRole("button", { name: "Start riding" }).click();
  await A.evaluate(() => { ebb.auto = true; });
  await A.waitForTimeout(2500);

  const B = await open("ben", link, "Ben");
  ok("guest sees the invite on the title", await B.getByRole("button", { name: `Join ${link.slice(3)}` }).waitFor({ timeout: 5000 }).then(() => true, () => false));
  await B.getByRole("button", { name: `Join ${link.slice(3)}` }).click();
  ok("guest joins", await until(B, () => ebb.session.status === "live" && ebb.friends.all.size === 1));
  ok("host sees the guest", await until(A, () => [...ebb.friends.all.values()][0]?.info.name === "Ben"));
  ok("same desert", (await A.evaluate(() => ebb.stage.terrain.seed)) === (await B.evaluate(() => ebb.stage.terrain.seed)));
  ok("guest drops in beside the host", await until(B, () => { const f = [...ebb.friends.all.values()][0]; return f.r.ready && Math.hypot(f.r.x - ebb.body.x, f.r.z - ebb.body.z) < 120; }), await B.evaluate(() => { const f = [...ebb.friends.all.values()][0]; return Math.round(Math.hypot(f.r.x - ebb.body.x, f.r.z - ebb.body.z)) + " m"; }));
  await B.evaluate(() => { ebb.auto = true; });
  await B.waitForTimeout(2500);
  const [ca, cb] = await Promise.all([A, B].map((p) => p.evaluate(() => [Date.now() / 1000, ebb.session.clock])));
  ok("clocks agree", Math.abs(ca[1] - ca[0] - (cb[1] - cb[0])) < 0.035, `${((ca[1] - ca[0] - (cb[1] - cb[0])) * 1000).toFixed(0)} ms apart, rtt ${Math.round(await B.evaluate(() => ebb.session.rtt))} ms`);

  // How far is what B sees from where A really was, at the same room time?
  const track = (p, mine) => p.evaluate((mine) => new Promise((res) => {
    // Sample inside the frame, on the frame's own clock: this measures the netcode, not the timer.
    const F = ebb.friends, was = F.update, L = [], t0 = performance.now();
    F.update = function (clock, dt) { was.call(F, clock, dt); const r = mine ? ebb.view : [...F.all.values()][0].r; L.push([clock, r.x, r.y, r.z]); if (performance.now() - t0 > 7000) { F.update = was; res(L); } };
  }), mine);
  const [truth, seen] = await Promise.all([track(A, true), track(B, false)]);
  const errs = [], jerk = [];
  for (const [t, x, y, z] of seen) { const i = truth.findIndex((q) => q[0] >= t); if (i < 1) continue; const p = truth[i - 1], q = truth[i], k = (t - p[0]) / (q[0] - p[0] || 1); errs.push(Math.hypot(x - p[1] - (q[1] - p[1]) * k, y - p[2] - (q[2] - p[2]) * k, z - p[3] - (q[3] - p[3]) * k)); }
  for (let i = 2; i < seen.length; i++) { const d1 = seen[i][0] - seen[i - 1][0], d0 = seen[i - 1][0] - seen[i - 2][0]; if (d1 < 0.005 || d0 < 0.005) continue; const v = (k) => (seen[i][k] - seen[i - 1][k]) / d1 - (seen[i - 1][k] - seen[i - 2][k]) / d0; jerk.push(Math.hypot(v(1), v(3))); }
  errs.sort((a, b) => a - b); jerk.sort((a, b) => a - b);
  const pc = (a, k) => a[Math.floor(a.length * k)] ?? NaN;
  ok("friend is drawn where they are", pc(errs, 0.5) < 0.8 && pc(errs, 0.95) < 3.5, `median ${pc(errs, 0.5).toFixed(2)} m, 95% ${pc(errs, 0.95).toFixed(2)} m, worst ${pc(errs, 0.999).toFixed(1)} m`);
  ok("and moves smoothly", pc(jerk, 0.95) < 9, `95% speed change per frame ${pc(jerk, 0.95).toFixed(1)} m/s`);
  if (out) { await B.evaluate(() => { ebb.auto = false; ebb.home(); }); await B.waitForTimeout(1600); await B.screenshot({ path: `${out}/together.png` }); }

  await A.evaluate(() => { window.__heard = 0; const h = ebb.friends.heard.bind(ebb.friends); ebb.friends.heard = (i) => { window.__heard++; h(i); }; });
  await B.evaluate(() => ebb.call());
  ok("a call is heard", await until(A, () => window.__heard === 1));
};

/** Things riders do together. */
const together = async () => {
  const { A, B } = await pair();
  const L = await A.evaluate(() => { const l = ebb.next; return { x: l.x, z: l.z, key: l.key }; });
  await A.evaluate((l) => { ebb.auto = false; ebb.debug.go(l.x + 20, l.z + 26, 0, 6); }, L);
  ok("lighting a lamp reaches everyone", await until(B, (k) => ebb.lit.has(k), L.key));
  await B.evaluate((l) => { ebb.auto = false; ebb.debug.go(l.x - 20, l.z + 26, 0, 6); }, L);
  ok("a second voice makes a chorus", (await until(A, () => ebb.body.flow === 1 || document.querySelector(".placename").textContent.startsWith("Chorus"))) && (await until(B, () => document.querySelector(".placename").textContent.startsWith("Chorus"))));
  if (out) { await B.waitForTimeout(500); await B.screenshot({ path: `${out}/chorus.png` }); }

  await A.waitForTimeout(300);
  await A.evaluate(() => ebb.startRace());
  ok("a race is offered", await until(B, () => !!ebb.race));
  await B.getByRole("button", { name: "Join the race" }).click();
  ok("both on the line", await until(A, () => ebb.race?.riders.length === 2));
  ok("held until go", await until(B, () => ebb.held, null, 12000));
  if (out) { await B.waitForTimeout(700); await B.screenshot({ path: `${out}/line.png` }); }
  ok("released together", await until(B, () => !ebb.held && ebb.body.speed > 5, null, 6000), JSON.stringify(await B.evaluate(() => ({ held: ebb.held, speed: +ebb.body.speed.toFixed(1), mode: ebb.body.mode, past: +(ebb.session.clock - ebb.race?.go).toFixed(1) }))));
  await Promise.all([A, B].map((p, i) => p.evaluate((i) => setTimeout(() => ebb.debug.go(ebb.race.to[0], ebb.race.to[1] + 90, 0, 24), 300 + i * 900), i)));
  ok("both finish, in order", await until(B, () => ebb.race?.results.length === 2, null, 9000), JSON.stringify(await B.evaluate(() => ebb.race?.results.map((r) => +r.time.toFixed(2)))));
};

/** Losing the line and coming back. */
const dropping = async () => {
  const { A, B, link } = await pair();
  // Pull the plug on B, silently, and let it come back by itself.
  const idB = await B.evaluate(() => ebb.session.id);
  await B.evaluate(() => window.__ws.close());
  ok("host sees them fade", await until(A, () => [...ebb.friends.all.values()][0]?.info.away === true));
  ok("back in the same seat", (await until(B, () => ebb.session.status === "live")) && (await B.evaluate(() => ebb.session.id)) === idB);
  ok("host sees them return", await until(A, () => { const f = [...ebb.friends.all.values()][0]; return !!f && !f.info.away; }));
  const zB = await B.evaluate(() => ebb.body.z);
  await B.waitForTimeout(1700);
  await B.reload();
  await B.waitForFunction(() => window.ebb?.frames > 3, null, { timeout: 40000 });
  await B.getByRole("button", { name: `Join ${link.slice(3)}` }).click();
  ok("a reload keeps seat and place", (await until(B, () => ebb.session.status === "live")) && (await B.evaluate(() => ebb.session.id)) === idB, `${Math.round(Math.abs((await B.evaluate(() => ebb.body.z)) - zB))} m from where they were`);
  await B.close();
  ok("leaving is noticed", await until(A, () => { const f = [...ebb.friends.all.values()][0]; return !f || f.info.away; }));
};

/** What someone chooses is what everyone else sees. */
const dressing = async () => {
  const { A, B, link } = await pair();
  const seen = (p, rider, board, paint) => until(p, ([r, b, c]) => { const f = [...ebb.friends.all.values()].find((x) => x.info.name === "Ben"); return f?.model.def.id === r && f.model.deck.id === b && f.model.paint === c && f.info.rider === r; }, [rider, board, paint], 5000);
  ok("everyone starts as they came", await seen(A, "oru", "drift", 0));
  await B.keyboard.press("Escape");
  await B.getByRole("button", { name: "Rider and board" }).click();
  await B.getByRole("button", { name: /^Nacre/ }).click();
  await B.getByRole("tab", { name: "Board" }).click();
  await B.getByRole("button", { name: /^Marlin/ }).click();
  await B.getByRole("button", { name: "Deep paint" }).click();
  ok("a new rider, board and paint reach friends as they are tried on", await seen(A, "nacre", "marlin", 1));
  const [tune, want] = await B.evaluate(() => [ebb.body.tune.drag, ebb.body.tune.grip]);
  ok("and change the ride itself", tune < 0.95 * (await A.evaluate(() => ebb.body.tune.drag)) || want !== (await A.evaluate(() => ebb.body.tune.grip)), `drag ${tune.toFixed(5)}`);
  await B.getByRole("button", { name: "Ride as Nacre" }).click();
  await B.getByRole("button", { name: "Rider and board" }).click();
  await B.getByRole("button", { name: /^Still/ }).click();
  await B.waitForTimeout(900);
  ok("someone not yet met cannot be worn in company", (await seen(A, "nacre", "marlin", 1)) && (await B.getByRole("button", { name: "Not yet" }).isDisabled()));
  await B.keyboard.press("Escape");
  await B.waitForTimeout(400);
  ok("backing out keeps the last choice", await B.evaluate(() => ebb.model.def.id === "nacre" && ebb.model.deck.id === "marlin"));
  const C = await open("cy", link, "Cy");
  await C.getByRole("button", { name: `Join ${link.slice(3)}` }).click();
  ok("someone arriving later sees it too", await seen(C, "nacre", "marlin", 1));
  if (out) { await B.keyboard.press("Escape"); await B.evaluate(() => { ebb.auto = true; }); await C.evaluate(() => { ebb.auto = true; }); await C.waitForTimeout(1500); await C.evaluate(() => { ebb.auto = false; ebb.home(); }); await C.waitForTimeout(1800); await C.screenshot({ path: `${out}/dressed.png` }); }
};

// Separate rooms, so they can run side by side. The last one waits, so as not to crowd the timing checks.
const only = process.env.ONLY, run = (f) => (only && f.name !== only ? null : f());
await Promise.all([joining, together, dropping].map(run));
await run(dressing);
console.log(log.filter((l) => !/WebSocket/.test(l)).slice(0, 8).join("\n") || "no console problems");
console.log(`${results.filter(Boolean).length}/${results.length} passed`);
await b.close();
process.exit(results.every(Boolean) ? 0 : 1);
