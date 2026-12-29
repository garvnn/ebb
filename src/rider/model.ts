/** A rider you can look at: sculpted skinned body, procedural pose, cloth, board and sail. */
import { Bone, BufferAttribute, BufferGeometry, CylinderGeometry, DynamicDrawUsage, Group, LatheGeometry, Matrix4, Mesh, Quaternion, Skeleton, SkinnedMesh, SphereGeometry, TorusGeometry, Vector2, Vector3, type ShaderMaterial } from "three";
import { clamp, damp, lerp, sat, smooth, spring, type Spring } from "../core/math.ts";
import { chain, ellipsoid, hex, limb, merge, type Sdf, smin, sphere, surfaceNets, tint, toGeometry, type V3 } from "../gfx/sdf.ts";
import { surface } from "../gfx/surface.ts";
import type { Mode } from "./body.ts";
import type { RiderDef } from "./cast.ts";
import { Cloth } from "./cloth.ts";

/** What the visuals need to know about a rider, local or remote. */
export interface RiderState {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  q: Quaternion; mode: Mode; lean: number; crouch: number; sail: number; slip: number; brake: number; flow: number;
  flipV: number; spinV: number; time: number; pivot: number; nx: number; ny: number; nz: number;
}

const v3 = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);

// -- body ----------------------------------------------------------------------------------------------------

const B = { pelvis: 0, chest: 1, head: 2, uaL: 3, faL: 4, uaR: 5, faR: 6, thL: 7, shL: 8, ftL: 9, thR: 10, shR: 11, ftR: 12 } as const;
const BONES = 13;
const ARM = [0.27, 0.27], LEG = [0.43, 0.42];
const REST = {
  pelvis: v3(0, 0.94, 0), waist: v3(0, 1.05, 0), neck: v3(0, 1.45, 0),
  shL: v3(-0.17, 1.38, 0), shR: v3(0.17, 1.38, 0), elL: v3(-0.36, 1.189, 0), elR: v3(0.36, 1.189, 0), haL: v3(-0.55, 0.998, 0), haR: v3(0.55, 0.998, 0),
  hiL: v3(-0.095, 0.9, 0), hiR: v3(0.095, 0.9, 0), knL: v3(-0.12, 0.471, -0.0), knR: v3(0.12, 0.471, 0), anL: v3(-0.13, 0.08, 0), anR: v3(0.13, 0.08, 0),
};
const a3 = (v: Vector3): V3 => [v.x, v.y, v.z];

