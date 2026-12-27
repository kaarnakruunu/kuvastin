// Decides what a map shows where relays crowd: a number for a big group, single marks pushed apart for a small one.
// Pure function: positions in, positions out. Works in "world pixels" of one zoom level, so moving the map never reshuffles it.
import Supercluster from "./vendor/supercluster.js";

const TILE = 512, R = Math.PI / 180;
export const toWorld = (lon, lat, z) => { const s = TILE * 2 ** z, y = Math.sin(lat * R); return [(lon + 180) / 360 * s, (0.5 - Math.log((1 + y) / (1 - y)) / (4 * Math.PI)) * s]; };
export const toLonLat = ([x, y], z) => { const s = TILE * 2 ** z; return [x / s * 360 - 180, (2 * Math.atan(Math.exp(Math.PI * (1 - 2 * y / s))) - Math.PI / 2) / R]; };

const ICON = 24, LINE = 15, GAP = 3, REACH = 70;    // px: a mark, a line of text, air between neighbours, how far a mark may be pushed
export const ALL_APART = 15;                        // from this zoom on nothing is a number any more, however close

const markBox = (it, width) => ({ w: Math.max(ICON, it.name ? width(it.name) : 0) + GAP, up: ICON / 2 + 1, down: ICON / 2 + (it.name ? LINE + 2 : 1) });
const groupBox = (n) => ({ w: 48 + 4 * String(n).length, up: 22, down: 36 });

export function index(items) {
  const sc = new Supercluster({ radius: 64, extent: TILE, maxZoom: ALL_APART - 1, minPoints: 2 });
  sc.load(items.filter((x) => !x.keep).map((item) => ({ type: "Feature", geometry: { type: "Point", coordinates: [item.lon, item.lat] }, properties: { item } })));
  return { sc, kept: items.filter((x) => x.keep) };
}

function overlap(a, b) {
  const x = (a.box.w + b.box.w) / 2 - Math.abs(a.x - b.x), up = a.y < b.y ? a.box.down + b.box.up : a.box.up + b.box.down, y = up - Math.abs(a.y - b.y);
  return x > 0 && y > 0 ? [x, y] : null;
}
// Pairs that touch, or come within `slack` px of touching. A grid keeps it quick with thousands of marks.
function close(all, slack) {
  const cell = 140, grid = new Map(), out = [], id = (i, j) => i * 4194304 + j;
  for (const o of all) { o.i = Math.floor(o.x / cell); o.j = Math.floor(o.y / cell); const k = id(o.i, o.j), have = grid.get(k); if (have) have.push(o); else grid.set(k, [o]); }
  for (const a of all) for (let i = a.i - 1; i <= a.i + 1; i++) for (let j = a.j - 1; j <= a.j + 1; j++) for (const b of grid.get(id(i, j)) || []) {
    if (b.id > a.id && Math.abs(a.x - b.x) < (a.box.w + b.box.w) / 2 + slack && Math.abs(a.y - b.y) < 45 + slack) out.push([a, b]);
  }
  return out;
}
function relax(all, rounds) {
  let near = [];
  for (let r = 0; r < rounds; r++) {
    if (r % 8 === 0) near = close(all, 24);
    let any = false;
    for (const [a, b] of near) {
      const o = overlap(a, b);
      if (!o) continue;
      any = true;
      const sum = a.push + b.push, axis = o[0] < o[1] ? "x" : "y", by = Math.min(...o) + 0.5, way = a[axis] <= b[axis] ? 1 : -1;
      a[axis] -= way * by * a.push / sum; b[axis] += way * by * b.push / sum;
    }
    if (!any && r % 8 === 0) return;
    if (r < rounds * 0.6) for (const o of all) { o.x += (o.ax - o.x) * 0.06; o.y += (o.ay - o.y) * 0.06; }      // stay near the real place
  }
}

