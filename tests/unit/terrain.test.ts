import test from "node:test";
import assert from "node:assert/strict";
import { GRADE, newSample, Terrain } from "../../src/world/terrain.ts";

test("same seed gives the same world, different seeds do not", () => {
  const a = new Terrain(12), b = new Terrain(12), c = new Terrain(13);
  let diff = 0;
  for (let i = 0; i < 200; i++) {
    const x = i * 91.7 - 4000, z = -i * 333.3;
    assert.equal(a.height(x, z), b.height(x, z));
    diff += Math.abs(a.height(x, z) - c.height(x, z));
  }
  assert.ok(diff / 200 > 5);
});

test("analytic slopes match finite differences", () => {
  const t = new Terrain(99), o = newSample(), e = 0.01;
  for (let i = 0; i < 2000; i++) {
    const x = Math.sin(i * 12.9) * 9000, z = -Math.abs(Math.sin(i * 4.1)) * 90000;
    t.sample(x, z, o);
    const { dx, dz } = o;
    const fx = (t.height(x + e, z) - t.height(x - e, z)) / (2 * e), fz = (t.height(x, z + e) - t.height(x, z - e)) / (2 * e);
    assert.ok(Math.abs(fx - dx) < 2e-2 && Math.abs(fz - dz) < 2e-2, `at ${x},${z}: ${fx} ${dx} / ${fz} ${dz}`);
  }
});

test("the world keeps descending and slopes stay rideable", () => {
  const t = new Terrain(5), o = newSample();
  let steep = 0, n = 0;
  for (let z = 0; z > -60000; z -= 7) {
    t.sample(300, z, o);
    assert.ok(Math.abs(o.y - z * GRADE) < 140);
    if (Math.hypot(o.dx, o.dz) > 1) steep++;
    n++;
  }
  assert.ok(steep / n < 0.02, `too much terrain above 45 degrees: ${(100 * steep / n).toFixed(1)}%`);
});
