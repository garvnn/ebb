/**
 * The ghost tide. Every night the sea remembers itself: a sheet of cold light fills the hollows and the dunes
 * become islands. It is ridable, and faster than sand.
 */
import { BufferAttribute, BufferGeometry, CustomBlending, DoubleSide, Mesh, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial } from "three";
import { smooth } from "../core/math.ts";
import { COMMON_GLSL, U, WORLD_TILE } from "../gfx/shared.ts";
import type { GroundSample, Surface } from "../rider/body.ts";
import { GRADE, type Terrain } from "./terrain.ts";

const K = (n: number) => (Math.PI * 2 * n) / WORLD_TILE;
/** kx, kz, speed, amplitude. Wave numbers divide the world tile so the pattern never seams. */
export const TIDE_WAVES = [
  [K(14), K(46), 0.9, 0.5], [K(-38), K(71), 1.25, 0.28], [K(97), K(120), 1.8, 0.13],
] as const;
export const TIDE_HIGH = 15;
const TIDE_LOW = -34;

export const tidePresence = (tod: number) => smooth(0.845, 0.9, tod) + (1 - smooth(0.13, 0.19, tod));

/** Ground plus tide: what a rider actually touches. */
export class World implements Surface {
  terrain: Terrain;
  presence = 0;
  level = TIDE_LOW;
  clock = 0;
  constructor(t: Terrain) { this.terrain = t; }

  setTide(tod: number, clock: number) {
    this.presence = Math.min(1, tidePresence(tod));
    this.level = TIDE_LOW + (TIDE_HIGH - TIDE_LOW) * smooth(0, 1, this.presence);
    this.clock = clock % 4000;
    U.uTide.value.set(this.level, this.presence, 0, 0);
    U.uTideT.value = this.clock;
  }

  sample(x: number, z: number, o: GroundSample) {
    this.terrain.sample(x, z, o);
    o.wet = 0;
    if (this.presence > 0.02 && o.h < this.level + 1) {
      let h = this.level, dx = 0, dz = 0;
      for (const [kx, kz, w, a] of TIDE_WAVES) { const p = x * kx + z * kz + this.clock * w; h += Math.sin(p) * a; const c = Math.cos(p) * a; dx += c * kx; dz += c * kz; }
      if (h > o.h) { o.h = h; o.y = h + GRADE * z; o.dx = dx; o.dz = GRADE + dz; o.wet = 1; }
    }
    return o;
  }
  private o: GroundSample = { y: 0, dx: 0, dz: 0, h: 0, a: 0, b: 0 };
  height(x: number, z: number) { return this.sample(x, z, this.o).y; }
}

