// Relays on a map: marks with names, your own ones as stars, a number where many share a spot, and marks pushed apart where few do.
import { h, icon, dot, STATUS, ago, plural } from "./ui.js";
import { isMine } from "./app.js";
import { index, spread } from "./spread.js";

export function colour(name) {
  const probe = h("i", { style: `color:var(--${name})` });
  document.body.append(probe);
  const c = getComputedStyle(probe).color;
  probe.remove();
  return c;
}
export const set = (features) => ({ type: "FeatureCollection", features });
export const ink = () => ({ "text-color": colour("ink"), "text-halo-color": colour("surface"), "text-halo-width": 1.5 });
export const path = (a, b, properties) => ({ type: "Feature", geometry: { type: "LineString", coordinates: [[a.lon, a.lat], [b.lon, b.lat]] }, properties });
const dotAt = (at, properties) => ({ type: "Feature", geometry: { type: "Point", coordinates: at }, properties });

// ---------- pictures: they differ by shape and sign as well as colour ----------
function picture(map, name, size, draw) {
  if (map.hasImage(name)) return;
  const c = document.createElement("canvas"), g = c.getContext("2d");
  c.width = c.height = size;
  g.lineCap = g.lineJoin = "round";
  draw(g);
  map.addImage(name, g.getImageData(0, 0, size, size), { pixelRatio: 2 });
}
function disc(g, x, y, r, fill, sign, ring) {
  const hollow = sign === "?" || sign === "–", k = r / 17, on = hollow ? fill : ring;
  g.save(); g.translate(x, y); g.scale(k, k);
  g.beginPath(); g.arc(0, 0, 17, 0, 7); g.fillStyle = hollow ? ring : fill; g.fill();
  g.lineWidth = 4; g.strokeStyle = on; g.stroke();
  g.strokeStyle = g.fillStyle = on; g.beginPath();
  if (sign === "v") { g.moveTo(-8, 1); g.lineTo(-2, 7); g.lineTo(9, -6); }
  if (sign === "x") { g.moveTo(-7, -7); g.lineTo(7, 7); g.moveTo(7, -7); g.lineTo(-7, 7); }
  if (sign === "–") { g.moveTo(-7, 0); g.lineTo(7, 0); }
  if (sign === "clock") { g.moveTo(0, -9); g.lineTo(0, 1); g.lineTo(7, 5); }
  g.stroke();
  if (sign === "?") { g.font = "bold 26px sans-serif"; g.textAlign = "center"; g.fillText("?", 0, 9); }
  g.restore();
}
function triangle(g, x, y, r, fill, ring) {
  g.save(); g.translate(x, y); g.scale(r / 17, r / 17);
  g.beginPath(); g.moveTo(0, -17); g.lineTo(18, 14); g.lineTo(-18, 14); g.closePath();
  g.fillStyle = fill; g.fill(); g.lineWidth = 4; g.strokeStyle = ring; g.stroke();
  g.beginPath(); g.moveTo(0, -6); g.lineTo(0, 3); g.moveTo(0, 9); g.lineTo(0, 9.1); g.stroke();
  g.restore();
}
function star(g, x, y, r, fill, ring) {
  g.beginPath();
  for (let i = 0; i < 10; i++) { const a = Math.PI * (i / 5 - 0.5), d = i % 2 ? r * 0.5 : r; g[i ? "lineTo" : "moveTo"](x + d * Math.cos(a), y + d * Math.sin(a)); }
  g.closePath(); g.fillStyle = fill; g.fill(); g.lineWidth = 3; g.strokeStyle = ring; g.stroke();
}
export function pictures(map) {
  const ring = colour("surface"), bad = colour("bad"), warn = colour("warn");
  const signs = {
    up: (g, x, y, r) => disc(g, x, y, r, colour("good"), "v", ring), down: (g, x, y, r) => disc(g, x, y, r, bad, "x", ring),
    unsure: (g, x, y, r) => disc(g, x, y, r, warn, "?", ring), unknown: (g, x, y, r) => disc(g, x, y, r, colour("neutral"), "–", ring),
    trouble: (g, x, y, r) => triangle(g, x, y, r, warn, ring), clock: (g, x, y, r) => disc(g, x, y, r, warn, "clock", ring),
    plain: (g, x, y, r) => { g.beginPath(); g.arc(x, y, r * 0.5, 0, 7); g.fillStyle = colour("ink"); g.fill(); g.lineWidth = 3; g.strokeStyle = ring; g.stroke(); },
  };
  for (const [name, draw] of Object.entries(signs)) {
    picture(map, name, 44, (g) => draw(g, 22, 22, 17));
    // Your own: a purple star, with the usual sign small in its corner.
    picture(map, `own-${name}`, 72, (g) => { star(g, 34, 34, 31, colour("own"), ring); if (name !== "plain") draw(g, 54, 54, 13); });
  }
  for (const [name, fill] of [["arrow-there", colour("series")], ["arrow-back", colour("mark")], ["arrow-one", warn]]) picture(map, name, 32, (g) => { g.beginPath(); g.moveTo(6, 4); g.lineTo(28, 16); g.lineTo(6, 28); g.closePath(); g.fillStyle = fill; g.fill(); g.lineWidth = 3; g.strokeStyle = ring; g.stroke(); });
}

