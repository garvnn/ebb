/** The game itself: one rider, their friends, and everything that happens when they meet the desert. */
import { Quaternion, Vector2, Vector3 } from "three";
import { CHORUS_WINDOW, cleanName, makeCode, newMotion, RACE_LIMIT, type RaceInfo, SEND_HZ, type ServerMsg, START_CLOCK, validCode } from "../../shared/protocol.ts";
import { Sound } from "../audio/audio.ts";
import { type Action, Input } from "../core/input.ts";
import { clamp, damp, hashString, lerp, sat, smooth } from "../core/math.ts";
import { detect, type QualitySetting } from "../core/quality.ts";
import { persist, save } from "../core/save.ts";
import { type Profile, Session, type Status } from "../net/session.ts";
import { Autopilot, Body, type RiderEvent, STEP, underfoot } from "../rider/body.ts";
import { BOARDS, boardById, paintOf } from "../rider/boards.ts";
import { CAST, riderById } from "../rider/cast.ts";
import { type Footing, RideFx } from "../rider/fx.ts";
import { RiderModel, type RiderState } from "../rider/model.ts";
import { type Loadout, tuneFor } from "../rider/loadout.ts";
import { BoardStand } from "../rider/stand.ts";
import { cutOf, Wake } from "../rider/wake.ts";
import { U } from "../gfx/shared.ts";
import { type Mark, type Screen, Ui } from "../ui/ui.ts";
import { type LightView, SeaGlass } from "../world/life.ts";
import { type Gate, LIGHT_DZ, type Place, type Shard } from "../world/places.ts";
import { type Friend, Friends, project, range } from "./friends.ts";
import { Hints } from "./hints.ts";
import { Portraits } from "./portraits.ts";
import { Stage } from "./stage.ts";

interface Light { id: number; key: string; name: string; x: number; y: number; z: number; litAt: number; by: number; chorus: number }
const LIGHT_REACH = 58, UP = new Vector3(0, 1, 0);
const NUMBER = ["", "", "Double ", "Triple ", "Quadruple "];

/** The rider as drawn: physics runs at 120 Hz, the screen does not, so positions are blended between steps. */
class View implements RiderState {
  x = 0; y = 0; z = 0; readonly q = new Quaternion();
  private b: Body;
  constructor(b: Body) { this.b = b; }
  get vx() { return this.b.vx; } get vy() { return this.b.vy; } get vz() { return this.b.vz; }
  get mode() { return this.b.mode; } get lean() { return this.b.lean; } get crouch() { return this.b.crouch; } get sail() { return this.b.sail; }
  get slip() { return this.b.slip; } get brake() { return this.b.brake; } get flow() { return this.b.flow; } get flipV() { return this.b.flipV; } get spinV() { return this.b.spinV; }
  get time() { return this.b.time; } get pivot() { return this.b.pivot; } get nx() { return this.b.nx; } get ny() { return this.b.ny; } get nz() { return this.b.nz; }
}

export class Game {
  readonly stage: Stage;
  readonly ui: Ui;
  readonly input: Input;
  readonly sound = new Sound();
  readonly session: Session;
  readonly friends: Friends;
  readonly body: Body;
  readonly view: View;
  model: RiderModel;
  wake: Wake;
  fx: RideFx;
  /** The room this desert belongs to, whether or not anyone else is in it. */
  code: string;
  race: RaceInfo | null = null;
  /** Test hooks. */
  auto = false;
  readonly pilot = new Autopilot(0.0, 2);
  private invite: string;
  private hints: Hints;
  private acc = 0;
  private prev = { x: 0, y: 0, z: 0, q: new Quaternion() };
  private pace = 1;
  private last = 0;
  private lights = new Map<string, Light>();
  private lit = new Map<string, { at: number; by: number }>();
  private voiced = new Set<string>();
  private next: Light | null = null;
  private nextFresh = 0;
  private lightT = 0;
  private joinRays = 0;
  private gateAt = new Map<Gate, number>();
  private ribs = 0; private ribsT = 0;
  private bellT = new Map<number, number>();
  private met = new Set<number>();
  private run = { id: -1, n: 0 };
  private flipSign = 1; private flipMax = 0;
  private railT = 0;
  private callT = 0;
  private motion = newMotion();
  private sendT = 0;
  private sentMode = "";
  private wantFriend = 0;
  private held = false;
  private raceTick = -1;
  private raceEnd = 0;
  private bias = 0;
  private kelp = 0;
  /** Fresh from a landing: the groove starts as a crater. */
  private thud = 0;
  private storeT = 0;
  private grit = 0;
  private placed = false;
  /** The choosing screen: a board stood on its tail, pictures of everyone, a hop on request, and where to stand. */
  private stand = new BoardStand();
  private portraits = new Portraits((k, id, c) => this.ui.picker.picture(k, id, c));
  private hop = 0;
  private asked = false;
  private fresh = 0;
  private room = new Vector2();
  private announced = 0;
  private v = new Vector3();
  frames = 0;

