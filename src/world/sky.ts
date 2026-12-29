/** Sky dome drawn as a full-screen triangle: gradient, sun, moon, stars, high cloud and the far country. */
import { BufferAttribute, BufferGeometry, Matrix4, Mesh, type PerspectiveCamera, ShaderMaterial, Vector3 } from "three";
import { COMMON_GLSL, U } from "../gfx/shared.ts";

const FRAG = /* glsl */ `
${COMMON_GLSL}
uniform vec3 uMoonDir, uSunTrue;
uniform sampler2D uCrust;
varying vec3 vDir;

float h21(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }

/** Far silhouettes. Samples 2D noise along a circle around the rider, so they drift and slowly become other places. */
float range(vec2 az, float R, float scale, float seed, out float stacks) {
  vec2 p = (uEyeWorld + az * R) / scale + seed;
  vec4 a = texture2D(uNoise, p), b = texture2D(uNoise, p * 3.1 + 0.37);
  float dunes = a.r * 0.8 + b.r * 0.2;
  // Stacks: leaning, broken-topped, no two the same height.
  float m = a.g + (b.r - 0.5) * 0.05;
  float body = smoothstep(0.53, 0.60, m), cap = smoothstep(0.60, 0.66, m);
  stacks = body * (0.25 + 0.55 * smoothstep(0.35, 0.65, a.r)) + cap * (0.25 + 0.7 * b.a);
  return dunes;
}

/** How far inside a standing cloud a direction is. Billows pile up from a flat base; q is (turns round the sky, height). */
float bank(vec2 q, vec2 az, float cover) {
  float mass = texture2D(uNoise, (uEyeWorld * 0.35 + az * 5200.0) / 21000.0 + vec2(uTime * 0.00035, 0.21)).r;
  float tall = smoothstep(0.60 - 0.16 * cover, 0.86 - 0.10 * cover, mass) * (0.13 + 0.10 * cover);
  float b = textureLod(uCrust, q * vec2(9.0, 5.6) + vec2(uTime * 0.0006, 0.0), 0.0).a, f = textureLod(uCrust, q * vec2(27.0, 16.0) + 0.4, 0.0).a;
  return tall - q.y + ((b - 0.5) * 0.095 + (f - 0.5) * 0.013) * smoothstep(0.0, 0.05, tall);
}

void main() {
  vec3 d = normalize(vDir);
  vec3 col = skyGrad(d);
  float e = dot(d, PLANE_N);

  // Stars, brighter overhead.
  if (uSkyMix.y > 0.01 && d.y > -0.05) {
    vec3 a = abs(d);
    vec2 uv = a.y > a.x && a.y > a.z ? d.xz / a.y : (a.x > a.z ? d.yz / a.x + 3.0 : d.xy / a.z + 7.0);
    for (int i = 0; i < 2; i++) {
      vec2 g = uv * (i == 0 ? 90.0 : 170.0), c = floor(g), f = fract(g) - 0.5;
      float r = h21(c + float(i) * 17.0);
      vec2 o = (vec2(h21(c + 3.1), h21(c + 5.7)) - 0.5) * 0.7;
      float tw = 0.65 + 0.35 * sin(uTime * (1.0 + r * 3.0) + r * 40.0);
      float s = smoothstep(i == 0 ? 0.09 : 0.075, 0.0, length(f - o)) * step(i == 0 ? 0.93 : 0.95, r);
      col += s * tw * mix(vec3(0.7, 0.85, 1.0), vec3(1.0, 0.86, 0.7), h21(c + 9.0)) * uSkyMix.y * smoothstep(-0.02, 0.35, e) * (i == 0 ? 1.1 : 0.55);
    }
    // The old sea road: a band of milk across the night.
    // Now and then one falls.
    float ep = uTime / 13.0, id = floor(ep), age = fract(ep) * 13.0;
    if (age < 0.9) {
      float h1 = h21(vec2(id, 3.7)), h2 = h21(vec2(id, 9.1));
      vec3 s0 = normalize(vec3(h1 * 2.4 - 1.2, 0.35 + 0.4 * h2, -0.9)), dir = normalize(vec3(h2 > 0.5 ? 0.8 : -0.8, -0.35, 0.1));
      vec3 rel = d - normalize(s0 + dir * age * 0.55);
      float along = dot(rel, dir), off = length(rel - dir * along);
      col += vec3(0.85, 0.95, 1.0) * smoothstep(0.0022, 0.0, off) * smoothstep(-0.16, 0.0, along) * step(along, 0.002) * (1.0 - age / 0.9) * uSkyMix.y * 1.6;
    }
    float band = exp(-pow(dot(d, normalize(vec3(0.62, 0.34, 0.42))) * 3.4, 2.0));
    float dustN = texture2D(uNoise, d.xz * 0.55 + d.y * 0.2).r;
    col += band * smoothstep(0.30, 0.75, dustN) * vec3(0.10, 0.17, 0.22) * uSkyMix.y * smoothstep(0.0, 0.4, e);
  }

  // Sun: a flat, generous disc. It is a character in the scene.
  float sd = dot(d, uSunTrue);
  float ang = acos(clamp(sd, -1.0, 1.0));
  float disc = smoothstep(0.047, 0.0435, ang);
  vec3 sunCol = mix(vec3(1.0, 0.78, 0.5), vec3(1.0, 0.97, 0.88), smoothstep(0.0, 0.4, uSunTrue.y));
  col = mix(col, sunCol * 2.3, disc * (1.0 - uFog.w * 0.55) * (1.0 - uSkyMix.x));
  // Moon: a crescent with the dark side just visible.
  float md = acos(clamp(dot(d, uMoonDir), -1.0, 1.0));
  if (md < 0.4 && uSkyMix.x > 0.01) {
    float disk = smoothstep(0.036, 0.0335, md);
    vec3 off = normalize(uMoonDir + vec3(0.020, 0.012, 0.0));
    float cut = smoothstep(0.036, 0.031, acos(clamp(dot(d, off), -1.0, 1.0)));
    float moonA = uSkyMix.x * (1.0 - uFog.w);
    col = mix(col, uSky * 1.05 + 0.015, disk * moonA * 0.9);
    col += vec3(0.95, 0.98, 1.0) * 1.7 * disk * (1.0 - cut) * moonA;
    col += vec3(0.30, 0.52, 0.62) * exp(-md * 13.0) * 0.30 * moonA;
  }

  // High cloud: long combed streaks, lit from the sun side.
  if (d.y > -0.02) {
    vec2 cp = d.xz / (d.y + 0.13);
    vec2 drift = uTime * vec2(0.0012, 0.0021) + uEyeWorld * 0.0000045;
    float a = texture2D(uNoise, cp * vec2(0.055, 0.16) + drift).a;
    float b = texture2D(uNoise, cp * vec2(0.021, 0.034) + drift * 0.6 + 0.4).r;
    float cov = uSkyMix.z;
    float c = smoothstep(0.62 - cov * 0.28, 0.86 - cov * 0.2, a * 0.62 + b * 0.62);
    c *= smoothstep(0.0, 0.16, d.y) * (0.35 + 0.65 * cov);
    float toSun = pow(max(dot(d, uSunDir), 0.0), 5.0);
    vec3 cc = mix(uHorizon * 0.72 + uSky * 0.36, uGlow * 1.12, 0.22 + 0.62 * toSun);
    col = mix(col, cc, c * 0.62 * (1.0 - 0.55 * uSkyMix.x) * (1.0 - 0.8 * uFog.w));
  }

  // Cloud banks standing far out to where the sea went. Lit from the sun's side, hollowed with sky.
  if (e > -0.01 && e < 0.36) {
    vec2 az = normalize(d.xz), q = vec2(atan(d.x, -d.z) / 6.2831853, e);
    float in0 = bank(q, az, uSkyMix.z);
    if (in0 > 0.0) {
      vec2 sq = vec2(atan(uSunDir.x, -uSunDir.z) / 6.2831853, max(dot(uSunDir, PLANE_N), 0.12)) - q;
      sq.x = fract(sq.x + 0.5) - 0.5;
      float in1 = bank(q + normalize(sq) * vec2(0.004, 0.018), az, uSkyMix.z);
      float edge = smoothstep(-0.030, 0.030, in0 - in1), rim = smoothstep(0.022, 0.0, in0);
      vec3 body = mix(uSky * 0.36 + uFogNear * 0.22 + uHorizon * 0.34, uHorizon * 0.60 + uGlow * 0.40, edge);
      float near = pow(max(dot(d, uSunDir), 0.0), 6.0);
      body += uGlow * uFog.z * (rim * (0.06 + 0.60 * near) + near * 0.05);
      vec3 hz = skyGrad(normalize(d - PLANE_N * (e - 0.012)));
      col = mix(col, mix(hz, body, smoothstep(0.0, 0.13, e) * 0.72 + 0.10), smoothstep(0.0, 0.014, in0) * (1.0 - 0.85 * uFog.w));
    }
  }

  // The far country: drowned stacks and dune seas, three deep.
  if (e < 0.16 && e > -0.12) {
    vec3 clear = col;
    vec2 az = normalize(d.xz);
    float st;
    vec3 hz = skyGrad(normalize(d - PLANE_N * (e - 0.012)));
    float n = range(az, 15000.0, 30000.0, 0.13, st);
    float top = -0.010 + n * 0.055 + st * 0.052;
    col = mix(col, mix(hz, uFogNear, 0.20), smoothstep(0.0016, -0.0016, e - top));
    n = range(az, 9000.0, 21000.0, 0.57, st);
    top = -0.018 + n * 0.055 + st * 0.060;
    col = mix(col, mix(hz, uFogNear, 0.36), smoothstep(0.0018, -0.0018, e - top));
    n = range(az, 5600.0, 16000.0, 0.81, st);
    top = -0.024 + n * 0.046;
    float a = smoothstep(0.002, -0.002, e - top);
    col = mix(col, mix(mix(hz, uFogNear, 0.44), hz, smoothstep(0.0, -0.05, e - top)), a);
    col = mix(col, clear, uFog.w * 0.94);
  }
  // A storm stands up off the ground: slow brown billows, thinning toward the top of the sky.
  if (uFog.w > 0.01) {
    vec2 q = vec2(atan(d.x, -d.z) / 6.2831853, e);
    float roll = texture2D(uCrust, q * vec2(2.0, 0.55) + uTime * vec2(0.0040, -0.0022)).a * 0.62 + texture2D(uCrust, q * vec2(5.0, 1.5) + uTime * vec2(0.0110, -0.0050)).a * 0.38;
    float wall = smoothstep(0.95, 0.10, e) * uFog.w, up = smoothstep(0.0, 0.22, e);
    vec3 hz = skyGrad(normalize(d - PLANE_N * (e - 0.012)));
    col = mix(col, mix(hz, hz * vec3(0.74, 0.66, 0.64) + uGlow * 0.03, smoothstep(0.62, 0.30, roll) * up), wall * 0.86);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

export class Sky {
  readonly mesh: Mesh;
  private mat: ShaderMaterial;
  constructor() {
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 1, 3, -1, 1, -1, 3, 1]), 3));
    this.mat = new ShaderMaterial({
      vertexShader: /* glsl */ `varying vec3 vDir; uniform mat4 uInv;
        void main() { vec4 p = uInv * vec4(position.xy, 1.0, 1.0); vDir = p.xyz / p.w; gl_Position = vec4(position.xy, 1.0, 1.0); }`,
      fragmentShader: FRAG,
      uniforms: { ...U, uInv: { value: new Matrix4() }, uMoonDir: { value: new Vector3() }, uSunTrue: { value: new Vector3() } },
      depthWrite: false, depthTest: true,
    });
    this.mesh = new Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1000; // after opaque geometry, so hidden sky costs nothing
  }
  update(cam: PerspectiveCamera, sun: Vector3, moon: Vector3) {
    // Inverse of projection * rotation-only view: directions, not positions.
    const inv = this.mat.uniforms.uInv.value as Matrix4;
    const rot = cam.matrixWorld.clone().setPosition(0, 0, 0);
    inv.multiplyMatrices(rot, cam.projectionMatrixInverse);
    (this.mat.uniforms.uMoonDir.value as Vector3).copy(moon);
    (this.mat.uniforms.uSunTrue.value as Vector3).copy(sun);
  }
}
