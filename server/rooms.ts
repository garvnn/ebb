/**
 * Rooms. The world itself is a pure function of the room code, so the server never simulates or stores terrain.
 * It keeps who is here, what they have lit, the clock, and races; and it relays motion at a fixed rate.
 */
import { randomBytes } from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import {
  CHORUS_WINDOW, cleanCode, cleanName, type ClientMsg, GRACE, KIND_MOTION, KIND_SNAPSHOT, makeCode, MAX_PLAYERS, MOTION_BYTES, newMotion, PROTOCOL,
  RACE_GATHER, RACE_LIMIT, type PlayerInfo, type RaceInfo, readMotion, saneMotion, SEND_HZ, type ServerMsg, START_CLOCK, validCode,
} from "../shared/protocol.ts";

interface Player {
  id: number; token: string; name: string; rider: string; board: string; paint: number;
  ws: WebSocket | null; awaySince: number;
  /** Latest packed motion, forwarded verbatim. */
  motion: Uint8Array; fresh: boolean; hasMotion: boolean; seq: number;
  budget: number; budgetAt: number; callAt: number;
}
interface Room {
  code: string; epoch: number; players: Map<number, Player>; lit: Map<string, { at: number; ids: number[] }>;
  race: RaceInfo | null; raceSeq: number; raceTimer: NodeJS.Timeout | null; emptySince: number; nextId: number;
}

const MAX_ROOMS = Number(process.env.MAX_ROOMS ?? 2000);
const EMPTY_TTL = 10 * 60_000;

export class Rooms {
  readonly rooms = new Map<string, Room>();
  private timer: NodeJS.Timeout;
  private sweeper: NodeJS.Timeout;
  private joins = new Map<string, { n: number; at: number }>();
  private now: () => number;
  graceMs: number;

  constructor(now: () => number = Date.now, graceMs = GRACE * 1000) {
    this.now = now;
    this.graceMs = graceMs;
    this.timer = setInterval(() => this.tick(), 1000 / SEND_HZ);
    this.sweeper = setInterval(() => this.sweep(), 2000);
    this.timer.unref?.();
    this.sweeper.unref?.();
  }

  close() { clearInterval(this.timer); clearInterval(this.sweeper); for (const r of this.rooms.values()) if (r.raceTimer) clearTimeout(r.raceTimer); }
  get stats() { let players = 0; for (const r of this.rooms.values()) for (const p of r.players.values()) if (p.ws) players++; return { rooms: this.rooms.size, players }; }

  private clock(r: Room) { return (this.now() - r.epoch) / 1000; }

  private open(code: string, clock?: number): Room | null {
    let r = this.rooms.get(code);
    if (r) return r;
    if (this.rooms.size >= MAX_ROOMS) return null;
    // A room can outlive a server restart: the first player back brings the time of day with them.
    const c = typeof clock === "number" && Number.isFinite(clock) && clock > 0 && clock < 1e7 ? clock : START_CLOCK;
    r = { code, epoch: this.now() - c * 1000, players: new Map(), lit: new Map(), race: null, raceSeq: 0, raceTimer: null, emptySince: 0, nextId: 1 };
    this.rooms.set(code, r);
    return r;
  }

  private limited(ip: string) {
    const t = this.now(), e = this.joins.get(ip);
    if (!e || t - e.at > 60_000) { this.joins.set(ip, { n: 1, at: t }); return false; }
    return ++e.n > 40;
  }