  constructor(canvas: HTMLCanvasElement, root: HTMLElement, invite: string) {
    this.invite = invite;
    this.code = invite || makeCode();
    const pick = (gl: WebGL2RenderingContext) => (save.quality === "auto" ? detect(gl) : save.quality);
    this.stage = new Stage(canvas, hashString(this.code), pick);
    this.stage.governor.onStruggle = () => { if (save.quality !== "auto") return; const n = this.stage.quality.name; if (n !== "low") this.stage.setQuality(n === "high" ? "medium" : "low"); };
    this.ui = new Ui(root, {
      ride: () => this.ride(), host: () => this.host(), join: (c) => this.join(c), leaveRoom: () => this.leaveRoom(), resume: () => this.ride(), quit: () => this.quit(),
      goFriend: () => this.home(), race: () => this.startRace(), raceJoin: () => { if (this.race) this.session.send({ t: "raceIn", id: this.race.id }); }, call: () => this.call(), menu: () => this.menu(),
      pick: {
        wear: (l) => this.wear(l), hop: () => this.leap(), pictures: () => this.portraits.want(save.rider, save.paints), repaint: (b, p) => this.portraits.again(b, p),
        frame: (tab, x, y, w, h) => { const e = this.stage.eye; if (tab === "board" !== (e.subject === 1)) e.face(); e.subject = tab === "board" ? 1 : 0; e.roomW = Math.max(0.2, w); e.roomH = Math.max(0.2, h); this.room.set(x * 2 - 1, 1 - y * 2); },
      },
      name: (n) => { save.name = n; persist(); this.session.look(this.profile); },
      volumes: () => this.volumes(), quality: (q) => this.setQuality(q), tick: (up) => this.sound.tick(up),
    });
    this.input = new Input(canvas);
    this.input.onAction = (a) => this.action(a);
    this.input.onLook = (x, y) => this.stage.eye.look(x, y);
    this.input.onDevice = (d) => this.ui.setDevice(d);
    this.input.onTurn = (x, y) => this.stage.eye.handle(x, y);
    this.input.onZoom = (k) => this.stage.eye.nearer(k);
    this.input.onTap = () => this.leap();
    this.ui.setDevice(this.input.device);
    this.friends = new Friends(this.stage, this.sound);
    this.session = new Session({
      status: (s, why) => this.onStatus(s, why), welcome: (m) => this.onWelcome(m), message: (m) => this.onMessage(m),
      motion: (id, m) => this.friends.push(id, m, this.session.clock),
    });
    this.hints = new Hints(this.ui);

    const def = riderById(save.rider), board = boardById(save.board), paint = save.paints[board.id] ?? 0, wake = paintOf(board, paint).wake;
    this.body = new Body(this.stage.world, tuneFor(def.id, board.id));
    this.body.obstacles = this.stage.places;
    this.view = new View(this.body);
    this.model = new RiderModel(def, board, paint);
    this.wake = new Wake(board.trail, wake);
    this.fx = new RideFx(wake);
    this.stand.root.visible = false;
    this.stage.scene.add(this.model.root, this.wake.mesh, this.stand.root);
    this.stage.places.onDevil = () => { this.whirl = true; this.sound.sail(true); this.sound.gate(); };
    this.stage.places.onJelly = () => { this.sound.jelly(); this.fx.sparks(this.view.x - this.stage.ox, this.view.y - this.stage.oy, this.view.z - this.stage.oz, 26, 6, this.stage.ps, [0.5, 1, 0.9]); };
    this.stage.air(this.session.clock);
    this.begin();
    this.body.flow = 0.5;
    this.stage.eye.orbit = 0.7;
    this.ui.paintTitle(invite);
    this.volumes();
    for (const ev of ["pointerdown", "keydown", "touchend"]) addEventListener(ev, () => { void this.sound.unlock().then(() => this.volumes()); }, { passive: true });
    document.addEventListener("visibilitychange", () => { this.sound.suspend(document.hidden); this.last = 0; });
  }

  get playing() { return this.ui.screen === "ride"; }
  get live() { return this.session.status !== "solo"; }
  get profile(): Profile { return { name: cleanName(save.name), rider: this.model.def.id, board: this.model.deck.id, paint: this.model.paint }; }
  private volumes() { this.sound.setVolumes(save.music, save.effects, save.muted); }
  private setQuality(q: QualitySetting) { this.stage.setQuality(q === "auto" ? detect(this.stage.gl.getContext() as WebGL2RenderingContext) : q); }

  // -- moving between screens -------------------------------------------------------------------------------------

  ride() {
    const first = !this.wasRiding;
    this.ui.show("ride");
    this.input.enabled = true;
    if (first) { save.rides++; persist(); if (this.body.flow < 0.4) this.body.flow = 0.4; this.nextFresh = 10; this.ui.glass(save.glass); }
  }
  private menu() {
    const s = this.ui.screen;
    if (s === "ride") { this.input.release(); this.input.enabled = false; this.ui.show("pause"); this.sound.tick(false); }
    else if (s === "pause") this.ride();
    else if (s === "friends" || s === "settings" || s === "riders") this.ui.goBack();
  }
  private quit() {
    if (this.live) this.leaveRoom();
    this.race = null;
    this.input.enabled = false;
    this.ui.paintTitle("");
    this.ui.show("title");
  }
  private action(a: Action) {
    if (a === "menu") this.menu();
    else if (!this.playing) return;
    else if (a === "call") this.call();
    else if (a === "home") this.home();
    else if (a === "race") this.startRace();
    else this.ui.toggleHud();
  }
  /** Puts on a rider and a board. Anything not yet earned can be looked at, but not ridden or shown to friends. */
  private wear(l: Loadout) {
    const r = riderById(l.rider), b = boardById(l.board), m = this.model, wake = paintOf(b, l.paint).wake;
    if (m.def !== r) {
      m.dispose();
      this.model = new RiderModel(r, b, l.paint);
      this.stage.scene.add(this.model.root);
      this.sound.call(r.call, 0, 0.6);
    } else if (m.deck !== b || m.paint !== l.paint) m.setBoard(b, l.paint);
    else return;
    this.wake.set(b.trail, wake); this.fx.setColor(wake);
    this.fresh = 1;
    if (save.glass < r.cost || save.glass < b.cost) return;
    this.body.tune = tuneFor(r.id, b.id);
    this.session.look(this.profile);
  }

  // -- rooms --------------------------------------------------------------------------------------------------------

  private url(path: string) { try { history.replaceState(null, "", path + location.search); } catch { /* sandboxed */ } }

  /** Opens this very desert to others. Nothing reloads and you keep your line. */
  private host() { this.placed = true; this.session.join(this.code, this.profile); }

  private join(code: string) {
    if (!validCode(code)) return;
    if (code !== this.code) this.enter(code);
    this.placed = false;
    this.session.join(code, this.profile);
    this.ride();
  }
  private enter(code: string) {
    this.code = code;
    this.stage.flash = 1;
    this.lights.clear(); this.lit.clear(); this.voiced.clear(); this.met.clear(); this.gateAt.clear(); this.next = null; this.race = null;
    this.stage.setSeed(hashString(code));
    this.stage.air(this.session.clock);
    this.begin(24);
  }
  private leaveRoom() {
    try { sessionStorage.removeItem(`ebb.at.${this.code}`); } catch { /* private mode */ }
    this.session.leave();
    this.friends.clear();
    this.race = null;
    this.url("/");
  }