// -> { marks: [{item, at: [lon, lat], moved}], groups: [{n, items, at, zoom}] }
export function spread({ sc, kept }, z, width = (t) => t.length * 6.5) {
  const fan = z < 7 ? 3 : z < 9 ? 5 : 7, groups = [];
  let singles = kept.map((item) => ({ item }));
  for (const f of sc.getClusters([-180, -85, 180, 85], Math.floor(z))) {
    if (!f.properties.cluster) { singles.push({ item: f.properties.item }); continue; }
    const items = sc.getLeaves(f.properties.cluster_id, Infinity).map((x) => x.properties.item).sort((a, b) => (a.key < b.key ? -1 : 1));
    groups.push({ items, at: f.geometry.coordinates, id: f.properties.cluster_id, open: items.length <= fan });
  }
  let all = [];
  for (let turn = 0; turn < 8; turn++) {
    all = [];
    const add = (o, lon, lat, k) => {
      const [ax, ay] = toWorld(lon, lat, z), turnBy = k * 2.4;      // relays at the very same spot need different directions to leave in
      all.push({ ...o, id: all.length, ax, ay, x: ax + (k ? 2 * Math.cos(turnBy) : 0), y: ay + (k ? 2 * Math.sin(turnBy) : 0) });
    };
    singles.forEach(({ item }, k) => add({ item, push: item.keep ? 0.15 : 1, box: markBox(item, width) }, item.lon, item.lat, item.keep ? 0 : k + 1));
    for (const g of groups) {
      if (g.open) g.items.forEach((item, k) => add({ item, group: g, push: 1, box: markBox(item, width) }, item.lon, item.lat, k + 1));
      else add({ group: g, push: 0.4, box: groupBox(g.items.length) }, ...g.at, 0);
    }
    relax(all, 64);
    if (z >= ALL_APART || turn === 7) break;
    // keep: "soft" means: name it while there is room. When marks land too far from home, the less important half goes into the nearest number.
    const far = (o) => Math.hypot(o.x - o.ax, o.y - o.ay) > REACH, soft = all.filter((o) => o.item?.keep === "soft" && !o.group && far(o));
    if (!soft.length && all.some((o) => o.item?.keep && far(o))) soft.push(...all.filter((o) => o.item?.keep === "soft" && !o.group && all.some((p) => p.item?.keep && far(p) && Math.hypot(p.ax - o.ax, p.ay - o.ay) < REACH)));
    const drop = soft.sort((a, b) => (a.item.rank ?? 0) - (b.item.rank ?? 0)).slice(Math.floor(soft.length / 2));
    if (drop.length) {
      const gone = new Set(drop.map((o) => o.item));
      singles = singles.filter((s) => !gone.has(s.item));
      for (const o of drop) {
        const away = (g) => { const [x, y] = toWorld(...g.at, z); return Math.hypot(x - o.ax, y - o.ay); }, best = groups.filter((g) => away(g) < 90).sort((a, b) => away(a) - away(b))[0];
        if (best) { best.items = [...best.items, o.item]; best.open &&= best.items.length <= fan; } else groups.push({ items: [o.item], at: [o.item.lon, o.item.lat], open: true });
      }
      continue;
    }
    const shut = new Set(all.filter((o) => o.group?.open && o.group.items.length > 1 && far(o)).map((o) => o.group));
    for (const [a, b] of close(all, 0)) if (Math.min(...(overlap(a, b) || [0])) > 6) for (const o of [a, b]) if (o.group?.open && o.group.items.length > 1) shut.add(o.group);
    if (!shut.size) break;
    for (const g of shut) g.open = false;
  }
  const marks = [], out = [];
  for (const o of all) {
    if (o.item) marks.push({ item: o.item, at: toLonLat([o.x, o.y], z), moved: Math.hypot(o.x - o.ax, o.y - o.ay) });
    else out.push({ n: o.group.items.length, items: o.group.items, at: toLonLat([o.x, o.y], z), zoom: o.group.id === undefined ? Math.min(ALL_APART, z + 2) : Math.min(ALL_APART, sc.getClusterExpansionZoom(o.group.id)) });
  }
  return { marks, groups: out };
}