  connect(ws: WebSocket, ip: string) {
    let room: Room | null = null, me: Player | null = null;
    const hello = setTimeout(() => { if (!me) ws.close(4000, "no hello"); }, 8000);
    ws.on("error", () => ws.terminate());
    // One rider's malformed message must never end everyone else's ride.
    const guard = (f: () => void) => { try { f(); } catch { ws.close(4003, "bad message"); } };
    ws.on("message", (raw: Buffer, binary: boolean) => guard(() => {
      if (binary) { if (me && me.ws === ws) this.motion(me, raw); return; }
      if (raw.length > 1024) return;
      let m: ClientMsg;
      try { m = JSON.parse(raw.toString()); } catch { return; }
      if (!m || typeof m !== "object") return;
      if (m.t === "hello") {
        if (me) return;
        clearTimeout(hello);
        const got = this.join(ws, ip, m);
        if (got) [room, me] = got;
        return;
      }
      if (!room || !me || me.ws !== ws || !this.spend(me, 1)) return;
      if (m.t === "bye") { this.drop(room, me); ws.close(); return; }
      this.handle(room, me, m);
    }));
    ws.on("close", () => {
      clearTimeout(hello);
      // Only the socket that currently owns the player may mark them away; a reconnect may already have replaced it.
      if (!room || !me || me.ws !== ws || !room.players.has(me.id)) return;
      me.ws = null;
      me.awaySince = this.now();
      this.cast(room, { t: "away", id: me.id });
      if (![...room.players.values()].some((p) => p.ws)) room.emptySince = this.now();
    });
  }

  private spend(p: Player, cost: number) {
    const t = this.now();
    p.budget = Math.min(60, p.budget + ((t - p.budgetAt) / 1000) * 45);
    p.budgetAt = t;
    if (p.budget < cost) return false;
    p.budget -= cost;
    return true;
  }

  private join(ws: WebSocket, ip: string, m: Extract<ClientMsg, { t: "hello" }>): [Room, Player] | null {
    const no = (why: Extract<ServerMsg, { t: "no" }>["why"]) => { send(ws, { t: "no", why }); ws.close(4001, why); return null; };
    if (m.v !== PROTOCOL) return no("version");
    if (this.limited(ip)) return no("slow");
    let code = cleanCode(String(m.room ?? ""));
    if (!validCode(code)) do code = makeCode(); while (this.rooms.has(code));
    const room = this.open(code, m.clock);
    if (!room) return no("busy");

    const token = typeof m.token === "string" && m.token.length <= 64 ? m.token : "";
    let p = token ? [...room.players.values()].find((q) => q.token === token) : undefined;
    const resumed = !!p;
    if (p) {
      const old = p.ws;
      p.ws = ws;
      if (old && old !== ws) old.close(4002, "replaced");
      p.name = cleanName(m.name);
      Object.assign(p, cleanLook(m));
    } else {
      if (room.players.size >= MAX_PLAYERS) {
        // Someone who has been gone a while gives up their seat to someone who is here.
        const idle = [...room.players.values()].filter((q) => !q.ws).sort((a, b) => a.awaySince - b.awaySince)[0];
        if (!idle) return no("full");
        this.drop(room, idle);
      }
      let id = room.nextId;
      while (room.players.has(id)) id = (id % 250) + 1;
      room.nextId = (id % 250) + 1;
      p = { id, token: randomBytes(18).toString("base64url"), name: cleanName(m.name), ...cleanLook(m), ws, awaySince: 0, motion: new Uint8Array(MOTION_BYTES), fresh: false, hasMotion: false, seq: -1, budget: 60, budgetAt: this.now(), callAt: 0 };
      room.players.set(p.id, p);
    }
    p.seq = -1;
    room.emptySince = 0;
    send(ws, { t: "welcome", id: p.id, token: p.token, room: room.code, clock: this.clock(room), players: [...room.players.values()].filter((q) => q !== p).map(info), lit: [...room.lit.keys()], race: room.race, resumed });
    // Newcomers need everyone's last known position at once, not on their next move.
    const known = [...room.players.values()].filter((q) => q !== p && q.hasMotion);
    if (known.length) ws.send(pack(known));
    this.cast(room, { t: "join", p: info(p), back: resumed }, p.id);
    return [room, p];
  }

  private drop(room: Room, p: Player) {
    if (!room.players.delete(p.id)) return;
    this.cast(room, { t: "leave", id: p.id });
    if (!room.players.size) room.emptySince = this.now();
    this.raceCheck(room);
  }