// ---------- one-way links: dashed, with an arrow towards the one who hears ----------
export function oneWay(map, id, filter) {
  map.addSource(id, { type: "geojson", data: set([]) });
  map.addLayer({ id, type: "line", source: id, ...(filter && { filter }), paint: { "line-color": colour("warn"), "line-width": 2.5, "line-dasharray": [2, 1.5] } });
  map.addLayer({ id: `${id}-arrow`, type: "symbol", source: id, ...(filter && { filter }), layout: { "symbol-placement": "line-center", "icon-image": "arrow-one", "icon-size": ["interpolate", ["linear"], ["zoom"], 5, 0.5, 9, 1.1], "icon-allow-overlap": true, "icon-ignore-placement": true } });
  return [id, `${id}-arrow`];
}
export const oneKey = (text = "one way only: the arrow points to the one who hears") => h("span", {}, h("span", { class: "stroke one" }), icon("arrow-right"), text);
export const ownKey = () => h("span", {}, h("span", { class: "dot s-own" }, icon("star")), " your radios");
export const groupKey = () => h("span", {}, h("span", { class: "badge plain" }, "8"), " that many relays close together: tap to zoom in");

// ---------- names ----------
let pen;
const wide = (text) => { if (!pen) { pen = document.createElement("canvas").getContext("2d"); pen.font = "12px 'Noto Sans', sans-serif"; } return pen.measureText(text).width * 1.06 + 4; };
// The map's font has no emoji. Without them the rest of the name is still readable.
export function short(n) {
  const t = n.name.replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\u200d\ufe0f\u20e3]|[\u{1f000}-\u{1ffff}]|[\u{e0000}-\u{e007f}]/gu, "").replace(/\s+/g, " ").trim() || (n.key || "").slice(0, 8);
  return [...t].length > 26 ? `${[...t].slice(0, 25).join("")}…` : t;
}

/* items: {key, lon, lat, name, mark, size, rank (low = name first), keep (true: never inside a number, "soft": only when there is no room)}
   note(items) -> a short line under a number, for example "2 down" */
