/** Choosing who to ride as, and on what. The desert and the rider do the showing; this is the writing beside them. */
import { persist, save } from "../core/save.ts";
import { BOARDS, type BoardDef, boardById } from "../rider/boards.ts";
import { CAST, type RiderDef, riderById } from "../rider/cast.ts";
import { fit, GROUND_NAMES, GROUNDS, type Loadout, readGround, readTraits, TRAIT_NAMES, TRAITS, tuneFor } from "../rider/loadout.ts";

export type Tab = "rider" | "board";
export interface PickerHooks {
  wear(l: Loadout): void; tick(up?: boolean): void; done(): void;
  /** Which side is being looked at, and the empty part of the screen to put it in: centre and size as shares of the screen. */
  frame(tab: Tab, x: number, y: number, w: number, h: number): void;
  /** Off the ground, to show how they move. */
  hop(): void;
  /** Asks for the little pictures. */
  pictures(): void;
  repaint(board: string, paint: number): void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "") => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const everyTune = () => CAST.flatMap((r) => BOARDS.map((b) => tuneFor(r.id, b.id)));
const TEN = (v: number) => Math.round(v * 10);

interface Bar { row: HTMLElement; bar: HTMLElement; by: HTMLElement; name: string }

export class Picker {
  readonly node = el("div", "pick hide");
  private hooks: PickerHooks;
  private tab: Tab = "rider";
  private now: Loadout = { rider: "", board: "", paint: 0 };
  private open = false;
  private tabs = {} as Record<Tab, HTMLButtonElement>;
  private rails = {} as Record<Tab, HTMLElement>;
  private thumbs = new Map<string, HTMLButtonElement>();
  private who = el("div", "who"); private stats = el("div", "stats"); private hole = el("div", "hole"); private go = el("div", "go");
  private name = el("h2"); private kind = el("p", "kind"); private blurb = el("p", "blurb"); private gift = el("p", "gift"); private paints = el("div", "paints");
  private pair = el("h3"); private match = el("p", "fit");
  private bars = new Map<string, Bar>();
  private ok = el("button", "pill");

  constructor(hooks: PickerHooks) {
    this.hooks = hooks;
    const n = this.node, tabs = el("div", "tabs");
    tabs.setAttribute("role", "tablist");
    for (const [t, label] of [["rider", "Rider"], ["board", "Board"]] as const) {
      const b = el("button", "", label), rail = el("div", "rail");
      b.setAttribute("role", "tab");
      b.onclick = () => { if (this.tab !== t) { hooks.tick(t === "board"); this.turn(t); } };
      this.tabs[t] = b; this.rails[t] = rail;
      tabs.append(b);
      for (const d of t === "rider" ? CAST : BOARDS) {
        const c = el("button", "thumb"), tag = "role" in d ? d.role : d.kind;
        c.style.setProperty("--c", "role" in d ? d.cloth : d.paints[0].base);
        c.append(el("i"), el("span", "", d.name));
        c.setAttribute("aria-label", `${d.name}, ${tag.toLowerCase()}`);
        c.onclick = () => this.choose(t, d.id, true);
        this.thumbs.set(`${t}:${d.id}`, c);
        rail.append(c);
      }
    }
    const bars = el("div", "bars"), ground = el("div", "ground");
    const row = (into: HTMLElement, key: string, name: string) => {
      const r = el("div", "stat"), bar = el("div", "bar"), by = el("em");
      bar.append(el("i"), el("b"), el("u"));
      r.append(el("span", "", name), bar, by);
      r.setAttribute("role", "img");
      this.bars.set(key, { row: r, bar, by, name });
      into.append(r);
    };
    for (const k of TRAITS) row(bars, k, TRAIT_NAMES[k]);
    for (const k of GROUNDS) row(ground, k, GROUND_NAMES[k]);
    this.who.append(this.name, this.kind, this.blurb, this.gift, this.paints);
    this.stats.append(this.pair, bars, ground, this.match);
    const back = el("button", "plain", "Back");
    this.ok.onclick = () => this.keep();
    back.onclick = () => hooks.done();
    this.go.append(this.ok, back);
    n.append(this.who, this.hole, tabs, this.rails.rider, this.rails.board, this.stats, this.go);
    addEventListener("keydown", (e) => this.key(e));
    addEventListener("resize", () => { if (this.open) this.place(); });
    new ResizeObserver(() => { if (this.open) this.place(); }).observe(this.hole);
  }

  /** What they rode in as, and what they leave as unless they say otherwise. */
  get kept(): Loadout { return { rider: riderById(save.rider).id, board: boardById(save.board).id, paint: save.paints[save.board] ?? 0 }; }

  show(on: boolean) {
    if (on === this.open) return;
    this.open = on;
    if (!on) { this.hooks.wear(this.kept); return; }
    this.now = this.kept;
    this.hooks.pictures();
    this.turn("rider");
  }

  picture(kind: Tab, id: string, c: HTMLCanvasElement) {
    const i = this.thumbs.get(`${kind}:${id}`)?.firstElementChild;
    c.setAttribute("aria-hidden", "true");
    i?.replaceChildren(c);
  }

  private keep() {
    const { rider, board, paint } = this.now;
    if (this.locked()) return;
    save.rider = rider; save.board = board; save.paints = { ...save.paints, [board]: paint };
    persist();
    this.hooks.done();
  }

