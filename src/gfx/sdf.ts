/** Small sculpting kit: distance fields meshed with surface nets. Every organic shape in the game comes from here. */
import { BufferAttribute, BufferGeometry, Color } from "three";
import { sat } from "../core/math.ts";

export type V3 = readonly [number, number, number];
export type Sdf = (x: number, y: number, z: number) => number;
export type Paint = (x: number, y: number, z: number, ny: number, out: { r: number; g: number; b: number; glow: number }) => void;

export const smin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
export const smax = (a: number, b: number, k: number) => -smin(-a, -b, k);
export const sphere = (c: V3, r: number): Sdf => (x, y, z) => Math.hypot(x - c[0], y - c[1], z - c[2]) - r;
export const ellipsoid = (c: V3, r: V3): Sdf => (x, y, z) => {
  const px = (x - c[0]) / r[0], py = (y - c[1]) / r[1], pz = (z - c[2]) / r[2];
  const k0 = Math.hypot(px, py, pz), k1 = Math.hypot(px / r[0], py / r[1], pz / r[2]);
  return k1 < 1e-6 ? -Math.min(r[0], r[1], r[2]) : (k0 * (k0 - 1)) / k1;
};
/** Capsule with a radius at each end. */
export const limb = (a: V3, b: V3, ra: number, rb: number): Sdf => {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], l2 = dx * dx + dy * dy + dz * dz || 1e-9;
  return (x, y, z) => {
    const px = x - a[0], py = y - a[1], pz = z - a[2];
    const t = sat((px * dx + py * dy + pz * dz) / l2);
    return Math.hypot(px - dx * t, py - dy * t, pz - dz * t) - (ra + (rb - ra) * t);
  };
};
/** Chain of limbs through points with radii. */
export const chain = (pts: readonly V3[], r: readonly number[], k: number): Sdf => {
  const segs: Sdf[] = [];
  for (let i = 0; i < pts.length - 1; i++) segs.push(limb(pts[i], pts[i + 1], r[i], r[i + 1]));
  return (x, y, z) => {
    let d = segs[0](x, y, z);
    for (let i = 1; i < segs.length; i++) d = smin(d, segs[i](x, y, z), k);
    return d;
  };
};

export interface MeshData { pos: number[]; nor: number[]; idx: number[] }

export const surfaceNets = (f: Sdf, min: V3, max: V3, cell: number): MeshData => {
  const nx = Math.ceil((max[0] - min[0]) / cell) + 1, ny = Math.ceil((max[1] - min[1]) / cell) + 1, nz = Math.ceil((max[2] - min[2]) / cell) + 1;
  const v = new Float32Array(nx * ny * nz);
  for (let k = 0, i = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let h = 0; h < nx; h++, i++) v[i] = f(min[0] + h * cell, min[1] + j * cell, min[2] + k * cell);
  const at = new Int32Array(nx * ny * nz).fill(-1);
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  const sx = 1, sy = nx, sz = nx * ny;
  const C = [0, sx, sy, sx + sy, sz, sx + sz, sy + sz, sx + sy + sz];
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let h = 0; h < nx - 1; h++) {
    const i = h + j * sy + k * sz;
    let mask = 0;
    for (let c = 0; c < 8; c++) if (v[i + C[c]] < 0) mask |= 1 << c;
    if (mask === 0 || mask === 255) continue;
    let px = 0, py = 0, pz = 0, n = 0;
    for (const [a, b] of E) {
      const va = v[i + C[a]], vb = v[i + C[b]];
      if (va < 0 === vb < 0) continue;
      const t = va / (va - vb);
      px += (a & 1) + ((b & 1) - (a & 1)) * t;
      py += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
      pz += ((a >> 2) & 1) + (((b >> 2) & 1) - ((a >> 2) & 1)) * t;
      n++;
    }
    const x = min[0] + (h + px / n) * cell, y = min[1] + (j + py / n) * cell, z = min[2] + (k + pz / n) * cell;
    at[i] = pos.length / 3;
    pos.push(x, y, z);
    const e = cell * 0.5;
    const gx = f(x + e, y, z) - f(x - e, y, z), gy = f(x, y + e, z) - f(x, y - e, z), gz = f(x, y, z + e) - f(x, y, z - e);
    const l = Math.hypot(gx, gy, gz) || 1;
    nor.push(gx / l, gy / l, gz / l);
  }
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let h = 1; h < nx - 1; h++) {
    const i = h + j * sy + k * sz, s = v[i] < 0;
    const face = (a: number, b: number, o: number) => {
      if (s === v[i + o] < 0) return;
      const p = at[i], q = at[i - a], r = at[i - a - b], t = at[i - b];
      if (p < 0 || q < 0 || r < 0 || t < 0) return;
      if (s) idx.push(p, q, r, p, r, t);
      else idx.push(p, r, q, p, t, r);
    };
    face(sy, sz, sx);
    face(sz, sx, sy);
    face(sx, sy, sz);
  }
  return { pos, nor, idx };
};

const _c = new Color();
/** sRGB hex to linear triple. */
export const hex = (h: string): [number, number, number] => { _c.set(h); return [_c.r, _c.g, _c.b]; };

export const sculpt = (f: Sdf, min: V3, max: V3, cell: number, paint: Paint | [number, number, number]): BufferGeometry => {
  const m = surfaceNets(f, min, max, cell);
  return toGeometry(m, paint);
};

