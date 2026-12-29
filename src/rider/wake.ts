/** The line you leave behind. Sand holds the groove; flow makes it glow. */
import { BufferAttribute, BufferGeometry, CustomBlending, DynamicDrawUsage, Mesh, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, Color } from "three";
import { COMMON_GLSL, SHADOW_GLSL, U } from "../gfx/shared.ts";

const N = 520;
const ROW = 2;

export interface HeightSource { sample(x: number, z: number, o: { y: number; dx: number; dz: number; h: number; a: number; b: number; wet?: number }): { y: number; wet?: number } }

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
  private pos = new Float32Array(N * ROW * 3);
  private dat = new Float32Array(N * ROW * 4); // across, along (metres), strength, glow
  private wy = new Float64Array(N * ROW);
  private wx = new Float64Array(N * ROW);
  private wz = new Float64Array(N * ROW);
  private dist = 0;
  private lx = NaN;
  private lz = NaN;
  private on = false;
  private g = { y: 0, dx: 0, dz: 0, h: 0, a: 0, b: 0 };
  private mat: ShaderMaterial;

  constructor(color: string) {
    this.geo.setAttribute("position", new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage));
    this.geo.setAttribute("aD", new BufferAttribute(this.dat, 4).setUsage(DynamicDrawUsage));
    this.geo.setIndex(new BufferAttribute(new Uint16Array(N * 6), 1).setUsage(DynamicDrawUsage));
    this.mat = new ShaderMaterial({
      transparent: true, depthWrite: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
      uniforms: { ...U, uCol: { value: new Color(color) }, uHead: { value: 0 } },
      vertexShader: /* glsl */ `attribute vec4 aD; varying vec4 vD; varying vec3 vPos;
        void main() { vD = aD; vec4 w = modelMatrix * vec4(position, 1.0); vPos = w.xyz; vec4 v = viewMatrix * w;
        // Pull toward the eye without moving on screen: sits on coarse terrain without z-fighting.
        v.xyz *= 1.0 - min(0.012, 0.03 / max(1.0, -v.z)) - 0.002; gl_Position = projectionMatrix * v; }`,
      fragmentShader: /* glsl */ `
${COMMON_GLSL}
${SHADOW_GLSL}
uniform vec3 uCol, uSandLit, uSandShade; uniform float uHead; varying vec4 vD; varying vec3 vPos;
void main() {
  float x = vD.x, age = (uHead - vD.y) / 400.0;
  float fade = (1.0 - smoothstep(0.35, 1.0, age)) * vD.z;
  if (fade < 0.004) discard;
  float n = texture2D(uNoise, vec2(vD.y * 0.05, x * 0.11 + 0.3)).g;
  float w = abs(x) + (n - 0.5) * 0.35;
  float groove = 1.0 - smoothstep(0.28, 0.62, w);
  float berm = smoothstep(0.42, 0.66, w) * (1.0 - smoothstep(0.7, 1.0, w));
  float vis = bakeAt(vPos).x;
  float d = length(vPos - uEye);
  float a = groove * 0.55 * fade;
  vec3 c = mix(uSandShade * 0.82, uSandLit * 0.80, 0.30 * vis) * a;
  float a2 = berm * 0.26 * fade;
  c += mix(uSandShade * 1.2, uSandLit * 1.0, vis) * a2;
  a = min(a + a2, 1.0);
  vec4 f = fogAt(vPos);
  c = mix(c, f.rgb * a, f.a);
  // Light in the groove, running in pulses toward the rider.
  float pulse = 0.72 + 0.28 * sin(vD.y * 0.35 - uTime * 6.0);
  float core = exp(-x * x * 16.0) + 0.30 * exp(-x * x * 3.0);
  float gl = vD.w * core * pulse * (1.0 - smoothstep(0.02, 0.62, age));
  c += uCol * gl * (0.30 + 1.25 * uSkyMix.x) * (1.0 - f.a * 0.6);
  gl_FragColor = vec4(c, a);
}`,
    });
    this.mesh = new Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  setColor(c: string) { (this.mat.uniforms.uCol.value as Color).set(c); }

  clear() { this.head = this.count = 0; this.lx = NaN; this.on = false; }

  /** Adds to the line. `down` is whether the board touches. */
  add(x: number, z: number, ground: HeightSource, down: boolean, width: number, strength: number, glow: number, vx: number, vz: number) {
    if (!down) { if (this.on) { this.push(x, z, ground, width, 0, 0, vx, vz); this.on = false; } this.lx = x; this.lz = z; return; }
    if (!this.on || Number.isNaN(this.lx)) { this.push(x, z, ground, width, 0, 0, vx, vz); this.on = true; this.lx = x; this.lz = z; return; }
    const d = Math.hypot(x - this.lx, z - this.lz);
    if (d > 30) { this.push(x, z, ground, width, 0, 0, vx, vz); this.lx = x; this.lz = z; return; }
    if (d < 0.75) return;
    const n = Math.min(6, Math.floor(d / 0.75));
    for (let i = 1; i <= n; i++) {
      this.dist += d / n;
      this.push(this.lx + ((x - this.lx) * i) / n, this.lz + ((z - this.lz) * i) / n, ground, width, strength, glow, vx, vz);
    }
    this.lx = x; this.lz = z;
  }

  private push(x: number, z: number, ground: HeightSource, width: number, strength: number, glow: number, vx: number, vz: number) {
    const i = this.head % N, h = Math.hypot(vx, vz) || 1, nx = -vz / h, nz = vx / h;
    this.px[i] = x; this.pz[i] = z; this.live[i] = strength; this.glow[i] = glow;
    for (let k = 0; k < ROW; k++) {
      const s = k * 2 - 1, j = i * ROW + k, wx = x + nx * s * width, wz = z + nz * s * width;
      this.wx[j] = wx; this.wz[j] = wz; this.wy[j] = ground.sample(wx, wz, this.g).y + 0.025;
      this.dat[j * 4] = s; this.dat[j * 4 + 1] = this.dist; this.dat[j * 4 + 2] = strength; this.dat[j * 4 + 3] = glow;
    }
    this.head++;
    this.count = Math.min(N, this.count + 1);
  }

  flush(ox: number, oy: number, oz: number) {
    const P = this.pos;
    for (let j = 0; j < N * ROW; j++) { P[j * 3] = this.wx[j] - ox; P[j * 3 + 1] = this.wy[j] - oy; P[j * 3 + 2] = this.wz[j] - oz; }
    const idx = this.geo.index!.array as Uint16Array;
    let n = 0;
    for (let k = 1; k < this.count; k++) {
      const a = ((this.head - k + N) % N) * ROW, b = ((this.head - k - 1 + N * 2) % N) * ROW;
      idx[n++] = a; idx[n++] = b; idx[n++] = a + 1; idx[n++] = a + 1; idx[n++] = b; idx[n++] = b + 1;
    }
    this.geo.setDrawRange(0, n);
    this.geo.index!.needsUpdate = true;
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aD.needsUpdate = true;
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
