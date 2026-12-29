/** Particles are written once at birth and flown on the GPU. */
import { BufferAttribute, BufferGeometry, CustomBlending, DynamicDrawUsage, OneFactor, OneMinusSrcAlphaFactor, Points, ShaderMaterial } from "three";
import { COMMON_GLSL, U } from "./shared.ts";

export interface Puff { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; size: number; grow?: number; alpha: number; gravity?: number; drag?: number; glow?: number; r?: number; g?: number; b?: number }

export class Particles {
  readonly points: Points;
  private n: number;
  private i = 0;
  private a: Float32Array; private b: Float32Array; private c: Float32Array; private d: Float32Array;
  private geo = new BufferGeometry();
  private lo = Infinity; private hi = -1;
  readonly scale = { value: 700 };

  constructor(n: number) {
    this.n = n;
    this.a = new Float32Array(n * 3); this.b = new Float32Array(n * 4); this.c = new Float32Array(n * 4); this.d = new Float32Array(n * 4);
    this.b.fill(-100);
    const add = (name: string, arr: Float32Array, k: number) => this.geo.setAttribute(name, new BufferAttribute(arr, k).setUsage(DynamicDrawUsage));
    add("position", this.a, 3); add("aV", this.b, 4); add("aP", this.c, 4); add("aC", this.d, 4);
    const m = new ShaderMaterial({
      transparent: true, depthWrite: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
      uniforms: { ...U, uScale: this.scale },
      vertexShader: /* glsl */ `
        attribute vec4 aV; attribute vec4 aP; attribute vec4 aC;
        uniform float uTime, uScale; uniform vec3 uEye; varying vec4 vC; varying float vA, vGlow; varying vec3 vPos;
        void main() {
          // aV: velocity + birth. aP: life, size, growth, packed gravity/drag. aC: colour + alpha (negative = glow)
          float t = uTime - aV.w, k = t / aP.x;
          if (k < 0.0 || k > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
          float drag = fract(aP.w) * 10.0, grav = floor(aP.w);
          vec3 p = position + aV.xyz * (drag > 0.01 ? (1.0 - exp(-drag * t)) / drag : t);
          p.y -= 0.5 * grav * t * t;
          vPos = p; vC = aC; vGlow = step(aC.a, 0.0);
          vA = abs(aC.a) * (1.0 - k) * (1.0 - k * 0.3) * smoothstep(0.0, 0.06, k + 0.02);
          vec4 v = viewMatrix * vec4(p, 1.0);
          float s = (aP.y + aP.z * t) * uScale / max(0.2, -v.z);
          vA *= smoothstep(0.3, 2.0, -v.z);
          gl_PointSize = min(s, 220.0);
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: /* glsl */ `
${COMMON_GLSL}
        uniform vec3 uSandLit, uSandShade; varying vec4 vC; varying float vA, vGlow; varying vec3 vPos;
        void main() {
          vec2 q = gl_PointCoord - 0.5; float r = length(q) * 2.0; if (r > 1.0) discard;
          if (vGlow > 0.5) { float g = exp(-r * r * 5.0) + exp(-r * r * 40.0) * 1.5; gl_FragColor = vec4(vC.rgb * g * vA * smoothstep(1.0, 0.7, r), 0.0); return; }
          float a = (1.0 - r * r); a *= a * vA;
          float back = pow(max(dot(normalize(vPos - uEye), uSunDir), 0.0), 3.0);
          vec3 c = mix(uSandShade, uSandLit, 0.62) * vC.rgb * 1.08 + uGlow * back * 0.55 * uFog.z;
          vec4 f = fogAt(vPos);
          gl_FragColor = vec4(mix(c, f.rgb, f.a) * a, a);
        }`,
    });
    this.points = new Points(this.geo, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 20;
  }

  emit(p: Puff) {
    const i = this.i;
    this.i = (i + 1) % this.n;
    this.a.set([p.x, p.y, p.z], i * 3);
    this.b.set([p.vx, p.vy, p.vz, U.uTime.value], i * 4);
    this.c.set([p.life, p.size, p.grow ?? 0, Math.floor(p.gravity ?? 0) + Math.min(0.99, (p.drag ?? 0) / 10)], i * 4);
    this.d.set([p.r ?? 1, p.g ?? 1, p.b ?? 1, p.glow ? -p.alpha * p.glow : p.alpha], i * 4);
    this.lo = Math.min(this.lo, i); this.hi = Math.max(this.hi, i);
  }

  flush() {
    if (this.hi < 0) return;
    for (const [k, n] of [["position", 3], ["aV", 4], ["aP", 4], ["aC", 4]] as const) {
      const at = this.geo.attributes[k] as BufferAttribute;
      at.clearUpdateRanges();
      at.addUpdateRange(this.lo * n, (this.hi - this.lo + 1) * n);
      at.needsUpdate = true;
    }
    this.lo = Infinity; this.hi = -1;
  }

  shift(dx: number, dy: number, dz: number) {
    for (let i = 0; i < this.n; i++) { this.a[i * 3] -= dx; this.a[i * 3 + 1] -= dy; this.a[i * 3 + 2] -= dz; }
    this.lo = 0; this.hi = this.n - 1;
  }
}

/** Dust hanging in the air around the camera. In a storm it becomes the storm. */
export class Motes {
  readonly points: Points;
  private m: ShaderMaterial;
  constructor(n: number, scale: { value: number }) {
    const g = new BufferGeometry(), p = new Float32Array(n * 3), s = new Float32Array(n);
    for (let i = 0; i < n; i++) { p.set([Math.random(), Math.random(), Math.random()], i * 3); s[i] = Math.random(); }
    g.setAttribute("position", new BufferAttribute(p, 3)); g.setAttribute("aS", new BufferAttribute(s, 1));
    this.m = new ShaderMaterial({
      transparent: true, depthWrite: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
      uniforms: { ...U, uScale: scale },
      vertexShader: /* glsl */ `attribute float aS; uniform float uTime, uScale; uniform vec3 uEye; uniform vec2 uEyeWorld; uniform vec4 uFog; varying float vA, vS;
        void main() {
          vec3 box = vec3(46.0, 20.0, 46.0);
          vec3 drift = vec3(sin(uTime * 0.3 + aS * 20.0) * 0.8, sin(uTime * 0.5 + aS * 50.0) * 0.5, -uTime * (2.2 + aS * 2.0 + uFog.w * 26.0));
          vec3 base = position * box + drift - vec3(uEyeWorld.x, 0.0, uEyeWorld.y);
          base.y -= uEye.y;
          vec3 q = mod(base, box) - box * 0.5;
          vec4 v = viewMatrix * vec4(uEye + q, 1.0);
          float d = -v.z; vS = aS;
          vA = smoothstep(0.6, 3.0, d) * (1.0 - smoothstep(14.0, 23.0, length(q))) * (0.20 + aS * 0.5) * (0.35 + uFog.w * 1.6) * step(aS, 0.35 + uFog.w);
          gl_PointSize = clamp((0.02 + aS * 0.03 + uFog.w * 0.10) * uScale / max(d, 0.4), 1.0, 40.0);
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: /* glsl */ `${COMMON_GLSL} uniform vec3 uSandLit; varying float vA, vS;
        void main() { float r = length(gl_PointCoord - 0.5) * 2.0; float a = max(1.0 - r, 0.0) * vA; vec3 c = uSandLit * 0.7 + uGlow * 0.5; gl_FragColor = vec4(c * a, a * 0.6); }`,
    });
    this.points = new Points(g, this.m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 21;
  }
}
