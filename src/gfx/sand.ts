/**
 * What sand looks like up close, and how it takes light. The dunes and the tracks cut into them share this, so a
 * groove is the same sand as the slope around it.
 *
 * Ripples are grown, not drawn: random waves of nearly one length and nearly one direction are added together,
 * and where they fall out of step the crests fork and end, exactly as wind ripples do.
 */
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, UnsignedByteType } from "three";
import { mulberry, TAU } from "../core/math.ts";

const texture = (data: Uint8Array, n: number, aniso = 8) => {
  const t = new DataTexture(data, n, n, RGBAFormat, UnsignedByteType);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter;
  t.generateMipmaps = true; t.anisotropy = aniso; t.needsUpdate = true;
  return t;
};

/** In-place inverse FFT of `n` complex values `stride` apart. */
const ifft = (re: Float32Array, im: Float32Array, at: number, stride: number, n: number) => {
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) { const p = at + i * stride, q = at + j * stride; let t = re[p]; re[p] = re[q]; re[q] = t; t = im[p]; im[p] = im[q]; im[q] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = TAU / len, wr = Math.cos(a), wi = Math.sin(a), half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const p = at + (i + k) * stride, q = p + half * stride, xr = re[q] * cr - im[q] * ci, xi = re[q] * ci + im[q] * cr;
        re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
};

/** Ripple crests per tile. */
const WAVES = 30;
/** rg: slope, b: height, a: loose grains. One tile, repeats seamlessly. */
export const makeRipples = (n = 512) => {
  const r = mulberry(90417), re = new Float32Array(n * n), im = new Float32Array(n * n), M = WAVES * 2;
  const gauss = () => Math.sqrt(-2 * Math.log(1 - r() * 0.999999)) * Math.cos(TAU * r());
  for (let ky = 1; ky < M; ky++) for (let kx = -M; kx <= M; kx++) {
    // Waves run down the tile; a little spread in length, more in direction.
    const k = Math.hypot(kx, ky), a = Math.atan2(kx, ky), w = Math.exp(-(((k - WAVES) / 4.2) ** 2) - (a / 0.17) ** 2);
    const g1 = gauss(), g2 = gauss();
    if (w < 1e-3) continue;
    const i = ky * n + ((kx + n) % n);
    re[i] = g1 * w; im[i] = g2 * w;
  }
  for (let y = 0; y < n; y++) if (y < M) ifft(re, im, y * n, 1, n);
  for (let x = 0; x < n; x++) ifft(re, im, x, n, n);
  let mean = 0;
  for (let i = 0; i < n * n; i++) mean += Math.hypot(re[i], im[i]);
  mean /= n * n;
  const h = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) {
    const ph = Math.atan2(im[i], re[i]), amp = Math.min(1, Math.hypot(re[i], im[i]) / mean / 0.3);
    // Long gentle climb, short drop, crest a little sharper than the trough.
    const q = 0.5 + 0.5 * Math.sin(ph + 0.55 * Math.cos(ph));
    h[i] = q ** 1.25 * amp * amp * (3 - 2 * amp) + 0.4 * (1 - amp * amp * (3 - 2 * amp));
  }
  const d = new Uint8Array(n * n * 4), px = n / WAVES; // pixels per ripple
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, sx = h[y * n + ((x + 1) % n)] - h[y * n + ((x + n - 1) % n)], sy = h[((y + 1) % n) * n + x] - h[((y + n - 1) % n) * n + x];
    d[i * 4] = Math.max(0, Math.min(255, 127.5 + sx * px * 14)); d[i * 4 + 1] = Math.max(0, Math.min(255, 127.5 + sy * px * 14));
    d[i * 4 + 2] = 255 * h[i]; d[i * 4 + 3] = 255 * (r() * 0.65 + r() * 0.35);
  }
  return texture(d, n, 12);
};

/** r: salt plates (0 at a crack), g: one shade per plate, b: shell grit, a: soft billow for dust and mist. */
export const makeCrust = (n = 512) => {
  const r = mulberry(5521), C = 14, px = new Float32Array(C * C), py = new Float32Array(C * C), tone = new Float32Array(C * C), d = new Uint8Array(n * n * 4), grit = new Float32Array(n * n);
  for (let i = 0; i < C * C; i++) { px[i] = 0.12 + r() * 0.76; py[i] = 0.12 + r() * 0.76; tone[i] = r(); }
  for (let i = 0; i < 1500; i++) {
    const cx = r() * n, cy = r() * n, s = 1 + r() * r() * 3.4, a = r() * TAU, e = 0.4 + r() * 0.6, v = 0.5 + r() * 0.5;
    for (let y = -5; y <= 5; y++) for (let x = -5; x <= 5; x++) {
      const u = (x * Math.cos(a) + y * Math.sin(a)) / s, w = (-x * Math.sin(a) + y * Math.cos(a)) / (s * e), q = 1 - (u * u + w * w);
      if (q > 0) { const j = ((Math.floor(cy + y) + n) % n) * n + ((Math.floor(cx + x) + n) % n); grit[j] = Math.max(grit[j], Math.min(1, q * 1.6) * v); }
    }
  }
  const lat = [5, 11, 23, 47].map((c) => { const g = new Float32Array(c * c); for (let i = 0; i < c * c; i++) g[i] = r(); return { c, g }; });
  const soft = (x: number, y: number) => {
    let v = 0, w = 0.5;
    for (const { c, g } of lat) {
      const u = (x / n) * c, q = (y / n) * c, ix = Math.floor(u), iy = Math.floor(q);
      let fx = u - ix, fy = q - iy; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
      const A = g[(iy % c) * c + (ix % c)], B = g[(iy % c) * c + ((ix + 1) % c)], D = g[((iy + 1) % c) * c + (ix % c)], E = g[((iy + 1) % c) * c + ((ix + 1) % c)];
      v += w * (1 - Math.abs(2 * (A + (B - A) * fx + (D - A) * fy + (A - B - D + E) * fx * fy) - 1)); w *= 0.5;
    }
    return v;
  };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = (x / n) * C, v = (y / n) * C, ix = Math.floor(u), iy = Math.floor(v);
    let a = 9, b = 9, id = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const k = ((iy + j + C) % C) * C + ((ix + i + C) % C), q = Math.hypot(ix + i + px[k] - u, iy + j + py[k] - v);
      if (q < a) { b = a; a = q; id = k; } else if (q < b) b = q;
    }
    const i = (y * n + x) * 4;
    d[i] = 255 * Math.min(1, (b - a) * 3.2); d[i + 1] = 255 * tone[id]; d[i + 2] = 255 * grit[y * n + x]; d[i + 3] = 255 * Math.min(1, soft(x, y));
  }
  return texture(d, n);
};

