/** Terrain rendering: a quadtree of instanced patches displaced on the GPU, with crack-free morphing. */
import { BufferAttribute, DynamicDrawUsage, Frustum, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh, Box3, type PerspectiveCamera, ShaderMaterial, Vector3 } from "three";
import { SAND_GLSL } from "../gfx/sand.ts";
import { COMMON_GLSL, SHADOW_GLSL, U } from "../gfx/shared.ts";
import { GRADE } from "./terrain.ts";
import { TERRAIN_GLSL, type TerrainUniforms } from "./terrainGLSL.ts";

export interface DuneQuality { node: number; grid: number; range: number; ripples: boolean }

const MAX_NODES = 1400;

const VERT = /* glsl */ `
${TERRAIN_GLSL}
uniform vec3 uEye;
uniform float uRange0, uGrid;
attribute vec4 iNode; // local x, local z, size, level
varying vec3 vPos;
varying vec4 vG; // dx, dz, height over plane, morph
varying vec2 vBio;
void main() {
  float cell = iNode.z / uGrid;
  vec2 g = position.xy;
  vec2 w = iNode.xy + g * cell;
  float range = uRange0 * exp2(iNode.w);
  float m = clamp((distance(w, uEye.xz) - 0.8 * range) / (0.17 * range), 0.0, 1.0);
  w = iNode.xy + (g - fract(g * 0.5) * 2.0 * m) * cell;
  Ground gr = ground(vec2(w.x, -w.y));
  vPos = vec3(w.x, gr.h.x + GRADE * w.y, w.y);
  vG = vec4(gr.h.y, GRADE - gr.h.z, gr.h.x, m);
  vBio = vec2(gr.a, gr.b);
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
}`;

