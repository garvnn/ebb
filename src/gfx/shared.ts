/** Uniforms and GLSL shared by everything on screen, so all surfaces sit in the same air and light. */
import { Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, Matrix4, RepeatWrapping, RGBAFormat, type Texture, UnsignedByteType, Vector2, Vector3, Vector4 } from "three";
import { mulberry } from "../core/math.ts";
import { GRADE } from "../world/terrain.ts";
import { makeCrust, makeRipples } from "./sand.ts";

export const WORLD_TILE = 4096;

const makeNoise = () => {
  // Tileable gradient-ish fbm in R, a finer one in G, white noise in B, long streaks in A.
  const n = 256, r = mulberry(4242), data = new Uint8Array(n * n * 4);
  const lattice = (cells: number, cy: number) => {
    const g = new Float32Array(cells * cy);
    for (let i = 0; i < g.length; i++) g[i] = r();
    return (x: number, y: number) => {
      const px = (x / n) * cells, py = (y / n) * cy, ix = Math.floor(px), iy = Math.floor(py);
      let fx = px - ix, fy = py - iy;
      fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
      const a = g[(iy % cy) * cells + (ix % cells)], b = g[(iy % cy) * cells + ((ix + 1) % cells)];
      const c = g[((iy + 1) % cy) * cells + (ix % cells)], d = g[((iy + 1) % cy) * cells + ((ix + 1) % cells)];
      return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
    };
  };
  const A = [4, 8, 16, 32].map((c) => lattice(c, c)), B = [16, 32, 64].map((c) => lattice(c, c));
  const S = [lattice(3, 16), lattice(6, 40), lattice(12, 90)];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (y * n + x) * 4;
    data[i] = 255 * (A[0](x, y) * 0.5 + A[1](x, y) * 0.27 + A[2](x, y) * 0.15 + A[3](x, y) * 0.08);
    data[i + 1] = 255 * (B[0](x, y) * 0.5 + B[1](x, y) * 0.3 + B[2](x, y) * 0.2);
    data[i + 2] = 255 * r();
    data[i + 3] = 255 * (S[0](x, y) * 0.5 + S[1](x, y) * 0.32 + S[2](x, y) * 0.18);
  }
  const t = new DataTexture(data, n, n, RGBAFormat, UnsignedByteType);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
};

export const U = {
  uTime: { value: 0 },
  uEye: { value: new Vector3() },
  uWorldOff: { value: new Vector2() },
  uEyeWorld: { value: new Vector2() },
  uSunDir: { value: new Vector3(0, 1, 0) },
  uLight: { value: new Color() },
  uAmb: { value: new Color() },
  uZenith: { value: new Color() },
  uSky: { value: new Color() },
  uHorizon: { value: new Color() },
  uGlow: { value: new Color() },
  uFogNear: { value: new Color() },
  uSandLit: { value: new Color() },
  uSandShade: { value: new Color() },
  /** density, height falloff, glow strength, dust */
  uFog: { value: new Vector4(1 / 1100, 26, 1, 0) },
  /** night, stars, cloud cover, wind */
  uSkyMix: { value: new Vector4() },
  uNoise: { value: null as Texture | null },
  uRipple: { value: null as Texture | null },
  uCrust: { value: null as Texture | null },
  uBake: { value: null as Texture | null },
  /** centre x, centre z, 1/size, strength */
  uBakeRect: { value: new Vector4(0, 0, 1, 0) },
  uShadowTex: { value: null as Texture | null },
  uShadowMat: { value: new Matrix4() },
  /** strength, texel, bias, - */
  uShadowP: { value: new Vector4(0, 1 / 1024, 0.002, 0) },
  /** xyz scene position, w intensity: warm lamps near the player */
  uLamps: { value: [new Vector4(), new Vector4(), new Vector4(), new Vector4()] },
  uLampCol: { value: new Color("#ffc27a") },
  /** level above the plane, presence 0..1, -, - */
  uTide: { value: new Vector4(-100, 0, 0, 0) },
  /** Height over the plane around the rider, same window as uBake. */
  uBakeH: { value: null as Texture | null },
  /** Clock for tide waves, shared with physics. */
  uTideT: { value: 0 },
  uTideCol: { value: new Color("#5ff2e0") },
  uWind: { value: new Vector2(0, -1) },
  /** Soft light on figures only, so a rider can be chosen by night. */
  uFill: { value: 0 },
};

export const initShared = () => {
  U.uNoise.value = makeNoise();
  U.uRipple.value = makeRipples();
  U.uCrust.value = makeCrust();
};

