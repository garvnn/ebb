/** Chase camera. It frames the slope ahead, gives room in the air, and never puts sand in the lens. */
import { PerspectiveCamera, Quaternion, Vector3 } from "three";
import { clamp, damp, dampAngle, lerp, smooth, spring, type Spring, wrapPi } from "../core/math.ts";
import type { RiderState } from "../rider/model.ts";

export class ChaseCamera {
  readonly cam = new PerspectiveCamera(58, 1, 0.25, 9000);
  /** World position. */
  x = 0; y = 0; z = 0;
  yaw = 0;
  private pitch = -0.2;
  private slope = 0;
  private dist = 7;
  private lift: Spring = { x: 0, v: 0 };
  private roll = 0;
  private air = 0;
  private fov = 58;
  private lookX = 0; private lookY = 0; private lookT = 0;
  private shake = 0;
  private fresh = true;
  private lagY = 0;
  orbit = 0;
  /** Gentle motion: no roll, no shake, steady lens. */
  calm = false;
  /** 0 behind the rider, 1 facing them up close. */
  portrait = 0;
  /** Slides the rider across the frame, in half-screens, to leave room for the title. */
  offX = 0; offY = 0;
  private por = 0;
  private sx = 0; private sy = 0;
  private turn = 0;
  private target = new Vector3();
  private qa = new Quaternion();

  look(dx: number, dy: number) {
    this.lookX = clamp(this.lookX - dx * 0.005, -Math.PI, Math.PI);
    this.lookY = clamp(this.lookY + dy * 0.004, -0.5, 0.9);
    this.lookT = 1.4;
  }
  bump(v: number) { this.shake = Math.min(1, this.shake + v); }
  reset() { this.fresh = true; }

