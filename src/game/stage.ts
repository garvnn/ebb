/** The desert as seen: scene, sky, light, streaming world and the frame that draws them. Knows no rules. */
import { Scene, Vector3, Vector4, WebGLRenderer } from "three";
import { PRESETS, type Quality, ResolutionGovernor } from "../core/quality.ts";
import { damp, smooth } from "../core/math.ts";
import { Motes, Particles } from "../gfx/particles.ts";
import { Pipeline } from "../gfx/pipeline.ts";
import { PropShadow } from "../gfx/shadow.ts";
import { initShared, U, WORLD_TILE } from "../gfx/shared.ts";
import { Atmosphere, type Weather } from "../world/atmosphere.ts";
import { DuneBake } from "../world/bake.ts";
import { DustDevils } from "../world/devils.ts";
import { Dunes } from "../world/dunes.ts";
import { Lamps, type LightView, MoonJellies, SeaGlass, SkyRays } from "../world/life.ts";
import { Places } from "../world/places.ts";
import { Sky } from "../world/sky.ts";
import { GRADE, Terrain } from "../world/terrain.ts";
import { TerrainUniforms } from "../world/terrainGLSL.ts";
import { TideSheet, World } from "../world/tide.ts";
import { weatherAt } from "../world/weather.ts";
import { ChaseCamera } from "./camera.ts";

const mod = (v: number, m: number) => ((v % m) + m) % m;

export class Stage {
  readonly gl: WebGLRenderer;
  readonly scene = new Scene();
  readonly eye = new ChaseCamera();
  readonly atmo = new Atmosphere();
  readonly weather: Weather = { dust: 0, cloud: 0.3, wind: 0.4, mist: 0 };
  readonly governor = new ResolutionGovernor();
  readonly lamps: Lamps;
  readonly rays = new SkyRays();
  readonly glass = new SeaGlass();
  readonly jellies = new MoonJellies();
  readonly places: Places;
  readonly devils: DustDevils;
  readonly world: World;
  terrain: Terrain;
  quality!: Quality;
  ps!: Particles;
  /** Floating origin: scene space = world space minus this. Keeps 32-bit floats honest at any distance. */
  ox = 0; oy = 0; oz = 0;
  time = 0;
  flash = 0;
  /** Test hooks. */
  weatherLock: Weather | null = null;
  stats = { triangles: 0, calls: 0 };
  private tu: TerrainUniforms;
  private sky = new Sky();
  private tide = new TideSheet(64);
  private dunes!: Dunes;
  private bake!: DuneBake;
  private shadow!: PropShadow;
  private pipe!: Pipeline;
  private motes!: Motes;
  private canvas: HTMLCanvasElement;
  private moved = true;
  private clock = 0;
  private sun = new Vector4();
  private v = new Vector3();

  constructor(canvas: HTMLCanvasElement, seed: number, quality: (gl: WebGL2RenderingContext) => Quality["name"]) {
    this.canvas = canvas;
    this.gl = new WebGLRenderer({ canvas, powerPreference: "high-performance", antialias: false, stencil: false, depth: false });
    this.gl.info.autoReset = false;
    this.gl.setPixelRatio(1);
    initShared();
    this.terrain = new Terrain(seed);
    this.tu = new TerrainUniforms(this.terrain);
    this.world = new World(this.terrain);
    const q = PRESETS[quality(this.gl.getContext() as WebGL2RenderingContext)];
    this.places = new Places(this.scene, this.terrain, this.tu, q.name === "low" ? 1250 : 1700, q.name !== "low");
    this.lamps = new Lamps(this.scene);
    this.devils = new DustDevils(this.scene);
    this.scene.add(this.sky.mesh, this.tide.mesh, this.glass.mesh, this.jellies.mesh, this.rays.mesh);
    this.setQuality(q.name);
    addEventListener("resize", () => this.resize());
    // Losing the context must not end the ride: three restores its objects, we refill what we baked.
    canvas.addEventListener("webglcontextrestored", () => this.bake.invalidate());
  }

  setQuality(name: Quality["name"]) {
    if (this.quality?.name === name) return;
    const q = (this.quality = PRESETS[name]);
    if (this.dunes) {
      this.scene.remove(this.dunes.mesh, this.ps.points, this.motes.points);
      for (const m of [this.dunes.mesh, this.ps.points, this.motes.points]) m.geometry.dispose();
      this.bake.dispose(); this.shadow.dispose(); this.pipe.dispose();
    }
    this.dunes = new Dunes(this.tu, q);
    this.bake = new DuneBake(this.tu, q.bake, 2048, q.bakeEvery);
    this.shadow = new PropShadow(q.shadow);
    this.pipe = new Pipeline(q.samples, q.bloom, q.shafts);
    this.ps = new Particles(q.particles);
    this.motes = new Motes(q.motes, this.ps.scale);
    this.scene.add(this.dunes.mesh, this.ps.points, this.motes.points);
    this.governor.scale = 1;
    this.resize();
  }

  /** Swaps the whole desert for another one. */
  setSeed(seed: number) {
    if (seed === this.terrain.seed) return;
    this.terrain = this.world.terrain = new Terrain(seed);
    this.tu.setTerrain(this.terrain);
    this.places.setTerrain(this.terrain);
    this.bake.invalidate();
    this.rays.reset();
    this.moved = true;
  }

