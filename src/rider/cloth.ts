/** Verlet cloth, simulated relative to the rider so it stays stable at any speed. */
import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh, type ShaderMaterial, type Vector3 } from "three";

export interface ClothShape { cols: number; rows: number; /** rest position of node (c, r) in anchor-local units */ rest: (u: number, v: number) => [number, number, number]; loop?: boolean }

/** Each simulated square is drawn as SUB x SUB. */
const SUB = 3;
const WEIGHTS = Array.from({ length: SUB + 1 }, (_, i) => {
  const t = i / SUB, t2 = t * t, t3 = t2 * t;
  return [(-t3 + 2 * t2 - t) / 2, (3 * t3 - 5 * t2 + 2) / 2, (-3 * t3 + 4 * t2 + t) / 2, (t3 - t2) / 2];
});

export class Cloth {
  readonly mesh: Mesh;
  readonly cols: number;
  readonly rows: number;
  private p: Float32Array;
  private o: Float32Array;
  /** Refined grid: half-way pass, positions, normals. */
  private m: Float32Array;
  private f: Float32Array;
  private n: Float32Array;
  private fc: number;
  private fr: number;
  private links: { a: number; b: number; l: number; k: number }[] = [];
  private geo = new BufferGeometry();
  private acc = 0;
  readonly rest: Float32Array;
  stiffness = 5;
  drag = 5.5;
  weight = 9;
  flutter = 1;
  private fresh = true;

