import assert from "node:assert/strict";
import test from "node:test";
import { index, spread, toLonLat, toWorld } from "../web/spread.js";

let seed = 5;
const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const item = (key, lon, lat, more) => ({ key, lon, lat, name: `Relay ${key}`, ...more });
const px = (got, z) => [...got.marks.map((m) => [m.item.name.length * 6.5, ...toWorld(...m.at, z)]), ...got.groups.map((g) => [44, ...toWorld(...g.at, z)])];
const country = Array.from({ length: 3000 }, (_, i) => { const town = i % 40; return item(String(i).padStart(4, "0"), 20 + (town % 8) + rnd() ** 2, 58 + town / 5 + rnd() ** 2 / 2); });

test("there and back", () => { const [lon, lat] = toLonLat(toWorld(24.9, 60.2, 9), 9); assert.ok(Math.abs(lon - 24.9) < 1e-9 && Math.abs(lat - 60.2) < 1e-9); });

test("nobody gets lost, and marks do not cover each other", () => {
  const ix = index(country);
  for (const z of [4, 6, 8, 10, 12, 14]) {
    const t = performance.now(), got = spread(ix, z), ms = performance.now() - t;
    assert.equal(got.marks.length + got.groups.reduce((a, g) => a + g.n, 0), 3000);
    const at = px(got, z);
    let covered = 0;
    at.forEach((a, i) => { if (at.some((b, j) => j !== i && Math.hypot(a[1] - b[1], a[2] - b[2]) < 20)) covered++; });
    console.log(`zoom ${z}: ${got.marks.length} marks, ${got.groups.length} numbers, ${covered} covered, ${ms.toFixed(0)} ms, furthest push ${Math.max(0, ...got.marks.map((m) => m.moved)).toFixed(0)} px`);
    assert.ok(covered <= at.length * 0.02, `${covered} of ${at.length} covered at zoom ${z}`);
    assert.ok(ms < 1500);
  }
});

test("the same map gives the same picture", () => assert.deepEqual(spread(index(country), 7), spread(index(country), 7)));

test("relays on one mast: a number from afar, all apart up close", () => {
  const mast = Array.from({ length: 12 }, (_, i) => item(`m${i}`, 24.9, 60.2)), ix = index(mast);
  assert.deepEqual(spread(ix, 9).groups.map((g) => g.n), [12]);
  const near = spread(ix, 15);
  assert.equal(near.groups.length, 0);
  const at = px(near, 15);
  for (let i = 0; i < 12; i++) for (let j = 0; j < i; j++) assert.ok(Math.abs(at[i][1] - at[j][1]) > 40 || Math.abs(at[i][2] - at[j][2]) > 35);
});

test("your own relay is never hidden inside a number", () => {
  const ix = index([...country, item("mine", 20.01, 58.01, { keep: true })]);
  for (const z of [3, 5, 9]) assert.ok(spread(ix, z).marks.some((m) => m.item.key === "mine" && m.moved < 60));
});

test("many wanted names at one spot: own stay near home, the rest go into numbers, nobody is lost", () => {
  const items = Array.from({ length: 60 }, (_, i) => ({ key: `k${String(i).padStart(2, "0")}`, name: `Relay number ${i}`, lat: 60.17 + (i % 8) * 0.01, lon: 24.9 + Math.floor(i / 8) * 0.01, keep: i < 3 ? true : i < 20 ? "soft" : false, rank: i < 3 ? 0 : i }));
  for (const z of [4, 6, 6.5, 8, 10]) {
    const { marks, groups } = spread(index(items), z);
    const shown = [...marks.map((m) => m.item.key), ...groups.flatMap((g) => g.items.map((x) => x.key))];
    assert.equal(shown.length, 60, `zoom ${z}`);
    assert.equal(new Set(shown).size, 60, `zoom ${z}`);
    const own = marks.filter((m) => m.item.keep === true);
    assert.equal(own.length, 3);
    assert.ok(Math.max(...marks.map((m) => m.moved)) < 110, `zoom ${z}: pushed ${Math.max(...marks.map((m) => m.moved))}`);
  }
});