  private onStatus(s: Status, why?: string) {
    if (s === "live") { this.url(`/r/${this.code}`); this.ui.paintTitle(""); this.invite = ""; }
    if (s === "lost" && this.announced !== 1) { this.announced = 1; this.ui.toast("Signal lost. Keep riding, we are looking for the others", 5000); }
    if (s === "live" && this.announced === 1) this.ui.toast("Back together");
    if (s === "live") this.announced = 0;
    if (s === "solo" && why) {
      this.friends.clear();
      this.url("/");
      this.ui.toast(why === "full" ? "That room is full. Riding alone for now" : why === "version" ? "Ebb has been updated. Reload to ride together" : why === "replaced" ? "You joined this room from another tab" : why === "slow" ? "Too many tries. Wait a minute" : "The desert is busy. Try again soon", 6000);
    }
    this.refreshRoom();
  }
  private refreshRoom() { this.ui.setRoom(this.code, this.session.status, this.friends.infos); }

  private onWelcome(m: Extract<ServerMsg, { t: "welcome" }>) {
    if (Math.abs(m.clock - this.session.clock) > 20) this.stage.flash = Math.max(this.stage.flash, 0.8);
    this.friends.sync(m.players);
    const mine = [...this.lit.keys()];
    for (const k of m.lit) if (!this.lit.has(k)) this.lit.set(k, { at: -999, by: 0 });
    for (const k of mine.slice(-12)) if (!m.lit.includes(k)) this.session.send({ t: "lit", key: k });
    this.setRace(m.race);
    if (!this.placed) {
      this.placed = true;
      const at = m.resumed ? this.recall() : null;
      if (at) this.spawnAt(at[0], at[1], 7, 16);
      else if (m.players.some((p) => !p.away)) this.wantFriend = 4;
    }
    this.refreshRoom();
  }

  private onMessage(m: ServerMsg) {
    switch (m.t) {
      case "join": this.friends.add(m.p); this.ui.toast(m.back ? `${m.p.name} is back` : `${m.p.name} dropped in`); this.sound.call(riderById(m.p.rider).call, 0, 0.5); this.refreshRoom(); break;
      case "leave": this.ui.toast(`${this.friends.name(m.id)} rode on`); this.friends.remove(m.id); this.refreshRoom(); break;
      case "away": { const f = this.friends.all.get(m.id); if (f) f.info.away = true; this.refreshRoom(); break; }
      case "look": this.friends.add(m.p); this.refreshRoom(); break;
      case "call": this.friends.heard(m.id); break;
      case "lit": this.onLit(m.key, m.id); break;
      case "chorus": this.onChorus(m.key, m.ids); break;
      case "race": this.setRace(m.race); break;
    }
  }

  /** Where this rider was, so a reload puts them back on the same dune. */
  private remember(dt: number) {
    if (!this.live || !this.placed || (this.storeT -= dt) > 0) return;
    this.storeT = 1.5;
    try { sessionStorage.setItem(`ebb.at.${this.code}`, JSON.stringify([Math.round(this.body.x), Math.round(this.body.z)])); } catch { /* private mode */ }
  }
  private recall(): [number, number] | null {
    try { const v = JSON.parse(sessionStorage.getItem(`ebb.at.${this.code}`) ?? "null"); return Array.isArray(v) && v.length === 2 && v.every(Number.isFinite) ? (v as [number, number]) : null; } catch { return null; }
  }

  // -- placing the rider ----------------------------------------------------------------------------------------------

  spawnAt(x: number, z: number, height = 0, speed = 14, yaw = 0) {
    this.body.spawn(x, z, yaw, height, speed);
    Object.assign(this.prev, { x: this.body.x, y: this.body.y, z: this.body.z });
    this.prev.q.copy(this.body.q);
    this.acc = 0;
    this.blend(1);
    this.stage.eye.reset();
    this.model.resetCloth();
    this.wake.clear();
    this.gateAt.clear();
  }

  private begin(height = 0) { const [x, z] = this.stage.places.start(); this.spawnAt(x, z, height, height ? 20 : 12); }

  /** To the nearest friend, or back onto open sand when alone. */
  home() {
    if (this.held) return;
    const n = this.friends.nearest(this.body.x, this.body.z);
    this.stage.flash = 0.9;
    this.sound.gate();
    if (n) this.dropNear(n.f);
    else this.spawnAt(this.body.x, this.body.z - 6, 7, 14);
  }
  private dropNear(f: Friend) {
    const r = f.r, h = Math.hypot(r.vx, r.vz), yaw = h > 2 ? Math.atan2(r.vx, -r.vz) : 0, side = Math.random() < 0.5 ? -4 : 4;
    this.spawnAt(r.x - Math.sin(yaw) * 15 + Math.cos(yaw) * side, r.z + Math.cos(yaw) * 15 + Math.sin(yaw) * side, 8, clamp(h + 4, 14, 38), yaw);
    this.body.flow = Math.max(this.body.flow, 0.45);
  }

  // -- the call ---------------------------------------------------------------------------------------------------------

  call() {
    if (this.callT > 0) return;
    this.callT = 0.45;
    const S = this.stage, v = this.view;
    this.sound.call(this.model.def.call, 0, 1);
    this.fx.sparks(v.x - S.ox, v.y - S.oy + 2.1, v.z - S.oz, 26, 5, S.ps);
    this.session.send({ t: "call", n: 0 });
    // The rays are always listening.
    this.joinRays = Math.max(this.joinRays, 5);
  }

  // -- lights -----------------------------------------------------------------------------------------------------------