export const toGeometry = (m: MeshData, paint: Paint | [number, number, number]) => {
  const g = new BufferGeometry(), n = m.pos.length / 3, col = new Float32Array(n * 4), o = { r: 1, g: 1, b: 1, glow: 0 };
  for (let i = 0; i < n; i++) {
    if (typeof paint === "function") { o.glow = 0; paint(m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2], m.nor[i * 3 + 1], o); }
    else { o.r = paint[0]; o.g = paint[1]; o.b = paint[2]; o.glow = 0; }
    col.set([o.r, o.g, o.b, o.glow], i * 4);
  }
  g.setAttribute("position", new BufferAttribute(new Float32Array(m.pos), 3));
  g.setAttribute("normal", new BufferAttribute(new Float32Array(m.nor), 3));
  g.setAttribute("aCol", new BufferAttribute(col, 4));
  g.setIndex(n > 65535 ? new BufferAttribute(new Uint32Array(m.idx), 1) : new BufferAttribute(new Uint16Array(m.idx), 1));
  return g;
};

/** Gives any geometry the vertex colour layout the surface shader expects. */
export const tint = (g: BufferGeometry, paint: Paint | [number, number, number], glow = 0) => {
  const p = g.attributes.position, nn = g.attributes.normal, n = p.count, col = new Float32Array(n * 4), o = { r: 1, g: 1, b: 1, glow };
  for (let i = 0; i < n; i++) {
    if (typeof paint === "function") { o.glow = glow; paint(p.getX(i), p.getY(i), p.getZ(i), nn ? nn.getY(i) : 1, o); }
    else { o.r = paint[0]; o.g = paint[1]; o.b = paint[2]; }
    col.set([o.r, o.g, o.b, o.glow], i * 4);
  }
  g.setAttribute("aCol", new BufferAttribute(col, 4));
  g.deleteAttribute("uv");
  return g;
};

export const merge = (list: BufferGeometry[]): BufferGeometry => {
  let nv = 0, ni = 0;
  for (const g of list) { nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 4), idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let v = 0, i = 0;
  for (const g of list) {
    pos.set(g.attributes.position.array as Float32Array, v * 3);
    nor.set(g.attributes.normal.array as Float32Array, v * 3);
    col.set(g.attributes.aCol.array as Float32Array, v * 4);
    if (g.index) for (let k = 0; k < g.index.count; k++) idx[i++] = g.index.getX(k) + v;
    else for (let k = 0; k < g.attributes.position.count; k++) idx[i++] = k + v;
    v += g.attributes.position.count;
    g.dispose();
  }
  const out = new BufferGeometry();
  out.setAttribute("position", new BufferAttribute(pos, 3));
  out.setAttribute("normal", new BufferAttribute(nor, 3));
  out.setAttribute("aCol", new BufferAttribute(col, 4));
  out.setIndex(new BufferAttribute(idx, 1));
  return out;
};

/** Cheap value noise for eroding sculpts. */
export const noise3 = (x: number, y: number, z: number) => {
  const h = (a: number, b: number, c: number) => {
    let n = Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(c, 2147483647 & 0x4f1bbcdc);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const L = (a: number, b: number, t: number) => a + (b - a) * t;
  return L(
    L(L(h(ix, iy, iz), h(ix + 1, iy, iz), fx), L(h(ix, iy + 1, iz), h(ix + 1, iy + 1, iz), fx), fy),
    L(L(h(ix, iy, iz + 1), h(ix + 1, iy, iz + 1), fx), L(h(ix, iy + 1, iz + 1), h(ix + 1, iy + 1, iz + 1), fx), fy), fz) * 2 - 1;
};

/** Tube through points with a radius per point. `flat` squashes the section into a plank or blade. */
export const tube = (pts: readonly V3[], radii: readonly number[], sides: number, paint: Paint | [number, number, number], flat = 1): BufferGeometry => {
  const pos: number[] = [], nor: number[] = [], idx: number[] = [], n = pts.length;
  let ux = 0, uy = 0, uz = 1;
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2];
    const l = Math.hypot(tx, ty, tz) || 1; tx /= l; ty /= l; tz /= l;
    const d = ux * tx + uy * ty + uz * tz;
    ux -= tx * d; uy -= ty * d; uz -= tz * d;
    let m = Math.hypot(ux, uy, uz);
    if (m < 1e-4) { ux = 1 - tx * tx; uy = -tx * ty; uz = -tx * tz; m = Math.hypot(ux, uy, uz) || 1; }
    ux /= m; uy /= m; uz /= m;
    const vx = ty * uz - tz * uy, vy = tz * ux - tx * uz, vz = tx * uy - ty * ux;
    for (let j = 0; j < sides; j++) {
      const t = (j / sides) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t) * flat;
      pos.push(pts[i][0] + (ux * c + vx * s) * radii[i], pts[i][1] + (uy * c + vy * s) * radii[i], pts[i][2] + (uz * c + vz * s) * radii[i]);
      const nc = c * flat, ns = Math.sin(t), nl = Math.hypot(nc, ns) || 1;
      nor.push((ux * nc + vx * ns) / nl, (uy * nc + vy * ns) / nl, (uz * nc + vz * ns) / nl);
      if (i < n - 1) { const k = i * sides + j, k2 = i * sides + ((j + 1) % sides); idx.push(k, k2, k + sides, k2, k2 + sides, k + sides); }
    }
  }
  // Close the ends with a point.
  for (const e of [0, n - 1]) {
    const c = pos.length / 3; pos.push(...pts[e]);
    const o = pts[e === 0 ? 1 : n - 2]; const dx = pts[e][0] - o[0], dy = pts[e][1] - o[1], dz = pts[e][2] - o[2], l = Math.hypot(dx, dy, dz) || 1;
    nor.push(dx / l, dy / l, dz / l);
    for (let j = 0; j < sides; j++) { const k = e * sides + j, k2 = e * sides + ((j + 1) % sides); if (e === 0) idx.push(c, k2, k); else idx.push(c, k, k2); }
  }
  return toGeometry({ pos, nor, idx }, paint);
};