export class TideSheet {
  readonly mesh: Mesh;
  constructor(rings: number) {
    // Polar grid: fine at your feet, coarse at the horizon.
    const seg = 72, pos = new Float32Array((rings + 1) * seg * 3), idx: number[] = [];
    for (let i = 0; i <= rings; i++) for (let j = 0; j < seg; j++) {
      const r = 3 * i + 2200 * (i / rings) ** 3.2, a = (j / seg) * Math.PI * 2, k = (i * seg + j) * 3;
      pos[k] = Math.cos(a) * r; pos[k + 2] = Math.sin(a) * r;
      if (i < rings) { const p = i * seg + j, q = i * seg + ((j + 1) % seg); idx.push(p, q, p + seg, q, q + seg, p + seg); }
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(pos, 3));
    g.setIndex(idx);
    const f = (v: number) => v.toFixed(7);
    const m = new ShaderMaterial({
      side: DoubleSide, transparent: true, depthWrite: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
      uniforms: { ...U },
      vertexShader: /* glsl */ `
        uniform vec3 uEye; uniform vec2 uWorldOff; uniform vec4 uTide; uniform float uTideT; varying vec3 vPos, vN;
        void main() {
          vec2 p = floor(uEye.xz) + position.xz, w = p + uWorldOff; float h = uTide.x; vec2 d = vec2(0.0);
          ${TIDE_WAVES.map(([kx, kz, w, a]) => `{ float q = w.x * ${f(kx)} + w.y * ${f(kz)} + uTideT * ${f(w)}; h += sin(q) * ${f(a)}; d += cos(q) * ${f(a)} * vec2(${f(kx)}, ${f(kz)}); }`).join("\n")}
          vPos = vec3(p.x, h + ${f(GRADE)} * p.y, p.y); vN = normalize(vec3(-d.x, 1.0, -d.y - ${f(GRADE)}));
          gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
        }`,
      fragmentShader: /* glsl */ `
${COMMON_GLSL}
        uniform sampler2D uBakeH; uniform vec4 uBakeRect; varying vec3 vPos, vN;
        void main() {
          vec3 V = uEye - vPos; float d = length(V); V /= d;
          vec2 wp = vPos.xz + uWorldOff;
          vec4 n1 = texture2D(uNoise, wp * (96.0 / 4096.0) + vec2(uTime * 0.013, uTime * 0.021));
          vec4 n2 = texture2D(uNoise, wp * (160.0 / 4096.0) - vec2(uTime * 0.017, -uTime * 0.012));
          float near = 1.0 - smoothstep(60.0, 420.0, d);
          vec3 N = normalize(vN + vec3(n1.r + n2.r - 1.0, 0.0, n1.g + n2.g - 1.0) * 0.55 * (0.25 + 0.75 * near));
          float fr = 0.04 + 0.96 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0);
          vec3 R = reflect(-V, N); R.y = abs(R.y) + 0.02;
          vec3 sky = skyGrad(normalize(R));
          vec2 uv = (vPos.xz - uBakeRect.xy) * uBakeRect.z + 0.5;
          float ground = texture2D(uBakeH, uv).r;
          float depth = max(overPlane(vPos) - ground, 0.0);
          float edge = min(min(uv.x, uv.y), min(1.0 - uv.x, 1.0 - uv.y));
          depth = mix(8.0, depth, smoothstep(0.0, 0.05, edge));
          // Caustic net: two noises folding over each other.
          float net = 1.0 - abs(n1.r - n2.g) * 9.0; net = pow(clamp(net, 0.0, 1.0), 3.0);
          float swell = smoothstep(0.35, 0.9, texture2D(uNoise, wp * (10.0 / 4096.0) + vec2(0.0, uTime * 0.006)).r);
          float plank = step(0.992, texture2D(uNoise, floor(wp * 3.0) / 256.0 + 0.002).b) * (0.5 + 0.5 * sin(uTime * 2.0 + wp.x * 3.0)) * (1.0 - smoothstep(20.0, 90.0, d));
          vec3 deep = mix(uZenith * 0.9 + vec3(0.0, 0.02, 0.05), uTideCol * 0.10 + uSky * 0.45, exp(-depth * 0.35));
          float alpha = (1.0 - exp(-depth * 0.75)) * 0.86;
          vec3 c = deep * alpha + sky * fr * 0.85 * smoothstep(0.0, 0.6, depth);
          vec4 n3 = texture2D(uNoise, wp * 0.21 + vec2(uTime * 0.05, -uTime * 0.04));
          vec3 R2 = normalize(R + vec3(n3.r - 0.5, 0.0, n3.g - 0.5) * 0.35);
          float glint = pow(max(dot(R2, uSunDir), 0.0), 220.0) * smoothstep(0.45, 0.75, n3.r + n3.g * 0.5 - 0.2);
          c += vec3(0.62, 0.86, 0.95) * glint * 0.9;
          c += uTideCol * (net * 0.26 * (0.25 + swell) * near + swell * 0.035 + plank * 1.1);
          c += uTideCol * exp(-depth * 2.4) * 0.38 * (0.6 + 0.4 * sin(depth * 9.0 - uTime * 1.6));
          float a = clamp(max(alpha, fr * smoothstep(0.0, 0.6, depth)), 0.0, 1.0);
          vec4 f = fogAt(vPos);
          c = mix(c, f.rgb * a, f.a);
          float on = uTide.y * smoothstep(0.0, 0.12, depth);
          gl_FragColor = vec4(c * on, a * on);
        }`,
    });
    this.mesh = new Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }
  update(presence: number) { this.mesh.visible = presence > 0.01; }
}