const bodyCache = new Map<string, BufferGeometry>();
const buildBody = (d: RiderDef) => {
  const hit = bodyCache.get(d.id);
  if (hit) return hit;
  const R = REST;
  type Part = { f: Sdf; bone: number; mat: 0 | 1 | 2 | 3 };
  const parts: Part[] = [
    { f: ellipsoid([0, 0.93, 0.005], [0.155, 0.13, 0.125]), bone: B.pelvis, mat: 0 },
    { f: chain([[0, 1.0, 0], [0, 1.14, 0], [0, 1.32, 0.005]], [0.118, 0.122, 0.142], 0.08), bone: B.chest, mat: 1 },
    { f: limb([-0.13, 1.37, 0], [0.13, 1.37, 0], 0.078, 0.078), bone: B.chest, mat: 1 },
    { f: limb([0, 1.4, 0], [0, 1.5, 0], 0.062, 0.058), bone: B.head, mat: 1 },
    { f: ellipsoid([0, 1.61, -0.005], [0.108, 0.13, 0.12]), bone: B.head, mat: 3 },
    { f: limb(a3(R.shL), a3(R.elL), 0.066, 0.05), bone: B.uaL, mat: 1 }, { f: limb(a3(R.shR), a3(R.elR), 0.066, 0.05), bone: B.uaR, mat: 1 },
    { f: chain([a3(R.elL), [-0.49, 1.058, 0], a3(R.haL)], [0.05, 0.056, 0.046], 0.03), bone: B.faL, mat: 1 }, { f: chain([a3(R.elR), [0.49, 1.058, 0], a3(R.haR)], [0.05, 0.056, 0.046], 0.03), bone: B.faR, mat: 1 },
    // Loose trousers gathered into the boots.
    { f: chain([a3(R.hiL), [-0.115, 0.66, 0.005], a3(R.knL)], [0.108, 0.105, 0.088], 0.05), bone: B.thL, mat: 0 }, { f: chain([a3(R.hiR), [0.115, 0.66, 0.005], a3(R.knR)], [0.108, 0.105, 0.088], 0.05), bone: B.thR, mat: 0 },
    { f: chain([a3(R.knL), [-0.125, 0.3, 0.012], [-0.13, 0.17, 0]], [0.088, 0.098, 0.062], 0.04), bone: B.shL, mat: 0 }, { f: chain([a3(R.knR), [0.125, 0.3, 0.012], [0.13, 0.17, 0]], [0.088, 0.098, 0.062], 0.04), bone: B.shR, mat: 0 },
    { f: chain([[-0.13, 0.17, 0], [-0.13, 0.07, 0.01], [-0.13, 0.045, -0.13]], [0.06, 0.06, 0.048], 0.05), bone: B.ftL, mat: 2 }, { f: chain([[0.13, 0.17, 0], [0.13, 0.07, 0.01], [0.13, 0.045, -0.13]], [0.06, 0.06, 0.048], 0.05), bone: B.ftR, mat: 2 },
  ];
  const f: Sdf = (x, y, z) => {
    let m = 9;
    for (const p of parts) m = smin(m, p.f(x, y, z), p.bone === B.head ? 0.03 : 0.055);
    return m;
  };
  const m = surfaceNets(f, [-0.68, -0.03, -0.24], [0.68, 1.8, 0.2], 0.026);
  const n = m.pos.length / 3, cols = [hex(d.trousers), hex(d.tunic), hex(d.boots), hex("#1c1a22")], glove = hex(d.boots), trim = hex(d.clothEdge);
  const skinI = new Uint16Array(n * 4), skinW = new Float32Array(n * 4);
  const dist = parts.map(() => 0);
  let i = 0;
  const g = toGeometry(m, (x, y, z, _ny, o) => {
    let best = 9, bi = 0;
    parts.forEach((p, k) => { dist[k] = p.f(x, y, z); if (dist[k] < best) { best = dist[k]; bi = k; } });
    let c = cols[parts[bi].mat];
    const ax = Math.abs(x);
    if (ax > 0.455 && y < 1.12 && y > 0.9) c = glove;
    if (y > 0.965 && y < 1.02 && ax < 0.2) c = trim; // sash
    if (ax > 0.435 && ax < 0.46 && y > 0.98) c = trim; // cuff
    const k = 0.9 + 0.14 * sat((y - 0.1) / 1.4);
    o.r = c[0] * k; o.g = c[1] * k; o.b = c[2] * k;
    const w = new Float32Array(BONES);
    parts.forEach((p, k2) => { w[p.bone] = Math.max(w[p.bone], Math.exp(-(dist[k2] - best) * 34)); });
    const order = [...w.keys()].sort((a, b) => w[b] - w[a]).slice(0, 4);
    const sum = order.reduce((s, b) => s + w[b], 0);
    order.forEach((b, k2) => { skinI[i * 4 + k2] = b; skinW[i * 4 + k2] = w[b] / sum; });
    i++;
  });
  g.setAttribute("skinIndex", new BufferAttribute(skinI, 4));
  g.setAttribute("skinWeight", new BufferAttribute(skinW, 4));
  bodyCache.set(d.id, g);
  return g;
};

// -- headgear, in head-local space: origin at the base of the neck, -Z is the face ---------------------------------

