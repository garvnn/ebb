import { DataTexture, FloatType, NearestFilter, RGFormat, RepeatWrapping, Vector2, Vector4 } from "three";
import { fract } from "../core/math.ts";
import { GRADE, LAYERS, SHAPE, TABLE, WAVES, type Terrain } from "./terrain.ts";

const f = (x: number) => {
  const s = x.toPrecision(9);
  return /[.e]/.test(s) ? s : s + ".0";
};

/** GLSL twin of Terrain.sample(). Works in origin-relative coordinates so it keeps precision forever. */
export const TERRAIN_GLSL = /* glsl */ `
uniform highp sampler2D uGrad;
uniform vec4 uLayer[${LAYERS.length}];   // integer cell of the origin (xy), fraction (zw)
uniform float uPhase[${WAVES.length}];    // wave phase at the origin, in turns
const vec2 LF[${LAYERS.length}] = vec2[](${LAYERS.map((l) => `vec2(${f(l[0])},${f(l[1])})`).join(",")});
const vec2 WF[${WAVES.length}] = vec2[](${WAVES.map((w) => `vec2(${f(w[0])},${f(w[1])})`).join(",")});

// Everything below is a dual number: value, d/dx, d/ds.
vec3 tNoise(int i, vec2 p) {
  vec2 q = p * LF[i] + uLayer[i].zw;
  vec2 fl = floor(q), w = q - fl;
  ivec2 c = ivec2(fl) + ivec2(uLayer[i].xy);
  vec2 ga = texelFetch(uGrad, c & ${TABLE - 1}, 0).rg;
  vec2 gb = texelFetch(uGrad, (c + ivec2(1, 0)) & ${TABLE - 1}, 0).rg;
  vec2 gc = texelFetch(uGrad, (c + ivec2(0, 1)) & ${TABLE - 1}, 0).rg;
  vec2 gd = texelFetch(uGrad, (c + ivec2(1, 1)) & ${TABLE - 1}, 0).rg;
  vec2 u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * w * w * (w * (w - 2.0) + 1.0);
  float va = dot(ga, w), vb = dot(gb, w - vec2(1, 0)), vc = dot(gc, w - vec2(0, 1)), vd = dot(gd, w - vec2(1, 1));
  float k = va - vb - vc + vd;
  float v = va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * k;
  vec2 d = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd) + du * (u.yx * k + vec2(vb, vc) - va);
  return 1.5 * vec3(v, d * LF[i]);
}
vec3 dMul(vec3 a, vec3 b) { return vec3(a.x * b.x, a.x * b.yz + b.x * a.yz); }
vec3 dStep(float lo, float inv, vec3 a) {
  float t = clamp((a.x - lo) * inv, 0.0, 1.0);
  return vec3(t * t * (3.0 - 2.0 * t), a.yz * (6.0 * t * (1.0 - t) * inv));
}
vec3 tWave(int i, vec2 p, vec3 warp, float amt, float skew, float knife) {
  float turns = dot(p, WF[i]) + uPhase[i] + amt * warp.x;
  float th = 6.28318530718 * fract(turns);
  vec2 dt = 6.28318530718 * (WF[i] + amt * warp.yz);
  float inner = th - skew * sin(th), di = 1.0 - skew * cos(th);
  float q = 0.5 + 0.5 * sin(inner), dq = 0.5 * cos(inner) * di;
  float r = sqrt(1.0 - q + ${f(SHAPE.edge * SHAPE.edge)});
  return vec3(mix(q * (0.18 + 0.82 * q), 1.0 - r, knife), dt * (mix(0.18 + 1.64 * q, 0.5 / r, knife) * dq));
}
struct Ground { vec3 h; float a; float b; };

/** p = origin-relative (x, s). Returns height above the tilted plane and its slopes. */
Ground ground(vec2 p) {
  vec3 A = tNoise(0, p), B = tNoise(1, p);
  vec3 one = vec3(1, 0, 0);
  vec3 swell = 0.5 * one + 0.5 * dStep(-0.7, ${f(1 / 1.4)}, A);
  vec3 chan = dStep(0.05, ${f(1 / 0.55)}, B);
  vec3 pan = dStep(0.12, 2.0, -B);
  vec3 h = ${f(SHAPE.relief)} * tNoise(9, p);
  vec3 m = ${f(SHAPE.megaMean)} * one + ${f(SHAPE.megaVary)} * tNoise(3, p);
  vec3 w = tWave(0, p, tNoise(2, p), ${f(SHAPE.megaWarp)}, ${f(SHAPE.megaSkew)}, ${f(SHAPE.megaKnife)});
  h += ${f(SHAPE.megaAmp)} * dMul(dMul(dMul(swell, one - 0.45 * chan), m), w);
  m = ${f(SHAPE.medMean)} * one + ${f(SHAPE.medVary)} * tNoise(5, p);
  w = tWave(1, p, tNoise(4, p), ${f(SHAPE.medWarp)}, ${f(SHAPE.medSkew)}, ${f(SHAPE.medKnife)});
  h += ${f(SHAPE.medAmp)} * dMul(dMul(one - 0.72 * pan, m), w);
  m = dStep(-0.15, 1.25, tNoise(7, p));
  w = tWave(2, p, tNoise(6, p), ${f(SHAPE.chopWarp)}, ${f(SHAPE.chopSkew)}, ${f(SHAPE.chopKnife)});
  h += ${f(SHAPE.chopAmp)} * dMul(dMul(one - 0.9 * pan, m), w);
  w = tWave(3, p, tNoise(8, p), ${f(SHAPE.chanWarp)}, ${f(SHAPE.chanSkew)}, ${f(SHAPE.chanKnife)});
  h += ${f(SHAPE.chanAmp)} * dMul(chan, w);
  m = dStep(-0.25, ${f(1 / 0.9)}, tNoise(11, p));
  w = tWave(4, p, tNoise(10, p), ${f(SHAPE.ridgeWarp)}, ${f(SHAPE.ridgeSkew)}, ${f(SHAPE.ridgeKnife)});
  h += ${f(SHAPE.ridgeAmp)} * dMul(dMul(one - 0.85 * chan - 0.7 * pan, m), w);
  return Ground(h, A.x, B.x);
}
const float GRADE = ${f(GRADE)};
`;

