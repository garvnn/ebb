/** Connection to a room: handshake, clock sync, reconnects. Knows nothing about rendering. */
import {
  type ClientMsg, KIND_MOTION, KIND_SNAPSHOT, type Look, type Motion, MOTION_BYTES, newMotion, PROTOCOL, type PlayerInfo, readMotion, type ServerMsg, START_CLOCK, writeMotion,
} from "../../shared/protocol.ts";

export type Status = "solo" | "joining" | "live" | "lost";
export type Profile = Look;
export interface SessionEvents {
  status(s: Status, detail?: string): void;
  welcome(m: Extract<ServerMsg, { t: "welcome" }>): void;
  message(m: ServerMsg): void;
  motion(id: number, m: Motion): void;
}

export class Session {
  status: Status = "solo";
  room = "";
  id = 0;
  /** Round trip in ms, smoothed. */
  rtt = 0;
  private ws: WebSocket | null = null;
  private token = "";
  private profile: Profile = { name: "", rider: "", board: "", paint: 0 };
  private ev: SessionEvents;
  private tries = 0;
  private retry = 0;
  private pinger = 0;
  private want = false;
  private seq = 0;
  private out = new Uint8Array(MOTION_BYTES + 1);
  private view = new DataView(this.out.buffer, 1);
  private lastHeard = 0;
  /** Room clock minus performance clock, in seconds. */
  private offset = START_CLOCK - performance.now() / 1000;
  private target = this.offset;
  private samples: { rtt: number; off: number }[] = [];

  constructor(ev: SessionEvents) {
    this.ev = ev;
    this.out[0] = KIND_MOTION;
    addEventListener("online", () => this.hurry());
    document.addEventListener("visibilitychange", () => { if (!document.hidden) this.hurry(); });
    addEventListener("pagehide", (e) => { if (!e.persisted && this.ws?.readyState === 1) this.ws.close(1000); });
  }

  /** Page time of the current frame, in seconds. Latched, so everything computed in one frame shares one instant. */
  private at = performance.now() / 1000;
  /** Shared room time in seconds. Runs locally when alone. */
  get clock() { return this.at + this.offset; }
  setClock(c: number) { this.offset = this.target = c - this.at; }

  /** Eases toward the measured offset so time never jumps while riding. */
  tick(dt: number, now = this.at + dt) {
    this.at = now;
    const d = this.target - this.offset;
    if (Math.abs(d) > 1.5) this.offset = this.target;
    else this.offset += d * Math.min(1, dt * 2);
    if (this.status === "live" && performance.now() - this.lastHeard > 9000) this.ws?.close(); // silent link: treat as dropped
  }

  join(room: string, profile: Profile) {
    this.close(false);
    this.want = true;
    this.room = room;
    this.profile = profile;
    this.token = read(room);
    this.tries = 0;
    this.open();
  }

  leave() { this.close(true); this.set("solo"); }

  private close(bye: boolean) {
    this.want = false;
    clearTimeout(this.retry);
    clearInterval(this.pinger);
    const ws = this.ws;
    this.ws = null;
    if (ws) { if (bye && ws.readyState === 1) ws.send(JSON.stringify({ t: "bye" } satisfies ClientMsg)); ws.onclose = ws.onmessage = ws.onerror = ws.onopen = null; ws.close(); }
    if (bye) forget(this.room);
  }

  private set(s: Status, detail?: string) { this.status = s; this.ev.status(s, detail); }

  private open() {
    clearTimeout(this.retry);
    this.set(this.tries ? "lost" : "joining");
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    const giveUp = setTimeout(() => { if (ws.readyState !== 1) ws.close(); }, 7000);
    ws.onopen = () => {
      clearTimeout(giveUp);
      this.send({ t: "hello", v: PROTOCOL, room: this.room, ...this.profile, token: this.token || undefined, clock: this.clock });
    };
    ws.onmessage = (e) => { this.lastHeard = performance.now(); this.receive(e.data); };
    ws.onerror = () => {};
    ws.onclose = (e) => {
      clearTimeout(giveUp);
      clearInterval(this.pinger);
      if (this.ws !== ws) return;
      this.ws = null;
      if (!this.want) return;
      if (e.code === 4002) { this.want = false; this.set("solo", "replaced"); return; }
      if (e.code === 4001) { this.want = false; this.set("solo", e.reason || "refused"); return; }
      this.tries++;
      this.set("lost");
      const wait = Math.min(10_000, 400 * 2 ** Math.min(6, this.tries - 1)) * (0.7 + Math.random() * 0.6);
      this.retry = window.setTimeout(() => this.open(), wait);
    };
  }

  /** Back online or back in view: do not sit out the rest of the backoff. */
  private hurry() { if (this.want && !this.ws) { this.tries = Math.max(1, Math.min(this.tries, 2)); this.open(); } }

  private receive(data: string | ArrayBuffer) {
    if (typeof data !== "string") {
      const d = new DataView(data);
      if (d.getUint8(0) !== KIND_SNAPSHOT) return;
      const n = d.getUint8(1);
      for (let i = 0; i < n; i++) { const o = 2 + i * (MOTION_BYTES + 1); this.ev.motion(d.getUint8(o), readMotion(d, o + 1, newMotion())); }
      return;
    }
    const m = JSON.parse(data) as ServerMsg;
    if (m.t === "welcome") {
      this.id = m.id; this.token = m.token; this.room = m.room; this.tries = 0;
      write(m.room, m.token);
      this.samples = [];
      this.target = m.clock - performance.now() / 1000;
      this.set("live");
      this.ev.welcome(m);
      this.ping();
      clearInterval(this.pinger);
      let k = 0;
      // A quick burst to lock the clock, then a slow heartbeat.
      this.pinger = window.setInterval(() => { if (k++ < 6 || k % 8 === 0) this.ping(); }, 400);
      return;
    }
    if (m.t === "pong") {
      const now = performance.now(), rtt = now - m.c;
      this.rtt = this.rtt ? this.rtt * 0.8 + rtt * 0.2 : rtt;
      this.samples.push({ rtt, off: m.clock + rtt / 2000 - now / 1000 });
      if (this.samples.length > 12) this.samples.shift();
      // The fastest round trip is the least distorted one.
      this.target = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a)).off;
      return;
    }
    if (m.t === "no") { this.want = false; this.set("solo", m.why); return; }
    this.ev.message(m);
  }

  private ping() { this.send({ t: "ping", c: performance.now() }); }
  send(m: ClientMsg) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m)); }
  /** Tells the room how this rider looks now. Someone flicking through the cast sends one message, not ten. */
  look(p: Profile) {
    this.profile = p;
    clearTimeout(this.lookT);
    this.lookT = setTimeout(() => { if (this.status === "live") this.send({ t: "look", ...this.profile }); }, 220);
  }
  private lookT: ReturnType<typeof setTimeout> | undefined;

  sendMotion(m: Motion) {
    if (this.status !== "live" || this.ws?.readyState !== 1 || this.ws.bufferedAmount > 8000) return;
    m.seq = this.seq = (this.seq + 1) & 0xffff;
    writeMotion(this.view, 0, m);
    this.ws.send(this.out);
  }
}

const key = (r: string) => `ebb.seat.${r}`;
const read = (r: string) => { try { return sessionStorage.getItem(key(r)) ?? ""; } catch { return ""; } };
const write = (r: string, t: string) => { try { sessionStorage.setItem(key(r), t); } catch { /* private mode */ } };
const forget = (r: string) => { try { sessionStorage.removeItem(key(r)); } catch { /* private mode */ } };
export type { PlayerInfo };