/** Needs COMMON_GLSL and SHADOW_GLSL first. */
export const SAND_GLSL = /* glsl */ `
uniform vec3 uSandLit, uSandShade;
uniform sampler2D uRipple, uCrust;

/** Regions: coral shallows, salt pans, and everything between. */
vec3 sandTint(vec2 bio) {
  vec3 t = mix(vec3(1.0), vec3(1.05, 0.86, 0.82), smoothstep(0.08, 0.6, bio.y));
  t = mix(t, vec3(1.03, 1.05, 1.07), smoothstep(0.1, 0.5, -bio.y));
  return mix(t, vec3(1.04, 0.97, 0.84), smoothstep(0.1, 0.7, bio.x));
}

/**
 * N is the detailed normal, G the plain slope of the dune. bake is (sun reaches here, open sky), shadow the prop shadow.
 * Painted rather than measured: relief is exaggerated, shade is blue, and thin sand glows at the edge of shadow.
 */
vec3 sandLight(vec3 p, vec3 N, vec3 G, vec3 V, vec2 bake, float shadow, float cloud, out float lit) {
  // Relief is lit as if it were twice as steep. Real dunes at noon are flat; painted ones are not.
  vec3 Nx = normalize(vec3(N.x * 2.1, N.y, (N.z + 0.10) * 2.1));
  float ndl = dot(Nx, uSunDir), geo = dot(G, uSunDir);
  float vis = mix(1.0, bake.x, uBakeRect.w) * shadow;
  // Wrapped a little: sand glows past the terminator.
  lit = smoothstep(0.02, 0.80, ndl) * smoothstep(-0.16, 0.05, geo) * vis * cloud * mix(1.0, uBakeRect.w, 0.75);
  // Riding into the sun would flatten every dune to one tone, so a painter's key a third of a turn round the sky models form.
  vec3 key = normalize(vec3(uSunDir.x * 0.42 + uSunDir.z * 0.91, 0.42, uSunDir.z * 0.42 - uSunDir.x * 0.91));
  float form = smoothstep(-0.10, 0.86, dot(Nx, key));
  lit *= mix(0.42, 1.06, form);

  vec3 shade = uSandShade * (0.74 + 0.34 * N.y);
  // Hollows gather blue, crests gather light.
  float hollow = bake.y * 2.0 - 1.0;
  shade *= 1.0 + hollow * 0.24;
  shade *= 0.90 + 0.20 * form;
  shade = mix(shade, uSky * 0.62 + shade * 0.38, 0.22 * clamp(N.y, 0.0, 1.0));
  vec3 light = uSandLit * (0.90 + 0.16 * clamp(ndl, 0.0, 1.0) + 0.10 * max(hollow, -0.3));
  vec3 col = mix(shade, light, lit);
  // A saturated band right at the terminator, the way thin sand passes light.
  float band = lit * (1.0 - lit) * 4.0;
  col += uSandLit * uSandLit * vec3(0.34, 0.10, 0.03) * band * (0.35 + 0.65 * uFog.z) * 0.55;
  // Back-lit crests, and the silk of raked sand seen along the light.
  float toSun = max(dot(-V, uSunDir), 0.0), graze = 1.0 - clamp(dot(N, V), 0.0, 1.0);
  col += uGlow * graze * graze * graze * graze * toSun * toSun * 0.60 * (0.3 + 0.7 * vis) * uFog.z;
  return col;
}
float cloudShade(vec2 wp) {
  return 1.0 - 0.42 * uSkyMix.z * smoothstep(0.42, 0.68, texture2D(uNoise, (wp + uWind * uTime * -9.0) * (2.0 / 4096.0)).r) * uBakeRect.w;
}
/** Wind-blown ripple slope at a world point; tile in metres divides the world tile, so it never seams. */
vec4 rippleAt(vec2 q) { vec4 t = texture2D(uRipple, q); t.xy = (t.xy - 0.5) * 2.0; return t; }
`;
