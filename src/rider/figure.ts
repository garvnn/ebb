/** Sculpts each rider's body, headgear and gear. Built once per rider, shared by everyone who rides as them. */
import { BufferAttribute, type BufferGeometry, CylinderGeometry, LatheGeometry, Matrix4, SphereGeometry, TorusGeometry, Vector2, Vector3 } from "three";
import { lerp, sat, smooth } from "../core/math.ts";
import { chain, ellipsoid, hex, limb, merge, type Sdf, smax, smin, surfaceNets, tint, toGeometry, tube, type V3 } from "../gfx/sdf.ts";
import type { Build, RiderDef } from "./cast.ts";

const v3 = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
export const B = { pelvis: 0, chest: 1, head: 2, uaL: 3, faL: 4, uaR: 5, faR: 6, thL: 7, shL: 8, ftL: 9, thR: 10, shR: 11, ftR: 12 } as const;
export const BONES = 13;
const ARM = 0.27, LEG = [0.43, 0.42], SPLAY = [0.34, 0.2];

/** Joints of a rider standing straight, and the lengths between them. Long legs lift everything above. */
export interface Frame { arm: number; thigh: number; shin: number; shoulder: number; hip: number; rest: Record<"pelvis" | "waist" | "neck" | "shL" | "shR" | "elL" | "elR" | "haL" | "haR" | "hiL" | "hiR" | "knL" | "knR" | "anL" | "anR", Vector3> }
export const frameOf = (b: Build): Frame => {
  const arm = ARM * b.arm, thigh = LEG[0] * b.leg, shin = LEG[1] * b.leg, up = 0.82 * (b.leg - 1), sx = 0.17 * b.shoulders, sy = 1.38 + up, k = arm * 0.7071, hip = 0.095 * lerp(1, b.bulk, 0.5);
  // Sculpted with the feet apart, so the trousers never fuse into one and web when the stance opens.
  const kx = hip + thigh * Math.sin(SPLAY[0]), kn = 0.9 + up - thigh * Math.cos(SPLAY[0]), ax = kx + shin * Math.sin(SPLAY[1]), an = kn - shin * Math.cos(SPLAY[1]);
  return {
    arm, thigh, shin, shoulder: sx, hip,
    rest: {
      pelvis: v3(0, 0.94 + up, 0), waist: v3(0, 1.05 + up, 0), neck: v3(0, 1.45 + up, 0),
      shL: v3(-sx, sy, 0), shR: v3(sx, sy, 0), elL: v3(-sx - k, sy - k, 0), elR: v3(sx + k, sy - k, 0), haL: v3(-sx - 2 * k, sy - 2 * k, 0), haR: v3(sx + 2 * k, sy - 2 * k, 0),
      hiL: v3(-hip, 0.9 + up, 0), hiR: v3(hip, 0.9 + up, 0), knL: v3(-kx, kn, 0), knR: v3(kx, kn, 0), anL: v3(-ax, an, 0), anR: v3(ax, an, 0),
    },
  };
};
const a3 = (v: Vector3): V3 => [v.x, v.y, v.z];

