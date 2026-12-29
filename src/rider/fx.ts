/** Sand thrown by a board. Shared by the player and everyone they ride with. */
import { Color, Vector3 } from "three";
import { smooth } from "../core/math.ts";
import type { Particles } from "../gfx/particles.ts";
import type { RiderState } from "./model.ts";

const c = new Color();
export class RideFx {
  private carry = 0;
  private glowCarry = 0;
  private col: [number, number, number];
  constructor(wake: string) { c.set(wake); this.col = [c.r, c.g, c.b]; }
  setColor(wake: string) { c.set(wake); this.col = [c.r, c.g, c.b]; }

  /** p is the board tail in scene space. */
  ride(s: RiderState, p: Vector3, ps: Particles, dt: number, amount: number, wet: number) {
    const speed = Math.hypot(s.vx, s.vy, s.vz);
    const h = Math.max(1, Math.hypot(s.vx, s.vz)), fx = s.vx / h, fz = s.vz / h, rx = -fz, rz = fx;
    if (s.mode === "ground") {
      const side = -Math.sign(s.lean || 0.001);
      const cut = Math.min(1, s.slip + s.brake * 0.9);
      const rate = (smooth(6, 34, speed) * 34 + cut * smooth(5, 20, speed) * 190) * amount;
      this.carry += rate * dt;
      while (this.carry > 1) {
        this.carry--;
        const e = Math.random(), along = (Math.random() - 0.75) * 1.3, out = cut * (1.6 + Math.random() * 5.2) * (0.35 + speed * 0.022);
        const up = 0.5 + cut * (0.7 + Math.random() * 3.4) + Math.random() * 0.8;
        const big = Math.random();
        const w = wet * 0.8;
        ps.emit({
          x: p.x + fx * along - rx * side * -0.08, y: p.y + 0.02, z: p.z + fz * along - rz * side * -0.08,
          vx: s.vx * (0.42 + 0.2 * e) + rx * side * out + (Math.random() - 0.5) * 1.2, vy: Math.max(0, s.vy * 0.4) + up, vz: s.vz * (0.42 + 0.2 * e) + rz * side * out + (Math.random() - 0.5) * 1.2,
          life: 0.45 + Math.random() * 0.75 + cut * 0.35, size: big > 0.8 ? 0.16 : 0.055, grow: big > 0.8 ? 1.5 + cut : 0.35, alpha: (big > 0.8 ? 0.26 : 0.75), gravity: big > 0.8 ? 3 : 9, drag: big > 0.8 ? 3 : 1.4,
          r: 1 - w * 0.6, g: 1 + w * 0.1, b: 1 + w * 0.5,
        });
      }
    }
    if (s.mode === "rail" || (s.flow > 0.6 && s.mode === "ground")) {
      this.glowCarry += dt * (s.mode === "rail" ? 90 : (s.flow - 0.6) * 36) * amount;
      while (this.glowCarry > 1) {
        this.glowCarry--;
        ps.emit({
          x: p.x + (Math.random() - 0.5) * 0.3, y: p.y + 0.05, z: p.z + (Math.random() - 0.5) * 0.3,
          vx: s.vx * 0.3 + (Math.random() - 0.5) * 2.4, vy: 0.8 + Math.random() * 2.2, vz: s.vz * 0.3 + (Math.random() - 0.5) * 2.4,
          life: 0.7 + Math.random() * 0.9, size: 0.07, alpha: 0.9, glow: 1, gravity: 2, drag: 1.6, r: this.col[0], g: this.col[1], b: this.col[2],
        });
      }
    }
  }

  burst(x: number, y: number, z: number, vx: number, vz: number, power: number, ps: Particles, amount: number) {
    const n = Math.round((10 + power * 46) * amount);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, r = (1.5 + Math.random() * 5) * (0.4 + power), big = i % 3 === 0;
      ps.emit({
        x: x + Math.cos(a) * 0.25, y: y + 0.05, z: z + Math.sin(a) * 0.25,
        vx: vx * 0.45 + Math.cos(a) * r, vy: (0.6 + Math.random() * 3.4) * (0.35 + power), vz: vz * 0.45 + Math.sin(a) * r,
        life: 0.6 + Math.random() * 1.1, size: big ? 0.3 : 0.07, grow: big ? 2.2 : 0.4, alpha: big ? 0.34 : 0.8, gravity: big ? 2 : 9, drag: big ? 2.6 : 1.2,
      });
    }
  }

  sparks(x: number, y: number, z: number, n: number, speed: number, ps: Particles, col = this.col) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, u = Math.random() * 2 - 1, r = Math.sqrt(1 - u * u) * speed * (0.4 + Math.random() * 0.6);
      ps.emit({ x, y, z, vx: Math.cos(a) * r, vy: u * speed * 0.7 + speed * 0.3, vz: Math.sin(a) * r, life: 0.6 + Math.random() * 0.9, size: 0.09, alpha: 1, glow: 1, gravity: 3, drag: 2.2, r: col[0], g: col[1], b: col[2] });
    }
  }
}
