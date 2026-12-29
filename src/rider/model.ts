/** A rider you can look at: sculpted skinned body, procedural pose, cloth, board and sail. */
import { Bone, BufferAttribute, BufferGeometry, CylinderGeometry, DynamicDrawUsage, Group, Matrix4, Mesh, Quaternion, Skeleton, SkinnedMesh, Vector3, type ShaderMaterial } from "three";
import { clamp, damp, lerp, sat, smooth, spring, type Spring } from "../core/math.ts";
import { hex, merge, tint } from "../gfx/sdf.ts";
import { surface } from "../gfx/surface.ts";
import { type BoardDef, type Paint, paintOf } from "./boards.ts";
import type { Mode } from "./body.ts";
import type { Grab, RiderDef } from "./cast.ts";
import { Cloth } from "./cloth.ts";
import { buildDeck } from "./deck.ts";
import { B, buildBody, buildGear, buildHead, type Frame, frameOf } from "./figure.ts";
import { deckMaterials, materialFor } from "./stand.ts";

/** What the visuals need to know about a rider, local or remote. */
export interface RiderState {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  q: Quaternion; mode: Mode; lean: number; crouch: number; sail: number; slip: number; brake: number; flow: number;
  flipV: number; spinV: number; time: number; pivot: number; nx: number; ny: number; nz: number;
}

const v3 = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);

// -- pose helpers --------------------------------------------------------------------------------------------------

const _x = v3(), _y = v3(), _z = v3(), _m = new Matrix4();
/** Basis with +Y along (a - b) and -Z leaning toward `front`. */
const basis = (a: Vector3, b: Vector3, front: Vector3, q: Quaternion) => {
  _y.subVectors(a, b).normalize();
  _z.copy(front).negate();
  _x.crossVectors(_y, _z);
  if (_x.lengthSq() < 1e-6) _x.set(1, 0, 0);
  _x.normalize();
  _z.crossVectors(_x, _y);
  _m.makeBasis(_x, _y, _z);
  return q.setFromRotationMatrix(_m);
};
const _d = v3(), _pole = v3();
/** Two-bone IK. Writes the middle joint; clamps the end so it is reachable. */
const reach = (a: Vector3, end: Vector3, l1: number, l2: number, pole: Vector3, mid: Vector3) => {
  _d.subVectors(end, a);
  let d = _d.length();
  const max = (l1 + l2) * 0.995;
  if (d > max) { _d.multiplyScalar(max / d); end.copy(a).add(_d); d = max; }
  if (d < 0.05) d = 0.05;
  _d.normalize();
  const c = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1), s = Math.sqrt(1 - c * c);
  _pole.copy(pole).addScaledVector(_d, -pole.dot(_d)).normalize();
  mid.copy(a).addScaledVector(_d, l1 * c).addScaledVector(_pole, l1 * s);
};

class SpringVec {
  s: Spring[] = [{ x: 0, v: 0 }, { x: 0, v: 0 }, { x: 0, v: 0 }];
  f: number; z: number;
  constructor(f: number, z: number) { this.f = f; this.z = z; }
  to(t: Vector3, dt: number, out: Vector3) {
    return out.set(spring(this.s[0], t.x, this.f, this.z, dt), spring(this.s[1], t.y, this.f, this.z, dt), spring(this.s[2], t.z, this.f, this.z, dt));
  }
  set(t: Vector3) { this.s[0] = { x: t.x, v: 0 }; this.s[1] = { x: t.y, v: 0 }; this.s[2] = { x: t.z, v: 0 }; }
  kick(x: number, y: number, z: number) { this.s[0].v += x; this.s[1].v += y; this.s[2].v += z; }
}

const facing = (a: number, out: Vector3) => out.set(Math.sin(a), 0, -Math.cos(a));
const SAIL_U = 25, SAIL_V = 8;