  private findLights(dt: number) {
    this.lightT -= dt;
    this.nextFresh -= dt;
    if (this.lightT > 0) return;
    this.lightT = 0.4;
    const b = this.body;
    let best: Light | null = null, bc = 1e12;
    const near = new Set<string>();
    for (const L of this.stage.places.lightsNear(b.x, b.z)) {
      near.add(L.key);
      let g = this.lights.get(L.key);
      if (!g) { const s = this.stage.places.lightSpot(L); g = { id: L.id, key: L.key, name: L.name, x: s.x, y: s.y, z: s.z, litAt: -1, by: 0, chorus: 0 }; this.lights.set(L.key, g); }
      const lit = this.lit.get(L.key);
      g.litAt = lit ? lit.at : -1; g.by = lit?.by ?? 0;
      const down = b.z - g.z;
      if (down < -30) continue;
      const cost = down + Math.abs(g.x - b.x) * 1.3 + (lit ? 1500 : 0) - (g === this.next ? 260 : 0);
      if (!lit && cost < bc) { bc = cost; best = g; }
    }
    for (const k of this.lights.keys()) if (!near.has(k)) this.lights.delete(k);
    if (best && best !== this.next) { this.next = best; this.nextFresh = 11; }
    if (!best) this.next = null;
  }

  private reachLights() {
    const b = this.body;
    if (!this.playing) return;
    for (const L of this.lights.values()) {
      if (Math.hypot(L.x - b.x, L.z - b.z) > LIGHT_REACH) continue;
      const lit = this.lit.get(L.key), now = this.session.clock;
      if (!lit) {
        this.lit.set(L.key, { at: now, by: this.session.id });
        this.voiced.add(L.key);
        this.session.send({ t: "lit", key: L.key });
        save.lamps++; persist();
        this.wakeLight(L);
        this.body.addFlow(0.5);
        this.joinRays = Math.max(this.joinRays, 9);
        this.ui.placeName(L.name, this.live && this.friends.all.size ? "Hold here. A second rider makes it a chorus" : save.lamps === 1 ? "Your first light. There are more downhill" : `${save.lamps} lights woken`);
        this.hints.lit();
        this.lightT = 0;
      } else if (this.session.status === "live" && lit.by !== this.session.id && !this.voiced.has(L.key) && now - lit.at < CHORUS_WINDOW) {
        this.voiced.add(L.key);
        this.session.send({ t: "lit", key: L.key });
      }
    }
  }
  private wakeLight(L: Light) {
    const S = this.stage;
    this.sound.lamp();
    for (let i = 0; i < 5; i++) this.fx.sparks(L.x - S.ox, L.y - S.oy + 5 + i * 4.6, L.z - S.oz, 16, 5 + i, S.ps, [1, 0.8, 0.45]);
  }
  private onLit(key: string, id: number) {
    if (this.lit.has(key)) { if (id !== this.session.id) this.lit.set(key, { at: this.session.clock, by: id }); return; }
    this.lit.set(key, { at: this.session.clock, by: id });
    const L = this.lights.get(key);
    if (!L) return;
    this.wakeLight(L);
    this.ui.toast(`${this.friends.name(id)} woke ${L.name}`);
    this.lightT = 0;
  }
  private onChorus(key: string, ids: number[]) {
    const L = this.lights.get(key), l = this.lit.get(key);
    if (l) l.at = this.session.clock;
    if (L) { L.chorus = 1; this.wakeLight(L); }
    if (!ids.includes(this.session.id)) return;
    this.sound.chorus();
    this.body.flow = 1;
    this.joinRays = 26;
    const others = ids.filter((i) => i !== this.session.id).map((i) => this.friends.name(i));
    this.ui.placeName("Chorus", `You and ${others.join(", ")}`);
  }

  private lightViews(dt: number): LightView[] {
    const b = this.body, out: LightView[] = [];
    const list = [...this.lights.values()].sort((p, q) => (p === this.next ? -1 : q === this.next ? 1 : Math.hypot(p.x - b.x, p.z - b.z) - Math.hypot(q.x - b.x, q.z - b.z)));
    for (const L of list) {
      L.chorus = Math.max(0, L.chorus - dt * 0.06);
      if (out.length < 4 && Math.hypot(L.x - b.x, L.z - b.z) < 3600) out.push({ id: L.id, x: L.x, y: L.y, z: L.z, lit: L.litAt !== -1, next: L === this.next, chorus: L.chorus });
    }
    return out;
  }

  // -- racing ---------------------------------------------------------------------------------------------------------------

  startRace() {
    if (this.race || !this.playing) return;
    const b = this.body;
    let to: Light | null = null, bc = 1e12;
    for (const L of this.lights.values()) { const d = b.z - L.z; if (d < 420) continue; const c = d + Math.abs(L.x - b.x) * 1.6; if (c < bc) { bc = c; to = L; } }
    if (!to) { this.ui.toast("No light far enough ahead to race to yet"); return; }
    const from: [number, number] = [Math.round(b.x), Math.round(b.z)], dest: [number, number] = [Math.round(to.x), Math.round(to.z)];
    if (this.session.status === "live") this.session.send({ t: "race", from, to: dest, name: to.name });
    else if (this.live) this.ui.toast("Wait until the signal is back");
    else this.setRace({ id: Date.now(), by: 0, from, to: dest, name: to.name, go: this.session.clock + 4.2, riders: [0], results: [] });
  }
  private setRace(r: RaceInfo | null) {
    if (r && (!this.race || this.race.id !== r.id)) { this.raceTick = -1; this.raceEnd = 0; }
    this.race = r;
    if (!r) this.held = false;
  }
  private get me() { return this.live ? this.session.id : 0; }