const buildHead = (d: RiderDef): BufferGeometry => {
  const metal = hex(d.metal), cloth = hex(d.cloth), edge = hex(d.clothEdge), scarf = hex(d.scarfCol), dark = hex("#14141c");
  const L: BufferGeometry[] = [];
  const cy = 0.16;
  if (d.head === "helm") {
    L.push(tint(new SphereGeometry(0.168, 28, 20).translate(0, cy + 0.01, 0), (_x, y, _z, _n, o) => { const k = 0.82 + 0.3 * sat((y - 0.02) / 0.3); o.r = metal[0] * k; o.g = metal[1] * k; o.b = metal[2] * k; }));
    L.push(tint(new TorusGeometry(0.135, 0.032, 10, 28).rotateX(Math.PI / 2).translate(0, 0.005, 0), [metal[0] * 0.7, metal[1] * 0.7, metal[2] * 0.7]));
    const port = (rx: number, ry: number, r: number) => {
      const m = new Matrix4().makeRotationY(ry).multiply(new Matrix4().makeRotationX(rx));
      const ring = tint(new TorusGeometry(r, 0.016, 8, 24).translate(0, 0, -0.158), [metal[0] * 0.75, metal[1] * 0.75, metal[2] * 0.75]);
      const glass = tint(new SphereGeometry(r * 1.02, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.35, 1).rotateX(-Math.PI / 2).translate(0, 0, -0.152), hex(d.id === "still" ? "#4fe8f5" : "#ffb765"), 0.42);
      for (const g of [ring, glass]) L.push(g.applyMatrix4(m).translate(0, cy + 0.01, 0));
    };
    port(0, 0, 0.074);
    port(0, Math.PI / 2, 0.042); port(0, -Math.PI / 2, 0.042);
    L.push(tint(new CylinderGeometry(0.02, 0.028, 0.05, 10).translate(0, cy + 0.19, 0.01), [metal[0] * 0.8, metal[1] * 0.8, metal[2] * 0.8]));
  } else if (d.head === "hood" || d.head === "crest") {
    const hood: Sdf = (x, y, z) => {
      let s = smin(ellipsoid([0, cy, 0.012], [0.142, 0.168, 0.155])(x, y, z), limb([0, cy + 0.08, 0.05], [0, cy + 0.06, d.head === "hood" ? 0.26 : 0.17], 0.1, 0.02)(x, y, z), 0.09);
      s = smin(s, limb([0, 0.0, 0], [0, 0.05, 0], 0.12, 0.1)(x, y, z), 0.05);
      return Math.max(s, -ellipsoid([0, cy - 0.005, -0.15], [0.094, 0.115, 0.12])(x, y, z));
    };
    const m = surfaceNets(hood, [-0.2, -0.13, -0.2], [0.2, 0.38, 0.32], 0.018);
    L.push(toGeometry(m, (x, y, z, _n, o) => {
      const rim = Math.abs(Math.hypot(x / 0.094, (y - cy) / 0.115) - 1.1) < 0.18 && z < -0.05;
      const c = rim ? edge : cloth, k = 0.85 + 0.2 * sat(y / 0.3);
      o.r = c[0] * k; o.g = c[1] * k; o.b = c[2] * k;
    }));
    // Goggles catch the sky.
    for (const s of [-1, 1]) {
      L.push(tint(new TorusGeometry(0.036, 0.01, 8, 18).translate(s * 0.043, cy + 0.018, -0.112), metal));
      L.push(tint(new SphereGeometry(0.036, 14, 8).scale(1, 1, 0.35).translate(s * 0.043, cy + 0.018, -0.11), hex(d.head === "crest" ? "#ffd98a" : "#8ff0e0"), 0.35));
    }
    if (d.head === "crest") for (let i = 0; i < 5; i++) {
      // Swept feathers.
      const a = -0.35 + i * 0.28, l = 0.24 - i * 0.02;
      const f = tint(new SphereGeometry(1, 8, 8).scale(0.012, 0.034, l * 0.62).translate(0, 0, l * 0.62).rotateX(-0.75 + i * 0.26), i % 2 ? edge : scarf);
      L.push(f.translate(0, cy + 0.13 - Math.abs(a) * 0.03 - i * 0.026, 0.0 + i * 0.028));
    }
  } else if (d.head === "brim") {
    const pts = [[0.0, 0.215], [0.05, 0.21], [0.085, 0.175], [0.105, 0.11], [0.125, 0.092], [0.2, 0.062], [0.29, 0.03], [0.33, 0.026], [0.332, 0.018], [0.29, 0.018], [0.2, 0.046], [0.12, 0.074], [0.1, 0.07]].map((p) => new Vector2(p[0], p[1])).reverse();
    const hat = new LatheGeometry(pts, 36);
    const p = hat.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i), r = Math.hypot(x, z); if (r > 0.12) p.setY(i, p.getY(i) + (Math.abs(x) / 0.33) ** 2 * 0.05 * (r / 0.33) - (z < 0 ? 0.02 : 0) * (r / 0.33)); }
    hat.computeVertexNormals();
    L.push(tint(hat.translate(0, cy + 0.035, 0).rotateX(0.05), (x, y, z, _n, o) => { const r = Math.hypot(x, z), band = y > cy + 0.1 && y < cy + 0.15 && r > 0.09; const c = band ? scarf : cloth, k = 0.8 + 0.25 * sat((y - cy) / 0.2); o.r = c[0] * k; o.g = c[1] * k; o.b = c[2] * k; }));
    // A wrapped face and a grey beard of cloth.
    L.push(toGeometry(surfaceNets((x, y, z) => smin(ellipsoid([0, cy - 0.06, -0.02], [0.118, 0.085, 0.125])(x, y, z), limb([0, 0.0, 0], [0, 0.04, 0], 0.115, 0.1)(x, y, z), 0.05), [-0.18, -0.13, -0.18], [0.18, 0.2, 0.18], 0.02), scarf));
  } else {
    // Shell: a nautilus worn as a crown.
    const pos: number[] = [], nor: number[] = [], idx: number[] = [], T = 70, S = 12;
    for (let i = 0; i <= T; i++) {
      const t = i / T, a = t * Math.PI * 2 * 1.7, r = 0.012 + 0.148 * t ** 1.6, tr = 0.008 + 0.092 * t ** 1.35;
      const cx = 0, yy = Math.sin(a) * r, zz = Math.cos(a) * r;
      for (let j = 0; j < S; j++) {
        const b = (j / S) * Math.PI * 2, ridge = 1 + 0.06 * Math.sin(a * 9);
        const rr = Math.cos(b) * tr * ridge, xx = Math.sin(b) * tr * 0.92 * ridge;
        pos.push(cx + xx, yy + Math.sin(a) * rr, zz + Math.cos(a) * rr);
        nor.push(Math.sin(b), Math.sin(a) * Math.cos(b), Math.cos(a) * Math.cos(b));
        if (i < T) { const k = i * S + j, k2 = i * S + ((j + 1) % S); idx.push(k, k2, k + S, k2, k2 + S, k + S); }
      }
    }
    const g = toGeometry({ pos, nor, idx }, (x, y, z, _n, o) => { const a = Math.atan2(y, z), s = Math.sin(a * 9) * 0.5 + 0.5, c = s > 0.62 ? scarf : metal, k = 0.9; o.r = c[0] * k; o.g = c[1] * k; o.b = c[2] * k; });
    L.push(g.rotateX(2.2).translate(0, cy + 0.10, 0.07));
    L.push(toGeometry(surfaceNets((x, y, z) => Math.max(smin(ellipsoid([0, cy - 0.01, 0.005], [0.128, 0.15, 0.137])(x, y, z), limb([0, 0, 0], [0, 0.04, 0], 0.115, 0.1)(x, y, z), 0.05), -ellipsoid([0, cy + 0.01, -0.15], [0.09, 0.05, 0.07])(x, y, z)), [-0.18, -0.13, -0.18], [0.18, 0.36, 0.2], 0.019), cloth));
    for (const s of [-1, 1]) L.push(tint(new SphereGeometry(0.021, 12, 8).translate(s * 0.042, cy + 0.012, -0.108), hex("#fff2c8"), 0.6));
  }
  return merge(L);
};