export class RiderModel {
  readonly root = new Group(); // scene position, no rotation: cloth lives here
  readonly def: RiderDef;
  deck!: BoardDef;
  paint = 0;
  private frame: Frame;
  private rig = new Group(); // board orientation
  private roll = new Group();
  private spinG = new Group();
  private board = new Mesh();
  private boardMats = deckMaterials();
  private fittings = new Mesh();
  private bones: Bone[] = [];
  private skeleton: Skeleton;
  private bindInv: Matrix4[] = [];
  private headG = new Group();
  private mats: ShaderMaterial[] = [];
  private cloths: { c: Cloth; at: "shoulder" | "waist" | "neck" }[] = [];
  private sailMesh: Mesh;
  private sailPos: Float32Array;
  private sailGeo = new BufferGeometry();
  private lines: Mesh;
  private hips = new SpringVec(3.6, 0.62);
  private hL = new SpringVec(2.6, 0.5);
  private hR = new SpringVec(2.4, 0.48);
  private chestA: Spring = { x: 0.8, v: 0 };
  private tilt: Spring = { x: 0.2, v: 0 };
  private headA: Spring = { x: 0, v: 0 };
  private rollS: Spring = { x: 0, v: 0 };
  private sailS: Spring = { x: 0, v: 0 };
  private lastMode: Mode = "ground";
  private lastV = v3();
  private accel = v3();
  private grab = 0;
  private hold: Grab = "indy";
  private fold = 0;
  private skid = 0;
  private dig = 0;
  /** Hand in the sand during a hard turn, scene space. `drag` says how hard. */
  readonly hand = v3();
  drag = 0;
  /** Chatter from hard ground, 0..1: the board buzzes on salt and knocks on coral. */
  rough = 0;
  private grabSide = 1;
  private tuck = 0;
  private tumbleA = 0;
  private wild = Math.random() * 10;
  private sailReady = 0;
  /** Handy points for effects, scene space. */
  readonly tail = v3();
  readonly headPos = v3();
  readonly nose = v3();
  // scratch joints
  private J = { pelvis: v3(), waist: v3(), neck: v3(), top: v3(), shL: v3(), shR: v3(), elL: v3(), elR: v3(), haL: v3(), haR: v3(), hiL: v3(), hiR: v3(), knL: v3(), knR: v3(), anL: v3(), anR: v3() };
  private F = { hip: v3(), chest: v3(), head: v3(), sH: v3(), sC: v3(), up: v3() };
  private t1 = v3(); private t2 = v3(); private t3 = v3(); private t4 = v3(); private tq = new Quaternion(); private tq2 = new Quaternion();
  private wind = v3();
  private capA = v3(); private capB = v3();
  private limb = Array.from({ length: 10 }, () => v3());

