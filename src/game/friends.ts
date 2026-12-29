/** The people you ride with: their figures, their wakes, and what being near them does to you. */
import { Vector3 } from "three";
import type { Motion, PlayerInfo } from "../../shared/protocol.ts";
import type { Sound } from "../audio/audio.ts";
import { clamp, damp, smooth } from "../core/math.ts";
import { RemoteRider } from "../net/remote.ts";
import { type Body, underfoot } from "../rider/body.ts";
import { lookOf } from "../rider/loadout.ts";
import { type Footing, RideFx } from "../rider/fx.ts";
import { RiderModel } from "../rider/model.ts";
import { cutOf, Wake } from "../rider/wake.ts";
import type { Mark } from "../ui/ui.ts";
import type { Stage } from "./stage.ts";

export interface Friend { info: PlayerInfo; r: RemoteRider; model: RiderModel; wake: Wake; fx: RideFx; called: number; fade: number }

export class Friends {
  readonly all = new Map<number, Friend>();
  private stage: Stage;
  private sound: Sound;
  private p = new Vector3();
  private g = { y: 0, dx: 0, dz: 0, h: 0, a: 0, b: 0, wet: 0 };
  private foot: Footing = { soft: 0, crust: 0, coral: 0, wet: 0 };
  /** The nearest board other than your own: how loud, and which side. */
  beside = 0; side = 0;
  constructor(stage: Stage, sound: Sound) { this.stage = stage; this.sound = sound; }

  get infos() { return [...this.all.values()].map((f) => f.info); }
  name(id: number) { return this.all.get(id)?.info.name ?? "Someone"; }

  /** Makes the room match the list the server sent. */
  sync(list: PlayerInfo[]) {
    for (const id of [...this.all.keys()]) if (!list.some((p) => p.id === id)) this.remove(id);
    for (const p of list) this.add(p);
  }
  add(info: PlayerInfo) {
    const old = this.all.get(info.id);
    const { rider, board, paint } = lookOf(info);
    if (old) {
      if (old.info.rider !== info.rider) { old.model.dispose(); old.model = new RiderModel(rider, board, info.paint); this.stage.scene.add(old.model.root); }
      else if (old.info.board !== info.board || old.info.paint !== info.paint) old.model.setBoard(board, info.paint);
      old.wake.set(board.trail, paint.wake); old.fx.setColor(paint.wake);
      old.info = info;
      return;
    }
    const f: Friend = { info, r: new RemoteRider(), model: new RiderModel(rider, board, info.paint), wake: new Wake(board.trail, paint.wake), fx: new RideFx(paint.wake), called: 9, fade: 0 };
    f.model.root.visible = false;
    this.stage.scene.add(f.model.root, f.wake.mesh);
    this.all.set(info.id, f);
  }
  remove(id: number) {
    const f = this.all.get(id);
    if (!f) return;
    this.all.delete(id);
    f.model.dispose(); f.wake.dispose();
  }
  clear() { for (const id of [...this.all.keys()]) this.remove(id); }
  push(id: number, m: Motion, clock: number) { const f = this.all.get(id); if (f) f.r.push(m, clock, this.stage.world); }

  update(clock: number, dt: number) {
    const S = this.stage, { ox, oy, oz } = S;
    this.beside = 0;
    for (const f of this.all.values()) {
      const r = f.r;
      f.called += dt;
      if (!r.ready) continue;
      r.update(clock, dt, S.world);
      if (r.cut) { r.cut = false; f.model.resetCloth(); f.wake.clear(); f.fade = 0; }
      const d = Math.hypot(r.x - S.eye.x, r.z - S.eye.z), show = d < 900;
      f.fade = damp(f.fade, 1, 3, dt);
      f.model.root.visible = show && !f.info.away;
      f.wake.add(r.x, r.z, S.world, r.mode === "ground" && !f.info.away, ...cutOf(r), r.vx, r.vz, -Math.sign(r.lean) * Math.min(1, r.slip));
      if (d < 1400) f.wake.flush(ox, oy, oz); else f.wake.mesh.visible = false;
      if (!f.model.root.visible) { r.landed = 0; continue; }
      f.model.update(r, dt, S.time, r.x - ox, r.y - oy, r.z - oz, S.world.height(r.x, r.z));
      if (d < 260) { underfoot(S.world.sample(r.x, r.z, this.g), this.foot); this.foot.wet = r.wet; f.model.rough = (this.foot.crust * 0.45 + this.foot.coral) * (1 - r.wet); f.fx.ride(r, f.model, this.foot, S.ps, dt, S.quality.spray * (d < 90 ? 0.8 : 0.35)); }
      const loud = r.mode === "ground" ? smooth(4, 26, Math.hypot(r.vx, r.vz)) * (0.6 + 0.8 * Math.abs(r.slip)) / (1 + (d / 9) ** 2) : 0;
      if (loud > this.beside) { this.beside = Math.min(1, loud); this.side = this.pan(r.x, r.z); }
      if (r.landed > 0.12 && d < 220) {
        f.fx.burst(r.x - ox, r.y - oy, r.z - oz, r.vx, r.vz, r.landed, this.foot, S.ps, S.quality.spray);
        this.sound.land(r.landed * 20, false, this.pan(r.x, r.z), 1 / (1 + d / 18), this.foot, f.model.def.weight);
      }
      r.landed = 0;
    }
  }

