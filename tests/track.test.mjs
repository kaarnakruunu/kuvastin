import test from "node:test";
import assert from "node:assert/strict";
import { align, csv, faded, hourShift, LIFE, parse, remember, silences, trimmed, when, whereAt } from "../web/track.js";

const T = 1798145000, road = (n, step = 5, speed = 10) => Array.from({ length: n }, (_, i) => ({ t: T + i * step, lat: 60.2, lon: 24.9 + (i * step * speed) / 55660, acc: 5, part: 0, ok: null }));

test("times: seconds, milliseconds, zones, none", () => {
  assert.equal(when(T).t, T); assert.equal(when(T * 1000).t, T); assert.equal(when("5"), null); assert.equal(when("nonsense"), null);
  assert.deepEqual(when("2026-12-24T12:03:05Z"), { t: Date.parse("2026-12-24T12:03:05Z") / 1000, loose: false });
  assert.equal(when("2026-12-24 12:03:05.123456+02:00").t, Date.parse("2026-12-24T10:03:05.123Z") / 1000);
  assert.equal(when("2026-12-24 12:03:05").loose, true);
});
test("quoted commas in a table", () => assert.deepEqual(csv('a,"b, ""c"""\n1,2\n'), [["a", 'b, "c"'], ["1", "2"]]));
test("MeshCore Wardrive table: tries and missing zone", () => {
  const got = parse("id,lat,lon,timestamp,geohash,rssi,snr,pingSuccess,path\n1,60.17,24.94,2026-12-24T14:03:05.000,u,-97,6,true,4e\n2,60.18,24.94,2026-12-24T14:03:35.000,u,,,false,\n");
  assert.equal(got.points.length, 2); assert.equal(got.loose, true); assert.deepEqual(got.tries.map((x) => x.ok), [true, false]);
});
test("MeshMapper file: TX with and without an echo, others are positions only", () => {
  const got = parse(JSON.stringify({ pings: [{ type: "TX", lat: 60, lon: 24, timestamp: T, heard_repeats: "None" }, { type: "TX", lat: 60, lon: 24, timestamp: T + 30, heard_repeats: "4e(12.25)" }, { type: "RX", lat: 60, lon: 24, timestamp: T + 40 }] }));
  assert.deepEqual(got.points.map((x) => x.ok), [false, true, null]); assert.equal(got.loose, false);
});
test("WiGLE's first line is skipped, poor fixes are dropped", () => {
  const got = parse("WigleWifi-1.6,app=x\nMAC,SSID,FirstSeen,CurrentLatitude,CurrentLongitude,AccuracyMeters\na,b,2026-12-24 12:00:00,60.1,24.9,4\na,b,2026-12-24 12:00:05,60.1,24.9,400\n");
  assert.equal(got.points.length, 1);
});
test("files that cannot be lined up say why", () => {
  assert.throws(() => parse("a,b\n1,2\n"), /latitude/); assert.throws(() => parse("lat,lon\n60,24\n"), /time/);
  assert.throws(() => parse('{"type":"FeatureCollection","features":[{"type":"Feature","geometry":{"type":"Point","coordinates":[24,60]},"properties":{}}]}'), /no time/);
});
test("a position between two fixes, with its uncertainty", () => {
  const p = whereAt(road(10), T + 7.5);
  assert.ok(Math.abs(p.lon - (24.9 + 75 / 55660)) < 1e-6); assert.ok(p.err >= 30 && p.err <= 40);       // 5 m fix + 3 s at 10 m/s
});
test("no guess outside the track, across a break, or in a long gap at speed", () => {
  assert.equal(whereAt(road(10), T - 30), null);
  const broken = [...road(3), { ...road(1)[0], t: T + 60, part: 1 }];
  assert.equal(whereAt(broken, T + 40), null);
  assert.equal(whereAt([road(1)[0], { t: T + 300, lat: 60.25, lon: 24.9, acc: 5, part: 0 }], T + 150), null);
  assert.ok(whereAt([road(1)[0], { ...road(1)[0], t: T + 300 }], T + 150));                              // parked: the same place all the time
});
test("a file in local time is shifted by whole hours, but only when one shift fits", () => {
  const pings = [10, 20, 30, 40].map((s) => ({ t: T + 7200 + s }));
  assert.equal(hourShift(road(10), pings), 7200); assert.equal(hourShift(road(10), [{ t: T + 5 }, { t: T + 9 }]), 0); assert.equal(hourShift(road(10), []), 0);
  const long = road(6 * 720);                                                                           // six hours of track: several shifts fit equally well
  assert.equal(hourShift(long, pings.map((p) => ({ t: p.t + 8 * 3600 }))), 0);
});
test("messages outside the track are counted, not placed", () => {
  const got = align(road(10), [{ t: T + 5 }, { t: T + 9000 }]);
  assert.equal(got.placed.length, 1); assert.equal(got.outside, 1);
});
test("a silent stretch needs time and distance", () => {
  const pts = road(400), at = (s) => ({ t: T + s, ...whereAt(pts, T + s) }), sent = [0, 30, 60, 90, 120, 150, 900, 930].map(at);
  const got = silences(pts, sent);
  assert.equal(got.usual, 30); assert.equal(got.gaps.length, 1); assert.ok(Math.abs(got.gaps[0].way - 7500) < 100);
  const parked = pts.map((p) => ({ ...p, lon: 24.9 }));
  assert.equal(silences(parked, sent).gaps.length, 0);
});
test("the ends of a track are cut before showing it to others", () => {
  const pts = road(100), got = trimmed(pts, [{ ...pts[2] }, { ...pts[50] }]);
  assert.equal(got.placed.length, 1); assert.ok(got.points.length < pts.length);
});
test("the trail keeps new places, not jitter, and forgets after a day", () => {
  let t = remember([], [T, 60.2, 24.9, 8]);
  t = remember(t, [T + 5, 60.20002, 24.9, 8]); assert.equal(t.length, 1);                                // 2 m: jitter
  t = remember(t, [T + 10, 60.2003, 24.9, 8]); assert.equal(t.length, 2);
  t = remember(t, [T + 20, 60.3, 24.9, 900]); assert.equal(t.length, 2);                                 // too uncertain
  t = remember(t, [T + 5, 60.4, 24.9, 8]); assert.equal(t.length, 2);                                    // older than the last one
  t = remember(t, [T + LIFE + 5, 60.2, 24.9, 8]); assert.equal(t.length, 2);
});
test("the trail fades slowly and is not joined over a pause", () => {
  const t = [[T, 60, 24, 5], [T + 60, 60.001, 24, 5], [T + 4000, 60.1, 24, 5]];
  assert.equal(faded(t, T + 60).length, 1); assert.equal(faded(t, T + 60)[0].left, 1);
  assert.ok(Math.abs(faded(t, T + 60 + LIFE / 2)[0].left - 0.5) < 1e-9); assert.equal(faded(t, T + 60 + LIFE).length, 0);
});