  private scratch = newMotion();
  private motion(p: Player, raw: Buffer) {
    if (raw.length !== MOTION_BYTES + 1 || raw[0] !== KIND_MOTION || !this.spend(p, 1)) return;
    const m = readMotion(new DataView(raw.buffer, raw.byteOffset + 1, MOTION_BYTES), 0, this.scratch);
    if (!saneMotion(m)) return;
    if (p.seq >= 0 && ((m.seq - p.seq + 0x10000) & 0xffff) > 0x8000) return; // stale
    p.seq = m.seq;
    p.motion.set(raw.subarray(1));
    p.fresh = p.hasMotion = true;
  }

  private handle(room: Room, me: Player, m: ClientMsg) {
    switch (m.t) {
      case "ping":
        if (typeof m.c === "number") send(me.ws!, { t: "pong", c: m.c, clock: this.clock(room) });
        break;
      case "look":
        me.name = cleanName(m.name);
        Object.assign(me, cleanLook(m));
        this.cast(room, { t: "look", p: info(me) }, me.id);
        break;
      case "call": {
        const t = this.now();
        if (t - me.callAt < 350) break;
        me.callAt = t;
        this.cast(room, { t: "call", id: me.id, n: Math.max(0, Math.min(9, Number(m.n) | 0)) }, me.id);
        break;
      }
      case "lit": {
        const key = String(m.key);
        if (!/^-?\d{1,6},-?\d{1,6}$/.test(key)) break;
        const c = this.clock(room), L = room.lit.get(key);
        if (!L) {
          if (room.lit.size > 500) room.lit.delete(room.lit.keys().next().value!);
          room.lit.set(key, { at: c, ids: [me.id] });
          this.cast(room, { t: "lit", key, id: me.id });
        } else if (!L.ids.includes(me.id) && c - L.at < CHORUS_WINDOW) {
          L.ids.push(me.id);
          L.at = c; // each new voice holds the chord open for the next
          this.cast(room, { t: "chorus", key, ids: L.ids });
        }
        break;
      }
      case "race": {
        const c = this.clock(room), R = room.race;
        if (R && c < R.go + RACE_LIMIT && R.results.length < R.riders.length) break;
        const ok = [m.from, m.to].every((p) => Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 5e6));
        if (!ok) break;
        const d = Math.hypot(m.to[0] - m.from[0], m.to[1] - m.from[1]);
        if (d < 200 || d > 6000) break;
        room.race = { id: ++room.raceSeq, by: me.id, from: m.from, to: m.to, name: cleanName(m.name).slice(0, 32), go: c + RACE_GATHER, riders: [me.id], results: [] };
        this.raceTimer(room, (RACE_GATHER + RACE_LIMIT) * 1000);
        this.cast(room, { t: "race", race: room.race });
        break;
      }
      case "raceIn": {
        const R = room.race;
        if (!R || R.id !== m.id || R.riders.includes(me.id) || this.clock(room) > R.go) break;
        R.riders.push(me.id);
        this.cast(room, { t: "race", race: R });
        break;
      }
      case "raceDone": {
        const R = room.race;
        if (!R || R.id !== m.id || !R.riders.includes(me.id) || R.results.some((q) => q.id === me.id)) break;
        // The server's clock is the referee; the client's time only breaks ties inside its own latency.
        const mine = this.clock(room) - R.go, said = Number(m.time);
        const time = Number.isFinite(said) && said > 0 && Math.abs(said - mine) < 1.5 ? said : mine;
        if (time <= 0) break;
        R.results.push({ id: me.id, time });
        R.results.sort((a, b) => a.time - b.time);
        this.cast(room, { t: "race", race: R });
        this.raceCheck(room);
        break;
      }
    }
  }

  private raceTimer(room: Room, ms: number) {
    if (room.raceTimer) clearTimeout(room.raceTimer);
    room.raceTimer = setTimeout(() => { room.race = null; this.cast(room, { t: "race", race: null }); }, ms);
    room.raceTimer.unref?.();
  }
  private raceCheck(room: Room) {
    const R = room.race;
    if (!R) return;
    if (R.riders.every((id) => R.results.some((q) => q.id === id) || !room.players.has(id))) this.raceTimer(room, 6000);
  }

  private cast(room: Room, m: ServerMsg, except = -1) {
    const s = JSON.stringify(m);
    for (const p of room.players.values()) if (p.id !== except && p.ws?.readyState === WebSocket.OPEN) p.ws.send(s);
  }

  private tick() {
    for (const room of this.rooms.values()) {
      const moved = [...room.players.values()].filter((p) => p.fresh);
      if (!moved.length) continue;
      for (const p of room.players.values()) {
        if (p.ws?.readyState !== WebSocket.OPEN) continue;
        // A client that cannot keep up gets fewer snapshots, never a growing backlog of old ones.
        if (p.ws.bufferedAmount > 48_000) continue;
        const others = moved.filter((q) => q !== p);
        if (others.length) p.ws.send(pack(others));
      }
      for (const p of moved) p.fresh = false;
    }
  }

  private sweep() {
    const t = this.now();
    for (const room of this.rooms.values()) {
      for (const p of [...room.players.values()]) if (!p.ws && t - p.awaySince > this.graceMs) this.drop(room, p);
      if (room.emptySince && t - room.emptySince > EMPTY_TTL) { if (room.raceTimer) clearTimeout(room.raceTimer); this.rooms.delete(room.code); }
    }
    for (const [ip, e] of this.joins) if (t - e.at > 60_000) this.joins.delete(ip);
  }
}