export const COMMON_GLSL = /* glsl */ `
uniform float uTime;
uniform vec3 uEye, uSunDir, uLight, uAmb, uZenith, uSky, uHorizon, uGlow, uFogNear, uLampCol, uTideCol;
uniform vec2 uWorldOff, uEyeWorld, uWind;
uniform vec4 uFog, uSkyMix, uTide;
uniform vec4 uLamps[4];
uniform sampler2D uNoise;
const float PI = 3.14159265;
const vec3 PLANE_N = normalize(vec3(0.0, 1.0, ${(-GRADE).toFixed(5)}));

float remap01(float a, float b, float x) { return clamp((x - a) / (b - a), 0.0, 1.0); }

vec3 skyGrad(vec3 d) {
  float e = dot(d, PLANE_N) * 0.6 + d.y * 0.4 + 0.02;
  float t = max(e, 0.0);
  vec3 c = mix(uHorizon, uSky, 1.0 - exp(-t * 6.5));
  c = mix(c, uZenith, smoothstep(0.1, 0.85, t));
  float s = max(dot(d, uSunDir), 0.0);
  float low = 1.0 - smoothstep(0.0, 0.7, t);
  c += uGlow * uFog.z * (pow(s, 4.0) * 0.10 * (0.4 + low) + pow(s, 18.0) * 0.20 + pow(s, 120.0) * 0.28);
  return c;
}

/** Height above the tilted base plane, for a scene-space point. */
float overPlane(vec3 p) { return p.y - ${GRADE.toFixed(5)} * p.z; }

vec4 fogAt(vec3 p) {
  vec3 v = p - uEye;
  float d = length(v);
  vec3 dir = v / max(d, 1e-3);
  float hp = overPlane(p), he = overPlane(uEye);
  float low = exp(-max(0.0, min(hp, 60.0) * 0.7 + min(he, 60.0) * 0.3 + 8.0) / uFog.y);
  float f = 1.0 - exp(-pow(d * uFog.x * (0.72 + 0.9 * low), 1.25));
  float e = dot(dir, PLANE_N);
  dir = normalize(dir + PLANE_N * max(0.03 - e, 0.0));
  vec3 far = skyGrad(dir);
  vec3 c = mix(uFogNear, far, smoothstep(0.05, 0.8, f));
  return vec4(c, clamp(f, 0.0, 1.0));
}
vec3 applyFog(vec3 c, vec3 p) { vec4 f = fogAt(p); return mix(c, f.rgb, f.a); }

vec3 lamps(vec3 p, vec3 n) {
  float s = 0.0;
  for (int i = 0; i < 4; i++) {
    if (uLamps[i].w <= 0.0) continue;
    vec3 l = uLamps[i].xyz - p;
    float d2 = dot(l, l);
    s += uLamps[i].w * max(dot(n, l) / sqrt(d2 + 1.0) * 0.7 + 0.3, 0.0) / (1.0 + d2 * 0.006);
  }
  return uLampCol * s;
}
`;

/** Dune self-shadowing from the bake plus crisp shadows from the prop shadow map. */
export const SHADOW_GLSL = /* glsl */ `
uniform sampler2D uBake;
uniform vec4 uBakeRect;
uniform highp sampler2DShadow uShadowTex;
uniform mat4 uShadowMat;
uniform vec4 uShadowP;

vec2 bakeAt(vec3 p) {
  vec2 uv = (p.xz - uBakeRect.xy) * uBakeRect.z + 0.5;
  vec2 e = smoothstep(vec2(0.0), vec2(0.06), uv) * smoothstep(vec2(0.0), vec2(0.06), 1.0 - uv);
  vec2 b = texture2D(uBake, uv).rg;
  return mix(vec2(1.0, 0.5), b, e.x * e.y);
}
float propShadow(vec3 p) {
  if (uShadowP.x <= 0.0) return 1.0;
  vec4 h = uShadowMat * vec4(p, 1.0);
  vec3 q = h.xyz * 0.5 + 0.5;
  if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0 || q.z > 1.0) return 1.0;
  // Hardware-filtered taps in a small cross: smooth edge, no noise.
  vec2 t = vec2(uShadowP.y);
  float z = q.z - uShadowP.z;
  float s = texture(uShadowTex, vec3(q.xy, z)) * 0.28;
  s += (texture(uShadowTex, vec3(q.xy + t * vec2(0.9, 0.4), z)) + texture(uShadowTex, vec3(q.xy + t * vec2(-0.4, 0.9), z)) + texture(uShadowTex, vec3(q.xy + t * vec2(-0.9, -0.4), z)) + texture(uShadowTex, vec3(q.xy + t * vec2(0.4, -0.9), z))) * 0.18;
  vec2 e = smoothstep(vec2(0.0), vec2(0.08), q.xy) * smoothstep(vec2(0.0), vec2(0.08), 1.0 - q.xy);
  return mix(1.0, s, uShadowP.x * e.x * e.y);
}
`;