  private runRace(dt: number) {
    const R = this.race;
    this.held = false;
    if (!R) return;
    const t = this.session.clock - R.go, i = R.riders.indexOf(this.me), done = R.results.some((x) => x.id === this.me);
    if (!this.live && (t > RACE_LIMIT || (done && (this.raceEnd += dt) > 6))) { this.setRace(null); return; }
    if (i < 0) return;
    const n = Math.ceil(-t);
    if (t < 0 && n <= 3 && n !== this.raceTick) {
      if (this.raceTick < 0) {
        // Everyone to the line, side by side, facing the light.
        const yaw = Math.atan2(R.to[0] - R.from[0], -(R.to[1] - R.from[1])), off = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 4.5;
        if (this.live) this.stage.flash = 0.7;
        this.spawnAt(R.from[0] + Math.cos(yaw) * off, R.from[1] + Math.sin(yaw) * off, 0, 0.1, yaw);
        this.body.flow = 0.35;
      }
      this.raceTick = n;
      this.sound.count(n);
    }
    if (t < 0 && this.raceTick > 0) this.held = true;
    if (t >= 0 && this.raceTick > 0) {
      this.raceTick = 0;
      this.sound.count(0);
      const b = this.body;
      b.vx = Math.sin(b.yaw) * 13; b.vz = -Math.cos(b.yaw) * 13; b.vy = b.vx * b.ground.dx + b.vz * b.ground.dz;
    }
    if (t > 0 && !done && Math.hypot(R.to[0] - this.body.x, R.to[1] - this.body.z) < LIGHT_REACH) {
      const place = R.results.length;
      this.sound.finish(place);
      if (this.live) { if (this.raceTick !== -2) { this.raceTick = -2; this.session.send({ t: "raceDone", id: R.id, time: t }); } }
      else { R.results.push({ id: 0, time: t }); this.raceEnd = 0; }
    }
  }

  // -- things on the way ---------------------------------------------------------------------------------------------------

  private takeGlass = (s: Shard) => {
    if (!this.playing && !this.auto) return;
    this.run = this.run.id === s.run ? { id: s.run, n: this.run.n + 1 } : { id: s.run, n: 1 };
    this.sound.glass(this.run.n, s.last);
    save.glass++;
    persist();
    this.body.addFlow(0.022);
    const S = this.stage;
    this.fx.sparks(s.x - S.ox, s.y - S.oy, s.z - S.oz, 7, 4, S.ps, SeaGlass.color(s.run));
    this.ui.glass(save.glass);
    const rider = CAST.find((c) => c.cost === save.glass), board = BOARDS.find((c) => c.cost === save.glass);
    if (rider || board) { this.ui.placeName((rider ?? board)!.name, rider ? "Will ride with you now" : "A new board is yours"); this.sound.chorus(); }
  };

  private passGates(dt: number) {
    const b = this.body, S = this.stage;
    this.ribsT -= dt;
    if (this.ribsT < 0) this.ribs = 0;
    for (const p of S.places.near) {
      for (const g of p.gates) {
        const d = (b.x - g.x) * g.nx + (b.z - g.z) * g.nz, was = this.gateAt.get(g);
        this.gateAt.set(g, d);
        if (was === undefined || was * d > 0 || Math.abs(was - d) > 12) continue;
        if (Math.abs((b.x - g.x) * g.nz - (b.z - g.z) * g.nx) > g.half || b.y - g.y > g.top) continue;
        if (p.kind === "ribs") {
          this.sound.rib(g.i, (g.i % 2 ? 0.5 : -0.5));
          this.ribs++; this.ribsT = 2.2;
          b.addFlow(0.03);
          this.fx.sparks(b.x - S.ox + g.nz * 2, b.y - S.oy + 2.5, b.z - S.oz - g.nx * 2, 6, 3, S.ps, [0.55, 1, 0.9]);
          if (this.ribs === p.gates.length && this.playing) { this.ui.trick("Played the whole whale"); b.addFlow(0.25); this.sound.trick(4); }
        } else if (p.kind === "pennants") {
          this.sound.rib(g.i + 3, g.i % 2 ? 0.4 : -0.4);
          this.ribs++; this.ribsT = 3.2;
          b.addFlow(0.06);
          this.fx.sparks(g.x - S.ox, g.y - S.oy + 3.9, g.z - S.oz, 5, 2.5, S.ps, [1, 0.62, 0.4]);
          if (this.ribs === p.gates.length && this.playing) { this.ui.trick("Threaded every flag"); b.addFlow(0.3); this.sound.trick(5); }
          else if (this.ribs > 2 && this.playing) this.ui.trick(`${this.ribs} flags`);
        } else { this.sound.gate(); b.addFlow(0.14); if (this.playing) this.ui.trick(p.kind === "wreck" ? "Through the hull" : p.kind === "village" ? "Down the old street" : "Through the arch"); }
      }
      if (p.kind === "buoy" && Math.hypot(p.x - b.x, p.z - b.z) < 6.5 && b.y - p.y < 7 && S.time - (this.bellT.get(p.id) ?? -9) > 1.5) {
        this.bellT.set(p.id, S.time);
        const k = sat(b.speed / 34);
        S.places.ring(p, 0.35 + k * 0.5);
        this.sound.bell(0.35 + 0.65 * k, this.friends.pan(p.x, p.z));
        b.addFlow(0.06);
      }
      if (this.playing && p.name && p.kind !== "light" && !this.met.has(p.id) && Math.hypot(p.x - b.x, p.z - b.z) < p.r + 32) this.meet(p);
    }
    if (this.gateAt.size > 400) this.gateAt.clear();
    let k = 0;
    for (const p of S.places.near) if (p.kind === "kelp") k = Math.max(k, 1 - smooth(p.r * 0.5, p.r + 26, Math.hypot(p.x - b.x, p.z - b.z)));
    this.kelp = damp(this.kelp, k, 4, dt);
  }
  private meet(p: Place) {
    this.met.add(p.id);
    const fresh = !save.seen.includes(p.name);
    if (fresh) { save.seen.push(p.name); persist(); this.body.addFlow(0.1); }
    this.ui.placeName(p.name);
  }