  constructor(def: RiderDef, board: BoardDef, paint = 0) {
    this.def = def;
    this.frame = frameOf(def.build);
    const solid = surface(), shine = surface({ gloss: def.head === "helm" || def.head === "veil" ? 0.7 : 0.35 }), cloth = surface({ doubleSide: true, thin: 0.55 }), sail = surface({ doubleSide: true, thin: 1.0 });
    this.mats = [solid, cloth, sail, shine, ...Object.values(this.boardMats)];
    // three needs its own bookkeeping flag for shadow side
    const geo = buildBody(def);
    const mesh = new SkinnedMesh(geo, solid);
    mesh.frustumCulled = false;
    // Bind pose
    const R = this.frame.rest, front = v3(0, 0, -1), q = new Quaternion(), dn = v3();
    const bind = (i: number, a: Vector3, b: Vector3, f = front) => {
      const bone = new Bone();
      bone.position.copy(a);
      bone.quaternion.copy(basis(a, b, f, q));
      bone.updateMatrix();
      this.bones[i] = bone;
      this.bindInv[i] = bone.matrix.clone().invert();
    };
    bind(B.pelvis, R.pelvis, dn.set(0, 0, 0)); bind(B.chest, R.waist, dn.set(0, 0, 0)); bind(B.head, R.neck, dn.set(0, 0, 0));
    bind(B.uaL, R.shL, R.elL); bind(B.faL, R.elL, R.haL); bind(B.uaR, R.shR, R.elR); bind(B.faR, R.elR, R.haR);
    bind(B.thL, R.hiL, R.knL); bind(B.shL, R.knL, R.anL); bind(B.ftL, R.anL, dn.set(R.anL.x, 0, 0));
    bind(B.thR, R.hiR, R.knR); bind(B.shR, R.knR, R.anR); bind(B.ftR, R.anR, dn.set(R.anR.x, 0, 0));
    for (const b of this.bones) mesh.add(b);
    this.skeleton = new Skeleton(this.bones, this.bindInv);
    mesh.bind(this.skeleton, new Matrix4());
    this.bones[B.head].add(this.headG);
    const head = new Mesh(buildHead(def), shine), hs = def.build.head;
    head.scale.setScalar(hs);
    this.headG.add(head);
    const gear = buildGear(def);
    if (gear) this.bones[B.chest].add(new Mesh(gear, shine));
    this.fittings.material = solid;
    this.board.add(this.fittings);
    this.setBoard(board, paint);
    const fig = new Group();
    fig.add(mesh);
    fig.scale.setScalar(def.build.height);
    this.spinG.add(this.board, fig);
    this.roll.add(this.spinG);
    this.rig.add(this.roll);
    this.root.add(this.rig);
    this.fig = fig;

    // Cloth
    const main = hex(def.cloth), edge = hex(def.clothEdge), sc = hex(def.scarfCol);
    const paintCloth = (u: number, v: number): [number, number, number, number] => {
      const e = v > 0.86, k = 0.82 + 0.2 * v, c = e ? edge : main;
      return [c[0] * k, c[1] * k, c[2] * k, e ? 0.22 : 0];
    };
    // A skirt of cloth `arc` radians wide around the back; `turn` swings it to one side.
    const cone = (arc: number, r0: number, r1: number, len: number, hem: number, turn = 0) => (u: number, v: number): [number, number, number] => {
      const a = (u - 0.5) * arc + turn, r = lerp(r0, r1, v);
      return [Math.sin(a) * r, -v * len * (1 - hem * Math.abs(u - 0.5) * 2), Math.cos(a) * r];
    };
    const wear = (at: "shoulder" | "waist" | "neck", cols: number, rows: number, rest: ReturnType<typeof cone>, dye = paintCloth, weight = 9, drag = 5.5) => {
      const c = new Cloth({ cols, rows, rest }, cloth, dye);
      c.weight = weight; c.drag = drag;
      this.cloths.push({ c, at });
    };
    const k = def.build.bulk, tunic = hex(def.tunic);
    const lining = (u: number, v: number): [number, number, number, number] => { const e = v > 0.9, q = 0.8 + 0.3 * v, c = e ? edge : tunic; void u; return [c[0] * q, c[1] * q, c[2] * q, 0]; };
    if (def.drape === "poncho") wear("neck", 11, 8, cone(5.4, 0.13, 0.44, 0.66, 0.12), paintCloth, 17, 3);
    if (def.drape === "cape") wear("shoulder", 11, 12, cone(3.0, 0.17, 0.62, 1.22, 0.24), paintCloth, 7);
    if (def.drape === "tails") {
      // Two long tails that part in the middle and stream.
      wear("waist", 4, 9, cone(1.25, 0.14, 0.30, 0.82, -0.25, 0.75), paintCloth, 6);
      wear("waist", 4, 9, cone(1.25, 0.14, 0.30, 0.82, -0.25, -0.75), paintCloth, 6);
      wear("neck", 9, 4, cone(4.6, 0.12, 0.25, 0.2, 0));
    }
    if (def.drape === "wrap") {
      // A shawl thrown over one shoulder and a short pleated skirt.
      wear("neck", 11, 8, cone(5.0, 0.12, 0.36, 0.62, 0.55, 0.85), paintCloth, 14, 3.6);
      wear("waist", 11, 5, cone(5.8, 0.15, 0.36, 0.36, 0), lining);
    }
    if (def.drape === "coat") {
      // Heavy, open at the front, nearly to the boots.
      wear("waist", 11, 9, cone(4.7, 0.16 * k, 0.47 * k, 0.84, 0.04), paintCloth, 13);
      wear("neck", 11, 4, cone(5.2, 0.14 * k, 0.31 * k, 0.3, 0), lining, 13);
    }
    if (def.drape === "mantle") {
      // Long ribbons from each shoulder, thin as smoke.
      for (const a of [-0.95, -0.32, 0.32, 0.95]) wear("shoulder", 3, 13, cone(0.42, 0.15, 0.26, a * a > 0.5 ? 1.05 : 1.45, 0, a), paintCloth, 3.5);
      wear("neck", 9, 5, cone(5.6, 0.12, 0.27, 0.3, 0.3));
    }
    const rows = Math.round(8 + def.scarf * 4);
    const scarf = new Cloth({ cols: 2, rows, rest: (u, v) => [(u - 0.5) * (0.1 + 0.07 * v), 0, v * def.scarf] }, cloth, (_u, v) => {
      const s = v > 0.93 || (v > 0.84 && v < 0.88);
      const c = s ? edge : sc, k = 0.92;
      return [c[0] * k, c[1] * k, c[2] * k, s ? 0.3 : 0.06 * v];
    });
    scarf.drag = 6.5; scarf.weight = 5; scarf.flutter = 1.25; scarf.stiffness = 6;
    this.cloths.push({ c: scarf, at: "neck" });
    for (const c of this.cloths) this.root.add(c.c.mesh);

    // Sail: a ray of cloth.
    const N = SAIL_U * SAIL_V;
    this.sailPos = new Float32Array(N * 3);
    const col = new Float32Array(N * 4), si: number[] = [];
    for (let v = 0; v < SAIL_V; v++) for (let u = 0; u < SAIL_U; u++) {
      const i = v * SAIL_U + u, a = Math.abs(u / (SAIL_U - 1) - 0.5) * 2, t = v / (SAIL_V - 1);
      const rib = Math.abs((a * 5.5) % 1 - 0.5) > 0.42, c = rib || t < 0.1 ? edge : t > 0.88 ? sc : main;
      col.set([c[0], c[1], c[2], t > 0.88 ? 0.35 : rib ? 0.18 : 0.02], i * 4);
      if (u < SAIL_U - 1 && v < SAIL_V - 1) si.push(i, i + SAIL_U, i + 1, i + 1, i + SAIL_U, i + SAIL_U + 1);
    }
    this.sailGeo.setAttribute("position", new BufferAttribute(this.sailPos, 3).setUsage(DynamicDrawUsage));
    this.sailGeo.setAttribute("normal", new BufferAttribute(new Float32Array(N * 3), 3).setUsage(DynamicDrawUsage));
    this.sailGeo.setAttribute("aCol", new BufferAttribute(col, 4));
    this.sailGeo.setIndex(si);
    this.sailMesh = new Mesh(this.sailGeo, sail);
    this.sailMesh.frustumCulled = false;
    this.sailMesh.visible = false;
    this.lines = new Mesh(tint(merge([tint(new CylinderGeometry(0.012, 0.012, 1.1, 6).rotateZ(Math.PI / 2), hex(def.metal))]), hex(def.metal)), solid);
    this.lines.visible = false;
    this.spinG.add(this.sailMesh, this.lines);
    this.root.traverse((o) => o.layers.enable(1)); // casts into the prop shadow map
    this.hips.set(v3(-0.05, 0.86, 0.03));
  }
  private fig: Group;