  private high = (x: number, z: number) => this.terrain.height(x, z);

  resize() {
    const w = innerWidth, h = innerHeight, k = Math.min(devicePixelRatio || 1, this.quality.maxDpr) * this.governor.scale;
    this.gl.setSize(Math.max(2, Math.round(w * k)), Math.max(2, Math.round(h * k)), false);
    this.pipe.resize(this.canvas.width, this.canvas.height);
  }
  get aspect() { return innerWidth / Math.max(1, innerHeight); }

  /** Advances light, weather and tide. Must run before anything asks where the ground is. */
  air(clock: number) {
    this.clock = clock;
    const w = this.weatherLock ? Object.assign(this.weather, this.weatherLock) : weatherAt(this.terrain.seed, clock, this.atmo.tod, this.weather);
    this.atmo.update(clock, w);
    this.world.setTide(this.atmo.tod, clock);
    this.tide.update(this.world.presence);
    U.uSkyMix.value.w = w.wind;
  }

  private recentre(x: number, z: number) {
    if (Math.abs(x - this.ox) < 1536 && Math.abs(z - this.oz) < 1536) return;
    const nx = Math.round(x / 1024) * 1024, nz = Math.round(z / 1024) * 1024, ny = nz * GRADE;
    this.ps.shift(nx - this.ox, ny - this.oy, nz - this.oz);
    this.ox = nx; this.oy = ny; this.oz = nz;
    this.tu.setOrigin(nx, nz);
    this.bake.invalidate();
    U.uWorldOff.value.set(mod(nx, WORLD_TILE), mod(nz, WORLD_TILE));
    this.moved = true;
  }

  /** Streams the world around a rider and animates what lives in it. */
  live(x: number, y: number, z: number, vx: number, vz: number, dt: number, lights: LightView[], onTake: Parameters<SeaGlass["update"]>[9]) {
    this.time += dt;
    U.uTime.value = this.time;
    this.recentre(x, z);
    this.ps.eyeV.value.set(vx, 0, vz);
    const { ox, oy, oz, places, time } = this;
    places.update(x, z, ox, oy, oz, dt, this.moved);
    this.moved = false;
    this.devils.update(this.terrain.seed, this.clock, smooth(0.05, 0.4, this.atmo.sunElevation) * (1 - this.weather.dust), x, z, ox, oy, oz, this.high);
    places.devils = this.devils.now;
    this.glass.update(places, x, y, z, ox, oy, oz, time, dt, onTake);
    this.jellies.update(places, x, z, ox, oy, oz, time, dt);
    this.lamps.update(lights, ox, oy, oz, time, this.atmo.night, this.weather.dust, dt);
    this.rays.update(x, y, z, vx, vz, ox, oy, oz, time, dt);
    places.plant.uniforms.uGlowK.value = damp(places.plant.uniforms.uGlowK.value as number, 0.06 + this.atmo.night * 0.95, 1, dt);
    this.flash = damp(this.flash, 0, 3.4, dt);
  }

  /** Test hook: heights as the GPU computes them, with the world points they belong to. */
  probe(n: number, size: number) {
    const cx = this.eye.x - this.ox, cz = this.eye.z - this.oz, wx: number[] = [], wz: number[] = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { wx.push(this.ox + cx + ((i + 0.5) / n - 0.5) * size); wz.push(this.oz + cz + ((j + 0.5) / n - 0.5) * size); }
    return { n, wx, wz, heights: this.bake.probe(this.gl, cx, cz, n, size) };
  }

  draw(rx: number, ry: number, rz: number, speed: number) {
    const e = this.eye, c = e.cam, { gl, scene, ox, oy, oz, atmo } = this;
    c.position.set(e.x - ox, e.y - oy, e.z - oz);
    c.updateMatrixWorld();
    U.uEye.value.copy(c.position);
    U.uEyeWorld.value.set(mod(e.x, 1e5), mod(e.z, 1e5));
    this.ps.flush();
    this.ps.scale.value = this.canvas.height / (2 * Math.tan((c.fov * Math.PI) / 360));
    this.dunes.update(c, e.x, e.z, ox, oz);
    this.bake.update(gl, rx - ox, rz - oz, atmo.keyDir, atmo.keyStrength);
    this.sky.update(c, atmo.sunDir, atmo.moonDir);
    this.shadow.render(gl, scene, this.v.set(rx - ox + Math.sin(e.yaw) * 22, ry - oy, rz - oz - Math.cos(e.yaw) * 22), atmo.keyDir, atmo.keyStrength);
    const s = this.v.copy(atmo.sunDir).multiplyScalar(5000).add(c.position).project(c);
    this.sun.set(s.x * 0.5 + 0.5, s.y * 0.5 + 0.5, s.z < 1 && atmo.sunElevation > -0.12 ? 1 - this.weather.dust * 0.7 : 0, 0);
    this.pipe.final.uniforms.uSpeed.value = e.calm ? 0 : Math.min(1, speed / 45);
    this.pipe.final.uniforms.uFlash.value = this.flash;
    this.pipe.render(gl, scene, c, this.sun);
    this.stats.triangles = gl.info.render.triangles; this.stats.calls = gl.info.render.calls;
    gl.info.reset();
  }
}
