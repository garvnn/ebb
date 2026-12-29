/**
 * Someone else's rider. Instead of showing friends where they were 100 ms ago, this predicts where they are now:
 * motion is smooth, gravity is known, and both machines hold the same dunes, so a grounded rider can be carried
 * forward along the real slope. Mistakes are blended out, never snapped, unless they are huge.
 */
import { Quaternion, Vector3 } from "three";
import type { Motion } from "../../shared/protocol.ts";
import { clamp, damp } from "../core/math.ts";
import { type Mode, TUNE, type GroundSample, type Surface } from "../rider/body.ts";
import type { RiderState } from "../rider/model.ts";

const MODES: Mode[] = ["ground", "air", "rail", "tumble"];
const HORIZON = 0.4;

export class RemoteRider implements RiderState {
  x = 0; y = 0; z = 0; vx = 0; vy = 0; vz = 0;
  readonly q = new Quaternion();
  mode: Mode = "ground"; lean = 0; crouch = 0; sail = 0; slip = 0; brake = 0; flow = 0; flipV = 0; spinV = 0; time = 0; pivot = 0;
  nx = 0; ny = 1; nz = 0;
  wet = 0;
  /** Seconds since the last word from them. */
  silence = 0;
  ready = false;
  /** Set for one frame after a jump cut (respawn, fly-to-friend). */
  cut = false;
  /** Mode changes worth a sound or a splash of sand. */
  landed = 0;
  private last: Motion | null = null;
  private ax = 0; private ay = 0; private az = 0;
  private ex = 0; private ey = 0; private ez = 0;
  private px = 0; private py = 0; private pz = 0;
  private g: GroundSample = { y: 0, dx: 0, dz: 0, h: 0, a: 0, b: 0 };
  private tq = new Quaternion(); private rq = new Quaternion(); private ax3 = new Vector3();
  /** Largest correction seen recently, metres. For tests and tuning. */
  error = 0;

  push(m: Motion, clock: number, ground: Surface) {
    const p = this.last;
    if (p && m.t <= p.t) return;
    if (p) {
      const dt = m.t - p.t;
      if (dt < 0.35 && m.mode === p.mode) {
        this.ax = clamp((m.vx - p.vx) / dt, -25, 25); this.ay = clamp((m.vy - p.vy) / dt, -25, 25); this.az = clamp((m.vz - p.vz) / dt, -25, 25);
      } else this.ax = this.ay = this.az = 0;
    }
    this.last = m;
    this.silence = 0;
    const mode = MODES[m.mode];
    if (mode !== this.mode) {
      if (mode === "ground" && this.mode === "air") this.landed = Math.min(1, Math.max(0, -this.vy + m.vy) / 20);
      this.mode = mode;
      this.time = 0;
    }
    // Keep what is on screen where it is, and let the difference melt away.
    const wasX = this.x, wasY = this.y, wasZ = this.z;
    this.predict(clock, ground);
    if (!this.ready) { this.ready = true; this.cut = true; this.ex = this.ey = this.ez = 0; this.x = this.px; this.y = this.py; this.z = this.pz; this.vx = m.vx; this.vy = m.vy; this.vz = m.vz; this.q.set(m.qx, m.qy, m.qz, m.qw); }
    else {
      this.ex = wasX - this.px; this.ey = wasY - this.py; this.ez = wasZ - this.pz;
      const e = Math.hypot(this.ex, this.ey, this.ez);
      this.error = Math.max(e, this.error * 0.98);
      if (e > 22) { this.ex = this.ey = this.ez = 0; this.cut = true; }
    }
  }

  private predict(clock: number, ground: Surface) {
    const m = this.last!;
    const raw = Math.max(0, clock - m.t);
    // Past the horizon certainty fades: coast to a stop rather than riding off into fiction.
    const t = raw < HORIZON * 0.5 ? raw : HORIZON * 0.5 + (HORIZON * 1.5) * (1 - Math.exp(-(raw - HORIZON * 0.5) / (HORIZON * 1.5)));
    const h = Math.min(t, 0.2);
    let x = m.x + m.vx * t + 0.5 * this.ax * h * h, z = m.z + m.vz * t + 0.5 * this.az * h * h, y: number;
    const g = ground.sample(x, z, this.g);
    if (m.mode === 0) y = g.y;
    else if (m.mode === 1) { const gr = TUNE.airGravity * (1 - 0.8 * m.sail); y = Math.max(m.y + m.vy * t - 0.5 * gr * t * t, g.y); }
    else y = Math.max(m.y + m.vy * t, g.y - (m.mode === 2 ? 5 : 0));
    this.px = x; this.py = y; this.pz = z;
    this.wet = g.wet ?? 0;
    const l = 1 / Math.hypot(g.dx, 1, g.dz);
    this.nx = -g.dx * l; this.ny = l; this.nz = -g.dz * l;
  }

  update(clock: number, dt: number, ground: Surface) {
    const m = this.last;
    if (!m) return;
    this.silence += dt;
    this.time += dt;
    this.predict(clock, ground);
    const k = Math.exp(-7.5 * dt);
    this.ex *= k; this.ey *= k; this.ez *= k;
    this.x = this.px + this.ex; this.z = this.pz + this.ez;
    // On the ground the correction stays on the ground: re-seat rather than float.
    this.y = m.mode === 0 ? ground.sample(this.x, this.z, this.g).y + this.ey * 0.4 * k : this.py + this.ey;
    const idle = this.silence > 1.5;
    const s = 1 - Math.exp(-14 * dt);
    this.vx += ((idle ? 0 : m.vx) - this.vx) * s; this.vy += ((idle ? 0 : m.vy) - this.vy) * s; this.vz += ((idle ? 0 : m.vz) - this.vz) * s;
    const t = Math.min(0.16, Math.max(0, clock - m.t));
    this.tq.set(m.qx, m.qy, m.qz, m.qw).normalize();
    if (m.mode === 1) {
      this.tq.multiply(this.rq.setFromAxisAngle(this.ax3.set(1, 0, 0), m.flipV * t)).multiply(this.rq.setFromAxisAngle(this.ax3.set(0, 1, 0), -m.spinV * t));
    }
    this.q.slerp(this.tq, 1 - Math.exp(-20 * dt));
    this.lean = damp(this.lean, m.lean, 12, dt); this.crouch = damp(this.crouch, idle ? 1 : m.crouch, 12, dt); this.sail = damp(this.sail, idle ? 0 : m.sail, 9, dt);
    this.slip = damp(this.slip, m.slip, 12, dt); this.brake = damp(this.brake, m.brake, 12, dt); this.flow = damp(this.flow, m.flow, 4, dt);
    this.flipV = m.flipV; this.spinV = m.spinV;
  }
  get speed() { return Math.hypot(this.vx, this.vy, this.vz); }
}