  /** Swaps what is underfoot without disturbing the rider. */
  setBoard(board: BoardDef, paint: number) {
    this.deck = board; this.paint = paint;
    const { slab, fittings, art } = buildDeck(board, paintOf(board, paint));
    this.board.geometry = slab; this.fittings.geometry = fittings;
    this.board.material = materialFor(board, this.boardMats);
    (this.board.material as ShaderMaterial).uniforms.uArt.value = art;
  }

  resetCloth() { for (const c of this.cloths) c.c.reset(); }

  update(s: RiderState, dt: number, time: number, sceneX: number, sceneY: number, sceneZ: number, groundY: number) {
    dt = Math.min(dt, 0.05);
    const J = this.J, F = this.F, A = this.def.stance, legK = this.def.build.leg, scale = this.def.build.height, half = this.deck.shape.length / 2;
    const speed = Math.hypot(s.vx, s.vy, s.vz);
    this.root.position.set(sceneX, sceneY, sceneZ);
    this.rig.quaternion.copy(s.q);

    // Felt acceleration drives cloth and joints.
    if (dt > 0) {
      const k = 1 - Math.exp(-14 * dt);
      this.accel.x += ((s.vx - this.lastV.x) / dt - this.accel.x) * k;
      this.accel.y += ((s.vy - this.lastV.y) / dt - this.accel.y) * k;
      this.accel.z += ((s.vz - this.lastV.z) / dt - this.accel.z) * k;
      this.accel.clampLength(0, 38);
    }
    if (s.mode !== this.lastMode) {
      if (s.mode === "ground" && this.lastMode === "air") {
        const drop = Math.min(4.4, Math.max(0, -this.lastV.y + s.vy) * 0.22);
        this.dig = Math.min(1, drop / 3);
        this.hips.kick(-0.3, -drop, 0);
        this.hL.kick(0, 2.2, 0); this.hR.kick(0, 2.8, 0);
      }
      if (s.mode === "air") { this.hips.kick(0, 1.4, 0); this.grabSide = Math.random() < 0.5 ? 1 : -1; }
      if (s.mode === "tumble") this.tumbleA = 0;
      this.lastMode = s.mode;
    }
    this.lastV.set(s.vx, s.vy, s.vz);

    const air = s.mode === "air", ground = s.mode === "ground", rail = s.mode === "rail", tumble = s.mode === "tumble";
    const sail = spring(this.sailS, s.sail, 2.4, 0.55, dt);
    const trick = air ? sat((Math.abs(s.flipV) + Math.abs(s.spinV) * 0.7) / 5) : 0;
    if (trick > 0.3 && this.grab < 0.2) this.hold = this.def.grabs[Math.abs(s.flipV) > Math.abs(s.spinV) ? 0 : 1];
    // Legs reach for the ground just before it arrives.
    const eta = air ? (s.y - groundY) / Math.max(2, -s.vy) : 9, reachDown = air && s.vy < 0 ? 1 - smooth(0.12, 0.42, eta) : 0;
    this.grab = damp(this.grab, trick > 0.45 && s.sail < 0.3 && reachDown < 0.5 ? 1 : 0, trick > 0.45 ? 9 : 7, dt);
    const fast = smooth(18, 40, speed);
    const wantTuck = tumble ? 0.9 : air ? lerp(0.34, this.hold === "none" ? 0.5 : 0.97, this.grab) * (1 - 0.8 * sat(sail)) * (1 - 0.75 * reachDown) : rail ? 0.45 : 0.24 + A.low + s.crouch * 0.72 + fast * (0.14 + 0.12 * A.tuck) + Math.abs(s.lean) * (0.14 + 0.24 * A.drag) + this.dig * 0.5;
    this.dig = damp(this.dig, 0, 5, dt);
    this.tuck = damp(this.tuck, wantTuck, 11, dt);
    const c = this.tuck, n1 = Math.sin(time * 1.7 + this.wild) * A.loose, n2 = Math.sin(time * 2.3 + this.wild * 2) * A.loose;

    // Lean the whole figure into the turn; the board digs in a little further.
    const lean = ground ? s.lean * (0.32 + 0.36 * smooth(6, 26, speed)) * (1 + A.throw * 0.8) : rail ? n1 * 0.08 : 0;
    const roll = spring(this.rollS, lean + (ground ? s.brake * -0.18 : 0), 3.2, 0.72, dt);
    this.roll.rotation.z = -roll;
    this.board.rotation.z = -roll * 0.24;
    // A board thrown sideways to stop, and its tail drifting out of a hard turn.
    this.skid = damp(this.skid, ground ? s.brake * 0.95 * smooth(3, 12, speed) + s.lean * s.slip * 0.34 : 0, 9, dt);
    const chatter = ground ? this.rough * smooth(6, 28, speed) : 0;
    this.board.rotation.x = Math.sin(time * 83) * 0.012 * chatter;
    this.roll.position.y = Math.abs(roll) * 0.1 + (Math.sin(time * 61) + Math.sin(time * 97)) * 0.007 * chatter;
    // Switch stance pivots: a quick slide round.
    this.roll.rotation.y = s.pivot * Math.PI * smooth(0, 1, s.pivot) - this.skid;

    if (tumble) {
      const k = Math.exp(-s.time * 1.5);
      this.tumbleA += dt * 12 * k;
      const up = smooth(1.05, 0.65, s.time);
      this.spinG.position.set(0, 0.42 * up, 0);
      this.spinG.quaternion.setFromAxisAngle(this.t1.set(-1, 0.25, 0.3).normalize(), this.tumbleA * up);
      this.t2.set(0, -0.42 * up, 0).applyQuaternion(this.spinG.quaternion);
      this.spinG.position.add(this.t2);
    } else {
      this.spinG.position.set(0, 0, 0);
      this.spinG.quaternion.identity();
    }

    // Facing: hips sideways on the board, chest opening toward the nose, eyes ahead and into the turn.
    const open = sat(sail);
    const hipA = lerp(1.22, 0.55, open);
    const chestA = spring(this.chestA, lerp(0.86 - A.open * 0.6 - c * 0.12 - s.lean * 0.34 + (rail ? 0.5 : 0) + s.brake * 0.35 + this.skid * 0.6, 0.1, open), 2.6, 0.6, dt);
    const headA = spring(this.headA, (rail ? -0.7 : 0.1) + s.lean * 0.5 + n1 * 0.05 + clamp(s.spinV * 0.06, -0.6, 0.6), 2.2, 0.75, dt);
    facing(hipA, F.hip); facing(chestA, F.chest); facing(headA, F.head);
    F.sH.set(Math.cos(hipA), 0, Math.sin(hipA)); F.sC.set(Math.cos(chestA), 0, Math.sin(chestA));

    // Hips
    this.t1.set(-0.03 - 0.17 * c + (ground ? s.lean * 0.05 : 0), 0.125 + (0.775 - 0.42 * c) * legK + n2 * 0.006, 0.02 + 0.05 * s.brake - 0.03 * fast);
    if (open > 0.05) this.t1.lerp(this.t2.set(0, 0.125 + 0.775 * legK, 0.1), open);
    this.hips.to(this.t1, dt, J.pelvis);
    J.pelvis.y = clamp(J.pelvis.y, 0.36, 0.12 + 0.84 * legK);

    // Spine folds over the knees and toward the nose at speed.
    const fold = spring(this.tilt, 0.1 + 0.62 * c + (air ? this.grab * (this.hold === "nose" ? 0.5 : this.hold === "method" ? -0.45 : this.hold === "none" ? -0.2 : 0.3) : 0) - s.brake * 0.2 - open * 0.25 + fast * A.tuck * 0.16, 3, 0.7, dt);
    F.up.set(0, Math.cos(fold), 0).addScaledVector(F.chest, Math.sin(fold));
    F.up.z -= 0.14 * fast + 0.1 * s.crouch;
    F.up.x -= roll * 0.22;
    F.up.normalize();
    J.waist.copy(J.pelvis).addScaledVector(F.up, 0.06); J.waist.y += 0.05;
    J.neck.copy(J.waist).addScaledVector(F.up, 0.4);
    // Head stays level and looks where you are going.
    this.t1.copy(F.up).lerp(this.t2.set(0, 1, 0), 0.72);
    this.t1.addScaledVector(F.head, 0.12);
    J.top.copy(J.neck).addScaledVector(this.t1.normalize(), 0.3);

    J.shL.copy(J.neck).addScaledVector(F.up, -0.07).addScaledVector(F.sC, -this.frame.shoulder);
    J.shR.copy(J.neck).addScaledVector(F.up, -0.07).addScaledVector(F.sC, this.frame.shoulder);
    J.hiL.copy(J.pelvis).addScaledVector(F.sH, -this.frame.hip); J.hiL.y -= 0.03;
    J.hiR.copy(J.pelvis).addScaledVector(F.sH, this.frame.hip); J.hiR.y -= 0.03;

    // Feet are strapped in.
    const ay = (this.deck.shape.thick + 0.085) / scale;
    J.anL.set(-0.05, ay, -0.3 / scale); J.anR.set(-0.05, ay, 0.3 / scale);

    // Arms: loose and wide for balance, low when tucked, to the board in a grab, up on the sail.
    const w1 = Math.sin(time * 3.1 + this.wild) * 0.03 * A.loose, w2 = Math.cos(time * 2.7 + this.wild) * 0.035 * A.loose;
    const spread = Math.max(-0.35, (air ? 1 : 0.35 + Math.abs(s.lean) * 0.5 + s.brake * 0.5 + (rail ? 0.9 : 0)) + A.wide * (rail ? 0.2 : 0.62) + reachDown * 0.4);
    this.t1.copy(J.shL).addScaledVector(F.sC, -0.28 - 0.16 * spread).addScaledVector(F.chest, 0.2);
    this.t1.y += -0.3 + 0.32 * spread - 0.10 * s.crouch + w1 - s.lean * 0.2;
    this.t2.copy(J.shR).addScaledVector(F.sC, 0.30 + 0.14 * spread).addScaledVector(F.chest, 0.05 - 0.16 * s.crouch);
    this.t2.y += -0.26 + 0.34 * spread + 0.05 * s.crouch + w2 + s.lean * 0.2;
    // Racers fold in at speed: lead hand low toward the nose, the other laid along the back.
    const tuckIn = ground ? fast * Math.max(0, A.tuck) * (1 - Math.abs(s.lean) * 0.6) * (1 - s.brake) : 0;
    if (tuckIn > 0.02) {
      this.t1.lerp(this.t3.copy(J.neck).addScaledVector(F.chest, 0.26).add(this.t4.set(0.02, -0.3, -0.24)), tuckIn);
      this.t2.lerp(this.t3.copy(J.waist).addScaledVector(F.chest, -0.24).add(this.t4.set(0, 0.06, 0.12)), tuckIn);
    }
    // And one old keeper cruises with his hands behind him.
    this.fold = damp(this.fold, A.folded * (ground && s.crouch < 0.25 && Math.abs(s.lean) < 0.45 && s.brake < 0.2 && speed > 5 ? 1 : 0), 3.2, dt);
    if (this.fold > 0.01) {
      this.t3.copy(J.waist).addScaledVector(F.chest, -0.2 * this.def.build.bulk); this.t3.y += 0.02;
      this.t1.lerp(this.t3, this.fold); this.t2.lerp(this.t3, this.fold);
    }
    if (this.grab > 0.01) {
      const g = this.grab, w = this.deck.shape.width / 2 + 0.02, L = this.t1, R = this.t2, to = this.t3;
      switch (this.hold) {
        case "indy": R.lerp(to.set(w, 0.07, -0.02), g); L.y += 0.34 * g; break;
        case "method": L.lerp(to.set(-w, 0.08, -0.08), g); R.y += 0.5 * g; R.z += 0.15 * g; break;
        case "nose": L.lerp(to.set(0, 0.1 + this.deck.shape.noseUp * 0.7, -half * 0.8), g); R.y += 0.42 * g; break;
        case "tail": R.lerp(to.set(0, 0.1 + this.deck.shape.tailUp * 0.7, half * 0.82), g); L.y += 0.4 * g; break;
        case "stale": R.lerp(to.set(-w, 0.08, 0.14), g); L.y += 0.42 * g; L.x -= 0.1 * g; break;
        case "none": L.lerp(to.copy(J.pelvis).addScaledVector(F.sH, -0.2), g); R.lerp(to.copy(J.pelvis).addScaledVector(F.sH, 0.2), g); break;
      }
    }
    // Carvers trail a hand in the sand on the inside of the turn.
    const wantDrag = ground ? A.drag * smooth(0.55, 0.92, Math.abs(s.lean)) * smooth(9, 17, speed) * (1 - s.brake) : 0;
    this.drag = damp(this.drag, wantDrag, 7, dt);
    if (this.drag > 0.01) {
      const side = Math.sign(roll) || 1, x = 0.66 * side, hand = side > 0 ? this.t2 : this.t1;
      hand.lerp(this.t3.set(x, Math.abs(x) * Math.tan(Math.min(0.9, Math.abs(roll))) - this.roll.position.y + 0.02, side > 0 ? 0.1 : -0.12), this.drag);
    }
    if (open > 0.01) { this.t1.lerp(this.t3.set(-0.33, 1.5 + 0.42 * legK, -0.08), open); this.t2.lerp(this.t3.set(0.33, 1.5 + 0.42 * legK, -0.08), open); }
    if (tumble) { this.t1.x += Math.sin(time * 19) * 0.3; this.t1.y += Math.cos(time * 17) * 0.3; this.t2.x += Math.cos(time * 21) * 0.3; this.t2.y += Math.sin(time * 16) * 0.3; }
    const quick = this.grab > 0.4 || open > 0.4 || this.drag > 0.3;
    this.hL.f = quick ? 6 : 2.6; this.hR.f = quick ? 6 : 2.4;
    this.hL.to(this.t1, dt, J.haL); this.hR.to(this.t2, dt, J.haR);
    this.t3.copy(F.sC).multiplyScalar(-0.7).addScaledVector(F.chest, -0.5); this.t3.y -= 0.5;
    reach(J.shL, J.haL, this.frame.arm, this.frame.arm, this.t3, J.elL);
    this.t3.copy(F.sC).multiplyScalar(0.7).addScaledVector(F.chest, -0.5); this.t3.y -= 0.5;
    reach(J.shR, J.haR, this.frame.arm, this.frame.arm, this.t3, J.elR);
    this.t3.set(0.9, 0.1, -0.55); reach(J.hiL, J.anL, this.frame.thigh, this.frame.shin, this.t3, J.knL);
    this.t3.set(0.9, 0.1, 0.35); reach(J.hiR, J.anR, this.frame.thigh, this.frame.shin, this.t3, J.knR);

    const set = (i: number, a: Vector3, b: Vector3, f: Vector3) => { this.bones[i].position.copy(a); basis(a, b, f, this.bones[i].quaternion); };
    const set2 = (i: number, a: Vector3, up: Vector3, f: Vector3) => { this.bones[i].position.copy(a); this.t3.copy(a).sub(up); basis(a, this.t3, f, this.bones[i].quaternion); };
    set2(B.pelvis, J.pelvis, this.t1.copy(F.up).lerp(_yUp, 0.5), F.hip);
    set2(B.chest, J.waist, F.up, F.chest);
    set(B.head, J.top, J.neck, F.head); this.bones[B.head].position.copy(J.neck);
    set(B.uaL, J.shL, J.elL, F.chest); set(B.faL, J.elL, J.haL, F.chest); set(B.uaR, J.shR, J.elR, F.chest); set(B.faR, J.elR, J.haR, F.chest);
    set(B.thL, J.hiL, J.knL, F.hip); set(B.shL, J.knL, J.anL, F.hip); set(B.thR, J.hiR, J.knR, F.hip); set(B.shR, J.knR, J.anR, F.hip);
    set2(B.ftL, J.anL, _yUp, this.t2.set(0.95, 0, -0.35)); set2(B.ftR, J.anR, _yUp, this.t2.set(1, 0, 0.1));

    this.updateSail(open, time, s);

    // Cloth, simulated in rider-relative world axes.
    this.root.updateMatrixWorld(true);
    const gust = 0.8 + 0.2 * n1;
    this.wind.set(-s.vx * gust, -s.vy * 0.4, -s.vz * gust - 3);
    const cScale = scale;
    const toRel = (local: Vector3, out: Vector3) => { out.copy(local).multiplyScalar(cScale).applyMatrix4(this.spinG.matrixWorld).sub(this.root.position); return out; };
    toRel(this.t1.copy(J.pelvis).addScaledVector(F.hip, 0.02), this.capA);
    toRel(this.t1.copy(J.neck).addScaledVector(F.up, -0.06), this.capB);
    const cap = { a: this.capA, b: this.capB, r: 0.165 * cScale * lerp(1, this.def.build.bulk, 0.8) };
    const ar = 0.135 * cScale * lerp(1, this.def.build.bulk, 0.7), [La, Lb, Lc, Ld, Le, Lf, Lg, Lh, Li, Lj] = this.limb;
    toRel(J.shL, La); toRel(J.elL, Lb); toRel(J.haL, Lc); toRel(J.shR, Ld); toRel(J.elR, Le); toRel(J.haR, Lf); toRel(J.hiL, Lg); toRel(J.knL, Lh); toRel(J.hiR, Li); toRel(J.knR, Lj);
    const arms = [{ a: La, b: Lb, r: ar }, { a: Lb, b: Lc, r: ar }, { a: Ld, b: Le, r: ar }, { a: Le, b: Lf, r: ar }], legs = [{ a: Lg, b: Lh, r: ar * 1.15 }, { a: Li, b: Lj, r: ar * 1.15 }], both = [...arms, ...legs];
    const fl = { y: groundY - s.y, nx: s.nx, ny: s.ny, nz: s.nz };
    for (const { c: cl, at } of this.cloths) {
      const rest = cl.rest;
      const place = (i: number, _all: boolean, out: Vector3) => {
        const rx = rest[i * 3], ry = rest[i * 3 + 1], rz = rest[i * 3 + 2];
        const isScarf = cl.cols === 2;
        const org = at === "waist" ? J.pelvis : J.neck, side = at === "waist" ? F.sH : F.sC, frontV = at === "waist" ? F.hip : F.chest;
        this.t1.copy(org).addScaledVector(side, rx).addScaledVector(F.up, ry + (at === "waist" ? 0.1 : isScarf ? 0.02 : -0.02)).addScaledVector(frontV, -rz - (isScarf ? 0.12 : 0));
        toRel(this.t1, out);
      };
      cl.step(dt, time + this.wild, place, this.wind, this.accel, cl.cols === 2 ? null : cap, fl, this.t2, cl.cols === 2 || at === "shoulder" ? null : at === "waist" ? legs : cl.rows > 6 ? both : arms);
    }
    this.headPos.copy(J.top).multiplyScalar(cScale).applyMatrix4(this.spinG.matrixWorld);
    this.tail.set(0, 0.02, half * 0.9).applyMatrix4(this.spinG.matrixWorld);
    this.nose.set(0, 0.02, -half * 0.7).applyMatrix4(this.spinG.matrixWorld);
    this.hand.copy(roll > 0 ? J.haR : J.haL).multiplyScalar(cScale).applyMatrix4(this.spinG.matrixWorld);
    const g = 0.12 + s.flow * s.flow * 1.5;
    for (const m of this.mats) m.uniforms.uGlowK.value = damp(m.uniforms.uGlowK.value as number, g, 4, dt);
  }

