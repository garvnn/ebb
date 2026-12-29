/** Terrain rendering: a quadtree of instanced patches displaced on the GPU, with crack-free morphing. */
import { BufferAttribute, DynamicDrawUsage, Frustum, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh, Box3, type PerspectiveCamera, ShaderMaterial, Vector3 } from "three";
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
uniform vec3 uSandLit, uSandShade;
varying vec3 vPos;
varying vec4 vG;
varying vec2 vBio;

void main() {
  vec3 V = uEye - vPos;
  float dist = length(V);
  V /= dist;
  vec3 N = normalize(vec3(-vG.x, 1.0, -vG.y));
  float slope = 1.0 - N.y;
  vec2 wp = vPos.xz + uWorldOff;

  // Wind ripples. They bend around the dunes because the noise bends them, and they fade before they alias.
  float grain = 0.0;
#ifdef RIPPLES
  float rf = 1.0 - smoothstep(9.0, 46.0, dist);
  if (rf > 0.0) {
    vec4 n1 = texture2D(uNoise, wp * (8.0 / 4096.0) * 4.0);
    float ph = wp.y * 11.5 + (n1.r - 0.5) * 34.0 + vPos.x * 1.1 + vG.z * 1.6;
    float fine = 1.0 - smoothstep(4.0, 20.0, dist);
    float c = cos(ph) + 0.35 * cos(ph * 2.0 + 1.3);
    float amt = (0.045 * fine + 0.018) * rf * (1.0 - smoothstep(0.1, 0.24, slope)) * (0.35 + n1.g * 1.1);
    N = normalize(N + vec3((n1.g - 0.5) * 0.10 * rf, 0.0, c * amt));
    grain = (texture2D(uNoise, wp * 1.5).b - 0.5) * (1.0 - smoothstep(3.0, 26.0, dist));
  }
#endif
  // Broad undulation keeps middle distance from looking airbrushed.
  vec4 n2 = texture2D(uNoise, wp * (24.0 / 4096.0));
  N = normalize(N + vec3(n2.r - 0.5, 0.0, n2.g - 0.5) * 0.09 * (1.0 - smoothstep(200.0, 900.0, dist)));

  vec2 bake = bakeAt(vPos);
  // Relief is lit as if it were twice as steep. Real dunes at noon are flat; painted ones are not.
  vec3 Nx = normalize(vec3(N.x * 2.1, N.y, (N.z + 0.10) * 2.1));
  float ndl = dot(Nx, uSunDir);
  float geo = dot(normalize(vec3(-vG.x, 1.0, -vG.y)), uSunDir);
  float cloudSh = 1.0 - 0.42 * uSkyMix.z * smoothstep(0.42, 0.68, texture2D(uNoise, (wp + uWind * uTime * -9.0) * (2.0 / 4096.0)).r) * uBakeRect.w;
  float vis = mix(1.0, bake.x, uBakeRect.w) * propShadow(vPos) ;
  // Wrapped a little: sand glows past the terminator.
  float lit = smoothstep(0.02, 0.80, ndl) * smoothstep(-0.16, 0.05, geo) * vis * cloudSh * mix(1.0, uBakeRect.w, 0.75);

  // Riding into the sun would flatten every dune to one tone, so a painter's key a third of a turn round the sky models form.
  vec3 key = normalize(vec3(uSunDir.x * 0.42 + uSunDir.z * 0.91, 0.42, uSunDir.z * 0.42 - uSunDir.x * 0.91));
  float form = smoothstep(-0.10, 0.86, dot(Nx, key));
  lit *= mix(0.46, 1.06, form);

  // Regions: coral shallows, salt pans, and everything between.
  vec3 coral = vec3(1.05, 0.86, 0.82), salt = vec3(1.02, 1.04, 1.05), ochre = vec3(1.04, 0.97, 0.84);
  vec3 tint = mix(vec3(1.0), coral, smoothstep(0.08, 0.6, vBio.y));
  tint = mix(tint, salt, smoothstep(0.1, 0.6, -vBio.y));
  tint = mix(tint, ochre, smoothstep(0.1, 0.7, vBio.x));

  vec3 shade = uSandShade * (0.74 + 0.34 * N.y);
  // Hollows gather blue, crests gather light.
  float hollow = bake.y * 2.0 - 1.0;
  shade *= 1.0 + hollow * 0.22;
  shade = mix(shade, uSky * 0.62 + shade * 0.38, 0.20 * clamp(N.y, 0.0, 1.0));
  vec3 light = uSandLit * (0.90 + 0.16 * clamp(ndl, 0.0, 1.0) + 0.10 * max(hollow, -0.3));
  vec3 col = mix(shade, light, lit);
  // A saturated band right at the terminator, the way thin sand passes light.
  float band = lit * (1.0 - lit) * 4.0;
  col += uSandLit * uSandLit * vec3(0.34, 0.10, 0.03) * band * (0.35 + 0.65 * uFog.z) * 0.55;
  // Back-lit crests.
  float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0) * pow(max(dot(-V, uSunDir), 0.0), 2.0);
  col += uGlow * rim * 0.55 * (0.3 + 0.7 * vis) * uFog.z;
  col *= tint;
  col *= 1.0 + grain * 0.10;
#ifdef RIPPLES
  // Glints: a few grains catch the light as you move.
  if (dist < 60.0) {
    vec2 gp = wp * 30.0;
    vec4 gn = texture2D(uNoise, floor(gp) / 256.0 + 0.5 / 256.0);
    float tw = fract(gn.b * 7.0 + dot(V, vec3(3.0, 5.0, 4.0)) * 1.6 + gn.r * 3.0);
    float gl = step(0.982, gn.b) * smoothstep(0.93, 1.0, tw) * smoothstep(0.5, 0.1, length(fract(gp) - 0.5));
    col += (uLight + uGlow) * gl * 1.1 * (0.25 + 0.75 * lit) * (1.0 - smoothstep(8.0, 34.0, dist));
  }
#endif
  // Sand smoking off the ground in long threads when the wind is up.
  float wind = uFog.w * 0.9 + 0.12;
  vec2 sp = wp * vec2(1.0 / 26.0, 1.0 / 210.0);
  float smoke = texture2D(uNoise, vec2(sp.y * 1.0 + uTime * 0.075 * (1.0 + uFog.w), sp.x)).a * texture2D(uNoise, wp * (12.0 / 4096.0) + vec2(0.0, uTime * 0.03)).r;
  smoke = smoothstep(0.30, 0.52, smoke) * wind * smoothstep(10.0, 50.0, dist);
  col = mix(col, mix(uSandShade, uSandLit, 0.35 + 0.5 * lit) * 1.12 + uGlow * 0.05, smoke * 0.7);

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