const FRAG = /* glsl */ `
${COMMON_GLSL}
${SHADOW_GLSL}
${SAND_GLSL}
varying vec3 vPos;
varying vec4 vG;
varying vec2 vBio;

void main() {
  vec3 V = uEye - vPos;
  float dist = length(V);
  V /= dist;
  vec3 G = normalize(vec3(-vG.x, 1.0, -vG.y)), N = G;
  vec2 wp = vPos.xz + uWorldOff;
  float steep = length(vG.xy);
  float salt = smoothstep(0.14, 0.42, -vBio.y), coral = smoothstep(0.14, 0.44, vBio.y);
  // Steep faces are fresh avalanches: too loose to hold a ripple.
  float slip = smoothstep(0.30, 0.50, steep) * (1.0 - salt);

  vec4 n1 = texture2D(uNoise, wp * (32.0 / 4096.0)), n2 = texture2D(uNoise, wp * (24.0 / 4096.0)), n3 = texture2D(uNoise, wp * (5.0 / 4096.0));
  float alb = 1.0, height = 0.5, grain = 0.0;
  vec2 bend = vec2(0.0);

#ifdef RIPPLES
  // Two sizes of ripple share one pattern. Noise and the shape of the dune bend the wind, so the lines bend too.
  // Long bends only: a tight one folds the pattern over itself and reads as wood grain.
  vec2 warp = (n3.rg - 0.5) * vec2(18.0, 22.0) + (n1.rg - 0.5) * 0.30 + vec2(0.0, vG.z * 0.16);
  float hold = (1.0 - slip) * (1.0 - 0.94 * salt) * (1.0 - 0.55 * coral);
  float big = (1.0 - smoothstep(60.0, 260.0, dist)) * hold * smoothstep(0.30, 0.62, n3.g + n2.r * 0.3);
  if (big > 0.01) {
    vec4 r = rippleAt((wp + warp + (n2.rg - 0.5) * 3.0) * (52.0 / 4096.0));
    bend += r.xy * 0.075 * big;
    alb *= 1.0 + (r.z - 0.45) * 0.05 * big;
  }
  float near = 1.0 - smoothstep(5.0, 40.0, dist);
  near *= near;
  if (near > 0.0) {
    float patchy = 0.22 + 0.98 * smoothstep(0.30, 0.62, n2.r * 0.6 + n1.g * 0.4);
    vec4 r = rippleAt((wp + warp) * (720.0 / 4096.0));
    float k = near * hold * patchy;
    bend += r.xy * (0.17 + 0.11 * (1.0 - smoothstep(4.0, 16.0, dist))) * k;
    height = mix(0.5, r.z, k);
    // Dark heavy grains settle in the troughs, pale ones ride the crests.
    alb *= 1.0 + (r.z - 0.42) * 0.13 * k;
    float fine = 1.0 - smoothstep(3.0, 17.0, dist);
    if (fine > 0.0) {
      vec4 g = texture2D(uRipple, wp * 1.25 + 0.37), g2 = texture2D(uRipple, wp.yx * 3.0);
      grain = (g.a + g2.a - 1.0) * fine;
      bend += (vec2(g.a, g2.a) - 0.5) * 0.14 * fine;
    }
  }
#endif
  // Slip faces: tongues of sand that ran and stopped.
  if (slip > 0.01) {
    float run = wp.y - wp.x * clamp(vG.x / max(abs(vG.y), 0.12), -1.2, 1.2) * 0.35;
    vec2 q = vec2(run * (24.0 / 4096.0) + n2.g * 0.06, wp.x * (211.0 / 4096.0) + n1.r * 0.05);
    float a = texture2D(uNoise, q).a, b = texture2D(uNoise, q + vec2(0.0, 0.006)).a, far = 1.0 - smoothstep(180.0, 700.0, dist);
    bend.x += (a - b) * 0.75 * slip * far * smoothstep(0.34, 0.62, n1.r);
    alb *= 1.0 + (a - 0.5) * 0.07 * slip * far;
  }
#ifdef RIPPLES
  // Salt crust: plates that dried, shrank and pushed each other up at the edges.
  if (salt > 0.01) {
    float far = 1.0 - smoothstep(60.0, 260.0, dist);
    vec2 q = (wp + (n1.rg - 0.5) * 3.4) * (176.0 / 4096.0);
    vec4 c = texture2D(uCrust, q);
    float ridge = 1.0 - smoothstep(0.0, 0.34, c.r), ex = texture2D(uCrust, q + vec2(0.003, 0.0)).r - c.r, ey = texture2D(uCrust, q + vec2(0.0, 0.003)).r - c.r;
    bend += vec2(ex, ey) * -0.62 * ridge * salt * far * (0.35 + 0.65 * smoothstep(0.3, 0.6, n2.r));
    alb *= 1.0 + salt * ((c.g - 0.5) * 0.10 * (0.4 + 0.6 * far) + ridge * 0.13 * far - smoothstep(0.10, 0.0, c.r) * 0.16 * far);
  }
  // Coral ground: broken shell trodden into the sand.
  if (coral > 0.01 && dist < 70.0) {
    vec4 c = texture2D(uCrust, wp * (640.0 / 4096.0)), c2 = texture2D(uCrust, wp.yx * (212.0 / 4096.0) + 0.3);
    float bits = max(c.b, c2.b) * coral * smoothstep(0.36, 0.66, n1.g + 0.12) * (1.0 - smoothstep(24.0, 70.0, dist));
    alb *= 1.0 + bits * (0.55 - 0.8 * step(0.86, c2.b));
    bend += vec2(c.b - 0.2, c2.b - 0.2) * 0.35 * bits;
  }
#endif
  // Broad undulation keeps middle distance from looking airbrushed.
  bend += (n2.rg - 0.5) * 0.09 * (1.0 - smoothstep(200.0, 900.0, dist));
  N = normalize(N + vec3(bend.x, 0.0, bend.y));

  float lit;
  vec2 bake = bakeAt(vPos);
  vec3 col = sandLight(vPos, N, G, V, bake, propShadow(vPos), cloudShade(wp), lit);
  // Ripples shade their own troughs when the light is low.
  col *= 1.0 + (height - 0.5) * 0.22;

  // Colour drifts across the country: iron where it has lain long, pale where the wind is still sorting it.
  float iron = smoothstep(0.38, 0.72, n3.r) - smoothstep(0.62, 0.30, n3.g);
  vec3 tint = sandTint(vBio) * mix(vec3(1.0), iron > 0.0 ? vec3(1.05, 0.93, 0.84) : vec3(0.99, 1.02, 1.05), abs(iron) * 0.62);
  col *= tint * (alb + (n2.g - 0.5) * 0.10 * (1.0 - smoothstep(300.0, 1400.0, dist)));
  col *= 1.0 + grain * 0.17;
#ifdef RIPPLES
  // Glints: a few grains catch the light as you move.
  if (dist < 60.0) {
    vec2 gp = wp * 30.0;
    vec4 gn = texture2D(uNoise, floor(gp) / 256.0 + 0.5 / 256.0);
    float tw = fract(gn.b * 7.0 + dot(V, vec3(3.0, 5.0, 4.0)) * 1.6 + gn.r * 3.0);
    float gl = step(0.976 - 0.02 * salt, gn.b) * smoothstep(0.93, 1.0, tw) * smoothstep(0.5, 0.1, length(fract(gp) - 0.5));
    col += (uLight + uGlow) * gl * 1.15 * (0.25 + 0.75 * lit) * (1.0 - smoothstep(8.0, 34.0, dist));
  }
#endif
  // Sand running over the ground in long threads when the wind is up. They come in gusts, and they snake.
  float gust = smoothstep(0.34, 1.0, uSkyMix.w) * 0.6 + uFog.w * 0.75;
  if (gust > 0.02 && dist < 520.0) {
    float wave = smoothstep(0.34, 0.66, texture2D(uNoise, wp * (7.0 / 4096.0) + vec2(0.0, uTime * 0.021)).r + uFog.w * 0.12);
    float sway = (texture2D(uNoise, wp * (26.0 / 4096.0) + vec2(0.0, uTime * 0.034)).r - 0.5) * 11.0, run = uTime * (0.11 + 0.09 * uFog.w);
    float t0 = texture2D(uNoise, vec2(wp.y * (34.0 / 4096.0) + run, (wp.x + sway) * (74.0 / 4096.0))).a;
    float t1 = texture2D(uNoise, vec2(wp.y * (61.0 / 4096.0) + run * 2.3, (wp.x + sway * 0.7) * (133.0 / 4096.0) + 0.37)).a;
    float thread = smoothstep(0.50, 0.78, t0 * 0.6 + t1 * 0.55) * wave * gust * smoothstep(1.5, 9.0, dist) * (1.0 - smoothstep(260.0, 520.0, dist));
    // Lit like sand, but hanging just above it, so it catches a little more of the sun.
    col = mix(col, mix(uSandShade * 1.05, uSandLit * 1.10, 0.30 + 0.6 * lit) + uGlow * 0.07 * uFog.z, thread * 0.72);
  }

  col += col * lamps(vPos, N) * 2.2;

  // The ghost tide leaves a lit edge where it touches the sand.
  if (uTide.y > 0.001) {
    float wob = (texture2D(uNoise, wp * (40.0 / 4096.0) + uTime * 0.01).r - 0.5) * 3.0 + sin(uTime * 0.7 + wp.x * 0.05) * 0.25;
    float dd = vG.z - uTide.x - wob * 0.5;
    float wetness = 1.0 - smoothstep(-0.2, 1.6, dd);
    col = mix(col, col * vec3(0.42, 0.62, 0.72), wetness * uTide.y * 0.8);
    float line = exp(-abs(dd - 0.35) * 3.2) + 0.35 * exp(-abs(dd - 1.5 - 0.5 * sin(uTime * 0.4)) * 2.2);
    col += uTideCol * line * uTide.y * 0.55 * (1.0 - smoothstep(150.0, 900.0, dist) * 0.6);
  }
  gl_FragColor = vec4(applyFog(col, vPos), 1.0);
}`;