  private turn(t: Tab) {
    this.tab = t;
    for (const k of ["rider", "board"] as const) { this.tabs[k].setAttribute("aria-selected", String(k === t)); this.rails[k].classList.toggle("off", k !== t); }
    this.paint();
  }
  private choose(t: Tab, id: string, up: boolean) {
    if (this.now[t] === id) { this.hooks.hop(); return; }
    this.hooks.tick(up);
    this.now = t === "rider" ? { ...this.now, rider: id } : { ...this.now, board: id, paint: save.paints[id] ?? 0 };
    this.paint();
  }
  private step(d: number) {
    const list: { id: string }[] = this.tab === "rider" ? CAST : BOARDS, i = list.findIndex((x) => x.id === this.now[this.tab]);
    this.choose(this.tab, list[(i + d + list.length) % list.length].id, d > 0);
  }
  private key(e: KeyboardEvent) {
    if (!this.open || e.ctrlKey || e.metaKey || e.altKey) return;
    const c = e.code, free = e.target === document.body;
    if (c === "ArrowLeft" || c === "KeyA") this.step(-1);
    else if (c === "ArrowRight" || c === "KeyD") this.step(1);
    else if (["ArrowUp", "ArrowDown", "KeyW", "KeyS"].includes(c)) { this.hooks.tick(this.tab === "rider"); this.turn(this.tab === "rider" ? "board" : "rider"); }
    else if (c === "Space" && free) this.hooks.hop();
    else if (c === "Enter" && free) this.keep();
    else return;
    e.preventDefault();
  }

  /** The first thing in the way of leaving like this, if anything is. */
  private locked(): RiderDef | BoardDef | null {
    const r = riderById(this.now.rider), b = boardById(this.now.board), first = this.tab === "rider" ? [r, b] : [b, r];
    return first.find((d) => save.glass < d.cost) ?? null;
  }

  private paint() {
    const l = this.now, r = riderById(l.rider), b = boardById(l.board), t = this.tab, d = t === "rider" ? r : b, shut = save.glass < d.cost, lock = this.locked();
    this.hooks.wear(l);
    this.node.dataset.tab = t;
    this.name.textContent = d.name;
    this.kind.textContent = t === "rider" ? r.role : b.kind;
    this.blurb.textContent = shut ? `${t === "rider" ? "Joins you" : "Yours"} after ${d.cost} pieces of sea glass. You have ${save.glass}.` : d.blurb;
    this.who.classList.toggle("shut", shut);
    this.gift.textContent = r.gift;
    this.gift.hidden = t !== "rider"; this.paints.hidden = t !== "board";
    if (t === "board") this.swatches(b);
    this.pair.textContent = `${r.name} on ${b.name}`;
    this.match.textContent = fit(r, b);
    const k = this.kept, a = tuneFor(k.rider, k.board), z = tuneFor(r.id, b.id), was = readTraits(a, everyTune), is = readTraits(z, everyTune), wasG = readGround(a), isG = readGround(z);
    for (const x of TRAITS) this.level(x, was[x], is[x]);
    for (const x of GROUNDS) this.level(x, wasG[x], isG[x]);
    for (const [kind, list] of [["rider", CAST], ["board", BOARDS]] as const) for (const x of list) {
      const n = this.thumbs.get(`${kind}:${x.id}`)!, on = l[kind] === x.id;
      n.setAttribute("aria-pressed", String(on));
      n.classList.toggle("kept", k[kind] === x.id);
      n.classList.toggle("shut", save.glass < x.cost);
      if (on && kind === t) n.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
    }
    this.ok.disabled = !!lock;
    this.ok.textContent = lock ? (lock === d ? "Not yet" : `${lock.name}: not yet`) : `Ride as ${r.name}`;
    this.place();
  }

  private level(key: string, was: number, is: number) {
    const { row, bar, by, name } = this.bars.get(key)!, d = TEN(is) - TEN(was), s = bar.style;
    s.setProperty("--lo", String(Math.min(was, is))); s.setProperty("--hi", String(Math.max(was, is))); s.setProperty("--was", String(was));
    row.classList.toggle("up", d > 0); row.classList.toggle("down", d < 0);
    by.textContent = d > 0 ? `+${d}` : d < 0 ? `\u2212${-d}` : "";
    row.setAttribute("aria-label", `${name}: ${TEN(is)} of 10${d ? `, ${Math.abs(d)} ${d > 0 ? "more" : "less"} than now` : ""}`);
  }

  private swatches(b: BoardDef) {
    this.paints.replaceChildren(...b.paints.map((p, i) => {
      const c = el("button", "", "");
      c.style.background = `linear-gradient(135deg, ${p.base} 0 58%, ${p.mark} 58%)`;
      c.setAttribute("aria-label", `${p.name} paint`);
      c.setAttribute("aria-pressed", String(i === this.now.paint));
      c.onclick = () => { this.hooks.tick(i > this.now.paint); this.now = { ...this.now, paint: i }; this.hooks.repaint(b.id, i); this.paint(); };
      return c;
    }), el("span", "", b.paints[this.now.paint]?.name ?? ""));
  }

  private place() {
    const q = this.hole.getBoundingClientRect(), W = innerWidth, H = innerHeight;
    this.hooks.frame(this.tab, (q.left + q.width / 2) / W, (q.top + q.height / 2) / H, q.width / W, q.height / H);
  }
}