  /** Left or right of where the camera looks, -1..1. */
  pan(x: number, z: number) {
    const e = this.stage.eye, dx = x - e.x, dz = z - e.z, d = Math.hypot(dx, dz) || 1;
    return clamp((dx * Math.cos(e.yaw) + dz * Math.sin(e.yaw)) / d, -1, 1) * smooth(1, 12, d) * 0.85;
  }

  nearest(x: number, z: number) {
    let best: Friend | null = null, bd = 1e12;
    for (const f of this.all.values()) { if (!f.r.ready || f.info.away) continue; const d = Math.hypot(f.r.x - x, f.r.z - z); if (d < bd) { bd = d; best = f; } }
    return best ? { f: best, d: bd } : null;
  }

  /** 0..1 pull from riding in someone's fresh wake. */
  draft(b: Body) {
    let k = 0;
    if (b.mode !== "ground") return 0;
    for (const f of this.all.values()) {
      if (!f.r.ready || f.info.away || Math.hypot(f.r.x - b.x, f.r.z - b.z) > 170) continue;
      const n = f.wake.nearest(b.x, b.z, 6, 220);
      if (n.back < 0) continue;
      k = Math.max(k, (1 - smooth(0.9, 3.4, n.d)) * (1 - smooth(120, 220, n.back)));
    }
    return k;
  }

  /** A friend's call: their notes, from where they are, and a flare above their head. */
  heard(id: number) {
    const f = this.all.get(id);
    if (!f || !f.r.ready) return;
    f.called = 0;
    const S = this.stage, d = Math.hypot(f.r.x - S.eye.x, f.r.z - S.eye.z);
    this.sound.call(f.model.def.call, this.pan(f.r.x, f.r.z), 1 / (1 + d / 140));
    if (d < 900) f.fx.sparks(f.r.x - S.ox, f.r.y - S.oy + 2.2, f.r.z - S.oz, 22, 5, S.ps);
  }

  marks(out: Mark[], bx: number, by: number, bz: number) {
    const S = this.stage, from = out.length, away = new Map<Mark, number>();
    for (const f of this.all.values()) {
      if (!f.r.ready || f.info.away) continue;
      const d = Math.hypot(f.r.x - bx, f.r.y - by, f.r.z - bz), m = project(S, f.r.x, f.r.y + 2.35, f.r.z, this.p);
      const k: Mark = { id: `f${f.info.id}`, kind: "friend", label: f.info.name, sub: d > 40 ? range(d) : "", x: m.x, y: m.y, show: Math.max(f.called < 2.5 ? 1 : 0, m.edge ? 0.8 : d < 14 ? 0.3 : 0.85), edge: m.edge };
      away.set(k, m.edge ? 1e6 + f.info.id : d);
      out.push(k);
    }
    const mine = out.splice(from).sort((a, b) => away.get(a)! - away.get(b)!);
    out.push(...mine);
  }
}

export const range = (d: number) => (d < 1000 ? `${Math.round(d / 10) * 10} m` : `${(d / 1000).toFixed(1)} km`);

/** World point to screen pixels, clamped to the edge when it is off view or behind. */
export const project = (S: Stage, x: number, y: number, z: number, v: Vector3) => {
  const c = S.eye.cam, W = innerWidth, H = innerHeight, mx = 30, my = 64;
  v.set(x - S.ox, y - S.oy, z - S.oz).applyMatrix4(c.matrixWorldInverse);
  const behind = v.z > -0.5;
  if (behind) { // aim for the side it is on
    const s = v.x >= 0 ? 1 : -1;
    return { x: s > 0 ? W - mx : mx, y: H * 0.5, edge: s };
  }
  v.applyMatrix4(c.projectionMatrix);
  const sx = (v.x * 0.5 + 0.5) * W, sy = (-v.y * 0.5 + 0.5) * H;
  const cx = clamp(sx, mx, W - mx), cy = clamp(sy, my, H - my);
  return { x: cx, y: cy, edge: cx === sx ? 0 : sx < cx ? -1 : 1 };
};
