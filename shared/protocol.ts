/** Wire format, shared by the browser and the server. Control messages are JSON, movement is packed binary. */
export const PROTOCOL = 2;
export const MAX_PLAYERS = 8;
export const SEND_HZ = 20;
/** Seconds a dropped player keeps their place. */
export const GRACE = 60;
export const RACE_GATHER = 9;
export const RACE_LIMIT = 200;
/** Two riders lighting a lamp within this many seconds make a chorus. */
export const CHORUS_WINDOW = 14;
/** Room clock at creation, chosen so a fresh room opens in late afternoon light. */
export const START_CLOCK = 542;

/** Who someone is and what they ride. */
export interface Look { name: string; rider: string; board: string; paint: number }
export interface PlayerInfo extends Look { id: number; away?: boolean }
export interface RaceInfo {
  id: number; by: number; from: [number, number]; to: [number, number]; name: string;
  /** Room clock when the riders are released. */
  go: number; riders: number[]; results: { id: number; time: number }[];
}

export type ClientMsg =
  | ({ t: "hello"; v: number; room?: string; token?: string; clock?: number } & Look)
  | ({ t: "look" } & Look)
  | { t: "lit"; key: string }
  | { t: "call"; n: number }
  | { t: "race"; from: [number, number]; to: [number, number]; name: string }
  | { t: "raceIn"; id: number }
  | { t: "raceDone"; id: number; time: number }
  | { t: "ping"; c: number }
  | { t: "bye" };

export type ServerMsg =
  | { t: "welcome"; id: number; token: string; room: string; clock: number; players: PlayerInfo[]; lit: string[]; race: RaceInfo | null; resumed: boolean }
  | { t: "join"; p: PlayerInfo; back?: boolean }
  | { t: "leave"; id: number }
  | { t: "away"; id: number }
  | { t: "look"; p: PlayerInfo }
  | { t: "lit"; key: string; id: number }
  | { t: "chorus"; key: string; ids: number[] }
  | { t: "call"; id: number; n: number }
  | { t: "race"; race: RaceInfo | null }
  | { t: "pong"; c: number; clock: number }
  | { t: "no"; why: "full" | "version" | "busy" | "slow" };

export const MODES = ["ground", "air", "rail", "tumble"] as const;

/** One rider's motion at one instant of the room clock. */
export interface Motion {
  seq: number; t: number; x: number; y: number; z: number; vx: number; vy: number; vz: number;
  qx: number; qy: number; qz: number; qw: number;
  flipV: number; spinV: number; lean: number; crouch: number; sail: number; slip: number; brake: number; flow: number; mode: number;
}
export const newMotion = (): Motion => ({ seq: 0, t: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, qx: 0, qy: 0, qz: 0, qw: 1, flipV: 0, spinV: 0, lean: 0, crouch: 0, sail: 0, slip: 0, brake: 0, flow: 0, mode: 0 });

export const MOTION_BYTES = 57;
export const KIND_MOTION = 1;
export const KIND_SNAPSHOT = 2;
const c8 = (v: number) => Math.max(-127, Math.min(127, Math.round(v * 127)));
const u8 = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
const i16 = (v: number, k: number) => Math.max(-32767, Math.min(32767, Math.round(v * k)));

export const writeMotion = (d: DataView, o: number, m: Motion) => {
  d.setUint16(o, m.seq & 0xffff); d.setFloat64(o + 2, m.t);
  d.setFloat64(o + 10, m.x); d.setFloat64(o + 18, m.y); d.setFloat64(o + 26, m.z);
  d.setInt16(o + 34, i16(m.vx, 200)); d.setInt16(o + 36, i16(m.vy, 200)); d.setInt16(o + 38, i16(m.vz, 200));
  d.setInt16(o + 40, i16(m.qx, 32767)); d.setInt16(o + 42, i16(m.qy, 32767)); d.setInt16(o + 44, i16(m.qz, 32767)); d.setInt16(o + 46, i16(m.qw, 32767));
  d.setInt8(o + 48, c8(m.flipV / 12)); d.setInt8(o + 49, c8(m.spinV / 12)); d.setInt8(o + 50, c8(m.lean));
  d.setUint8(o + 51, u8(m.crouch)); d.setUint8(o + 52, u8(m.sail)); d.setUint8(o + 53, u8(m.slip)); d.setUint8(o + 54, u8(m.brake)); d.setUint8(o + 55, u8(m.flow));
  d.setUint8(o + 56, m.mode);
};
export const readMotion = (d: DataView, o: number, m: Motion): Motion => {
  m.seq = d.getUint16(o); m.t = d.getFloat64(o + 2);
  m.x = d.getFloat64(o + 10); m.y = d.getFloat64(o + 18); m.z = d.getFloat64(o + 26);
  m.vx = d.getInt16(o + 34) / 200; m.vy = d.getInt16(o + 36) / 200; m.vz = d.getInt16(o + 38) / 200;
  m.qx = d.getInt16(o + 40) / 32767; m.qy = d.getInt16(o + 42) / 32767; m.qz = d.getInt16(o + 44) / 32767; m.qw = d.getInt16(o + 46) / 32767;
  m.flipV = (d.getInt8(o + 48) / 127) * 12; m.spinV = (d.getInt8(o + 49) / 127) * 12; m.lean = d.getInt8(o + 50) / 127;
  m.crouch = d.getUint8(o + 51) / 255; m.sail = d.getUint8(o + 52) / 255; m.slip = d.getUint8(o + 53) / 255; m.brake = d.getUint8(o + 54) / 255; m.flow = d.getUint8(o + 55) / 255;
  m.mode = Math.min(3, d.getUint8(o + 56));
  return m;
};
export const saneMotion = (m: Motion) =>
  Number.isFinite(m.t) && Number.isFinite(m.x) && Number.isFinite(m.y) && Number.isFinite(m.z) && Math.abs(m.x) < 5e6 && Math.abs(m.y) < 5e6 && Math.abs(m.z) < 5e6;

/** Codes you can say out loud: consonant, vowel, three times over. */
const CON = "BDFGHKLMNPRSTVWZ", VOW = "AEIOU";
const RUDE = /FAG|NIG|COC|KOK|TIT|SEX|RAP|DIK|KUN|CUN|NAZ|PUT|PED|HOM|SUK|FUK|FUC|WOP|PEN|VAG|KIK|GAY|NEG/;
export const makeCode = (rand: () => number = Math.random): string => {
  for (;;) {
    let s = "";
    for (let i = 0; i < 3; i++) s += CON[Math.floor(rand() * CON.length)] + VOW[Math.floor(rand() * VOW.length)];
    if (!RUDE.test(s)) return s;
  }
};
export const cleanCode = (s: string) => s.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 6);
export const validCode = (s: string) => /^[A-Z]{4,6}$/.test(s);
export const cleanName = (s: unknown) => String(s ?? "").replace(/[\p{C}<>]/gu, "").trim().slice(0, 16) || "Drifter";