export function crowd(map, id, { note } = {}) {
  const src = (k) => `${id}-${k}`, layers = ["legs", "roots", "marks", "groups", "count", "note"].map(src);
  let ix = null, now = null, cache = new Map(), groups = [], byKey = new Map();
  for (const k of ["legs", "roots", "marks", "groups"]) map.addSource(src(k), { type: "geojson", data: set([]) });
  map.addLayer({ id: src("legs"), type: "line", source: src("legs"), paint: { "line-color": colour("line-strong"), "line-width": 1.2 } });
  map.addLayer({ id: src("roots"), type: "circle", source: src("roots"), paint: { "circle-radius": 2.5, "circle-color": colour("ink") } });
  map.addLayer({ id: src("groups"), type: "circle", source: src("groups"), paint: { "circle-radius": ["interpolate", ["linear"], ["get", "n"], 2, 14, 100, 22], "circle-color": colour("surface"), "circle-stroke-color": colour("ink"), "circle-stroke-width": 1.5 } });
  map.addLayer({ id: src("marks"), type: "symbol", source: src("marks"), layout: { "icon-image": ["get", "mark"], "icon-size": ["get", "size"], "icon-allow-overlap": true, "symbol-sort-key": ["get", "rank"], "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": 12, "text-max-width": 40, "text-variable-anchor": ["top", "bottom", "left", "right"], "text-radial-offset": ["case", ["get", "own"], 1.4, 1], "text-optional": true, "text-padding": 0 }, paint: ink() });
  map.addLayer({ id: src("count"), type: "symbol", source: src("groups"), layout: { "text-field": ["get", "text"], "text-font": ["Noto Sans Bold"], "text-size": 12, "text-allow-overlap": true }, paint: { ...ink(), "text-halo-width": 1 } });
  map.addLayer({ id: src("note"), type: "symbol", source: src("groups"), layout: { "text-field": ["get", "note"], "text-font": ["Noto Sans Regular"], "text-size": 12, "text-anchor": "top", "text-offset": [0, 1.7], "text-allow-overlap": true }, paint: ink() });
  function draw(again) {
    const z = Math.max(2, Math.round(map.getZoom() * 2) / 2);
    if (!ix || (z === now && !again)) return;
    now = z;
    if (!cache.has(z)) cache.set(z, spread(ix, z, wide));
    const got = cache.get(z), moved = got.marks.filter((m) => m.moved > 10);
    groups = got.groups;
    map.getSource(src("legs")).setData(set(moved.map((m) => ({ type: "Feature", geometry: { type: "LineString", coordinates: [[m.item.lon, m.item.lat], m.at] }, properties: {} }))));
    map.getSource(src("roots")).setData(set(moved.map((m) => dotAt([m.item.lon, m.item.lat], {}))));
    map.getSource(src("marks")).setData(set(got.marks.map(({ item, at }) => dotAt(at, { key: item.key, name: item.name, mark: item.mark, size: item.size ?? 0.9, rank: item.rank ?? 5, own: item.mark.startsWith("own-") }))));
    map.getSource(src("groups")).setData(set(groups.map((g, i) => dotAt(g.at, { i, n: g.n, text: String(g.n), note: note?.(g.items) || "" }))));
  }
  map.on("zoom", () => draw());
  const api = {
    layers,
    set(items) {
      const all = items.map((x) => { const own = isMine(x); return { ...x, name: (x.lead || "") + short(x), mark: own ? `own-${x.mark}` : x.mark, keep: own || x.keep, size: own ? Math.max(0.9, x.size ?? 0.9) : x.size, rank: own ? 0 : x.rank }; });
      byKey = new Map(all.map((x) => [x.key, x]));
      ix = index(all); cache = new Map();
      draw(true);
    },
    show(on) { for (const l of layers) map.setLayoutProperty(l, "visibility", on ? "visible" : "none"); },
    from(zoom) { for (const l of layers) map.setLayerZoomRange(l, zoom, 24); },
    // A finger is wide: the closest mark within 22 px, else the number under it.
    at(pt) {
      const near = map.queryRenderedFeatures([[pt.x - 22, pt.y - 22], [pt.x + 22, pt.y + 22]], { layers: [src("marks")] }).map((f) => { const c = map.project(f.geometry.coordinates); return { f, d: Math.hypot(c.x - pt.x, c.y - pt.y) }; }).filter((x) => x.d <= 22).sort((a, b) => a.d - b.d)[0];
      if (near) return { key: near.f.properties.key, at: near.f.geometry.coordinates, item: byKey.get(near.f.properties.key) };
      const g = map.queryRenderedFeatures(pt, { layers: [src("groups")] })[0];
      return g ? { group: groups[g.properties.i] } : null;
    },
    open(g) { map.easeTo({ center: g.at, zoom: Math.min(Math.max(g.zoom, map.getZoom() + 1), 17) }); },
  };
  map.on("mousemove", (e) => { map.getCanvas().style.cursor = api.at(e.point) ? "pointer" : ""; });
  return api;
}

// What was tapped: a small window at the spot, or on a phone a card along the bottom of the map, so that it does not hide the neighbours.
export function tell(map, at, body) {
  if (map.getContainer().clientWidth >= 560) return new maplibregl.Popup({ offset: 12, maxWidth: "320px" }).setLngLat(at).setDOMContent(body).addTo(map);
  const box = map.getContainer();
  box.querySelector(".place-card")?.remove();
  const el = h("div", { class: "place-card", role: "region", "aria-label": "What you tapped" }, h("button", { class: "btn bare", type: "button", "aria-label": "Close", onclick: () => el.remove() }, icon("x")), body);
  box.append(el);
  const p = map.project(at), free = box.clientHeight - el.offsetHeight;
  if (p.y > free - 30) map.panBy([0, p.y - free / 2]);       // keep the relay itself in view
  return { remove: () => el.remove() };
}

// What a tap on a relay tells. `ways` = its one-way links as [{text}]
export function card(n, ways = []) {
  return h("div", {}, h("p", {}, dot(STATUS[n.status] ? n.status : "unknown"), " ", h("b", {}, n.name), isMine(n) ? h("span", { class: "tag" }, " ", h("span", { class: "dot s-own" }, icon("star")), "yours") : null),
    h("p", {}, `${n.headline || STATUS[n.status]?.[1] || ""}${n.seen ? `, heard ${ago(n.seen)}` : ""}.`), n.relayed ? h("p", {}, `Passed on ${plural(n.relayed, "packet")} in 24 hours.`) : null,
    h("p", { class: "row" }, h("a", { class: "btn", href: `#/node/${n.key}` }, "Details"), h("a", { class: "btn", href: `#/route?to=${n.key}` }, icon("waypoints"), "Route to here")),
    (n.trouble || []).filter((t) => t.kind !== "down").map((t) => h("p", {}, dot(t.state), " ", t.text)), ways.slice(0, 5).map((w) => h("p", {}, dot("warn"), " ", w)), ways.length > 5 ? h("p", {}, `And ${ways.length - 5} more one-way links.`) : null);
}
