// Directions, distances and walls. Pure functions: positions are {lat, lon}, bearings are degrees clockwise from true north.
const R = Math.PI / 180;
export const turn = (a, b) => Math.abs((((b - a) % 360) + 540) % 360 - 180);     // angle between two bearings, 0-180
export function bearing(a, b) {
  const y = Math.sin((b.lon - a.lon) * R) * Math.cos(b.lat * R);
  const x = Math.cos(a.lat * R) * Math.sin(b.lat * R) - Math.sin(a.lat * R) * Math.cos(b.lat * R) * Math.cos((b.lon - a.lon) * R);
  return (Math.atan2(y, x) / R + 360) % 360;
}
const POINTS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
export const side = (deg) => POINTS[Math.round(deg / 45) % 8];

// Metres east and north of `at`; good enough within a few kilometres.
export const flat = (at, p) => [(p.lon - at.lon) * 111320 * Math.cos(at.lat * R), (p.lat - at.lat) * 110574];
export const ahead = (at, deg, metres) => ({ lon: at.lon + metres * Math.sin(deg * R) / (111320 * Math.cos(at.lat * R)), lat: at.lat + metres * Math.cos(deg * R) / 110574 });

function gap([ax, ay], [bx, by]) {                    // distance from the origin to a wall
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(ax + t * dx, ay + t * dy);
}
function inside(ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > 0) !== (yj > 0) && 0 < (xj - xi) * -yi / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
// The building the spot is in or closest to, at most `reach` metres away. rings: outer rings as [[lon, lat], ...]
export function building(at, rings, reach = 25) {
  let best = null;
  for (const ring of rings) {
    const m = ring.map(([lon, lat]) => flat(at, { lon, lat }));
    let away = Infinity;
    for (let i = 1; i < m.length; i++) away = Math.min(away, gap(m[i - 1], m[i]));
    if (inside(m)) away = 0;
    if (away <= reach && (!best || away < best.away)) best = { away, ring, m };
  }
  return best;
}
// Which ways a building's walls face: [{faces, length, near}], longest first. Walls within 20 degrees count as one side.
export function walls(house) {
  const m = house.m, area = m.reduce((s, p, i) => { const q = m[(i + 1) % m.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0), out = [];
  for (let i = 1; i < m.length; i++) {
    const [ax, ay] = m[i - 1], [bx, by] = m[i], length = Math.hypot(bx - ax, by - ay);
    if (length < 2) continue;
    const f = area > 0 ? 1 : -1, faces = (Math.atan2(f * (by - ay), -f * (bx - ax)) / R + 360) % 360;
    const near = gap(m[i - 1], m[i]), same = out.find((w) => turn(w.faces, faces) <= 20);
    if (same) { if (length > same.longest) { same.faces = faces; same.longest = length; } same.length += length; same.near = Math.min(same.near, near); }
    else out.push({ faces, length, longest: length, near });
  }
  const top = Math.max(...out.map((w) => w.length), 0);
  return out.filter((w) => w.length >= Math.max(5, top * 0.2)).sort((a, b) => b.length - a.length);
}
// Where on the building a side or corner is, in metres from the spot: the closest fitting corner, or the middle of the longest wall.
export function placeOf(house, faces) {
  const m = house.m.slice(0, -1), area = m.reduce((s, p, i) => { const q = m[(i + 1) % m.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0), f = area > 0 ? 1 : -1;
  const edges = m.map((a, i) => { const b = m[(i + 1) % m.length], dx = b[0] - a[0], dy = b[1] - a[1]; return { a, b, dx, dy, length: Math.hypot(dx, dy), faces: (Math.atan2(f * dy, -f * dx) / R + 360) % 360 }; }).filter((e) => e.length >= 2);
  const is = (e, x) => turn(e.faces, x) <= 20;
  if (faces.length === 1) {
    const e = edges.filter((x) => is(x, faces[0])).sort((x, y) => y.length - x.length)[0];
    return e && [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2];
  }
  return edges.map((e, i) => [e, edges[(i + 1) % edges.length]])
    .filter(([e, g]) => ((is(e, faces[0]) && is(g, faces[1])) || (is(e, faces[1]) && is(g, faces[0]))) && f * (e.dx * g.dy - e.dy * g.dx) > 0)
    .map(([, g]) => g.a).sort((x, y) => Math.hypot(...x) - Math.hypot(...y))[0];
}
// A wall blocks what is behind it; along the wall itself the signal still gets by.
export const OPEN = 85;
export const open = (faces, deg) => faces.some((f) => turn(f, deg) <= OPEN);
const raw = (n) => Math.log2(1 + n.hears) + Math.log2(1 + n.heard);
// Every side, and every corner of two sides, with who is in front and what share of today's traffic that is.
// A relay you want to reach (want) counts as much as the busiest neighbour.
export function compare(sides, links) {
  const top = Math.max(1, ...links.map(raw)), weight = (n) => (n.want ? top : raw(n)), all = links.reduce((s, n) => s + weight(n), 0) || 1, spots = sides.map((w) => [w]);
  sides.forEach((a, i) => sides.slice(i + 1).forEach((b) => { const t = turn(a.faces, b.faces); if (t >= 45 && t <= 135) spots.push([a, b]); }));
  return spots.map((s) => {
    const faces = s.map((w) => w.faces), front = links.filter((n) => open(faces, n.dir));
    return { faces, corner: s.length > 1, front, behind: links.filter((n) => !open(faces, n.dir)), share: front.reduce((x, n) => x + weight(n), 0) / all };
  }).sort((a, b) => b.share - a.share || a.faces.length - b.faces.length);
}
