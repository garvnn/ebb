/** Everything written on screen. Deliberately little: the desert does most of the talking. */
import { cleanCode, type PlayerInfo, type RaceInfo, validCode } from "../../shared/protocol.ts";
import { damp } from "../core/math.ts";
import { persist, save } from "../core/save.ts";
import type { QualitySetting } from "../core/quality.ts";
import { CAST } from "../rider/cast.ts";
import type { Status } from "../net/session.ts";

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", html = "") => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
const LOGO = `<svg class="logo" viewBox="0 0 330 120" role="img" aria-label="Ebb" fill="none" stroke="#fff7ea" stroke-width="7" stroke-linecap="round"><path d="M8 18c22-9 44 9 84 0M8 60c18-8 36 7 66 0M8 102c22-9 44 9 84 0"/><path d="M132 14v88M132 60c14-11 64-15 64 20 0 30-46 30-64 22"/><path d="M236 14v88M236 60c14-11 64-15 64 20 0 26-34 30-54 26-24-5-4 13 76-2"/></svg>`;
const GLASS = `<svg viewBox="0 0 15 22" fill="#8ff0dc"><path d="M7.5 0 15 8 11 22H4L0 8z" opacity=".9"/><path d="M7.5 0 15 8H0z" fill="#fff" opacity=".5"/></svg>`;
const I = {
  menu: `<svg viewBox="0 0 24 24"><path d="M5 8c4.500-2 9.500 2 14 0M5 16c4.500-2 9.500 2 14 0"/></svg>`,
  sound: `<svg viewBox="0 0 24 24"><path d="M4 10v4h3l5 4V6L7 10zM16 9c1.500 1.800 1.500 4.200 0 6M18.500 6.500c3 3.200 3 7.800 0 11"/></svg>`,
  mute: `<svg viewBox="0 0 24 24"><path d="M4 10v4h3l5 4V6L7 10zM16 9.500l5 5M21 9.500l-5 5"/></svg>`,
  left: `<svg viewBox="0 0 24 24"><path d="M15 4 7 12l8 8"/></svg>`,
  right: `<svg viewBox="0 0 24 24"><path d="m9 4 8 8-8 8"/></svg>`,
  sing: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="2.500"/><path d="M6.500 17.500a8 8 0 0 1 0-11M17.500 6.500a8 8 0 0 1 0 11M3.500 20.500a12.500 12.500 0 0 1 0-17M20.500 3.500a12.500 12.500 0 0 1 0 17"/></svg>`,
};

export interface UiHooks {
  ride(): void; host(): void; join(code: string): void; leaveRoom(): void; resume(): void; quit(): void;
  goFriend(): void; race(): void; raceJoin(): void; call(): void; menu(): void;
  rider(id: string): void; name(n: string): void; volumes(): void; quality(q: QualitySetting): void; tick(up?: boolean): void;
}
export type Screen = "boot" | "title" | "ride" | "pause" | "friends" | "riders" | "settings";
export interface Mark { id: string; kind: "friend" | "light"; label: string; sub: string; x: number; y: number; show: number; /** -1 left, 1 right, 0 in view. */ edge: number }

export class Ui {
  screen: Screen = "boot";
  private root: HTMLElement;
  private hooks: UiHooks;
  private back: Screen = "title";
  private e: Record<string, HTMLElement> = {};
  private marks = new Map<string, { n: HTMLElement; x: number; y: number; edge: number; k: number }>();
  private timers: Record<string, number> = {};
  private room = ""; private status: Status = "solo"; private friends: PlayerInfo[] = [];
  private pickI = 0;
  private glassShown = -1;
  device = "keys";
  hidden = false;

  constructor(root: HTMLElement, hooks: UiHooks) {
    this.root = root;
    this.hooks = hooks;
    const add = (k: string, n: HTMLElement) => { this.e[k] = n; root.append(n); return n; };
    const hud = add("hud", el("div", "hud hide"));
    const inHud = (k: string, n: HTMLElement) => { this.e[k] = n; hud.append(n); return n; };
    inHud("marks", el("div", "marks"));
    inHud("glass", el("div", "glass", `${GLASS}<span></span>`)).style.opacity = "0";
    inHud("place", el("div", "placename")).setAttribute("aria-live", "polite");
    inHud("trick", el("div", "trick"));
    inHud("race", el("div", "race"));
    inHud("hint", el("div", "hint"));
    const touch = inHud("touch", el("div", "touch"));
    this.e.stick = el("div", "stick", `<div class="knob"></div>`);
    const sing = el("button", "sing", I.sing);
    sing.setAttribute("aria-label", "Call out to friends");
    sing.onclick = () => hooks.call();
    touch.append(this.e.stick, sing);
    this.e.sing = sing;
    add("veil", el("div", "veil hide"));
    this.title(add("title", el("div", "title hide")));
    add("panel", el("div", "panel hide"));
    this.riders(add("pick", el("div", "pick hide")));
    add("toast", el("div", "toast")).setAttribute("role", "status");
    const icons = add("icons", el("div", "icons hide"));
    const snd = el("button", "icon"), menu = el("button", "icon", I.menu);
    const paint = () => { snd.innerHTML = save.muted ? I.mute : I.sound; snd.setAttribute("aria-label", save.muted ? "Turn sound on" : "Turn sound off"); };
    snd.onclick = () => { save.muted = !save.muted; persist(); paint(); hooks.volumes(); snd.blur(); };
    paint();
    this.paintSound = paint;
    menu.setAttribute("aria-label", "Menu");
    menu.onclick = () => { hooks.menu(); menu.blur(); };
    this.e.menuBtn = menu;
    icons.append(snd, menu);
    add("boot", el("div", "boot", "<p>Waiting for the wind</p>"));
  }
  private paintSound: () => void;

  fail(msg: string) { this.e.boot.innerHTML = `<p>${msg}</p>`; this.e.boot.classList.remove("hide"); }

  private title(n: HTMLElement) {
    n.innerHTML = `<h1 style="font-size:0">${LOGO}</h1><p class="tag">The sea left. The waves stayed.</p>`;
    const m = el("div", "menu");
    this.e.titleMenu = m;
    n.append(m);
    this.paintTitle("");
  }
  paintTitle(invite: string) {
    const m = this.e.titleMenu, b = (t: string, f: () => void, cls = "") => { const x = el("button", cls); x.textContent = t; x.onclick = f; m.append(x); };
    m.replaceChildren();
    if (invite) { b(`Join ${invite}`, () => this.hooks.join(invite), "go"); b("Ride alone instead", () => this.hooks.ride()); }
    else { b("Ride", () => this.hooks.ride(), "go"); b("Ride with friends", () => { this.hooks.tick(); this.show("friends"); }); }
    b("Choose your rider", () => { this.hooks.tick(); this.show("riders"); });
    b("Settings", () => { this.hooks.tick(); this.show("settings"); });
  }

  show(s: Screen) {
    if (s === "friends" || s === "riders" || s === "settings") { if (this.screen === "title" || this.screen === "pause") this.back = this.screen; }
    // Trying on a rider you have not met yet does not mean you leave as them.
    if (this.screen === "riders" && s !== "riders") this.hooks.rider(save.rider);
    this.screen = s;
    const on = (k: string, v: boolean) => this.e[k].classList.toggle("hide", !v);
    on("boot", s === "boot"); on("title", s === "title"); on("hud", s === "ride" && !this.hidden); on("pick", s === "riders");
    on("panel", s === "pause" || s === "friends" || s === "settings"); on("veil", s === "pause" || s === "friends" || s === "settings" || s === "title"); this.e.veil.classList.toggle("thin", s === "title");
    on("icons", s === "title" || s === "ride"); on("menuBtn", s === "ride");
    on("touch", this.device === "touch");
    this.e.panel.classList.toggle("two", s === "settings" || s === "pause");
    this.e.panel.scrollTop = 0;
    if (s === "pause") this.pause();
    if (s === "friends") this.friendsPanel();
    if (s === "settings") this.settings();
    if (s === "riders") { this.pickI = Math.max(0, CAST.findIndex((c) => c.id === save.rider)); this.paintPick(); }
    if (s !== "ride") (document.activeElement as HTMLElement | null)?.blur?.();
  }
  goBack() { this.hooks.tick(false); if (this.back === "title") this.show("title"); else this.show("pause"); }

  private btn(t: string, f: () => void, cls = "", sub = "") { const b = el("button", cls); b.textContent = t; if (sub) { const s = el("small"); s.textContent = sub; b.append(s); } b.onclick = () => { this.hooks.tick(); f(); }; return b; }

  private pause() {
    const p = this.e.panel, l = el("div", "list"), H = this.hooks, live = this.status !== "solo";
    p.replaceChildren(el("h2", "", "Resting"));
    const found = save.seen.filter((x) => !x.startsWith("h:")).length, tally: string[] = [];
    if (save.lamps) tally.push(`${save.lamps} ${save.lamps === 1 ? "light" : "lights"} woken`);
    if (save.glass) tally.push(`${save.glass} sea glass`);
    if (found) tally.push(`${found} ${found === 1 ? "place" : "places"} found`);
    if (tally.length) p.append(el("p", "tally", tally.join(", ")));
    l.append(this.btn("Keep riding", () => H.resume()));
    l.append(this.btn(live ? `Room ${this.room}` : "Invite friends", () => this.show("friends"), "", live ? `${this.friends.length + 1} riding` : "This desert becomes a room they can join"));
    if (this.friends.some((f) => !f.away)) l.append(this.btn("Fly to a friend", () => { H.resume(); H.goFriend(); }));
    l.append(this.btn("Race to the next light", () => { H.resume(); H.race(); }));
    l.append(this.btn("Choose your rider", () => this.show("riders")), this.btn("Settings and controls", () => this.show("settings")), this.btn("Leave the desert", () => H.quit()));
    p.append(l);
  }

  private friendsPanel() {
    const p = this.e.panel, H = this.hooks;
    p.replaceChildren(el("h2", "", "Ride with friends"));
    const f = el("div", "field"), lab = el("label", "", "Name"), i = el("input");
    i.id = "nm"; lab.htmlFor = "nm"; i.maxLength = 16; i.placeholder = "What they call you"; i.value = save.name; i.autocomplete = "off"; i.spellcheck = false;
    i.oninput = () => H.name(i.value);
    f.append(lab, i);
    p.append(f);
    if (this.status === "solo") {
      p.append(el("p", "", "Up to eight riders share one desert, one sky and one night. Open a room and send the link, or join with a code."));
      const g = el("div", "field"), gl = el("label", "", "Code"), c = el("input"), go = el("button", "act", "Join");
      c.id = "cd"; gl.htmlFor = "cd"; c.placeholder = "Six letters"; c.maxLength = 8; c.autocapitalize = "characters"; c.autocomplete = "off"; c.spellcheck = false;
      c.oninput = () => { c.value = cleanCode(c.value); };
      const join = () => { if (validCode(c.value)) H.join(c.value); else { c.focus(); this.toast("Codes are six letters, like MORELA"); } };
      go.onclick = join;
      c.onkeydown = (e) => { if (e.key === "Enter") join(); };
      g.append(gl, c, go);
      const row = el("div", "row");
      row.append(this.btn("Open a room", () => H.host(), "pill"), this.btn("Back", () => this.goBack(), "plain"));
      p.append(g, row);
    } else {
      const c = el("div", "code"); c.textContent = this.room;
      const who = el("p"); who.textContent = this.status === "live" ? (this.friends.length ? `Riding with ${this.friends.map((x) => x.name + (x.away ? " (away)" : "")).join(", ")}.` : "Nobody else here yet. Send them the link.") : this.status === "joining" ? "Opening the room…" : "Signal lost. Finding the way back…";
      const row = el("div", "row"), copy = this.btn("share" in navigator && this.device === "touch" ? "Share link" : "Copy link", () => void this.share(copy), "pill");
      row.append(copy, this.btn(this.back === "title" ? "Start riding" : "Back", () => (this.back === "title" ? H.ride() : this.goBack()), "plain"), this.btn("Leave room", () => { H.leaveRoom(); this.show("friends"); }, "plain"));
      p.append(c, who, row);
    }
  }
  private async share(b: HTMLButtonElement) {
    const url = `${location.origin}/r/${this.room}`;
    try {
      if ("share" in navigator && this.device === "touch") { await navigator.share({ title: "Ebb", text: `Ride with me. Room ${this.room}`, url }); return; }
      await navigator.clipboard.writeText(url);
      b.textContent = "Copied";
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      b.textContent = "Copy link"; this.toast(url, 6000);
    }
    setTimeout(() => { if (b.isConnected) b.textContent = "Copy link"; }, 1800);
  }

  private settings() {
    const p = this.e.panel, H = this.hooks;
    p.replaceChildren(el("h2", "", "Settings"));
    const range = (t: string, k: "music" | "effects") => {
      const r = el("div", "set"), l = el("label"), i = el("input"); l.textContent = t; i.type = "range"; i.min = "0"; i.max = "1"; i.step = "0.01"; i.value = String(save[k]); i.id = l.htmlFor = `v-${k}`;
      i.oninput = () => { save[k] = +i.value; if (save.muted) { save.muted = false; this.paintSound(); } persist(); H.volumes(); };
      r.append(l, i); return r;
    };
    const q = el("div", "set"), seg = el("div", "seg"), ql = el("span", "", "Detail");
    const opts: QualitySetting[] = ["auto", "low", "medium", "high"];
    for (const o of opts) { const b = el("button", "", o); b.setAttribute("aria-pressed", String(save.quality === o)); b.onclick = () => { save.quality = o; persist(); H.quality(o); for (const x of seg.children) x.setAttribute("aria-pressed", String(x.textContent === o)); }; seg.append(b); }
    q.append(ql, seg);
    const c = el("div", "set"), cs = el("div", "seg");
    for (const [t, v] of [["full", false], ["gentle", true]] as const) { const b = el("button", "", t); b.setAttribute("aria-pressed", String(save.calm === v)); b.onclick = () => { save.calm = v; persist(); for (const x of cs.children) x.setAttribute("aria-pressed", String(x.textContent === t)); }; cs.append(b); }
    c.append(el("span", "", "Camera motion"), cs);
    const keys = el("div", "keys", this.device === "touch"
      ? "<b>Left thumb</b><span>Steer. In the air: spin and flip</span><b>Hold right</b><span>Crouch and gather speed</span><b>Let go</b><span>Jump. Best at the lip of a dune</span><b>Hold in the air</b><span>Open your sail</span>"
      : this.device === "pad"
        ? "<b>Left stick</b><span>Steer. In the air: spin and flip</span><b>A</b><span>Hold to crouch, let go to jump, hold in the air to sail</span><b>X</b><span>Call out</span><b>Y</b><span>Fly to a friend, or reset</span><b>View</b><span>Race to the next light</span>"
        : "<b>A D</b><span>Steer. In the air: spin</span><b>W S</b><span>In the air: flip. On sand: push, brake</span><b>Space</b><span>Hold to crouch, let go to jump, hold in the air to sail</span><b>E</b><span>Call out to friends</span><b>F</b><span>Fly to a friend, or reset</span><b>R</b><span>Race to the next light</span><b>H</b><span>Hide everything, for pictures</span>");
    const sets = el("div");
    sets.append(range("Music", "music"), range("Sounds", "effects"), q, c);
    p.append(sets, keys, this.btn("Back", () => this.goBack(), "pill"));
  }

  private riders(n: HTMLElement) {
    const nav = el("div", "nav"), step = (d: number) => { this.pickI = (this.pickI + d + CAST.length) % CAST.length; this.hooks.tick(d > 0); this.paintPick(); };
    const l = el("button", "arrow", I.left), r = el("button", "arrow", I.right), ok = el("button", "pill", "Ride as them");
    l.setAttribute("aria-label", "Previous rider"); r.setAttribute("aria-label", "Next rider");
    l.onclick = () => step(-1); r.onclick = () => step(1);
    ok.onclick = () => { const c = CAST[this.pickI]; if (save.glass < c.cost) return; save.rider = c.id; persist(); this.hooks.rider(c.id); this.goBack(); };
    addEventListener("keydown", (e) => { if (this.screen !== "riders") return; if (e.code === "ArrowLeft" || e.code === "KeyA") step(-1); if (e.code === "ArrowRight" || e.code === "KeyD") step(1); if (e.code === "Enter" && e.target === document.body) ok.click(); });
    this.e.pickName = el("h2"); this.e.pickText = el("p"); this.e.pickOk = ok;
    nav.append(l, ok, r);
    n.append(this.e.pickName, this.e.pickText, nav);
  }
  private paintPick() {
    const c = CAST[this.pickI], locked = save.glass < c.cost;
    this.e.pickName.textContent = c.name;
    this.e.pickText.textContent = locked ? `Joins you after ${c.cost} pieces of sea glass. You have ${save.glass}.` : c.blurb;
    (this.e.pickOk as HTMLButtonElement).disabled = locked;
    this.e.pickOk.textContent = locked ? "Not yet" : `Ride as ${c.name}`;
    this.hooks.rider(c.id);
  }

  setDevice(d: string) { this.device = d; this.e.touch.classList.toggle("hide", d !== "touch"); }
  setRoom(room: string, status: Status, friends: PlayerInfo[]) {
    const changed = room !== this.room || status !== this.status || friends.length !== this.friends.length || friends.some((f, i) => f.name !== this.friends[i]?.name || f.away !== this.friends[i]?.away);
    this.room = room; this.status = status; this.friends = friends.map((f) => ({ ...f }));
    if (!changed) return;
    // Do not rebuild a panel under someone's typing.
    if (this.screen === "friends" && !(document.activeElement instanceof HTMLInputElement)) this.friendsPanel();
    if (this.screen === "pause") this.pause();
  }

  private flash(k: string, ms: number) { const e = this.e[k]; e.classList.add("on"); clearTimeout(this.timers[k]); this.timers[k] = window.setTimeout(() => e.classList.remove("on"), ms); }
  placeName(t: string, sub = "") { this.e.place.replaceChildren(t); if (sub) { const s = el("small"); s.textContent = sub; this.e.place.append(s); } this.flash("place", 3400); }
  trick(t: string) { this.e.trick.textContent = t; this.flash("trick", 1300); }
  toast(t: string, ms = 3200) { this.e.toast.textContent = t; this.flash("toast", ms); }
  hint(html: string | null, ms = 7000) { if (html === null) { this.e.hint.classList.remove("on"); return; } this.e.hint.innerHTML = html; this.flash("hint", ms); }
  glass(n: number) {
    if (n === this.glassShown) return;
    const first = this.glassShown < 0;
    this.glassShown = n;
    this.e.glass.querySelector("span")!.textContent = String(n);
    if (first) return;
    this.e.glass.style.opacity = "1";
    clearTimeout(this.timers.glass);
    this.timers.glass = window.setTimeout(() => { this.e.glass.style.opacity = "0"; }, 4200);
  }
  toggleHud() { this.hidden = !this.hidden; this.e.hud.classList.toggle("hide", this.hidden || this.screen !== "ride"); this.e.icons.classList.toggle("hide", this.hidden); }

  stick(s: { x: number; y: number; kx: number; ky: number; on: boolean }) {
    const e = this.e.stick;
    e.classList.toggle("on", s.on);
    if (!s.on) return;
    e.style.transform = `translate(${s.x}px, ${s.y}px)`;
    (e.firstElementChild as HTMLElement).style.transform = `translate(${s.kx - s.x}px, ${s.ky - s.y}px)`;
  }

  setMarks(list: Mark[], dt: number) {
    // A name or a trick in the middle of the view has the floor. The next light waits its turn.
    const talking = this.e.place.classList.contains("on") || this.e.trick.classList.contains("on"), W = innerWidth, H = innerHeight, near = Math.min(260, W * 0.36);
    this.e.trick.classList.toggle("low", this.e.place.classList.contains("on"));
    // Riders out of view line up at the side they are on, always in the same order, so nobody's name lands on another's.
    const col: Record<number, Mark[]> = { [-1]: [], 0: [], 1: [] };
    for (const m of list) col[m.edge].push(m);
    for (const s of [-1, 1]) col[s].forEach((m, i) => { m.x = s < 0 ? 0 : W; m.y = H * 0.5 + (i - (col[s].length - 1) / 2) * 27; });
    // A label beside an occupied column gives way to it; the rider themself is in plain sight.
    for (const m of col[0]) { const c = col[m.x < W / 2 ? -1 : 1]; if (c.length && Math.min(m.x, W - m.x) < 150 && Math.abs(m.y - H * 0.5) < c.length * 14 + 34) m.show = 0; }
    // In view, the nearer rider keeps their label. Lists arrive nearest first.
    col[0].forEach((m, i) => { for (let k = 0; k < i; k++) { const q = col[0][k]; if (q.show > 0.2 && Math.abs(q.x - m.x) < 64 && Math.abs(q.y - m.y) < 40) { m.show = 0; break; } } });
    const keep = new Set<string>();
    for (const m of list) {
      keep.add(m.id);
      let e = this.marks.get(m.id);
      if (!e) { const n = el("div", `mark ${m.kind}`, "<div><span></span><i></i><small></small></div>"); this.e.marks.append(n); e = { n, x: m.x, y: m.y, edge: m.edge, k: 0 }; this.marks.set(m.id, e); }
      if (e.edge !== m.edge) { e.edge = m.edge; e.k = 1; } // glide between the column and the real place
      e.k = damp(e.k, 0, 9, dt);
      e.x += (m.x - e.x) * (1 - e.k); e.y += (m.y - e.y) * (1 - e.k);
      const n = e.n, [name, sub] = [n.querySelector("span")!, n.querySelector("small")!];
      if (name.textContent !== m.label) name.textContent = m.label;
      if (sub.textContent !== m.sub) sub.textContent = m.sub;
      n.classList.toggle("l", m.edge < 0); n.classList.toggle("r", m.edge > 0);
      n.style.transform = `translate(${e.x.toFixed(1)}px, ${e.y.toFixed(1)}px)`;
      n.style.opacity = (m.kind === "light" && !m.edge && talking && Math.abs(m.x - W / 2) < near ? 0 : m.show).toFixed(2);
    }
    for (const [k, e] of this.marks) if (!keep.has(k)) { e.n.remove(); this.marks.delete(k); }
  }

  private raceKey = "";
  race(r: RaceInfo | null, clock: number, me: number, nameOf: (id: number) => string) {
    const e = this.e.race;
    let key = "";
    if (r) {
      const left = r.go - clock, joined = r.riders.includes(me);
      if (r.results.some((x) => x.id === me)) key = `done:${r.results.length}`;
      else if (left > 0) key = joined ? `wait:${Math.ceil(left)}:${r.riders.length}` : `ask:${Math.ceil(left)}`;
      else if (joined && left > -1.4) key = "go";
    }
    if (key === this.raceKey) return;
    this.raceKey = key;
    e.replaceChildren();
    if (!r || !key) return;
    const [k, n] = key.split(":");
    const small = (t: string) => { const s = el("small"); s.textContent = t; e.append(s); };
    if (k === "ask") { small(`${nameOf(r.by)} is racing to ${r.name}. Starts in ${n}`); e.append(this.btn("Join the race", () => this.hooks.raceJoin(), "pill")); }
    else if (k === "wait") { e.append(n); small(r.riders.length > 1 ? `Race to ${r.name} with ${r.riders.filter((i) => i !== me).map(nameOf).join(", ")}` : `Race to ${r.name}`); }
    else if (k === "go") e.append("Go");
    else {
      const t = el("table");
      r.results.forEach((x, i) => { const tr = el("tr"); for (const c of [String(i + 1), x.id === me ? "You" : nameOf(x.id), `${x.time.toFixed(1)} s`]) { const td = el("td"); td.textContent = c; tr.append(td); } t.append(tr); });
      e.append(t);
    }
  }
}
