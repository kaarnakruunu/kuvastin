import assert from "node:assert/strict";
import test from "node:test";
import { ahead, bearing, building, compare, open, placeOf, side, turn, walls } from "../web/geo.js";

const at = { lat: 60.2, lon: 24.9 };
test("bearings", () => {
  assert.ok(Math.abs(bearing(at, { lat: 60.3, lon: 24.9 })) < 0.01);
  assert.ok(Math.abs(bearing(at, { lat: 60.2, lon: 25 }) - 90) < 0.1);
  assert.ok(Math.abs(bearing(at, ahead(at, 235, 500)) - 235) < 0.5);
  assert.equal(side(350), "north"); assert.equal(side(235), "south-west");
  assert.equal(turn(350, 10), 20); assert.equal(turn(10, 350), 20);
});
// 40 x 20 m house whose long sides face 235 and 55 degrees, the spot is its western corner
const p = (d, m, from = at) => ahead(from, d, m), c = [at, p(145, 40), p(55, 20, p(145, 40)), p(55, 20)].map((x) => [x.lon, x.lat]);
for (const [name, ring] of [["one way round", [...c, c[0]]], ["the other way round", [...c, c[0]].toReversed()]]) test(`walls, drawn ${name}`, () => {
  const w = walls(building(at, [ring]));
  assert.deepEqual(w.map((x) => Math.round(x.faces)).sort((a, b) => a - b), [55, 145, 235, 325]);
  assert.deepEqual(w.filter((x) => x.near < 1).map((x) => Math.round(x.faces)).sort((a, b) => a - b), [235, 325]);
  assert.ok(Math.abs(w[0].length - 40) < 0.5);
});
test("a relay you want to reach counts like the busiest one", () => {
  const w = walls(building(at, [[...c, c[0]]])), links = [{ dir: 145, hears: 2000, heard: 2000 }], wish = { dir: 250, hears: 0, heard: 0 };
  assert.equal(Math.round(compare(w, links).find((x) => !x.corner).faces[0]), 145);
  const both = compare(w, [...links, { ...wish, want: true }]);
  assert.ok(both[0].corner && both[0].share === 1);
  assert.equal(both.find((x) => !x.corner).share, 0.5);
});
test("where a corner and a wall are", () => {
  const house = building(at, [[...c, c[0]]]), near = (got, want) => assert.ok(Math.hypot(got[0] - want[0], got[1] - want[1]) < 0.5, `${got} is not ${want}`);
  const m = (deg, d) => [d * Math.sin(deg * Math.PI / 180), d * Math.cos(deg * Math.PI / 180)];
  near(placeOf(house, [235, 325]), [0, 0]);
  near(placeOf(house, [235, 145]), m(145, 40));
  near(placeOf(house, [235]), m(145, 20));
});
test("no building close by", () => assert.equal(building(p(0, 300), [[...c, c[0]]]), null));
test("a corner sees both sides, a wall only its own", () => {
  const w = walls(building(at, [[...c, c[0]]]));
  const links = [{ dir: 178, hears: 2000, heard: 3000 }, { dir: 39, hears: 0, heard: 58 }, { dir: 81, hears: 1261, heard: 1422 }];
  const r = compare(w, links), wall = r.find((x) => !x.corner && Math.round(x.faces[0]) === 235);
  assert.deepEqual(wall.front.map((n) => n.dir), [178]);
  assert.ok(r[0].corner && r[0].share === 1);
  assert.ok(!open([325], 178));
});
