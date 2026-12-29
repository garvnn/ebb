/**
 * The line you leave behind. A ribbon with a real cross-section: pushed-up banks either side of a cut groove, lit with
 * the same sand as the dunes. Each board cuts its own shape. Flow makes the bottom of it glow.
 */
import { BufferAttribute, BufferGeometry, Color, CustomBlending, DynamicDrawUsage, Mesh, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, Vector3, Vector4 } from "three";
import { SAND_GLSL } from "../gfx/sand.ts";
import { COMMON_GLSL, SHADOW_GLSL, U } from "../gfx/shared.ts";
import type { Trail } from "./boards.ts";

const N = 560;
/** Points across: outer edge, bank, lip, groove, middle, and back out again. */
const ACROSS = [-1, -0.74, -0.52, -0.3, 0, 0.3, 0.52, 0.74, 1];
const BANK = [0, 0.55, 1, 0.12, 0, 0.12, 1, 0.55, 0];
const ROW = ACROSS.length;
const STEP = 0.7;

export interface HeightSource { sample(x: number, z: number, o: { y: number; dx: number; dz: number; h: number; a: number; b: number; wet?: number }): { y: number; dx: number; dz: number; b: number; wet?: number } }

const indices = () => {
  // Two laps round the ring, so any run of rows is one unbroken stretch of the buffer.
  const out = new Uint16Array((2 * N - 1) * (ROW - 1) * 6);
  let n = 0;
  for (let r = 0; r < 2 * N - 1; r++) for (let k = 0; k < ROW - 1; k++) {
    const a = (r % N) * ROW + k, b = ((r + 1) % N) * ROW + k;
    out[n++] = a; out[n++] = a + 1; out[n++] = b; out[n++] = b; out[n++] = a + 1; out[n++] = b + 1;
  }
  return out;
};
let shared: Uint16Array | null = null;

/** Width, bite and glow of the cut for a rider's state: wide and deep in a carve, on the brakes, or just landed. */
export const cutOf = (s: { slip: number; brake: number; flow: number; crouch: number; time: number; mode: string }, landed = 0): [number, number, number] =>
  [0.24 + s.slip * 0.26 + s.brake * 0.3 + landed * 0.34, 0.75 + s.slip * 0.8 + s.brake * 0.7 + s.crouch * 0.25 + landed * 1.3, s.flow ** 2];

export class Wake {
  readonly mesh: Mesh;
  /** World positions, so floating origin moves do not matter. */
  readonly px = new Float64Array(N);
  readonly pz = new Float64Array(N);
  readonly live = new Float32Array(N);
  readonly glow = new Float32Array(N);
  head = 0;
  count = 0;
  private geo = new BufferGeometry();
  private pos = new Float32Array(N * ROW * 3); // relative to the anchor
  private dat = new Float32Array(N * ROW * 4); // across, along (metres), strength, glow
  private dir = new Float32Array(N * ROW * 4); // ground slope x and z, heading, bank height
  private anchor = new Vector3(NaN, 0, 0);
  private from = Infinity; private to = -1;
  private dist = 0;
  private lx = NaN;
  private lz = NaN;
  private on = false;
  private trail: Trail;
  private g = { y: 0, dx: 0, dz: 0, h: 0, a: 0, b: 0, wet: 0 };
  private mat: ShaderMaterial;