  private onEvent(e: RiderEvent) {
    const S = this.stage, b = this.body, x = b.x - S.ox, y = b.y - S.oy, z = b.z - S.oz, q = S.quality.spray;
    if (this.playing) this.hints.event(e);
    underfoot(b.ground, this.foot); this.foot.wet = b.wet;
    switch (e.t) {
      case "jump": this.sound.jump(e.power, e.crest, this.foot, this.model.deck.size); S.eye.kick(14 + 22 * e.power); this.fx.burst(x, y, z, b.vx, b.vz, 0.15 + e.power * 0.25, this.foot, S.ps, q); break;
      case "land": { this.asked = false;
        this.sound.land(e.impact, e.clean, 0, 1, this.foot, this.model.def.weight);
        this.thud = Math.min(1, e.impact / 18);
        this.fx.burst(x, y, z, b.vx, b.vz, Math.min(1, e.impact / 20), this.foot, S.ps, q);
        S.eye.bump(clamp((e.impact - 5) / 22, 0, 0.8)); S.eye.kick(e.clean ? 16 : -clamp(e.impact * 1.4, 0, 26));
        const n = e.flips + e.spins;
        if (n > 0) {
          this.sound.trick(Math.ceil(n) + (e.clean ? 1 : 0));
          const flip = e.flips ? `${NUMBER[Math.min(4, e.flips)]}${this.flipSign > 0 ? "backflip" : "front flip"}` : "", spin = e.spins ? String(Math.round(e.spins * 360)) : "";
          const t = [flip, spin].filter(Boolean).join(" ");
          this.say(`${t[0].toUpperCase()}${t.slice(1)}${e.combo > n && e.combo > 1 ? `, ${e.combo} in a row` : ""}`);
          if (e.combo > save.best) { save.best = e.combo; persist(); }
        } else if (e.glide > 3) this.say("Long glide");
        else if (e.air > 2.6 && e.clean) this.say("Big air");
        if (e.clean && n > 0) this.fx.sparks(x, y + 0.2, z, 12 + n * 6, 5, S.ps);
        break;
      }
      case "tumble": this.asked = false; this.sound.tumble(); this.fx.burst(x, y, z, b.vx, b.vz, 0.8, this.foot, S.ps, q); S.eye.bump(0.9); break;
      case "recover": this.fx.burst(x, y, z, b.vx, b.vz, 0.2, this.foot, S.ps, q); break;
      case "rail": if (!e.on) { if (e.time > 1) { this.say("Rode the spine"); this.sound.trick(2); b.addFlow(0.1); } } else this.sound.land(6, true); break;
      case "bounce": this.say(this.whirl ? "Rode the wind up" : "Moon hop"); this.whirl = false; break;
      case "sail": this.sound.sail(e.open); break;
      case "bump": if (e.speed > 4) { this.sound.land(e.speed, false); S.eye.bump(0.3); } break;
    }
  }
  private say(t: string) { if (this.playing) this.ui.trick(t); }

  /** Sand smoking off the crests ahead, so wind is something you can see. */
  private spindrift(dt: number) {
    const S = this.stage, b = this.body, w = S.weather.wind, dust = S.weather.dust;
    // In a storm the air itself has grain: streaks close to the lens.
    this.grit += dt * dust * 220 * S.quality.spray;
    while (this.grit > 1) {
      this.grit--;
      const a = S.eye.yaw + (Math.random() - 0.5) * 2, d = 3 + Math.random() ** 2 * 34, x = b.x + b.vx * 0.3 + Math.sin(a) * d, z = b.z + b.vz * 0.3 - Math.cos(a) * d;
      S.ps.emit({ x: x - S.ox + 7, y: S.world.height(x, z) - S.oy + 0.2 + Math.random() * 5, z: z - S.oz + 6, vx: -(9 + 9 * Math.random()), vy: Math.random() * 2 - 0.8, vz: -(12 + 14 * Math.random()), life: 0.9 + Math.random() * 0.7, size: 0.03, alpha: 0.85, drag: 0.2 });
    }
    this.bias += dt * (10 + 40 * w) * S.quality.spray;
    while (this.bias > 1) {
      this.bias--;
      const a = S.eye.yaw + (Math.random() - 0.5) * 1.7, d = 8 + Math.random() * 95, x = b.x + Math.sin(a) * d, z = b.z - Math.cos(a) * d;
      const y = S.terrain.height(x, z), bend = 2 * y - S.terrain.height(x, z - 5) - S.terrain.height(x, z + 5);
      if (bend < 0.42 || S.world.height(x, z) > y + 0.1) continue;
      for (let i = 0; i < 3; i++) S.ps.emit({ x: x - S.ox + (Math.random() - 0.5) * 3, y: y - S.oy + 0.1, z: z - S.oz + (Math.random() - 0.5) * 2, vx: (Math.random() - 0.5) * 2, vy: 0.5 + Math.random(), vz: -(5 + 7 * w) * (0.7 + Math.random() * 0.6), life: 1.1 + Math.random() * 1.3, size: 0.35, grow: 1.1, alpha: 0.11 + 0.10 * w, gravity: 1, drag: 0.5 });
    }
  }

  // -- the loop --------------------------------------------------------------------------------------------------------------

  private blend(k: number) {
    const v = this.view, p = this.prev, b = this.body;
    v.x = lerp(p.x, b.x, k); v.y = lerp(p.y, b.y, k); v.z = lerp(p.z, b.z, k);
    v.q.slerpQuaternions(p.q, b.q, k);
  }

  /** On the choosing screen a rider only shows off when asked. Otherwise they would be upside down half the time. */
  private leap() { this.hop = 0.5; this.asked = true; }

  private simulate(dt: number) {
    const b = this.body, calm = !this.playing && !this.auto;
    this.pilot.skill = this.auto ? 1 : this.ui.screen === "riders" ? (b.mode === "air" && this.asked ? 1 : 0) : this.ui.screen === "title" ? 0.5 : 0;
    this.pilot.targetX = this.next && !this.auto ? this.next.x + 90 : this.next ? this.next.x : null;
    const inp = this.input.update(b.mode === "air");
    const resting = this.live && (this.ui.screen === "pause" || this.ui.screen === "settings" || this.ui.screen === "friends") && b.mode === "ground";
    this.acc = Math.min(this.acc + dt, 0.12);
    b.draft = damp(b.draft, this.friends.draft(b), 5, dt);
    while (this.acc >= STEP) {
      this.acc -= STEP;
      this.prev.x = b.x; this.prev.y = b.y; this.prev.z = b.z; this.prev.q.copy(b.q);
      if (this.held) { b.vx = b.vy = b.vz = 0; b.crouch = damp(b.crouch, 1, 4, STEP); continue; }
      if (calm || this.auto) {
        const a = this.pilot.update(b, STEP);
        if (this.hop > 0) { this.hop -= STEP; a.press = b.mode === "ground" && this.hop > 0; }
        if (resting) { a.brake = true; a.pitch = 0; a.press = false; } else a.brake = false;
        b.step(a);
      } else b.step(inp);
      if (b.mode === "air") { const f = Math.abs(b.flip); if (b.time < 0.05) this.flipMax = 0; if (f > this.flipMax) { this.flipMax = f; this.flipSign = Math.sign(b.flip); } }
    }
    if (!Number.isFinite(b.x + b.y + b.z + b.vx)) { b.vx = b.vy = b.vz = 0; this.spawnAt(Number.isFinite(b.x) ? b.x : 0, Number.isFinite(b.z) ? b.z : -20, 6); }
    this.blend(this.acc / STEP);
    for (const e of b.events) this.onEvent(e);
    b.events.length = 0;
  }