/** Uniforms shared by every shader that evaluates the terrain. */
export class TerrainUniforms {
  readonly uGrad: { value: DataTexture };
  readonly uLayer: { value: Vector4[] };
  readonly uPhase: { value: number[] };
  readonly origin = new Vector2();

  constructor(terrain: Terrain) {
    this.uGrad = { value: this.makeTexture(terrain) };
    this.uLayer = { value: LAYERS.map(() => new Vector4()) };
    this.uPhase = { value: WAVES.map(() => 0) };
    this.setOrigin(0, 0);
  }

  private makeTexture(terrain: Terrain) {
    const tex = new DataTexture(terrain.table, TABLE, TABLE, RGFormat, FloatType);
    tex.minFilter = tex.magFilter = NearestFilter;
    tex.wrapS = tex.wrapT = RepeatWrapping;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  }

  setTerrain(terrain: Terrain) {
    this.uGrad.value.dispose();
    this.uGrad.value = this.makeTexture(terrain);
  }

  setOrigin(ox: number, oz: number) {
    const os = -oz;
    this.origin.set(ox, oz);
    LAYERS.forEach((L, i) => {
      const cx = ox * L[0], cy = os * L[1];
      const ix = Math.floor(cx), iy = Math.floor(cy);
      const m = (v: number) => ((v % TABLE) + TABLE) % TABLE;
      this.uLayer.value[i].set(m(ix + L[2]), m(iy + L[3]), cx - ix, cy - iy);
    });
    WAVES.forEach((w, i) => { this.uPhase.value[i] = fract(ox * w[0] + os * w[1]); });
  }

  get all() {
    return { uGrad: this.uGrad, uLayer: this.uLayer, uPhase: this.uPhase };
  }
}