  update(s: RiderState, height: (x: number, z: number) => number, dt: number, time: number, aspect: number) {
    const speed = Math.hypot(s.vx, s.vy, s.vz), hv = Math.hypot(s.vx, s.vz);
    const vyaw = hv > 1.5 ? Math.atan2(s.vx, -s.vz) : this.yaw;
    const slope = Math.atan2(s.vy, Math.max(hv, 4));
    const inAir = s.mode === "air" ? 1 : 0;
    if (this.fresh) { this.yaw = vyaw; this.slope = slope; this.fresh = false; this.lagY = 0; this.lift = { x: 0, v: 0 }; }
    this.air = damp(this.air, inAir, inAir ? 1.8 : 3, dt);
    this.yaw = dampAngle(this.yaw, vyaw, lerp(3.4, 1.8, this.air), dt);
    this.slope = damp(this.slope, clamp(slope, -0.55, 0.3), lerp(2.6, 0.9, this.air), dt);
    this.lookT -= dt;
    if (this.lookT < 0) { this.lookX = damp(this.lookX, 0, 2.5, dt); this.lookY = damp(this.lookY, 0, 2.5, dt); }

    const portrait = smooth(1.1, 0.6, aspect);
    const wantD = (4.7 + speed * 0.038 + this.air * 2.4 + s.sail * 2.4) * lerp(1, 1.22, portrait);
    this.dist = damp(this.dist, wantD, 2.2, dt);
    this.pitch = damp(this.pitch, -0.255 + this.slope * 0.52 - this.air * 0.07, 3.2, dt);
    const yaw = this.yaw + this.lookX + this.orbit, pitch = this.pitch - this.lookY;

    // Absorb the chatter of small bumps but keep big moves.
    const bumpy = spring(this.lift, clamp(s.vy * 0.045, -1.2, 1.2), 1.6, 0.9, dt);
    const cp = Math.cos(pitch), fx = Math.sin(yaw) * cp, fy = Math.sin(pitch), fz = -Math.cos(yaw) * cp;
    const tx = s.x, ty = s.y + 1.35 - bumpy * 0.35, tz = s.z;
    let cx = tx - fx * this.dist, cy = ty - fy * this.dist + 0.35, cz = tz - fz * this.dist;
    const g = Math.max(height(cx, cz), height(lerp(cx, tx, 0.35), lerp(cz, tz, 0.35)) - 0.4) + 1.15;
    const push = Math.max(0, g - cy);
    this.lagY = push > this.lagY ? damp(this.lagY, push, 16, dt) : damp(this.lagY, push, 3, dt);
    cy = Math.max(cy + this.lagY, height(cx, cz) + 0.7);
    this.x = cx; this.y = cy; this.z = cz;

    this.shake = damp(this.shake, 0, 5, dt);
    const buzz = this.calm ? 0 : this.shake * 0.05 + smooth(30, 50, speed) * 0.0035 * (1 - this.air);
    // Look past the rider: down the line in front of them, not at their back.
    const ahead = 5 + speed * 0.16;
    this.target.set(tx + Math.sin(yaw) * ahead - cx, ty + 0.55 + Math.tan(clamp(this.slope, -0.5, 0.2)) * ahead * 0.72 - this.lookY * ahead * 0.75 - cy, tz - Math.cos(yaw) * ahead - cz);
    const ry = Math.atan2(this.target.x, -this.target.z), rx = Math.atan2(this.target.y, Math.hypot(this.target.x, this.target.z));
    this.roll = damp(this.roll, -clamp(wrapPi(vyaw - this.yaw) * 0.22 + (s.mode === "ground" ? s.lean * 0.05 : 0) + s.sail * s.lean * 0.12, -0.16, 0.16) * (this.calm ? 0.15 : 1), 3.5, dt);
    this.cam.rotation.set(rx + Math.sin(time * 41) * buzz, -ry + Math.cos(time * 37) * buzz, this.roll, "YXZ");
    let fov = this.calm ? 62 : 56 + 15 * smooth(12, 46, speed) + this.air * 3;
    if (aspect < 1) fov = (2 * Math.atan(Math.tan((fov * Math.PI) / 360) * lerp(1, 1.42, portrait)) * 180) / Math.PI;
    this.fov = damp(this.fov, fov, 2.4, dt);
    this.por = damp(this.por, this.portrait, 2.6, dt);
    const k = smooth(0, 1, this.por);
    this.sx = damp(this.sx, this.offX, 2, dt); this.sy = damp(this.sy, this.offY, 2, dt);
    this.cam.fov = lerp(this.fov, aspect < 1 ? 44 : 36, k); this.cam.aspect = aspect;
    this.cam.updateProjectionMatrix();
    if (Math.abs(this.sx) + Math.abs(this.sy) > 1e-4) {
      this.cam.projectionMatrix.elements[8] = -this.sx; this.cam.projectionMatrix.elements[9] = -this.sy;
      this.cam.projectionMatrixInverse.copy(this.cam.projectionMatrix).invert();
    }
    if (k > 0.001) {
      this.turn += dt * 0.12;
      const a = this.yaw + 0.62 + Math.sin(this.turn) * 0.5, d = aspect < 1 ? 5.4 : 4.6;
      const px = s.x + Math.sin(a) * d, pz = s.z - Math.cos(a) * d, py = Math.max(s.y + 0.95, height(px, pz) + 0.45);
      this.qa.copy(this.cam.quaternion);
      const tx2 = s.x - px, ty2 = s.y + (aspect < 1 ? 0.55 : 0.72) - py, tz2 = s.z - pz;
      this.cam.rotation.set(Math.atan2(ty2, Math.hypot(tx2, tz2)), -Math.atan2(tx2, -tz2), 0, "YXZ");
      this.cam.quaternion.slerpQuaternions(this.qa, this.cam.quaternion.clone(), k);
      this.x = lerp(cx, px, k); this.y = lerp(cy, py, k) + Math.sin(k * Math.PI) * 1.5; this.z = lerp(cz, pz, k);
    }
  }
}
