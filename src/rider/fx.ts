/** Sand thrown by a board. Shared by the player and everyone they ride with. */
import { Color, Vector3 } from "three";
import { smooth } from "../core/math.ts";
import type { Particles } from "../gfx/particles.ts";
import type { Underfoot } from "./body.ts";
import type { RiderState } from "./model.ts";

const c = new Color(), rnd = Math.random;
/** Where the board and the rider's trailing hand are, in scene space. */
export interface Edge { tail: Vector3; nose: Vector3; hand: Vector3; drag: number }
export interface Footing extends Underfoot { wet: number }
export const DRY: Footing = { soft: 0, crust: 0, coral: 0, wet: 0 };

export class RideFx {
  private spray = 0; private dust = 0; private light = 0; private palm = 0;
  private col: [number, number, number];
  constructor(wake: string) { c.set(wake); this.col = [c.r, c.g, c.b]; }
  setColor(wake: string) { c.set(wake); this.col = [c.r, c.g, c.b]; }

  /** The colour of what flies up: pale chips off salt, shell off coral, bright drops off the tide. */
  private tint(g: Footing): [number, number, number] {
    const w = g.wet, s = g.crust * (1 - w), k = g.coral * (1 - w);
    return [1 + 0.12 * s + 0.04 * k - 0.5 * w, 1 + 0.15 * s - 0.12 * k + 0.05 * w, 1 + 0.22 * s - 0.14 * k + 0.5 * w];
  }

  ride(s: RiderState, e: Edge, g: Footing, ps: Particles, dt: number, amount: number) {
    const speed = Math.hypot(s.vx, s.vy, s.vz), h = Math.max(1, Math.hypot(s.vx, s.vz)), fx = s.vx / h, fz = s.vz / h, rx = -fz, rz = fx;
    const p = e.tail, n = e.nose;
    if (s.mode === "ground" && speed > 2) {
      const [r, gr, b] = this.tint(g), out = -Math.sign(s.lean || 0.001), cut = Math.min(1, Math.max(s.slip * 1.15, Math.abs(s.lean) ** 1.6 * 0.8 * smooth(8, 24, speed))), brake = s.brake * smooth(3, 14, speed);
      const loose = (1 + 0.7 * g.soft) * (1 - 0.6 * g.crust) * (1 - 0.95 * g.wet);

      // The fan: a curtain of grains off the working edge, thrown to the outside of the turn.
      this.spray += (smooth(5, 34, speed) * 26 + cut * smooth(5, 22, speed) * 300 + brake * 260) * amount * dt;
      while (this.spray > 1) {
        this.spray--;
        const u = rnd() ** 1.6, bite = Math.max(cut, brake), q = rnd(), side = brake > cut ? (rnd() < 0.5 ? -1 : 1) : out;
        const throwOut = bite * (1.2 + 5.6 * q) * (0.4 + speed * 0.024), up = 0.35 + bite * (0.5 + 4.2 * q * rnd()) * (0.5 + speed * 0.02) + rnd() * 0.6, keep = 0.5 + 0.22 * rnd() + brake * 0.35;
        ps.emit({
          x: p.x + (n.x - p.x) * u + rx * side * 0.13, y: p.y + (n.y - p.y) * u + 0.02, z: p.z + (n.z - p.z) * u + rz * side * 0.13,
          vx: s.vx * keep + rx * side * throwOut + (rnd() - 0.5) * 0.9, vy: Math.max(-1, s.vy * 0.55) + up, vz: s.vz * keep + rz * side * throwOut + (rnd() - 0.5) * 0.9,
          life: 0.35 + rnd() * 0.6 + bite * 0.35, size: 0.022 + rnd() * 0.026 + 0.02 * g.crust + 0.02 * g.wet, alpha: 0.9, gravity: 9, drag: g.wet > 0.3 ? 0.5 : 1.1, r, g: gr, b,
        });
      }

      // The plume: fine dust that hangs where you were.
      this.dust += (smooth(12, 38, speed) * 13 + cut * smooth(6, 22, speed) * 58 + brake * 75) * loose * amount * dt;
      while (this.dust > 1) {
        this.dust--;
        const u = rnd() * 0.7, bite = Math.max(cut, brake), side = brake > cut ? rnd() * 2 - 1 : out;
        ps.emit({
          x: p.x + (n.x - p.x) * u + rx * side * 0.2, y: p.y + (n.y - p.y) * u + 0.06, z: p.z + (n.z - p.z) * u + rz * side * 0.2,
          vx: s.vx * (0.3 + brake * 0.4) + rx * side * bite * (1.5 + rnd() * 3) + (rnd() - 0.5), vy: 0.5 + s.vy * 0.3 + rnd() * 0.8 + bite * rnd() * 2, vz: s.vz * (0.3 + brake * 0.4) + rz * side * bite * (1.5 + rnd() * 3) + (rnd() - 0.5),
          life: 0.8 + rnd() * 1.0 + bite * 0.5, size: 0.14 + rnd() * 0.1, grow: 0.9 + rnd() * 0.7 + bite * 0.8, alpha: 0.13 + 0.2 * bite, gravity: 0, drag: 2.4, r, g: gr, b,
        });
      }

      // A trailing hand draws its own line of sand.
      this.palm += e.drag * 95 * amount * dt;
      while (this.palm > 1) {
        this.palm--;
        const m = e.hand, big = rnd() < 0.25;
        ps.emit({
          x: m.x, y: m.y - 0.05, z: m.z, vx: s.vx * 0.55 + (rnd() - 0.5) * 1.2, vy: 0.8 + rnd() * 1.9, vz: s.vz * 0.55 + (rnd() - 0.5) * 1.2,
          life: 0.4 + rnd() * 0.6, size: big ? 0.1 : 0.026, grow: big ? 1.0 : 0, alpha: big ? 0.2 : 0.85, gravity: big ? 0 : 9, drag: big ? 2.4 : 1.2, r, g: gr, b,
        });
      }
    }
    if (s.mode === "rail" || (s.flow > 0.6 && s.mode === "ground")) {
      this.light += dt * (s.mode === "rail" ? 90 : (s.flow - 0.6) * 36) * amount;
      while (this.light > 1) {
        this.light--;
        ps.emit({
          x: p.x + (rnd() - 0.5) * 0.3, y: p.y + 0.05, z: p.z + (rnd() - 0.5) * 0.3,
          vx: s.vx * 0.3 + (rnd() - 0.5) * 2.4, vy: 0.8 + rnd() * 2.2, vz: s.vz * 0.3 + (rnd() - 0.5) * 2.4,
          life: 0.7 + rnd() * 0.9, size: 0.07, alpha: 0.9, glow: 1, gravity: 2, drag: 1.6, r: this.col[0], g: this.col[1], b: this.col[2],
        });
      }
    }
  }

