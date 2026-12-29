/** One material for every solid thing: riders, wood, bone, stone. Same light, same air, sand settles on all of it. */
import { DoubleSide, FrontSide, ShaderMaterial, type IUniform } from "three";
import { TERRAIN_GLSL, type TerrainUniforms } from "../world/terrainGLSL.ts";
import { COMMON_GLSL, SHADOW_GLSL, U } from "./shared.ts";

export interface SurfaceOptions {
  /** Sand gathers at the foot and on ledges. Needs terrain uniforms. */
  sanded?: TerrainUniforms;
  /** Vertices sway in the wind in proportion to height. A number says how willingly. */
  sway?: boolean | number;
  /** A pennant: streams from x = 0. */
  flag?: boolean;
  /** Shrinks away before this distance, so small things never pop. */
  farFade?: number;
  doubleSide?: boolean;
  /** Light passes through (cloth, sails, membranes). */
  thin?: number;
  /** Polished: catches the sun and mirrors the sky, 0..1. */
  gloss?: number;
  /** Sea glass: the sand shows through and the edges hold the light. */
  glass?: boolean;
  /** A painted top, laid over the vertex colours. Set `uArt` and give the geometry `aArt`. */
  art?: boolean;
  /** Fades out close to the camera instead of filling the screen. */
  nearFade?: boolean;
  uniforms?: Record<string, IUniform>;
}