  frame = (now: number) => {
    requestAnimationFrame(this.frame);
    const real = this.last ? (now - this.last) / 1000 : 1 / 60;
    this.last = now;
    if (this.playing && this.stage.governor.update(real)) this.stage.resize();
    this.advance(Math.min(0.1, Math.max(0.001, real)), now / 1000);
    this.stage.draw(this.view.x, this.view.y, this.view.z, this.body.speed);
    if (this.ui.screen === "riders" && this.frames & 1) this.portraits.step(this.stage.gl);
    if (++this.frames === 3) this.ui.show("title");
  };

  /** One frame of everything except drawing. Tests call this directly. */
  advance(real: number, now?: number) {
    const S = this.stage, b = this.body, s = this.session, screen: Screen = this.ui.screen;
    s.tick(real, now);
    // Alone, opening the menu lets time run out like sand. With friends, the world goes on.
    const still = !this.live && this.wasRiding && (screen === "pause" || screen === "settings" || screen === "friends");
    this.pace = damp(this.pace, still ? 0 : 1, 5, real);
    if (still && this.pace < 0.02) this.pace = 0;
    const dt = real * this.pace;
    if (!this.live) {
      // The title screen holds the golden hour until someone is there to ride through it.
      if (screen === "title" || screen === "boot" || (screen === "riders" && !this.wasRiding)) { if (s.clock > START_CLOCK + 55) s.setClock(START_CLOCK + 55); }
      else if (this.pace < 1) s.setClock(s.clock - real * (1 - this.pace));
    }
    this.callT -= real;
    if (dt > 1e-5) {
      S.air(s.clock);
      this.runRace(dt);
      this.simulate(dt);
      this.findLights(dt);
      this.reachLights();
      const v = this.view;
      this.joinRays -= dt;
      S.rays.join = damp(S.rays.join, this.joinRays > 0 ? 1 : 0, 0.8, dt);
      S.live(v.x, v.y, v.z, b.vx, b.vz, dt, this.lightViews(dt), this.takeGlass);
      this.passGates(dt);
      const { ox, oy, oz } = S;
      S.eye.rough = this.model.rough = b.mode === "ground" ? Math.min(1, b.under.crust * 0.45 + b.under.coral) * (1 - b.wet) : 0;
      this.model.update(v, dt, S.time, v.x - ox, v.y - oy, v.z - oz, S.world.height(v.x, v.z));
      this.thud = Math.max(0, this.thud - dt * 2.6);
      this.wake.add(v.x, v.z, S.world, b.mode === "ground", ...cutOf(b, this.thud), b.vx, b.vz, -Math.sign(b.lean) * Math.min(1, b.slip));
      this.wake.flush(ox, oy, oz);
      this.foot.soft = b.under.soft; this.foot.crust = b.under.crust; this.foot.coral = b.under.coral; this.foot.wet = b.wet;
      if (!this.stand.root.visible) this.fx.ride(v, this.model, this.foot, S.ps, dt, S.quality.spray);
      if (b.draft > 0.3 && Math.random() < dt * 30) this.fx.sparks(this.model.tail.x, this.model.tail.y + 0.1, this.model.tail.z, 1, 2, S.ps);
      this.spindrift(dt);
      if (this.playing && !this.held) this.hints.update(b, dt);
      this.network(dt);
    }
    this.friends.update(s.clock, real);
    this.lookAround(real, screen);
    S.eye.update(this.view, (x, z) => S.world.height(x, z), this.pace > 0.02 ? dt : 0, S.time, S.aspect);
    this.overlay(real);
    this.sound.update({ speed: b.speed * this.pace, slip: b.slip, brake: b.brake, mode: b.mode, sail: b.sail, wet: b.wet, flow: b.flow, dust: S.weather.dust, tod: S.atmo.tod, night: S.atmo.night, tide: S.world.presence, kelp: this.kelp, height: b.y - b.ground.y,
      lean: Math.abs(b.lean), soft: b.under.soft, crust: b.under.crust, coral: b.under.coral, size: this.model.deck.size, beside: this.friends.beside, side: this.friends.side }, this.playing);
  }
  /** A menu opened from a ride behaves differently from the same menu opened from the title. */
  private wasRiding = false;

  private lookAround(dt: number, screen: Screen) {
    const e = this.stage.eye, wide = this.stage.aspect > 1;
    if (screen === "ride" || screen === "pause") this.wasRiding = true; else if (screen === "title") this.wasRiding = false;
    e.calm = save.calm;
    const title = !this.wasRiding && screen !== "riders" && screen !== "ride", choosing = screen === "riders";
    if (choosing) this.show(dt);
    else if (this.stand.root.visible) { this.stand.root.visible = false; this.model.root.visible = true; }
    this.input.preview = choosing;
    U.uFill.value = damp(U.uFill.value, choosing ? 0.35 + 0.65 * this.stage.atmo.night + 0.3 * this.stage.eye.subject : 0, 3, dt);
    e.orbit = damp(e.orbit, title ? 0.42 + Math.sin(this.stage.time * 0.09) * 0.5 : 0, title ? 0.6 : 1.7, dt);
    e.portrait = choosing ? 1 : 0;
    const panel = screen === "pause" || screen === "friends" || screen === "settings";
    e.offX = choosing ? this.room.x : (title || panel) && wide ? 0.3 : 0;
    e.offY = choosing ? this.room.y : (title || panel) && !wide ? 0.36 : 0;
  }