  /** Something met the ground: a ring runs out low and fast, a crown of grains goes up, dust rolls on ahead. */
  burst(x: number, y: number, z: number, vx: number, vz: number, power: number, g: Footing, ps: Particles, amount: number) {
    const [r, gr, b] = this.tint(g), loose = (1 + 0.6 * g.soft) * (1 - 0.55 * g.crust) * (1 - 0.95 * g.wet);
    const ring = Math.round((5 + power * 24) * amount * loose), a0 = rnd() * 6.28;
    for (let i = 0; i < ring; i++) {
      const a = a0 + (i / ring) * Math.PI * 2 + (rnd() - 0.5) * 0.4, q = (3.2 + rnd() * 2) * (0.35 + power);
      ps.emit({
        x: x + Math.cos(a) * 0.35, y: y + 0.08, z: z + Math.sin(a) * 0.35, vx: vx * 0.5 + Math.cos(a) * q, vy: 0.25 + rnd() * 0.9 * power, vz: vz * 0.5 + Math.sin(a) * q,
        life: 0.8 + rnd() * 0.9 + power * 0.5, size: 0.2 + 0.16 * power, grow: 1.1 + power * 1.3, alpha: 0.2 + 0.2 * power, gravity: 0, drag: 2.6, r, g: gr, b,
      });
    }
    for (let i = 0, k = Math.round((10 + power * 100) * amount); i < k; i++) {
      const a = rnd() * Math.PI * 2, q = (1 + rnd() * 4.6) * (0.4 + power), up = rnd();
      ps.emit({
        x: x + Math.cos(a) * 0.3, y: y + 0.04, z: z + Math.sin(a) * 0.3, vx: vx * 0.62 + Math.cos(a) * q, vy: (0.8 + 5 * up * up) * (0.35 + power * 0.8), vz: vz * 0.62 + Math.sin(a) * q,
        life: 0.45 + rnd() * 0.8, size: 0.024 + rnd() * 0.03 + 0.02 * g.wet, alpha: 0.95, gravity: 9, drag: 0.9, r, g: gr, b,
      });
    }
  }

  sparks(x: number, y: number, z: number, n: number, speed: number, ps: Particles, col = this.col) {
    for (let i = 0; i < n; i++) {
      const a = rnd() * Math.PI * 2, u = rnd() * 2 - 1, r = Math.sqrt(1 - u * u) * speed * (0.4 + rnd() * 0.6);
      ps.emit({ x, y, z, vx: Math.cos(a) * r, vy: u * speed * 0.7 + speed * 0.3, vz: Math.sin(a) * r, life: 0.6 + rnd() * 0.9, size: 0.09, alpha: 1, glow: 1, gravity: 3, drag: 2.2, r: col[0], g: col[1], b: col[2] });
    }
  }
}