const buildBoard = (d: RiderDef): BufferGeometry => {
  const pos: number[] = [], nor: number[] = [], idx: number[] = [], N = 40, S = 16;
  for (let i = 0; i <= N; i++) {
    const t = i / N, z = lerp(-0.8, 0.74, t), e = Math.abs(2 * t - 1);
    const w = 0.172 * Math.sqrt(Math.max(0.0004, 1 - e ** (t < 0.5 ? 2.9 : 4))) * (1 - 0.12 * (1 - e) ** 2);
    const y = 0.20 * sat((0.24 - t) / 0.24) ** 2.0 + 0.10 * sat((t - 0.84) / 0.16) ** 2, th = 0.017;
    for (let j = 0; j < S; j++) {
      const a = (j / S) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      pos.push(c * w, y + 0.02 + Math.sign(s) * Math.abs(s) ** 0.6 * th - 0.006 * (1 - (c * c)), z);
      nor.push(c * 0.6, Math.sign(s) * Math.abs(s) ** 0.4, 0);
      if (i < N) { const k = i * S + j, k2 = i * S + ((j + 1) % S); idx.push(k, k2, k + S, k2, k2 + S, k + S); }
    }
  }
  const base = hex(d.board), stripe = hex(d.boardStripe), wake = hex(d.wake);
  const g = toGeometry({ pos, nor, idx }, (x, _y, z, ny, o) => {
    const top = ny > 0;
    const band = Math.abs(x) < 0.024 || (z < -0.52 && z > -0.56) || (z < -0.6 && z > -0.62) || z > 0.62;
    const c = band ? stripe : base, k = top ? 1 : 0.55;
    o.r = c[0] * k; o.g = c[1] * k; o.b = c[2] * k;
    if (ny < -0.2) { o.r = lerp(o.r, wake[0], 0.7); o.g = lerp(o.g, wake[1], 0.7); o.b = lerp(o.b, wake[2], 0.7); o.glow = 0.3; }
  });
  g.computeVertexNormals();
  const bind = (z: number, r: number) => tint(new TorusGeometry(0.075, 0.014, 6, 16, Math.PI).translate(0, 0.0, 0).rotateY(r).translate(0, 0.045, z), hex(d.boots));
  return merge([g, bind(-0.3, 1.2), bind(0.3, 1.5)]);
};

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
  private rig = new Group(); // board orientation
  private roll = new Group();
  private spinG = new Group();
  private board: Mesh;
  private bones: Bone[] = [];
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
  private grabSide = 1;
  private tuck = 0;
  private tumbleA = 0;
  private wild = Math.random() * 10;
  private sailReady = 0;
  /** Handy points for effects, scene space. */
  readonly tail = v3();
  readonly headPos = v3();
  // scratch joints
  private J = { pelvis: v3(), waist: v3(), neck: v3(), top: v3(), shL: v3(), shR: v3(), elL: v3(), elR: v3(), haL: v3(), haR: v3(), hiL: v3(), hiR: v3(), knL: v3(), knR: v3(), anL: v3(), anR: v3() };
  private F = { hip: v3(), chest: v3(), head: v3(), sH: v3(), sC: v3(), up: v3() };
  private t1 = v3(); private t2 = v3(); private t3 = v3(); private tq = new Quaternion(); private tq2 = new Quaternion();
  private wind = v3();
  private capA = v3(); private capB = v3();

  constructor(def: RiderDef) {
    this.def = def;
    const solid = surface(), cloth = surface({ doubleSide: true, thin: 0.55 }), sail = surface({ doubleSide: true, thin: 1.0 });
    this.mats = [solid, cloth, sail];
    // three needs its own bookkeeping flag for shadow side
    const geo = buildBody(def);
    const mesh = new SkinnedMesh(geo, solid);
    mesh.frustumCulled = false;
    // Bind pose
    const R = REST, front = v3(0, 0, -1), q = new Quaternion(), dn = v3();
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
    bind(B.thL, R.hiL, R.knL); bind(B.shL, R.knL, R.anL); bind(B.ftL, R.anL, dn.set(-0.13, 0, 0));
    bind(B.thR, R.hiR, R.knR); bind(B.shR, R.knR, R.anR); bind(B.ftR, R.anR, dn.set(0.13, 0, 0));
    for (const b of this.bones) mesh.add(b);
    mesh.bind(new Skeleton(this.bones, this.bindInv), new Matrix4());
    this.bones[B.head].add(this.headG);
    const head = new Mesh(buildHead(def), solid);
    this.headG.add(head);
    this.board = new Mesh(buildBoard(def), solid);
    const fig = new Group();
    fig.add(mesh);
    fig.scale.setScalar(def.height);
    this.spinG.add(this.board, fig);
    this.roll.add(this.spinG);
    this.rig.add(this.roll);
    this.root.add(this.rig);
    this.fig = fig;

    // Cloth
    const main = hex(def.cloth), edge = hex(def.clothEdge), sc = hex(def.scarfCol);
    const paint = (u: number, v: number): [number, number, number, number] => {
      const e = v > 0.86, k = 0.82 + 0.2 * v, c = e ? edge : main;
      return [c[0] * k, c[1] * k, c[2] * k, e ? 0.22 : 0];
    };
    const cone = (arc: number, r0: number, r1: number, len: number, hem: number) => (u: number, v: number): [number, number, number] => {
      const a = (u - 0.5) * arc, r = lerp(r0, r1, v);
      return [Math.sin(a) * r, -v * len * (1 - hem * Math.abs(u - 0.5) * 2) , Math.cos(a) * r];
    };
    if (def.drape === "poncho") this.cloths.push({ c: new Cloth({ cols: 11, rows: 8, rest: cone(5.4, 0.13, 0.42, 0.66, 0.12) }, cloth, paint), at: "neck" });
    if (def.drape === "cape") this.cloths.push({ c: new Cloth({ cols: 9, rows: 10, rest: cone(2.9, 0.19, 0.5, 1.12, 0.2) }, cloth, paint), at: "shoulder" });
    if (def.drape === "tails") this.cloths.push({ c: new Cloth({ cols: 9, rows: 7, rest: cone(4.2, 0.15, 0.36, 0.62, -0.1) }, cloth, paint), at: "waist" });
    if (def.drape === "tails") this.cloths.push({ c: new Cloth({ cols: 9, rows: 4, rest: cone(5.2, 0.13, 0.3, 0.26, 0) }, cloth, paint), at: "neck" });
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

  resetCloth() { for (const c of this.cloths) c.c.reset(); }

  update(s: RiderState, dt: number, time: number, sceneX: number, sceneY: number, sceneZ: number, groundY: number) {
    dt = Math.min(dt, 0.05);
    const J = this.J, F = this.F;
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
        const drop = Math.min(3.6, Math.max(0, -this.lastV.y + s.vy) * 0.18);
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
    this.grab = damp(this.grab, trick > 0.45 && s.sail < 0.3 ? 1 : 0, trick > 0.45 ? 9 : 7, dt);
    const fast = smooth(18, 40, speed);
    const wantTuck = tumble ? 0.9 : air ? lerp(0.32, 0.95, this.grab) * (1 - 0.8 * sat(sail)) : rail ? 0.45 : 0.24 + s.crouch * 0.72 + fast * 0.14 + Math.abs(s.lean) * 0.14;
    this.tuck = damp(this.tuck, wantTuck, 11, dt);
    const c = this.tuck, n1 = Math.sin(time * 1.7 + this.wild), n2 = Math.sin(time * 2.3 + this.wild * 2);

    // Lean the whole figure into the turn; the board digs in a little further.
    const lean = ground ? s.lean * (0.34 + 0.34 * smooth(6, 26, speed)) + 0 : rail ? n1 * 0.08 : 0;
    const roll = spring(this.rollS, lean + (ground ? s.brake * -0.18 : 0), 3.2, 0.72, dt);
    this.roll.rotation.z = -roll;
    this.board.rotation.z = -roll * 0.22;
    this.roll.position.y = Math.abs(roll) * 0.1;
    // Switch stance pivots: a quick slide round.
    this.roll.rotation.y = s.pivot * Math.PI * (1 - (1 - s.pivot) * 0) * smooth(0, 1, s.pivot);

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
    const chestA = spring(this.chestA, lerp(0.86 - c * 0.12 - s.lean * 0.34 + (rail ? 0.5 : 0) + s.brake * 0.35, 0.1, open), 2.6, 0.6, dt);
    const headA = spring(this.headA, (rail ? -0.7 : 0.1) + s.lean * 0.5 + n1 * 0.05 + clamp(s.spinV * 0.06, -0.6, 0.6), 2.2, 0.75, dt);
    facing(hipA, F.hip); facing(chestA, F.chest); facing(headA, F.head);
    F.sH.set(Math.cos(hipA), 0, Math.sin(hipA)); F.sC.set(Math.cos(chestA), 0, Math.sin(chestA));

    // Hips
    this.t1.set(-0.03 - 0.17 * c + (ground ? s.lean * 0.05 : 0), 0.9 - 0.42 * c + n2 * 0.006, 0.02 + 0.05 * s.brake - 0.03 * fast);
    if (open > 0.05) this.t1.lerp(this.t2.set(0, 0.9, 0.1), open);
    this.hips.to(this.t1, dt, J.pelvis);
    J.pelvis.y = clamp(J.pelvis.y, 0.36, 0.98);

    // Spine folds over the knees and toward the nose at speed.
    const fold = spring(this.tilt, 0.1 + 0.62 * c + (air ? this.grab * 0.3 : 0) - s.brake * 0.2 - open * 0.25, 3, 0.7, dt);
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

    J.shL.copy(J.neck).addScaledVector(F.up, -0.07).addScaledVector(F.sC, -0.17);
    J.shR.copy(J.neck).addScaledVector(F.up, -0.07).addScaledVector(F.sC, 0.17);
    J.hiL.copy(J.pelvis).addScaledVector(F.sH, -0.095); J.hiL.y -= 0.03;
    J.hiR.copy(J.pelvis).addScaledVector(F.sH, 0.095); J.hiR.y -= 0.03;

    // Feet are strapped in.
    J.anL.set(-0.05, 0.125, -0.3); J.anR.set(-0.05, 0.125, 0.3);

    // Arms: loose and wide for balance, low when tucked, to the board in a grab, up on the sail.
    const w1 = Math.sin(time * 3.1 + this.wild) * 0.03, w2 = Math.cos(time * 2.7 + this.wild) * 0.035;
    const spread = air ? 1 : 0.35 + Math.abs(s.lean) * 0.5 + s.brake * 0.5 + (rail ? 0.9 : 0);
    this.t1.copy(J.shL).addScaledVector(F.sC, -0.28 - 0.16 * spread).addScaledVector(F.chest, 0.2);
    this.t1.y += -0.3 + 0.32 * spread - 0.10 * s.crouch + w1 - s.lean * 0.2;
    this.t2.copy(J.shR).addScaledVector(F.sC, 0.30 + 0.14 * spread).addScaledVector(F.chest, 0.05 - 0.16 * s.crouch);
    this.t2.y += -0.26 + 0.34 * spread + 0.05 * s.crouch + w2 + s.lean * 0.2;
    if (this.grab > 0.01) {
      const g = this.grab;
      if (this.grabSide > 0) { this.t2.lerp(this.t3.set(0.17, 0.06, -0.06), g); this.t1.y += 0.3 * g; }
      else { this.t1.lerp(this.t3.set(-0.18, 0.06, -0.1), g); this.t2.y += 0.3 * g; }
    }
    if (open > 0.01) { this.t1.lerp(this.t3.set(-0.33, 1.92, -0.08), open); this.t2.lerp(this.t3.set(0.33, 1.92, -0.08), open); }
    if (tumble) { this.t1.x += Math.sin(time * 19) * 0.3; this.t1.y += Math.cos(time * 17) * 0.3; this.t2.x += Math.cos(time * 21) * 0.3; this.t2.y += Math.sin(time * 16) * 0.3; }
    this.hL.f = this.grab > 0.4 || open > 0.4 ? 6 : 2.6; this.hR.f = this.grab > 0.4 || open > 0.4 ? 6 : 2.4;
    this.hL.to(this.t1, dt, J.haL); this.hR.to(this.t2, dt, J.haR);
    this.t3.copy(F.sC).multiplyScalar(-0.7).addScaledVector(F.chest, -0.5); this.t3.y -= 0.5;
    reach(J.shL, J.haL, ARM[0], ARM[1], this.t3, J.elL);
    this.t3.copy(F.sC).multiplyScalar(0.7).addScaledVector(F.chest, -0.5); this.t3.y -= 0.5;
    reach(J.shR, J.haR, ARM[0], ARM[1], this.t3, J.elR);
    this.t3.set(0.9, 0.1, -0.55); reach(J.hiL, J.anL, LEG[0], LEG[1], this.t3, J.knL);
    this.t3.set(0.9, 0.1, 0.35); reach(J.hiR, J.anR, LEG[0], LEG[1], this.t3, J.knR);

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
    const cScale = this.def.height;
    const toRel = (local: Vector3, out: Vector3) => { out.copy(local).multiplyScalar(cScale).applyMatrix4(this.spinG.matrixWorld).sub(this.root.position); return out; };
    toRel(this.t1.copy(J.pelvis).addScaledVector(F.hip, 0.02), this.capA);
    toRel(this.t1.copy(J.neck).addScaledVector(F.up, -0.06), this.capB);
    const cap = { a: this.capA, b: this.capB, r: 0.165 * cScale };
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
      cl.step(dt, time + this.wild, place, this.wind, this.accel, cl.cols === 2 ? null : cap, fl, this.t2);
    }
    this.headPos.copy(J.top).multiplyScalar(cScale).applyMatrix4(this.spinG.matrixWorld);
    this.tail.set(0, 0.02, 0.72).applyMatrix4(this.spinG.matrixWorld);
    const g = 0.12 + s.flow * s.flow * 1.5;
    for (const m of this.mats) m.uniforms.uGlowK.value = damp(m.uniforms.uGlowK.value as number, g, 4, dt);
  }

  private updateSail(open: number, time: number, s: RiderState) {
    const on = open > 0.02;
    this.sailMesh.visible = this.lines.visible = on;
    if (!on) { this.sailReady = 0; return; }
    const P = this.sailPos, o = open, span = 2.35 * smooth(0, 0.9, o), bank = s.lean;
    for (let v = 0; v < SAIL_V; v++) for (let u = 0; u < SAIL_U; u++) {
      const i = (v * SAIL_U + u) * 3, a = (u / (SAIL_U - 1)) * 2 - 1, e = Math.abs(a), t = v / (SAIL_V - 1);
      // Manta outline: broad shoulders, swept tips, notched tail.
      const lead = -0.62 + 0.95 * e ** 2.1 - 0.16 * Math.exp(-(((e - 0.13) / 0.08) ** 2));
      const trail = 0.42 + 0.62 * e ** 3 - 0.42 * e * (1 - e) * 2 + (e < 0.06 ? 0.5 : 0);
      const flap = Math.sin(time * 3.4 - e * 2.6) * 0.09 * e * e, billow = Math.sin(time * 9 + t * 5 + a * 6) * 0.018 * t;
      const z = lerp(lead, trail, t) * (0.35 + 0.65 * o);
      P[i] = a * span * (1 - 0.04 * t);
      P[i + 1] = 2.02 + 0.40 * (1 - e * e) * Math.sin(Math.PI * Math.min(1, 0.18 + t * 0.7)) - 0.34 * e ** 2 + flap + billow + a * bank * -0.18 - (1 - o) * 0.5;
      P[i + 2] = z + 0.05;
    }
    this.sailGeo.attributes.position.needsUpdate = true;
    this.sailGeo.computeVertexNormals();
    this.lines.position.set(0, 1.93 * this.def.height, -0.08);
    this.lines.scale.setScalar(smooth(0, 0.5, o));
  }

  dispose() {
    this.root.removeFromParent();
    for (const c of this.cloths) c.c.dispose();
    this.sailGeo.dispose();
    for (const m of this.mats) m.dispose();
  }
}
const _yUp = v3(0, 1, 0);