  /** Whoever or whatever is being chosen steps forward with a puff of their own colour. */
  private show(dt: number) {
    const S = this.stage, m = this.model, st = this.stand.root, board = S.eye.subject === 1, x = this.view.x - S.ox, y = this.view.y - S.oy, z = this.view.z - S.oz;
    if (this.fresh === 1) this.fx.sparks(x, y + 0.4, z, 14, 2.4, S.ps);
    this.fresh = damp(this.fresh, 0, 7, dt);
    if (board !== st.visible) this.fresh = 1;
    m.root.visible = !board; st.visible = board;
    if (!board) return;
    this.stand.set(m.deck, m.paint);
    const half = m.deck.shape.length / 2, t = S.time;
    st.position.set(x, y + half + 0.1 + Math.sin(t * 1.4) * 0.03 - this.fresh * 0.35, z);
    // Stood on its tail, deck to the light, swaying enough to show an edge. Turn it round to see the belly.
    st.rotation.set(Math.PI / 2 - 0.1, 0, 0);
    this.tq.setFromAxisAngle(UP, -S.eye.yaw - 1.3 + Math.PI + Math.sin(t * 0.6) * 0.62 - this.fresh * 2.6);
    st.quaternion.premultiply(this.tq);
    st.scale.setScalar(1 - this.fresh * 0.25);
  }
  private tq = new Quaternion();

  private network(dt: number) {
    const s = this.session, b = this.body;
    if (this.wantFriend > 0) {
      this.wantFriend -= dt;
      const n = this.friends.nearest(b.x, b.z);
      if (n) { this.wantFriend = 0; if (n.d > 90) { this.stage.flash = 1; this.dropNear(n.f); } }
    }
    this.remember(dt);
    if (s.status !== "live") return;
    this.sendT -= dt;
    if (this.sendT > 0 && b.mode === this.sentMode) return;
    this.sendT = 1 / SEND_HZ;
    this.sentMode = b.mode;
    const m = this.motion;
    m.t = s.clock; m.x = b.x; m.y = b.y; m.z = b.z; m.vx = b.vx; m.vy = b.vy; m.vz = b.vz;
    m.qx = b.q.x; m.qy = b.q.y; m.qz = b.q.z; m.qw = b.q.w;
    m.flipV = b.flipV; m.spinV = b.spinV; m.lean = b.lean; m.crouch = b.crouch; m.sail = b.sail; m.slip = b.slip; m.brake = b.brake; m.flow = b.flow;
    m.mode = b.mode === "ground" ? 0 : b.mode === "air" ? 1 : b.mode === "rail" ? 2 : 3;
    s.sendMotion(m);
  }

  private whirl = false;
  private foot: Footing = { soft: 0, crust: 0, coral: 0, wet: 0 };
  private marks: Mark[] = [];
  private overlay(dt: number) {
    const S = this.stage, b = this.view, M = this.marks;
    M.length = 0;
    if (this.playing) {
      const c = S.eye.cam;
      c.position.set(S.eye.x - S.ox, S.eye.y - S.oy, S.eye.z - S.oz);
      c.updateMatrixWorld();
      this.friends.marks(M, b.x, b.y, b.z);
      const R = this.race, racing = R && R.riders.includes(this.me) && !R.results.some((x) => x.id === this.me);
      const L = racing ? [...this.lights.values()].find((q) => Math.hypot(q.x - R.to[0], q.z - R.to[1]) < 3) : this.next;
      if (L) {
        const d = Math.hypot(L.x - b.x, L.z - b.z), p = project(S, L.x, L.y + 29, L.z, this.v);
        const show = smooth(LIGHT_REACH, 170, d) * (racing || p.edge ? 0.9 : 0.34 + 0.56 * smooth(0, 1.5, this.nextFresh));
        if (show > 0.02) M.push({ id: "next", kind: "light", label: this.nextFresh > 0 || racing ? L.name : "", sub: range(d), x: p.x, y: p.y, show, edge: p.edge });
      }
      this.ui.race(R, this.session.clock, this.me, (id) => (id === this.me ? "You" : this.friends.name(id)));
      this.ui.stick(this.input.stick);
    }
    this.ui.setMarks(M, dt);
  }

  start() { requestAnimationFrame(this.frame); }

  /** For tests and photographs: `?debug` exposes the game as window.ebb. */
  readonly debug = {
    time: (tod: number | null) => { this.stage.atmo.frozen = tod; },
    weather: (w: Partial<{ dust: number; cloud: number; wind: number; mist: number }> | null) => { this.stage.weatherLock = w ? { dust: 0, cloud: 0.3, wind: 0.4, mist: 0, ...w } : null; },
    go: (x: number, z: number, height = 0, speed = 16, yaw = 0) => this.spawnAt(x, z, height, speed, yaw),
    find: (kind: string) => {
      const b = this.body, out: Place[] = [];
      for (const c of this.stage.places.cells.values()) {
        for (const p of c.places) if (p.kind === kind) out.push(p);
        if (kind === "grass") for (const p of c.places) for (const q of p.parts) if (q.k === "grass0") { out.push({ x: p.x + q.m.elements[12], y: p.y + q.m.elements[13], z: p.z + q.m.elements[14], yaw: 0, r: 3, name: kind } as Place); break; }
        for (const j of kind === "jelly" ? c.jellies : kind === "glass" ? c.shards : []) out.push({ x: j.x, y: j.y, z: j.z, yaw: 0, r: 3, name: kind } as Place);
      }
      return out.sort((p, q) => Math.hypot(p.x - b.x, p.z - b.z) - Math.hypot(q.x - b.x, q.z - b.z)).map((p) => ({ x: p.x, y: p.y, z: p.z, yaw: p.yaw, r: p.r, name: p.name }));
    },
    step: (n: number, dt = 1 / 60) => { for (let i = 0; i < n; i++) this.advance(dt); },
    lightRow: LIGHT_DZ,
  };
}
