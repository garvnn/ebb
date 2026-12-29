/**
 * Dust devils. They wander the warm hours, and where each one is follows from the seed and the room's clock alone,
 * so friends see the same one and can ride it together. Ride through one and it lifts you.
 */
import { CustomBlending, CylinderGeometry, DoubleSide, Mesh, OneFactor, OneMinusSrcAlphaFactor, type Scene, ShaderMaterial, Vector4 } from "three";
import { hash3, mulberry, smooth } from "../core/math.ts";
import { COMMON_GLSL, U } from "../gfx/shared.ts";

export interface Devil { x: number; y: number; z: number; /** Strength, 0..1. */ k: number; h: number; ph: number }

const CELL = 760, SPAN = 64, MAX = 4;

/** Everything turning within `reach` of a point at this moment. */
export const devilsAt = (seed: number, clock: number, x: number, z: number, height: (x: number, z: number) => number, reach = 900): Devil[] => {
  const out: Devil[] = [], ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
  for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
    const off = (hash3(ci + i, cj + j, seed) % 1000) / 1000 * SPAN, slot = Math.floor((clock + off) / SPAN), age = clock + off - slot * SPAN;
    const r = mulberry(hash3((ci + i) * 31 + slot, cj + j, seed ^ 0xd057));
    if (r() > 0.42) continue;
    const ph = r() * 6.28, dx = (ci + i + 0.15 + r() * 0.7) * CELL + Math.sin(age * 0.21 + ph) * 26, dz = (cj + j + 0.3 + r() * 0.6) * CELL - age * 3.4 + Math.cos(age * 0.17 + ph) * 14;
    if (Math.hypot(dx - x, dz - z) > reach) continue;
    out.push({ x: dx, y: height(dx, dz), z: dz, k: smooth(0, 9, age) * (1 - smooth(SPAN - 12, SPAN - 2, age)), h: 15 + r() * 13, ph });
  }
  return out;
};

export class DustDevils {
  now: Devil[] = [];
  private meshes: Mesh[] = [];
  constructor(scene: Scene) {
    const g = new CylinderGeometry(1, 1, 1, 28, 22, true).translate(0, 0.5, 0);
    for (let i = 0; i < MAX; i++) {
      const m = new Mesh(g, new ShaderMaterial({
        transparent: true, depthWrite: false, side: DoubleSide, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
        uniforms: { ...U, uD: { value: new Vector4() } },
        vertexShader: /* glsl */ `uniform vec4 uD; uniform float uTime; varying vec3 vPos, vN; varying vec2 vQ;
          void main() { float y = position.y, t = uTime * 1.1 + uD.y;
            float r = 0.35 + 0.9 * exp(-y * 9.0) + 3.1 * pow(y, 1.5) + 0.12 * sin(y * 24.0 - uTime * 6.0);
            vec3 p = vec3(position.x * r, y * uD.z, position.z * r);
            p.x += (sin(t + y * 4.2) * 1.5 + sin(t * 1.9 - y * 7.0) * 0.35) * y * 1.5; p.z += cos(t * 0.8 + y * 3.6) * y * 2.0 - y * y * 3.0;
            vec4 w = modelMatrix * vec4(p, 1.0); vPos = w.xyz; vN = normalize(vec3(position.x, 0.12, position.z)); vQ = vec2(atan(position.x, position.z) / 6.2831853, y);
            gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */ `${COMMON_GLSL} uniform vec4 uD; uniform vec3 uSandLit, uSandShade; uniform sampler2D uCrust; varying vec3 vPos, vN; varying vec2 vQ;
          void main() { vec3 V = normalize(uEye - vPos);
            float turn = uTime * (0.75 + 0.5 * (1.0 - vQ.y));
            float n = textureLod(uCrust, vec2(vQ.x * 2.0 + turn - vQ.y * 1.3, vQ.y * 1.5 - uTime * 0.16), 0.0).a * 0.65 + textureLod(uCrust, vec2(vQ.x * 5.0 + turn * 2.4 - vQ.y * 3.0, vQ.y * 3.4 - uTime * 0.3), 0.0).a * 0.35;
            float soft = pow(abs(dot(normalize(vN.xz), normalize(V.xz))), 1.4);
            float a = smoothstep(0.34, 0.80, n + 0.16 * (1.0 - vQ.y)) * soft * smoothstep(0.0, 0.05, vQ.y) * (1.0 - smoothstep(0.35, 1.0, vQ.y)) * uD.x * 0.82;
            a *= smoothstep(1.5, 9.0, length(uEye - vPos));
            float lit = clamp(0.55 + 0.5 * dot(normalize(vN), uSunDir), 0.0, 1.0), back = pow(max(dot(-V, uSunDir), 0.0), 3.0);
            vec3 c = mix(uSandShade, uSandLit, lit) * 1.04 + uGlow * back * 0.35 * uFog.z; vec4 f = fogAt(vPos);
            gl_FragColor = vec4(mix(c, f.rgb, f.a) * a, a); }`,
      }));
      m.frustumCulled = false; m.visible = false; m.renderOrder = 19;
      this.meshes.push(m); scene.add(m);
    }
  }

  update(seed: number, clock: number, day: number, x: number, z: number, ox: number, oy: number, oz: number, height: (x: number, z: number) => number) {
    this.now = day > 0.02 ? devilsAt(seed, clock, x, z, height).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z)) : [];
    for (const d of this.now) d.k *= day;
    this.meshes.forEach((m, i) => {
      const d = this.now[i];
      m.visible = !!d && d.k > 0.02;
      if (!m.visible) return;
      m.position.set(d.x - ox, d.y - oy - 0.4, d.z - oz);
      ((m.material as ShaderMaterial).uniforms.uD.value as Vector4).set(d.k, d.ph, d.h, 0);
    });
  }
}