const bodyCache = new Map<string, BufferGeometry>();
export const buildBody = (d: RiderDef) => {
  const hit = bodyCache.get(d.id);
  if (hit) return hit;
  const F = frameOf(d.build), R = F.rest, up = R.pelvis.y - 0.94, k = d.build.bulk, m = lerp(1, k, 0.7), sw = d.build.shoulders, ax0 = R.elL.x, wx = R.haL.x;
  type Part = { f: Sdf; bone: number; mat: 0 | 1 | 2 | 3 };
  const mid = (a: Vector3, b: Vector3, t: number, dx = 0, dz = 0): V3 => [lerp(a.x, b.x, t) + dx, lerp(a.y, b.y, t), dz];
  const wide = d.id === "nacre" ? 1.42 : d.id === "oru" ? 1.12 : 1; // how loose the trousers are
  const boot = (d.id === "oru" ? 1.28 : d.id === "bram" ? 1.16 : 1) * lerp(1, k, 0.3);
  const cuff = (k: Vector3, a: Vector3): V3 => mid(a, k, 0.09 / F.shin), foot = (a: Vector3, y: number, z: number): V3 => [a.x, a.y + y, z];
  const parts: Part[] = [
    { f: ellipsoid([0, 0.93 + up, 0.005], [0.155 * m, 0.13 * m, 0.125 * k]), bone: B.pelvis, mat: 0 },
    { f: chain([[0, 1.0 + up, 0], [0, 1.14 + up, k > 1.2 ? -0.03 : 0], [0, 1.32 + up, 0.005]], [0.118 * k, 0.122 * k, 0.142 * m], 0.08), bone: B.chest, mat: 1 },
    { f: limb([-0.13 * sw, 1.37 + up, 0], [0.13 * sw, 1.37 + up, 0], 0.078 * m, 0.078 * m), bone: B.chest, mat: 1 },
    { f: limb([0, 1.4 + up, 0], [0, 1.5 + up, 0], 0.062, 0.058), bone: B.head, mat: 1 },
    { f: ellipsoid([0, 1.61 + up, -0.005], [0.108, 0.13, 0.12]), bone: B.head, mat: 3 },
    { f: limb(a3(R.shL), a3(R.elL), 0.066 * m, 0.05 * m), bone: B.uaL, mat: 1 }, { f: limb(a3(R.shR), a3(R.elR), 0.066 * m, 0.05 * m), bone: B.uaR, mat: 1 },
    { f: chain([a3(R.elL), mid(R.elL, R.haL, 0.7), a3(R.haL)], [0.05 * m, 0.056 * m, 0.046 * m], 0.03), bone: B.faL, mat: 1 }, { f: chain([a3(R.elR), mid(R.elR, R.haR, 0.7), a3(R.haR)], [0.05 * m, 0.056 * m, 0.046 * m], 0.03), bone: B.faR, mat: 1 },
    // Loose trousers gathered into the boots.
    { f: chain([a3(R.hiL), mid(R.hiL, R.knL, 0.56, 0, 0.005), a3(R.knL)], [0.108 * m, 0.105 * m * wide, 0.088 * m * wide], 0.05), bone: B.thL, mat: 0 }, { f: chain([a3(R.hiR), mid(R.hiR, R.knR, 0.56, 0, 0.005), a3(R.knR)], [0.108 * m, 0.105 * m * wide, 0.088 * m * wide], 0.05), bone: B.thR, mat: 0 },
    { f: chain([a3(R.knL), mid(R.knL, R.anL, 0.44, 0, 0.012), cuff(R.knL, R.anL)], [0.088 * m * wide, 0.098 * m * wide, 0.062 * boot], 0.04), bone: B.shL, mat: 0 }, { f: chain([a3(R.knR), mid(R.knR, R.anR, 0.44, 0, 0.012), cuff(R.knR, R.anR)], [0.088 * m * wide, 0.098 * m * wide, 0.062 * boot], 0.04), bone: B.shR, mat: 0 },
    { f: chain([cuff(R.knL, R.anL), foot(R.anL, -0.01, 0.01), foot(R.anL, -0.035, -0.13)], [0.06 * boot, 0.06 * boot, 0.048 * boot], 0.05), bone: B.ftL, mat: 2 }, { f: chain([cuff(R.knR, R.anR), foot(R.anR, -0.01, 0.01), foot(R.anR, -0.035, -0.13)], [0.06 * boot, 0.06 * boot, 0.048 * boot], 0.05), bone: B.ftR, mat: 2 },
  ];
  const f: Sdf = (x, y, z) => {
    let near = 9;
    for (const p of parts) near = smin(near, p.f(x, y, z), p.bone === B.head ? 0.03 : 0.055);
    return near;
  };
  const cell = 0.026, floor = -0.05, row = (y: number) => floor + Math.round((y - floor) / cell) * cell; // bands of colour end on a row of the mesh, or their edges fray
  const mesh = surfaceNets(f, [wx - 0.13, floor, -0.27], [0.13 - wx, 1.8 + up, 0.26], cell);
  const sash0 = row(0.965 + up), sash1 = row(1.02 + up), ank = R.anL.y;
  const n = mesh.pos.length / 3, cols = [hex(d.trousers), hex(d.tunic), hex(d.boots), hex("#1c1a22")], glove = hex(d.boots), trim = hex(d.clothEdge);
  const skinI = new Uint16Array(n * 4), skinW = new Float32Array(n * 4);
  const dist = parts.map(() => 0);
  let i = 0;
  const g = toGeometry(mesh, (x, y, z, _ny, o) => {
    let best = 9, bi = 0;
    parts.forEach((p, k) => { dist[k] = p.f(x, y, z); if (dist[k] < best) { best = dist[k]; bi = k; } });
    let c = cols[parts[bi].mat];
    const ax = Math.abs(x);
    if (ax > Math.abs(wx) - 0.095 && y < R.elL.y && y > 0.8) c = glove;
    if (y > sash0 && y < sash1 && ax < 0.2 * k) c = trim; // sash
    if (ax > Math.abs(wx) - 0.115 && ax < Math.abs(wx) - 0.09 && y > 0.9) c = trim; // cuff
    if (d.id === "ibbe" && ax > Math.abs(ax0) * 0.8 && ax < Math.abs(ax0) * 0.92 && y > R.elL.y) c = hex(d.cloth); // courier's bands
    if (d.id === "nacre" && y < row(ank + 0.16) && y > row(ank + 0.09)) c = trim;
    const tone = 0.9 + 0.14 * sat((y - 0.1) / 1.4);
    o.r = c[0] * tone; o.g = c[1] * tone; o.b = c[2] * tone;
    const w = new Float32Array(BONES);
    parts.forEach((p, k2) => { w[p.bone] = Math.max(w[p.bone], Math.exp(-(dist[k2] - best) * 34)); });
    // Between the legs the cloth belongs to the hips, or it webs when they part.
    const mid = 1 - smooth(0.0, 0.075, ax);
    if (y > R.knL.y + 0.1) { const t = Math.max(w[B.thL], w[B.thR]) * mid; w[B.thL] *= 1 - mid * 0.9; w[B.thR] *= 1 - mid * 0.9; w[B.pelvis] = Math.max(w[B.pelvis], t); }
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

export const buildHead = (d: RiderDef): BufferGeometry => {
  const metal = hex(d.metal), cloth = hex(d.cloth), edge = hex(d.clothEdge), scarf = hex(d.scarfCol), dark = hex("#14141c");
  const L: BufferGeometry[] = [];
  const cy = 0.16;
  if (d.head === "helm") {
    L.push(tint(new SphereGeometry(0.168, 28, 20).translate(0, cy + 0.01, 0), (_x, y, _z, _n, o) => { const k = 0.82 + 0.3 * sat((y - 0.02) / 0.3); o.r = metal[0] * k; o.g = metal[1] * k; o.b = metal[2] * k; }));
    L.push(tint(new TorusGeometry(0.135, 0.032, 10, 28).rotateX(Math.PI / 2).translate(0, 0.005, 0), [metal[0] * 0.7, metal[1] * 0.7, metal[2] * 0.7]));
    const port = (rx: number, ry: number, r: number) => {
      const m = new Matrix4().makeRotationY(ry).multiply(new Matrix4().makeRotationX(rx));
      const ring = tint(new TorusGeometry(r, 0.016, 8, 24).translate(0, 0, -0.158), [metal[0] * 0.75, metal[1] * 0.75, metal[2] * 0.75]);
      const glass = tint(new SphereGeometry(r * 1.02, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.35, 1).rotateX(-Math.PI / 2).translate(0, 0, -0.152), hex("#ffb765"), 0.42);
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
  } else if (d.head === "veil") {
    // No face: a tall swept cowl over a polished dark oval, with one thin line of light.
    const cowl: Sdf = (x, y, z) => {
      let s = smin(ellipsoid([0, cy + 0.01, 0.01], [0.128, 0.172, 0.142])(x, y, z), chain([[0, cy + 0.08, 0.03], [0, cy + 0.26, 0.07], [0, cy + 0.44, 0.19], [0, cy + 0.50, 0.33]], [0.115, 0.075, 0.034, 0.006], 0.06)(x, y, z), 0.07);
      s = smin(s, limb([0, -0.02, 0.01], [0, 0.05, 0.005], 0.15, 0.1)(x, y, z), 0.06);
      return smax(s, -ellipsoid([0, cy - 0.01, -0.15], [0.088, 0.135, 0.095])(x, y, z), 0.012);
    };
    L.push(toGeometry(surfaceNets(cowl, [-0.2, -0.2, -0.2], [0.2, 0.72, 0.42], 0.018), (x, y, z, _n, o) => {
      const rim = Math.abs(Math.hypot(x / 0.088, (y - cy + 0.01) / 0.135) - 1.08) < 0.13 && z < -0.05, c = rim ? edge : cloth, k = 0.9 + 0.5 * sat((y - 0.2) / 0.5);
      o.r = c[0] * k; o.g = c[1] * k; o.b = c[2] * k; o.glow = rim ? 0.3 : 0;
    }));
    L.push(tint(new SphereGeometry(1, 22, 18).scale(0.09, 0.132, 0.05).translate(0, cy - 0.008, -0.088), [0.02, 0.022, 0.03]));
    const line: V3[] = [], lr: number[] = [];
    for (let i = 0; i <= 12; i++) { const t = i / 12, y = lerp(-0.085, 0.09, t); line.push([Math.sin(t * Math.PI) * 0.03 - 0.012, cy + y, -0.088 - 0.05 * Math.sqrt(Math.max(0, 1 - (y / 0.132) ** 2)) - 0.002]); lr.push(0.0065 * Math.sin(Math.PI * (0.06 + t * 0.88))); }
    L.push(tint(tube(line, lr, 6, edge), edge, 1.2));
  } else if (d.head === "brim") {
    const pts = [[0.0, 0.215], [0.05, 0.21], [0.085, 0.175], [0.105, 0.11], [0.125, 0.092], [0.2, 0.062], [0.29, 0.03], [0.33, 0.026], [0.332, 0.018], [0.29, 0.018], [0.2, 0.046], [0.12, 0.074], [0.1, 0.07], [0.0, 0.075]].map((p) => new Vector2(p[0], p[1])).reverse();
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


// -- what they carry, in chest-local space: origin at the waist, neck at y = 0.4, -Z is the front --------------------

export const buildGear = (d: RiderDef): BufferGeometry | null => {
  const metal = hex(d.metal), cloth = hex(d.cloth), edge = hex(d.clothEdge), dark = hex(d.boots), k = d.build.bulk, L: BufferGeometry[] = [];
  const dim = (c: number[], f: number): [number, number, number] => [c[0] * f, c[1] * f, c[2] * f];
  if (d.id === "oru") {
    // An air tank that has been empty for years, and the hose that no longer goes anywhere.
    const pts = [[0.001, -0.19], [0.06, -0.185], [0.085, -0.15], [0.085, 0.14], [0.06, 0.185], [0.03, 0.195], [0.03, 0.235], [0.001, 0.24]].map((p) => new Vector2(p[0], p[1]));
    for (const s of [-1, 1]) L.push(tint(new LatheGeometry(pts, 18).translate(s * 0.085, 0.19, 0.235), (_x, y, _z, _n, o) => { const band = Math.abs(y - 0.29) < 0.014 || Math.abs(y - 0.1) < 0.014, c = band ? dim(dark, 0.8) : metal; o.r = c[0]; o.g = c[1]; o.b = c[2]; }));
    L.push(tube([[0.085, 0.42, 0.235], [0.05, 0.47, 0.2], [-0.02, 0.48, 0.18], [-0.085, 0.42, 0.235]], [0.016, 0.018, 0.018, 0.016], 8, dim(dark, 0.7)));
    L.push(tube([[-0.14, 0.33, -0.12], [-0.17, 0.4, 0.02], [-0.15, 0.36, 0.2]], [0.018, 0.018, 0.018], 6, dark, 0.5), tube([[0.14, 0.33, -0.12], [0.17, 0.4, 0.02], [0.15, 0.36, 0.2]], [0.018, 0.018, 0.018], 6, dark, 0.5));
  } else if (d.id === "ibbe") {
    // Post bag, strap, and a rolled chart.
    L.push(tint(toGeometry(surfaceNets((x, y, z) => { const c = ellipsoid([0.02, 0.06, 0.2], [0.17, 0.12, 0.075])(x, y, z); return smax(c, Math.abs(x - 0.02) - 0.15, 0.03); }, [-0.2, -0.1, 0.08], [0.24, 0.22, 0.32], 0.02), dark), (x, y, _z, _n, o) => { const c = y > 0.09 && Math.abs(x - 0.02) < 0.14 ? cloth : dark, e = Math.abs(y - 0.09) < 0.012 ? edge : c; o.r = e[0]; o.g = e[1]; o.b = e[2]; }));
    L.push(tint(new CylinderGeometry(0.034, 0.034, 0.46, 12).rotateZ(1.15).translate(0.02, 0.24, 0.19), hex("#e8dcc0")), tint(new CylinderGeometry(0.038, 0.038, 0.05, 12).rotateZ(1.15).translate(0.17, 0.307, 0.19), edge));
    L.push(tube([[-0.13, 0.36, 0.06], [-0.05, 0.27, -0.12], [0.08, 0.13, -0.135], [0.15, 0.03, -0.02]], [0.02, 0.02, 0.02, 0.02], 6, edge, 0.4));
  } else if (d.id === "tamsin") {
    // A folded kite across the back, spars out past both shoulders.
    for (const s of [-1, 1]) L.push(tube([[s * -0.2, -0.05, 0.17], [s * 0.05, 0.27, 0.2], [s * 0.34, 0.6, 0.17]], [0.011, 0.014, 0.008], 6, metal));
    L.push(tube([[-0.16, 0.0, 0.18], [0.03, 0.25, 0.215], [0.29, 0.54, 0.18]], [0.02, 0.055, 0.012], 8, edge, 0.55));
    L.push(tint(new TorusGeometry(0.105, 0.035, 8, 22).rotateX(Math.PI / 2).translate(0, 0.37, 0), cloth));
  } else if (d.id === "nacre") {
    // Floats in a net: green glass, still full of someone else's breath.
    for (const [x, y, z, r] of [[-0.09, 0.1, 0.2, 0.085], [0.08, 0.14, 0.19, 0.07], [0.0, 0.25, 0.18, 0.06]]) {
      L.push(tint(new SphereGeometry(r, 16, 12).translate(x, y, z), hex("#5fd0b0"), 0.28));
      for (const a of [0, 1.05, 2.1]) L.push(tint(new TorusGeometry(r * 1.03, 0.006, 5, 20).rotateY(a).translate(x, y, z), edge));
      L.push(tint(new TorusGeometry(r * 1.03, 0.006, 5, 20).rotateX(Math.PI / 2).translate(x, y, z), edge));
    }
  } else if (d.id === "bram") {
    // The lamp he took with him, on his hip, and a collar turned up for thirty winters.
    L.push(tint(new TorusGeometry(0.15, 0.052, 10, 26, Math.PI * 1.5).rotateX(Math.PI / 2).rotateY(-Math.PI * 0.75 + Math.PI).translate(0, 0.35, 0.0), edge));
    const at = (g: BufferGeometry) => g.translate(0.2 * k, -0.17, 0.1);
    L.push(at(tint(new CylinderGeometry(0.052, 0.058, 0.02, 14), metal)), at(tint(new CylinderGeometry(0.012, 0.055, 0.045, 14).translate(0, 0.135, 0), metal)), at(tint(new TorusGeometry(0.03, 0.006, 6, 14).translate(0, 0.18, 0), metal)));
    L.push(at(tint(new SphereGeometry(0.04, 14, 12).scale(1, 1.35, 1).translate(0, 0.062, 0), hex("#ffc66a"), 1.3)));
    for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2; L.push(at(tint(new CylinderGeometry(0.005, 0.005, 0.12, 5).translate(Math.cos(a) * 0.05, 0.06, Math.sin(a) * 0.05), metal))); }
  } else {
    // Three splinters of sea glass that keep them company.
    for (const [x, y, z, r] of [[-0.24, 0.46, 0.16, 0.034], [0.27, 0.36, 0.17, 0.026], [0.03, 0.62, 0.3, 0.022]]) L.push(tint(new SphereGeometry(r, 6, 4).scale(0.6, 1.7, 0.45).rotateZ(x * 1.6).translate(x, y, z), edge, 1.1));
  }
  return L.length ? merge(L) : null;
};
