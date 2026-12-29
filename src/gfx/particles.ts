/** Particles are written once at birth and flown on the GPU. */
import { BufferAttribute, BufferGeometry, CustomBlending, DynamicDrawUsage, OneFactor, OneMinusSrcAlphaFactor, Points, ShaderMaterial, Vector3 } from "three";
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
  /** How the camera moves, so grains smear the way the lens would see them. */
  readonly eyeV = { value: new Vector3() };

  constructor(n: number) {
    this.n = n;
    this.a = new Float32Array(n * 3); this.b = new Float32Array(n * 4); this.c = new Float32Array(n * 4); this.d = new Float32Array(n * 4);
    this.b.fill(-100);
    const add = (name: string, arr: Float32Array, k: number) => this.geo.setAttribute(name, new BufferAttribute(arr, k).setUsage(DynamicDrawUsage));
    add("position", this.a, 3); add("aV", this.b, 4); add("aP", this.c, 4); add("aC", this.d, 4);
    const m = new ShaderMaterial({
      transparent: true, depthWrite: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
      uniforms: { ...U, uScale: this.scale, uEyeV: this.eyeV },
      vertexShader: /* glsl */ `
        attribute vec4 aV; attribute vec4 aP; attribute vec4 aC;
        uniform float uTime, uScale; uniform vec3 uEye, uEyeV, uSunDir;
        varying vec4 vC; varying float vA; varying vec3 vPos, vL; varying vec4 vK; // vK: kind, age, streak direction or billow offset
        varying float vThin;
        void main() {
          // aV: velocity + birth. aP: life, size, growth, packed gravity/drag. aC: colour + alpha (negative = glow)
          float t = uTime - aV.w, k = t / aP.x;
          if (k < 0.0 || k > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
          float drag = fract(aP.w) * 10.0, grav = floor(aP.w), slow = exp(-drag * t);
          vec3 p = position + aV.xyz * (drag > 0.01 ? (1.0 - slow) / drag : t), v3 = aV.xyz * slow - vec3(0.0, grav * t, 0.0) - uEyeV;
          p.y -= 0.5 * grav * t * t;
          vPos = p; vC = aC; vThin = 1.0;
          float glow = step(aC.a, 0.0), puff = step(0.7, aP.z) * (1.0 - glow);
          vK = vec4(glow > 0.5 ? 2.0 : puff, k, 0.0, 0.0);
          vL = (viewMatrix * vec4(uSunDir, 0.0)).xyz;
          vA = abs(aC.a) * smoothstep(0.0, 0.06, k + 0.02) * (puff > 0.5 ? 1.0 : (1.0 - k) * (1.0 - k * 0.3));
          vec4 v = viewMatrix * vec4(p, 1.0);
          float s = (aP.y + aP.z * t * (puff > 0.5 ? 1.0 - 0.35 * k : 1.0)) * uScale / max(0.2, -v.z);
          vA *= smoothstep(0.3, 2.0, -v.z);
          if (puff > 0.5) vK.zw = fract(position.xz * 3.7 + aV.w);
          else if (glow < 0.5) {
            // A grain in flight is a short bright line, as a shutter would see it.
            vec3 w = (viewMatrix * vec4(v3, 0.0)).xyz;
            vec2 m = (w.xy + v.xy * w.z / max(0.4, -v.z)) * uScale / max(0.4, -v.z) * 0.011;
            float len = min(length(m), 34.0);
            s = max(s, 1.4);
            vK.zw = len > 0.5 ? normalize(m) * vec2(1.0, -1.0) : vec2(1.0, 0.0);
            vThin = s / (s + len);
            s += len;
          }
          gl_PointSize = min(s, 240.0);
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: /* glsl */ `
${COMMON_GLSL}
        uniform vec3 uSandLit, uSandShade; uniform sampler2D uCrust;
        varying vec4 vC, vK; varying float vA, vThin; varying vec3 vPos, vL;
        void main() {
          vec2 q = (gl_PointCoord - 0.5) * 2.0;
          if (vK.x > 1.5) { float r = length(q); if (r > 1.0) discard; float g = exp(-r * r * 5.0) + exp(-r * r * 40.0) * 1.5; gl_FragColor = vec4(vC.rgb * g * vA * smoothstep(1.0, 0.7, r), 0.0); return; }
          float back = pow(max(dot(normalize(vPos - uEye), uSunDir), 0.0), 3.0), a, lit;
          if (vK.x > 0.5) {
            // Dust: a lit ball of billow that wears through as it ages.
            float r2 = dot(q, q); if (r2 > 1.0) discard;
            float b = texture2D(uCrust, gl_PointCoord * 0.24 + vK.zw + vec2(0.0, vK.y * 0.05)).a * 0.7 + texture2D(uCrust, gl_PointCoord * 0.55 - vK.zw).a * 0.3;
            a = smoothstep(vK.y * 0.85, vK.y * 0.85 + 0.55, (1.0 - r2) * (0.35 + 1.25 * b)) * (1.0 - vK.y);
            lit = clamp(0.5 + 0.55 * dot(normalize(vec3(q.x, -q.y, 0.35 + 0.65 * (1.0 - r2)) + (b - 0.5) * 0.8), vL), 0.0, 1.0);
          } else {
            float x = dot(q, vK.zw), y = (q.x * vK.w - q.y * vK.z) / vThin, r2 = x * x + y * y; if (r2 > 1.0) discard;
            a = (1.0 - r2) * mix(1.0, vThin, 0.45); lit = 0.78;
          }
          a *= vA;
          vec3 c = mix(uSandShade * 1.06, uSandLit * 1.05, lit) * vC.rgb + uGlow * back * (vK.x > 0.5 ? 0.42 : 0.8) * uFog.z;
          c += c * lamps(vPos, vec3(0.0, 1.0, 0.0)) * 1.4;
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
          vA = smoothstep(0.6, 3.0, d) * (1.0 - smoothstep(14.0, 23.0, length(q))) * (0.20 + aS * 0.5) * (0.35 + uFog.w * 0.5) * step(aS, 0.35 + uFog.w);
          gl_PointSize = clamp((0.02 + aS * 0.03 + uFog.w * 0.012) * uScale / max(d, 0.4), 1.0, 40.0);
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