export class Dunes {
  readonly mesh: Mesh;
  readonly material: ShaderMaterial;
  private geo: InstancedBufferGeometry;
  private nodes = new Float32Array(MAX_NODES * 4);
  private attr: InstancedBufferAttribute;
  private count = 0;
  private q: DuneQuality;
  private levels: number;
  private frustum = new Frustum();
  private pm = new Matrix4();
  private box = new Box3();
  private ex = 0; private ez = 0; private ox = 0; private oz = 0;

  constructor(tu: TerrainUniforms, q: DuneQuality) {
    this.q = q;
    this.levels = Math.ceil(Math.log2(4600 / q.range));
    const n = q.grid, pos = new Float32Array((n + 1) * (n + 1) * 3);
    for (let y = 0, i = 0; y <= n; y++) for (let x = 0; x <= n; x++, i += 3) { pos[i] = x; pos[i + 1] = y; }
    const idx = new Uint16Array(n * n * 6);
    for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const a = y * (n + 1) + x, b = a + 1, c = a + n + 1, d = c + 1;
      // Alternate the diagonal so ridges in either direction hold up.
      if ((x + y) & 1) { idx[i++] = a; idx[i++] = c; idx[i++] = b; idx[i++] = b; idx[i++] = c; idx[i++] = d; }
      else { idx[i++] = a; idx[i++] = c; idx[i++] = d; idx[i++] = a; idx[i++] = d; idx[i++] = b; }
    }
    this.geo = new InstancedBufferGeometry();
    this.geo.setAttribute("position", new BufferAttribute(pos, 3));
    this.geo.setIndex(new BufferAttribute(idx, 1));
    this.attr = new InstancedBufferAttribute(this.nodes, 4);
    this.attr.setUsage(DynamicDrawUsage);
    this.geo.setAttribute("iNode", this.attr);
    this.material = new ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG,
      uniforms: { ...U, ...tu.all, uRange0: { value: q.range }, uGrid: { value: q.grid } },
      defines: q.ripples ? { RIPPLES: 1 } : {},
    });
    this.mesh = new Mesh(this.geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
  }

  get instances() { return this.count; }

  /** Eye in world space; origin is the current floating origin. */
  update(camera: PerspectiveCamera, eyeX: number, eyeZ: number, originX: number, originZ: number) {
    this.ex = eyeX; this.ez = eyeZ; this.ox = originX; this.oz = originZ;
    this.pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.pm);
    this.count = 0;
    const top = this.levels, size = this.q.node * 2 ** top, reach = this.q.range * 2 ** top;
    const x0 = Math.floor((eyeX - reach) / size), x1 = Math.floor((eyeX + reach) / size);
    const z0 = Math.floor((eyeZ - reach) / size), z1 = Math.floor((eyeZ + reach) / size);
    for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) this.visit(i * size, j * size, size, top);
    this.geo.instanceCount = this.count;
    this.attr.clearUpdateRanges();
    this.attr.addUpdateRange(0, this.count * 4);
    this.attr.needsUpdate = true;
  }

  private near(x: number, z: number, size: number) {
    const dx = Math.max(x - this.ex, 0, this.ex - x - size), dz = Math.max(z - this.ez, 0, this.ez - z - size);
    return dx * dx + dz * dz;
  }

  private visit(x: number, z: number, size: number, level: number) {
    const d2 = this.near(x, z, size);
    const reach = this.q.range * 2 ** level;
    if (level === this.levels && d2 > reach * reach) return;
    const lx = x - this.ox, lz = z - this.oz;
    this.box.min.set(lx, GRADE * lz - 34, lz);
    this.box.max.set(lx + size, GRADE * (lz + size) + 92, lz + size);
    if (!this.frustum.intersectsBox(this.box)) return;
    const inner = this.q.range * 2 ** (level - 1);
    if (level > 0 && d2 < inner * inner) {
      const h = size / 2;
      this.visit(x, z, h, level - 1);
      this.visit(x + h, z, h, level - 1);
      this.visit(x, z + h, h, level - 1);
      this.visit(x + h, z + h, h, level - 1);
      return;
    }
    if (this.count >= MAX_NODES) return;
    const i = this.count++ * 4;
    this.nodes[i] = lx; this.nodes[i + 1] = lz; this.nodes[i + 2] = size; this.nodes[i + 3] = level;
  }

  dispose() {
    this.geo.dispose();
    this.material.dispose();
  }
}