export const surface = (o: SurfaceOptions = {}) => {
  const defines: Record<string, number | string> = {};
  if (o.sanded) defines.SANDED = 1;
  if (o.sway) defines.SWAY = Number(o.sway).toFixed(1);
  if (o.flag) defines.FLAG = 1;
  if (o.farFade) defines.FARFADE = o.farFade.toFixed(1);
  if (o.thin) defines.THIN = o.thin.toFixed(2);
  if (o.nearFade) defines.NEARFADE = 1;
  if (o.gloss) defines.GLOSS = o.gloss.toFixed(2);
  if (o.glass) defines.GLASS = 1;
  if (o.art) defines.ART = 1;
  return new ShaderMaterial({
    side: o.doubleSide ? DoubleSide : FrontSide,
    defines,
    uniforms: { ...U, ...(o.sanded ? o.sanded.all : {}), uGlowK: { value: 1 }, ...(o.art ? { uArt: { value: null } } : {}), ...(o.uniforms ?? {}) },
    vertexShader: /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
#ifdef SANDED
${TERRAIN_GLSL}
varying float vAbove;
#endif
uniform float uTime;
#ifdef FARFADE
uniform vec3 uEye;
#endif
attribute vec4 aCol;
#ifdef ART
attribute vec3 aArt; varying vec3 vArt;
#endif
varying vec4 vCol; varying vec3 vN, vPos, vLocal, vRaw;
void main() {
  vRaw = position;
  #ifdef ART
    vArt = aArt;
  #endif
  vec3 transformed = position;
  vec3 objectNormal = normal;
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <skinning_vertex>
  vLocal = position;
  #ifdef FLAG
    float along = position.x, ripple = uTime * 6.5 - along * 2.6 + instanceMatrix[3].x + instanceMatrix[3].z;
    transformed.z += sin(ripple) * 0.16 * along; transformed.y += sin(ripple * 0.7 + 1.0) * 0.07 * along - along * along * 0.03;
    objectNormal = normalize(vec3(cos(ripple) * 0.42 * along - sin(ripple) * 0.16, 0.0, 1.0));
  #endif
  #ifdef USE_INSTANCING
    #ifdef FARFADE
      transformed *= 1.0 - smoothstep(FARFADE * 0.7, FARFADE * 0.94, distance(instanceMatrix[3].xyz, uEye));
    #endif
    transformed = (instanceMatrix * vec4(transformed, 1.0)).xyz;
    objectNormal = mat3(instanceMatrix) * objectNormal;
    vLocal = position + instanceMatrix[3].xyz * 0.37;
  #endif
  vec4 wp = modelMatrix * vec4(transformed, 1.0);
  #ifdef SWAY
    float k = position.y * position.y;
    float ph = uTime * 1.3 + wp.x * 0.21 + wp.z * 0.17;
    wp.xyz += vec3(sin(ph) + 0.4 * sin(ph * 2.3 + position.y * 0.7), 0.0, cos(ph * 0.8) * 0.5 - 0.7) * k * 0.012 * SWAY;
  #endif
  #ifdef SANDED
    vAbove = wp.y - (ground(vec2(wp.x, -wp.z)).h.x + GRADE * wp.z);
  #endif
  vN = normalize(mat3(modelMatrix) * objectNormal);
  vCol = aCol;
  vPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`,
    fragmentShader: /* glsl */ `
${COMMON_GLSL}
${SHADOW_GLSL}
uniform vec3 uSandLit, uSandShade; uniform float uGlowK, uFill;
varying vec4 vCol; varying vec3 vN, vPos, vLocal, vRaw;
#ifdef SANDED
varying float vAbove;
#endif
#ifdef ART
varying vec3 vArt; uniform sampler2D uArt;
#endif
void main() {
  vec3 V = uEye - vPos; float dist = length(V); V /= dist;
  #ifdef NEARFADE
    if (dist < 3.2 && fract(52.9829 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584)))) > smoothstep(1.3, 3.2, dist)) discard;
  #endif
  vec3 N = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
  vec2 bake = bakeAt(vPos);
  float grain = 1.0;
  #ifdef SANDED
    if (vCol.a < -0.5) {
      // Stone: beds of sediment, each with its own tone and hardness, pitted by weather.
      float warp = texture2D(uNoise, vLocal.xz * 0.013).r * 2.6 + texture2D(uNoise, vLocal.xz * 0.05 + 0.4).g * 0.5;
      float bed = vRaw.y * 0.052 + warp * 0.05;
      float b0 = texture2D(uNoise, vec2(0.37, bed)).b, b1 = texture2D(uNoise, vec2(0.61, bed * 3.0)).g, b2 = texture2D(uNoise, vec2(0.61, bed * 3.0 + 0.012)).g;
      vec2 side = abs(N.x) > abs(N.z) ? vLocal.zy : vLocal.xy;
      float pit = texture2D(uNoise, side * 0.16).g, fine = 1.0 - smoothstep(30.0, 160.0, dist);
      grain = 0.70 + 0.30 * b1 + 0.22 * b0 + (pit - 0.5) * 0.55 * fine;
      N = normalize(N + vec3(0.0, (b1 - b2) * 5.0, 0.0) * (1.0 - abs(N.y)) + (pit - 0.5) * 0.5 * fine * vec3(N.z, 0.4, -N.x));
    }
  #endif
  float ndl = dot(N, uSunDir);
  float sh = propShadow(vPos + N * 0.06);
  // Tall things stand up out of dune shadow.
  float vis = mix(1.0, bake.x, uBakeRect.w);
  #ifdef SANDED
    vis = mix(vis, 1.0, smoothstep(2.0, 22.0, vAbove));
  #endif
  float key = vis * mix(1.0, uBakeRect.w, 0.75);
  float lit = smoothstep(-0.08, 0.5, ndl) * sh * key;
  vec3 alb = vCol.rgb * grain;
  #ifdef ART
    vec3 art = texture2D(uArt, vArt.xy).rgb;
    alb = mix(alb, art * art, step(0.5, vArt.z));
  #endif
  vec3 amb = uAmb * (0.78 + 0.30 * N.y) + uSandShade * 0.18 * max(-N.y, 0.0);
  #ifndef SANDED
    // Figures get a little sky fill so their colours read against the light.
    amb = amb * 1.22 + uSky * 0.10 + uFill * vec3(0.40, 0.37, 0.42) * (0.55 + 0.45 * max(dot(N, V), 0.0));
  #endif
  vec3 col = alb * (amb + uLight * lit * 1.02);
  #ifdef THIN
    float back = smoothstep(-0.05, 0.7, -ndl) * key;
    col += alb * (uLight * 0.75 + uGlow * 0.35) * back * THIN;
    col += alb * alb * uGlow * back * THIN * pow(max(dot(-V, uSunDir), 0.0), 3.0) * 1.4;
  #endif
  float fr = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
  col += (uGlow * 0.42 * pow(max(dot(-V, uSunDir), 0.0), 2.0) * uFog.z * (0.35 + 0.65 * key) + uSky * 0.10) * fr;
  #ifdef SANDED
    float nz = texture2D(uNoise, vLocal.xz * 0.11 + vLocal.y * 0.07).r;
    float nz2 = texture2D(uNoise, vLocal.xy * 0.045 + vLocal.z * 0.05).g;
    col *= 0.82 + 0.36 * nz2;
    float s = 1.0 - smoothstep(0.0, 0.5 + 2.4 * nz, vAbove);
    s = max(s, smoothstep(0.62, 0.90, N.y + (nz - 0.5) * 0.5) * (vCol.a < -0.5 ? 0.85 : 0.42)); // sand lies thick on stone, thin on everything else
    vec3 sand = mix(uSandShade * 0.95, uSandLit * 0.98, lit);
    col = mix(col, sand, s);
  #endif
  #ifdef GLASS
    // What is behind it, bent and stained, then the sky on its face.
    vec3 through = mix(uSandShade, uSandLit, 0.35 + 0.5 * key) * alb * 1.5;
    col = mix(col, through, 0.5 * (1.0 - fr)) + alb * uLight * key * 0.16;
  #endif
  #ifdef GLOSS
    vec3 H = normalize(uSunDir + V), R = reflect(-V, N);
    float nh = max(dot(N, H), 0.0), facing = 1.0 - max(dot(N, V), 0.0);
    vec3 mirror = R.y > 0.0 ? skyGrad(R) : mix(uSandShade, uSandLit, 0.5 * key);
    col = mix(col, mirror, GLOSS * (0.07 + 0.55 * pow(facing, 4.0)));
    col += uLight * lit * GLOSS * (pow(nh, 24.0) * 0.28 + pow(nh, 160.0) * 1.5);
  #endif
  col += alb * lamps(vPos, N) * 1.6;
  col += vCol.rgb * max(vCol.a, 0.0) * uGlowK * 1.7;
  gl_FragColor = vec4(applyFog(col, vPos), 1.0);
}`,
  });
};