  private updateSail(open: number, time: number, s: RiderState) {
    const on = open > 0.02;
    this.sailMesh.visible = this.lines.visible = on;
    if (!on) { this.sailReady = 0; return; }
    const P = this.sailPos, o = open, span = 2.35 * smooth(0, 0.9, o), bank = s.lean, lift = (1.51 + 0.42 * this.def.build.leg) * this.def.build.height - 1.93;
    for (let v = 0; v < SAIL_V; v++) for (let u = 0; u < SAIL_U; u++) {
      const i = (v * SAIL_U + u) * 3, a = (u / (SAIL_U - 1)) * 2 - 1, e = Math.abs(a), t = v / (SAIL_V - 1);
      // Manta outline: broad shoulders, swept tips, notched tail.
      const lead = -0.62 + 0.95 * e ** 2.1 - 0.16 * Math.exp(-(((e - 0.13) / 0.08) ** 2));
      const trail = 0.42 + 0.62 * e ** 3 - 0.42 * e * (1 - e) * 2 + (e < 0.06 ? 0.5 : 0);
      const flap = Math.sin(time * 3.4 - e * 2.6) * 0.09 * e * e, billow = Math.sin(time * 9 + t * 5 + a * 6) * 0.018 * t;
      const z = lerp(lead, trail, t) * (0.35 + 0.65 * o);
      P[i] = a * span * (1 - 0.04 * t);
      P[i + 1] = lift + 2.02 + 0.40 * (1 - e * e) * Math.sin(Math.PI * Math.min(1, 0.18 + t * 0.7)) - 0.34 * e ** 2 + flap + billow + a * bank * -0.18 - (1 - o) * 0.5;
      P[i + 2] = z + 0.05;
    }
    this.sailGeo.attributes.position.needsUpdate = true;
    this.sailGeo.computeVertexNormals();
    this.lines.position.set(0, (1.51 + 0.42 * this.def.build.leg) * this.def.build.height, -0.08);
    this.lines.scale.setScalar(smooth(0, 0.5, o));
  }

  dispose() {
    this.root.removeFromParent();
    for (const c of this.cloths) c.c.dispose();
    this.sailGeo.dispose(); this.skeleton.dispose(); this.lines.geometry.dispose();
    for (const m of this.mats) m.dispose();
  }
}
const _yUp = v3(0, 1, 0);