  constructor(s: ClothShape, material: ShaderMaterial, paint: (u: number, v: number) => [number, number, number, number]) {
    const { cols, rows } = s, N = cols * rows;
    this.cols = cols; this.rows = rows;
    this.p = new Float32Array(N * 3); this.o = new Float32Array(N * 3); this.rest = new Float32Array(N * 3);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) this.rest.set(s.rest(cols > 1 ? c / (cols - 1) : 0.5, r / (rows - 1)), (r * cols + c) * 3);
    const fc = (this.fc = (cols - 1) * SUB + 1), fr = (this.fr = (rows - 1) * SUB + 1), F = fc * fr;
    this.m = new Float32Array(rows * fc * 3); this.f = new Float32Array(F * 3); this.n = new Float32Array(F * 3);
    const col = new Float32Array(F * 4), idx: number[] = [];
    for (let r = 0; r < fr; r++) for (let c = 0; c < fc; c++) {
      const i = r * fc + c;
      col.set(paint(c / (fc - 1), r / (fr - 1)), i * 4);
      if (r < fr - 1 && c < fc - 1) idx.push(i, i + fc, i + 1, i + 1, i + fc, i + fc + 1);
    }
    const link = (a: number, b: number, k: number) => {
      const R = this.rest;
      this.links.push({ a, b, k, l: Math.hypot(R[a * 3] - R[b * 3], R[a * 3 + 1] - R[b * 3 + 1], R[a * 3 + 2] - R[b * 3 + 2]) });
    };
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (c < cols - 1) link(i, i + 1, 1);
      if (r < rows - 1) link(i, i + cols, 1);
      if (r < rows - 1 && c < cols - 1) { link(i, i + cols + 1, 0.5); link(i + 1, i + cols, 0.5); }
      if (r < rows - 2) link(i, i + cols * 2, 0.25);
    }
    this.geo.setAttribute("position", new BufferAttribute(this.f, 3).setUsage(DynamicDrawUsage));
    this.geo.setAttribute("normal", new BufferAttribute(this.n, 3).setUsage(DynamicDrawUsage));
    this.geo.setAttribute("aCol", new BufferAttribute(col, 4));
    this.geo.setIndex(idx);
    this.mesh = new Mesh(this.geo, material);
    this.mesh.frustumCulled = false;
  }

  reset() { this.fresh = true; }

  /**
   * place(i, out) gives the pinned position for the top row, in rider-relative world axes.
   * wind is the apparent wind, accel the rider's own acceleration, capsule keeps cloth off the body.
   */
  step(dt: number, time: number, place: (i: number, all: boolean, out: Vector3) => void, wind: Vector3, accel: Vector3, cap: { a: Vector3; b: Vector3; r: number } | null, floor: { y: number; nx: number; ny: number; nz: number } | null, tmp: Vector3, limbs: { a: Vector3; b: Vector3; r: number }[] | null = null) {
    const { p, o, cols, rows } = this, N = cols * rows;
    if (this.fresh) {
      for (let i = 0; i < N; i++) { place(i, true, tmp); p[i * 3] = o[i * 3] = tmp.x; p[i * 3 + 1] = o[i * 3 + 1] = tmp.y; p[i * 3 + 2] = o[i * 3 + 2] = tmp.z; }
      this.fresh = false;
    }
    this.acc = Math.min(this.acc + dt, 1 / 20);
    const h = 1 / 90;
    const steps = Math.floor(this.acc / h);
    this.acc -= steps * h;
    const pins: number[] = [];
    for (let c = 0; c < cols; c++) { place(c, false, tmp); pins.push(tmp.x, tmp.y, tmp.z); }
    // Wind saturates: past a gallop, cloth streams rather than turning rigid.
    const ws = wind.length(), wk = ws > 0.01 ? (11 * (1 - Math.exp(-ws / 13))) / ws : 0;
    const wx = wind.x * wk, wy = wind.y * wk, wz = wind.z * wk;
    for (let st = 0; st < steps; st++) {
      const T = time + st * h;
      for (let i = cols; i < N; i++) {
        const j = i * 3, r = Math.floor(i / cols), v = r / (rows - 1), c = i % cols;
        const vx = (p[j] - o[j]) / h, vy = (p[j + 1] - o[j + 1]) / h, vz = (p[j + 2] - o[j + 2]) / h;
        const ph = T * (7 + ws * 0.28) - v * 7.5 + c * 0.5;
        const fl = Math.sin(ph) * (0.6 + 0.4 * Math.sin(T * 2.3 + c)) * this.flutter * v * Math.min(1, ws / 14) * 30;
        // Flutter pushes across the wind.
        const ax = (wx - vx) * this.drag - accel.x + (-wz / 11) * fl;
        const ay = (wy - vy) * this.drag - this.weight - accel.y + fl * 0.42;
        const az = (wz - vz) * this.drag - accel.z + (wx / 11) * fl;
        const nx = p[j] + (p[j] - o[j]) * 0.985 + ax * h * h, ny = p[j + 1] + (p[j + 1] - o[j + 1]) * 0.985 + ay * h * h, nz = p[j + 2] + (p[j + 2] - o[j + 2]) * 0.985 + az * h * h;
        o[j] = p[j]; o[j + 1] = p[j + 1]; o[j + 2] = p[j + 2];
        p[j] = nx; p[j + 1] = ny; p[j + 2] = nz;
      }
      for (let c = 0; c < cols; c++) { p[c * 3] = pins[c * 3]; p[c * 3 + 1] = pins[c * 3 + 1]; p[c * 3 + 2] = pins[c * 3 + 2]; }
      for (let it = 0; it < this.stiffness; it++) {
        for (const L of this.links) {
          const a = L.a * 3, b = L.b * 3;
          const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2], d = Math.hypot(dx, dy, dz) || 1e-6;
          const wa = L.a < cols ? 0 : 1, wb = L.b < cols ? 0 : 1, w = wa + wb;
          if (!w) continue;
          const f = ((d - L.l) / d) * L.k / w;
          if (wa) { p[a] += dx * f; p[a + 1] += dy * f; p[a + 2] += dz * f; }
          if (wb) { p[b] -= dx * f; p[b + 1] -= dy * f; p[b + 2] -= dz * f; }
        }
      }
      if (cap) {
        const { a, b, r } = cap, dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, l2 = dx * dx + dy * dy + dz * dz || 1e-6;
        for (let i = cols; i < N; i++) {
          const j = i * 3, px = p[j] - a.x, py = p[j + 1] - a.y, pz = p[j + 2] - a.z;
          const t = Math.min(1, Math.max(0, (px * dx + py * dy + pz * dz) / l2));
          const qx = px - dx * t, qy = py - dy * t, qz = pz - dz * t, d = Math.hypot(qx, qy, qz);
          if (d < r && d > 1e-5) { const k = (r - d) / d; p[j] += qx * k; p[j + 1] += qy * k; p[j + 2] += qz * k; }
        }
      }
      // Arms and thighs stay under the cloth: anything lying across one is lifted outward, away from the spine.
      if (limbs && cap) for (const { a, b, r } of limbs) {
        const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, l2 = dx * dx + dy * dy + dz * dz || 1e-6, ax = cap.b.x - cap.a.x, ay = cap.b.y - cap.a.y, az = cap.b.z - cap.a.z, al = ax * ax + ay * ay + az * az || 1e-6;
        for (let i = cols; i < N; i++) {
          const j = i * 3, t = Math.min(1, Math.max(0, ((p[j] - a.x) * dx + (p[j + 1] - a.y) * dy + (p[j + 2] - a.z) * dz) / l2));
          const lx = a.x + dx * t, ly = a.y + dy * t, lz = a.z + dz * t, qx = p[j] - lx, qy = p[j + 1] - ly, qz = p[j + 2] - lz;
          const s = ((lx - cap.a.x) * ax + (ly - cap.a.y) * ay + (lz - cap.a.z) * az) / al;
          let ux = lx - cap.a.x - ax * s, uy = ly - cap.a.y - ay * s, uz = lz - cap.a.z - az * s; const ul = Math.hypot(ux, uy, uz);
          if (ul < 0.05) continue;
          ux /= ul; uy /= ul; uz /= ul;
          const along = qx * ux + qy * uy + qz * uz, side = Math.sqrt(Math.max(0, qx * qx + qy * qy + qz * qz - along * along));
          if (side >= r || along < -0.32) continue;
          const want = Math.sqrt(r * r - side * side);
          if (along < want) { const k = Math.min(0.12, want - along); p[j] += ux * k; p[j + 1] += uy * k; p[j + 2] += uz * k; }
        }
      }
      if (floor) for (let i = cols; i < N; i++) {
        const j = i * 3, d = p[j] * floor.nx + (p[j + 1] - floor.y) * floor.ny + p[j + 2] * floor.nz;
        if (d < 0.03) { p[j] += floor.nx * (0.03 - d); p[j + 1] += floor.ny * (0.03 - d); p[j + 2] += floor.nz * (0.03 - d); }
      }
    }
    this.refine();
  }

  /** Draws the coarse net as smooth cloth: Catmull-Rom across, then down, then normals from the fine grid. */
  private refine() {
    const { p, m, f, n, cols, rows, fc, fr } = this;
    for (let r = 0; r < rows; r++) for (let c = 0; c < fc; c++) this.curve(p, m, r * cols * 3, 3, cols, c, (r * fc + c) * 3);
    for (let c = 0; c < fc; c++) for (let r = 0; r < fr; r++) this.curve(m, f, c * 3, fc * 3, rows, r, (r * fc + c) * 3);
    for (let r = 0; r < fr; r++) for (let c = 0; c < fc; c++) {
      const i = (r * fc + c) * 3;
      const l = (r * fc + Math.max(0, c - 1)) * 3, q = (r * fc + Math.min(fc - 1, c + 1)) * 3, u = (Math.max(0, r - 1) * fc + c) * 3, d = (Math.min(fr - 1, r + 1) * fc + c) * 3;
      const ax = f[q] - f[l], ay = f[q + 1] - f[l + 1], az = f[q + 2] - f[l + 2], bx = f[d] - f[u], by = f[d + 1] - f[u + 1], bz = f[d + 2] - f[u + 2];
      const x = by * az - bz * ay, y = bz * ax - bx * az, z = bx * ay - by * ax, k = 1 / (Math.hypot(x, y, z) || 1);
      n[i] = x * k; n[i + 1] = y * k; n[i + 2] = z * k;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.normal.needsUpdate = true;
  }

  /** Point `i` of the refined curve through `count` controls spaced `stride` apart. */
  private curve(src: Float32Array, dst: Float32Array, base: number, stride: number, count: number, i: number, out: number) {
    const k = Math.min(count - 2, Math.floor(i / SUB)), W = WEIGHTS[i - k * SUB];
    const a = base + Math.max(0, k - 1) * stride, b = base + k * stride, c = base + (k + 1) * stride, d = base + Math.min(count - 1, k + 2) * stride;
    for (let t = 0; t < 3; t++) dst[out + t] = src[a + t] * W[0] + src[b + t] * W[1] + src[c + t] * W[2] + src[d + t] * W[3];
  }

  dispose() { this.geo.dispose(); }
}