const info = (p: Player): PlayerInfo => ({ id: p.id, name: p.name, rider: p.rider, board: p.board, paint: p.paint, ...(p.ws ? {} : { away: true }) });
const cleanId = (v: unknown, or: string) => (typeof v === "string" && /^[a-z]{2,12}$/.test(v) ? v : or);
/** The server does not know the cast, only what a sane name for one looks like. Clients fall back if they do not either. */
const cleanLook = (m: { rider?: unknown; board?: unknown; paint?: unknown }) => ({ rider: cleanId(m.rider, "oru"), board: cleanId(m.board, "drift"), paint: Number.isInteger(m.paint) && (m.paint as number) >= 0 && (m.paint as number) < 8 ? (m.paint as number) : 0 });
const send = (ws: WebSocket, m: ServerMsg) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
const pack = (ps: Player[]) => {
  const b = new Uint8Array(2 + ps.length * (MOTION_BYTES + 1));
  b[0] = KIND_SNAPSHOT; b[1] = ps.length;
  ps.forEach((p, i) => { const o = 2 + i * (MOTION_BYTES + 1); b[o] = p.id; b.set(p.motion, o + 1); });
  return b;
};

/** Hooks the game onto any HTTP server at /ws. */
export const attachGameServer = (http: Server, rooms = new Rooms(), shared = false) => {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 2048, perMessageDeflate: false });
  const allowed = (process.env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  http.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if ((req.url ?? "/").split("?")[0] !== "/ws") { if (!shared) socket.destroy(); return; } // in dev, Vite has a socket of its own
    if (allowed.length && !allowed.includes(req.headers.origin ?? "")) { socket.destroy(); return; }
    const fwd = process.env.TRUST_PROXY ? String(req.headers["x-forwarded-for"] ?? "").split(",").pop()!.trim() : "";
    wss.handleUpgrade(req, socket, head, (ws) => { wss.emit("connection", ws, req); rooms.connect(ws, fwd || req.socket.remoteAddress || "?"); });
  });
  // Dead connections (closed laptop, lost signal) are found by heartbeat rather than by waiting for TCP to give up.
  const alive = new WeakSet<WebSocket>();
  wss.on("connection", (ws) => { alive.add(ws); ws.on("pong", () => alive.add(ws)); ws.on("message", () => alive.add(ws)); });
  const beat = setInterval(() => {
    for (const ws of wss.clients) { if (!alive.has(ws)) { ws.terminate(); continue; } alive.delete(ws); ws.ping(); }
  }, 8000);
  beat.unref?.();
  http.on("close", () => { clearInterval(beat); rooms.close(); });
  return rooms;
};