  constructor(trail: Trail, color: string) {
    this.trail = trail;
    shared ??= indices();
    this.geo.setAttribute("position", new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage));
    this.geo.setAttribute("aD", new BufferAttribute(this.dat, 4).setUsage(DynamicDrawUsage));
    this.geo.setAttribute("aN", new BufferAttribute(this.dir, 4).setUsage(DynamicDrawUsage));
    this.geo.setIndex(new BufferAttribute(shared, 1));
    this.mat = new ShaderMaterial({
      transparent: true, depthWrite: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
      uniforms: { ...U, uCol: { value: new Color(color) }, uHead: { value: 0 }, uTrail: { value: new Vector4() } },
      vertexShader: /* glsl */ `attribute vec4 aD, aN; uniform float uHead; varying vec4 vD, vN4; varying vec3 vPos;
        void main() { vD = aD; vN4 = vec4(aN.xy, cos(aN.z), sin(aN.z)); vec4 w = modelMatrix * vec4(position, 1.0);
        w.y += aN.w * smoothstep(0.7, 2.6, uHead - aD.y); // banks rise behind the board, not through it
         vPos = w.xyz; vec4 v = viewMatrix * w;
        // Pull toward the eye without moving on screen: sits on coarse terrain without z-fighting.
        v.xyz *= 1.0 - min(0.012, 0.03 / max(1.0, -v.z)) - 0.002; gl_Position = projectionMatrix * v; }`,
      fragmentShader: /* glsl */ `
${COMMON_GLSL}
${SHADOW_GLSL}
${SAND_GLSL}
uniform vec3 uCol; uniform vec4 uTrail; uniform float uHead; varying vec4 vD, vN4; varying vec3 vPos;
// Height of the cut across its width: 1 on the banks, down to -1 in the groove.
float cut(float x) {
  float a = abs(x), g = 0.0;
  if (uTrail.x < 1.5) g = 1.0 - smoothstep(0.26, 0.50, a);
  else if (uTrail.x < 2.5) g = (1.0 - smoothstep(0.10, 0.20, abs(a - 0.33)));
  else g = max(1.0 - smoothstep(0.09, 0.17, a), 1.0 - smoothstep(0.07, 0.15, abs(a - 0.36)));
  float bank = smoothstep(0.36, 0.56, a) * (1.0 - smoothstep(0.56, 1.0, a));
  return bank * 1.0 - g;
}
void main() {
  float x = vD.x, age = (uHead - vD.y) / ${(N * STEP).toFixed(0)}.0, d = length(vPos - uEye);
  float fade = (1.0 - smoothstep(0.45, 1.0, age)) * clamp(vD.z, 0.0, 1.0) * smoothstep(0.15, 0.9, uHead - vD.y);
  if (fade < 0.004) discard;
  vec2 wp = vPos.xz + uWorldOff;
  float n = texture2D(uNoise, wp * 0.125).g - 0.5, crumb = texture2D(uNoise, wp * 0.75).g - 0.5;
  float w = x + n * 0.13 * (0.4 + abs(x)) + crumb * 0.09 * smoothstep(0.35, 0.8, abs(x));
  float e = 0.05, h = cut(w), slope = (cut(w + e) - cut(w - e)) / (2.0 * e);
  // Ribs from a treaded board, and the scalloped wall of a carve.
  float ribs = uTrail.z * sin(vD.y * 26.0) * (1.0 - smoothstep(0.30, 0.42, abs(w))) * (1.0 - smoothstep(6.0, 26.0, d));
  float soft = exp(-age * 2.2);
  vec3 G = normalize(vec3(-vN4.x, 1.0, -vN4.y)), A = vec3(vN4.z, 0.0, vN4.w), T = vec3(-vN4.w, 0.0, vN4.z);
  vec3 N = normalize(G - A * slope * 0.30 * uTrail.y * soft + T * ribs * 0.30 + (A * crumb + T * n) * 0.35 * smoothstep(0.2, 0.7, abs(x)));
  vec3 V = (uEye - vPos) / d;
  vec2 bake = bakeAt(vPos);
  float lit;
  vec3 c = sandLight(vPos, N, G, V, bake, propShadow(vPos), cloudShade(wp), lit);
  // Damp, packed sand at the bottom of the cut; loose, bright sand on its banks.
  c *= 1.0 + 0.13 * max(h, 0.0) - 0.26 * uTrail.y * max(-h, 0.0) * soft;
  float a = smoothstep(1.0, 0.62, abs(x) + n * 0.3) * fade * clamp(0.35 + abs(h), 0.0, 1.0);
  c *= a;
  vec4 f = fogAt(vPos);
  c = mix(c, f.rgb * a, f.a);
  // Light in the groove, running in pulses toward the rider.
  float pulse = 0.72 + 0.28 * sin(vD.y * 0.35 - uTime * 6.0);
  float core = uTrail.x < 1.5 ? exp(-x * x * 16.0) + 0.30 * exp(-x * x * 3.0) : uTrail.x < 2.5 ? exp(-pow((abs(x) - 0.33) * 7.0, 2.0)) + 0.2 * exp(-x * x * 3.0) : exp(-x * x * 90.0) + exp(-pow((abs(x) - 0.36) * 10.0, 2.0)) + 0.15 * exp(-x * x * 3.0);
  float gl = vD.w * core * pulse * uTrail.w * (1.0 - smoothstep(0.02, 0.62, age));
  c += uCol * gl * (0.13 + 1.33 * uSkyMix.x) * (1.0 - f.a * 0.6);
  gl_FragColor = vec4(c, a);
}`,
    });
    this.mesh = new Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.set(trail, color);
  }

  set(trail: Trail, color: string) {
    this.trail = trail;
    (this.mat.uniforms.uCol.value as Color).set(color);
    (this.mat.uniforms.uTrail.value as Vector4).set(trail.lines, trail.depth, trail.rib, trail.light);
  }

  clear() { this.head = this.count = 0; this.lx = NaN; this.on = false; this.anchor.x = NaN; }

  /**
   * Adds to the line. `down` is whether the board touches, `cut` how hard it bites (0 skims, 1 cruises, more digs),
   * `throwOut` pushes one bank higher than the other: negative left, positive right.
   */
  add(x: number, z: number, ground: HeightSource, down: boolean, width: number, cut: number, glow: number, vx: number, vz: number, throwOut = 0) {
    if (!down) { if (this.on) { this.push(x, z, ground, width, 0, 0, vx, vz, 0); this.on = false; } this.lx = x; this.lz = z; return; }
    if (!this.on || Number.isNaN(this.lx)) { this.push(x, z, ground, width, 0, 0, vx, vz, 0); this.on = true; this.lx = x; this.lz = z; return; }
    const d = Math.hypot(x - this.lx, z - this.lz);
    if (d > 30) { this.push(x, z, ground, width, 0, 0, vx, vz, 0); this.lx = x; this.lz = z; return; }
    if (d < STEP) return;
    const n = Math.min(6, Math.floor(d / STEP));
    for (let i = 1; i <= n; i++) {
      this.dist += d / n;
      this.push(this.lx + ((x - this.lx) * i) / n, this.lz + ((z - this.lz) * i) / n, ground, width, cut, glow, vx, vz, throwOut);
    }
    this.lx = x; this.lz = z;
  }

  private push(x: number, z: number, ground: HeightSource, width: number, cut: number, glow: number, vx: number, vz: number, throwOut: number) {
    const i = this.head % N, h = Math.hypot(vx, vz) || 1, nx = -vz / h, nz = vx / h, g = this.g;
    if (Number.isNaN(this.anchor.x) || Math.abs(x - this.anchor.x) > 1800 || Math.abs(z - this.anchor.z) > 1800) this.rebase(x, ground.sample(x, z, g).y, z);
    this.px[i] = x; this.pz[i] = z; this.live[i] = cut; this.glow[i] = glow;
    const w = width * this.trail.width * 1.9;
    const mid = ground.sample(x, z, g), wet = mid.wet ?? 0, crust = Math.min(1, Math.max(0, (-mid.b - 0.14) * 3.5));
    // Salt barely takes a mark and wet sand holds a clean low one.
    const strength = cut * (1 - 0.55 * crust), lift = 0.085 * Math.min(2.4, cut) * this.trail.depth * (1 - 0.8 * crust) * (1 - 0.5 * wet);
    for (let k = 0; k < ROW; k++) {
      const s = ACROSS[k], j = i * ROW + k, wx = x + nx * s * w, wz = z + nz * s * w;
      const q = ground.sample(wx, wz, g), up = BANK[k] * lift * Math.max(0.25, 1 + throwOut * Math.sign(s) * 1.5);
      this.pos[j * 3] = wx - this.anchor.x; this.pos[j * 3 + 1] = q.y + 0.02 - this.anchor.y; this.pos[j * 3 + 2] = wz - this.anchor.z;
      this.dat[j * 4] = s; this.dat[j * 4 + 1] = this.dist; this.dat[j * 4 + 2] = strength; this.dat[j * 4 + 3] = glow;
      this.dir[j * 4] = q.dx; this.dir[j * 4 + 1] = q.dz; this.dir[j * 4 + 2] = Math.atan2(nz, nx); this.dir[j * 4 + 3] = up;
    }
    this.from = Math.min(this.from, i); this.to = Math.max(this.to, i);
    this.head++;
    this.count = Math.min(N, this.count + 1);
  }

  private rebase(x: number, y: number, z: number) {
    const a = this.anchor;
    if (!Number.isNaN(a.x)) {
      for (let j = 0; j < N * ROW; j++) { this.pos[j * 3] += a.x - x; this.pos[j * 3 + 1] += a.y - y; this.pos[j * 3 + 2] += a.z - z; }
      this.from = 0; this.to = N - 1;
    }
    a.set(x, y, z);
  }

  flush(ox: number, oy: number, oz: number) {
    const n = this.count, a = this.anchor;
    this.mesh.visible = n > 1;
    if (n < 2) return;
    this.mesh.position.set(a.x - ox, a.y - oy, a.z - oz);
    const first = (this.head - n) % N;
    this.geo.setDrawRange(first * (ROW - 1) * 6, (n - 1) * (ROW - 1) * 6);
    if (this.to >= 0) {
      for (const [k, w] of [["position", 3], ["aD", 4], ["aN", 4]] as const) {
        const at = this.geo.attributes[k] as BufferAttribute;
        at.clearUpdateRanges();
        at.addUpdateRange(this.from * ROW * w, (this.to - this.from + 1) * ROW * w);
        at.needsUpdate = true;
      }
      this.from = Infinity; this.to = -1;
    }
    this.mat.uniforms.uHead.value = this.dist;
  }

  /** Distance and strength of the nearest point on this line, for drafting. Skips the newest few metres. */
  nearest(x: number, z: number, from: number, to: number) {
    let best = 1e9, bi = -1;
    for (let k = from; k < Math.min(this.count, to); k += 2) {
      const i = (this.head - 1 - k + N * 2) % N;
      if (this.live[i] <= 0) continue;
      const d = (this.px[i] - x) ** 2 + (this.pz[i] - z) ** 2;
      if (d < best) { best = d; bi = k; }
    }
    return { d: Math.sqrt(best), back: bi };
  }

  dispose() { this.mesh.removeFromParent(); this.geo.dispose(); this.mat.dispose(); }
}
