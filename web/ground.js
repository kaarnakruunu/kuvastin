// "Does the ground block it?" Hills between two relays, worked out by Ridgehop on our server, drawn on the map and as a height profile.
import { secretOf } from "./own.js";
import { h, s, icon, dot, hint, full, placed, plural, section, table } from "./ui.js";
import { api, overview, feedNotice } from "./app.js";
import { base, broken, statusMark } from "./map.js";
import { colour, crowd, ownKey, set } from "./crowd.js";

export const ask = (a, b, more = {}) => api(`api/ground?${new URLSearchParams({ a, b, ...more })}`);
export const HEIGHT = 15;             // metres, assumed for every antenna nobody has given
export const link = (a, b, text = "Terrain", cls) => (placed(a) && placed(b) && a.key !== b.key ? h("a", { href: `#/ground?a=${a.key}&b=${b.key}`, class: cls, "aria-label": `${text}: ${a.name} to ${b.name}` }, cls && icon("mountain"), text) : null);

const COVER = { past: ["ok", "Should get past the trees or buildings"], blocked: ["bad", "Trees or buildings seem to block it"] };
const WORD = { clear: ["ok", "The ground allows it"], past: ["ok", "Should get past the hills"], marginal: ["warn", "On the edge"], blocked: ["bad", "The ground blocks it"], far: ["bad", "Too weak to arrive"] };
export const verdict = (g) => { const w = g.verdict === "marginal" ? "marginal" : g.verdict === "reachable" ? (g.sight ? "clear" : "past") : g.sight ? "far" : "blocked"; return (g.what === "cover" && COVER[w]) || WORD[w]; };
export const spare = (g) => (g.margin >= 0 ? `${g.margin.toFixed(0)} dB to spare` : `${(-g.margin).toFixed(0)} dB too weak`);
const over = (p) => (p.above >= 0 ? `${p.above.toFixed(0)} m above the straight line` : `${(-p.above).toFixed(0)} m under the straight line, too close to it`);

// The first guess stands until somebody gives the real antenna heights, so it always says which heights it used.
const used = (g) => (g.given.every(Boolean) ? `with the antenna heights given, ${g.ha} m and ${g.hb} m` : g.given.some(Boolean) ? `with one antenna height given and the other assumed, ${g.ha} m and ${g.hb} m` : `assuming both antennas stand ${g.ha} m above the ground`);
// g.what tells it apart, in Finland only: "cover" = trees or buildings, the bare ground leaves the line free; "ground" = the ground itself is in the way.
const metres = (v) => Math.max(1, Math.round(v));
const ridge = (g, from) => (g.what === "cover" ? `Trees or buildings, probably, ${g.top.km.toFixed(1)} km from ${from} rise ${metres(g.top.above)} m above the straight line between the antennas; the bare ground stays below it`
  : `The ground ${g.top.km.toFixed(1)} km from ${from} rises ${metres(g.top.above)} m above the straight line between the antennas${g.what === "ground" ? `, trees and roofs included; bare ground alone rises up to ${metres(g.bare.above)} m above it` : ""}`);
// What to do about it follows from the difference: treetops and roofs are a few metres away, a hill is not.
const remedy = (g) => (g.what === "cover" ? " A few metres more height, or another corner of the building, may be enough." : g.what === "ground" && g.bare.above >= 10 ? " A few metres more height will not get over a hill like that: it takes another place, or a relay in between." : "");
export const obstacle = (g) => (g.what === "cover" ? "trees or buildings" : "hill");
export function hillText(g, from) {
  return { maybe: `${ridge(g, from)}. It might be part of why this link is weak, but links of this length are often weak with a free line too (calculated ${used(g)}).${remedy(g)}`,
    low: `${ridge(g, from)}. That is so little that a slightly higher antenna would clear it (calculated ${used(g)}).`, end: `${ridge(g, from)}, but one direction works well. Anything in the way weakens both directions the same, so look at the weaker end: its transmit power, antenna or radio noise.`, past: `${ridge(g, from)}, but the link works, so that is not a problem here.`,
    clear: `No ground in the way (calculated ${used(g)}). If the link is weak, look at the antenna, its cable, the side of the building or radio noise instead.`, far: `${g.sight ? "No hill in the way, but the distance alone makes the signal too weak" : "The link is so long that the curve of the Earth itself gets in the way"} (calculated ${used(g)}).`,
    ok: g.verdict === "reachable" ? "" : `Packets get through well, so believe them rather than the calculation (${used(g)}).`, unread: g.sight ? `No ground in the way (calculated ${used(g)}). Too few packets were seen to say how well the link works.` : `${ridge(g, from)} (calculated ${used(g)}). Too few packets were seen to say how well the link works.${remedy(g)}` }[g.kind] || "";
}
export const hillState = (g) => (g.verdict === "reachable" ? "warn" : "bad");

// ---------- on a map ----------
const PEAKS = [[[3, 40], [19, 6], [29, 24], [35, 16], [49, 40]]], TREES = [[[4, 36], [17, 4], [30, 36]], [[24, 40], [36, 12], [48, 40]]];
export function hillPicture(map) {
  for (const [what, outline] of [["hill", PEAKS], ["cover", TREES]]) for (const state of ["warn", "bad"]) {
    if (map.hasImage(`${what}-${state}`)) continue;
    const c = document.createElement("canvas"), g = c.getContext("2d");
    c.width = 52; c.height = 44; g.lineJoin = "round";
    for (const line of outline) {
      g.beginPath(); for (const [x, y] of line) g.lineTo(x, y); g.closePath();
      g.lineWidth = 4; g.strokeStyle = colour("surface"); g.stroke(); g.fillStyle = colour(state); g.fill();
    }
    map.addImage(`${what}-${state}`, g.getImageData(0, 0, 52, 44), { pixelRatio: 2 });
  }
}
export const hillFeature = (g, properties) => ({ type: "Feature", geometry: { type: "Point", coordinates: g.top.at }, properties: { ...properties, mark: `${g.what === "cover" ? "cover" : "hill"}-${hillState(g)}`, margin: g.margin } });
export const hillKey = (some = []) => [h("span", {}, h("span", { class: "dot s-warn" }, icon("mountain")), " hill in the way of a weak link, may play a part (red: the signal should hardly arrive)"),
  some.some((g) => g?.what === "cover") && h("span", {}, h("span", { class: "dot s-warn" }, icon("trees")), " the same, but only trees or buildings (known in Finland only)")];
export function hillLayer(map, id) {
  hillPicture(map);
  map.addSource(id, { type: "geojson", data: set([]) });
  map.addLayer({ id, type: "symbol", source: id, layout: { "icon-image": ["get", "mark"], "icon-padding": 0, "symbol-sort-key": ["get", "margin"] } });
}
export function layers(map) {
  map.addSource("ground", { type: "geojson", data: set([]) });
  const only = (kind) => ["==", ["get", "kind"], kind], round = { "line-cap": "round" };
  map.addLayer({ id: "ground-line", type: "line", source: "ground", filter: only("line"), paint: { "line-color": colour("ink"), "line-width": 1.5, "line-dasharray": [3, 2] } });
  map.addLayer({ id: "ground-close", type: "line", source: "ground", layout: round, filter: only("close"), paint: { "line-color": colour("warn"), "line-width": 5 } });
  map.addLayer({ id: "ground-blocked", type: "line", source: "ground", layout: round, filter: only("blocked"), paint: { "line-color": colour("bad"), "line-width": 8 } });
  let pins = [];
  return (found) => {               // found: [{g, points: [{no, ...point}]}]
    const way = (kind, line) => ({ type: "Feature", geometry: { type: "LineString", coordinates: line }, properties: { kind } });
    map.getSource("ground").setData(set(found.flatMap(({ g }) => [way("line", g.line), ...g.marks.map((m) => way(m.kind, m.line))])));
    for (const p of pins) p.remove();
    pins = found.flatMap(({ points }) => points.map((p) => {
      const el = h("button", { type: "button", class: `peak ${p.above >= 0 ? "blocked" : ""}`, "aria-label": `Point ${p.no}: ground ${p.ground} m, ${over(p)}` }, String(p.no));
      el.addEventListener("click", (e) => e.stopPropagation());
      return new maplibregl.Marker({ element: el }).setLngLat(p.at).setPopup(new maplibregl.Popup({ offset: 16 }).setDOMContent(h("p", {}, h("b", {}, `${p.no}. `), `The ground is ${p.ground} m high here, ${over(p)}.`))).addTo(map);
    }));
  };
}
export const key = () => [h("span", {}, h("span", { class: "stroke blocked" }), "ground above the straight line: it blocks"), h("span", {}, h("span", { class: "stroke close" }), "ground just under it: it weakens"), h("span", {}, h("span", { class: "peak blocked small" }, "1"), " worst point")];

// ---------- height profile ----------
// moved(share of the way, or null) tells the map where the pointer is; the drawing's own `point` does the same the other way round.
function profile(g, a, b, moved) {
  const W = Math.max(280, Math.min(document.documentElement.clientWidth, 1120) - 66), H = 240, L = 44, B = 40, T = 22, n = g.z.length - 1, total = n * g.step;
  const bulge = (d) => d * (total - d) / (2 * (4 / 3) * 6371008.8), top = [g.z[0] + g.ha, g.z[n] + g.hb], sight = (i) => top[0] + (top[1] - top[0]) * i / n, land = g.z.map((z, i) => z + bulge(i * g.step)), bare = g.z0?.map((z, i) => Math.min(land[i], z + bulge(i * g.step)));
  const hi = Math.max(...land, ...top) * 1.05 + 5, lo = Math.min(0, ...land), x = (i) => L + (W - L - 12) * i / n, y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const at = (km) => Math.max(0, Math.min(n, Math.round(km * 1000 / g.step))), trace = (from, to, of = land) => Array.from({ length: to - from + 1 }, (_, k) => `${x(from + k).toFixed(1)} ${y(of[from + k]).toFixed(1)}`).join("L");
  const cross = s("line", { class: "cross", y1: T, y2: H - B, visibility: "hidden" }), nice = [10, 20, 25, 50, 100, 200, 250, 500, 1000].find((v) => hi / v <= 4) || 2000;
  const svg = s("svg", { class: "chart profile", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Height profile from ${a.name} to ${b.name}, ${g.km} km. ${g.sight ? "The straight line between the antennas is clear." : "Ground rises above the straight line between the antennas."} The points are in the table below.` },
    Array.from({ length: Math.floor(hi / nice) + 1 }, (_, k) => k * nice).map((v) => [s("line", { class: "grid", x1: L, x2: W - 12, y1: y(v), y2: y(v) }), s("text", { x: L - 6, y: y(v) + 4, "text-anchor": "end" }, `${v} m`)]),
    s("path", { class: bare ? "cover" : "land", d: `M${x(0)} ${y(lo)}L${trace(0, n)}L${x(n)} ${y(lo)}Z` }), bare && s("path", { class: "land", d: `M${x(0)} ${y(lo)}L${trace(0, n, bare)}L${x(n)} ${y(lo)}Z` }),
    g.marks.map((m) => s("path", { class: `mark ${m.kind}`, d: `M${trace(at(m.from), at(m.to))}` })),
    s("line", { class: "sight", x1: x(0), y1: y(top[0]), x2: x(n), y2: y(top[1]) }), [0, n].map((i) => s("line", { class: "mast", x1: x(i), x2: x(i), y1: y(land[i]), y2: y(i ? top[1] : top[0]) })),
    g.points.map((p, i) => s("text", { class: "no", x: x(at(p.km)), y: Math.max(12, y(Math.max(land[at(p.km)], sight(at(p.km)))) - 6), "text-anchor": "middle" }, String(i + 1))),
    s("text", { x: L, y: H - 22 }, "0 km"), s("text", { x: W - 12, y: H - 22, "text-anchor": "end" }, `${g.km.toFixed(1)} km`), s("text", { x: L, y: H - 6 }, cut(a.name, W)), s("text", { x: W - 12, y: H - 6, "text-anchor": "end" }, cut(b.name, W)), cross);
  const put = (i) => { if (i == null) return cross.setAttribute("visibility", "hidden"); cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i)); cross.setAttribute("visibility", "visible"); };
  svg.point = (share) => put(share == null ? null : share * n);
  svg.addEventListener("pointermove", (e) => {
    const r = svg.getBoundingClientRect(), i = Math.max(0, Math.min(n, Math.round(((e.clientX - r.left) / r.width * W - L) / (W - L - 12) * n))), gap = sight(i) - land[i];
    put(i); moved(i / n);
    hint(`${(i * g.step / 1000).toFixed(1)} km: ground ${g.z[i].toFixed(0)} m${g.z0 ? ` (bare ${g.z0[i].toFixed(0)} m)` : ""}, ${gap >= 0 ? `${gap.toFixed(0)} m under` : `${(-gap).toFixed(0)} m above`} the straight line`, e.clientX, e.clientY);
  });
  svg.addEventListener("pointerleave", () => { put(null); moved(null); hint(""); });
  return svg;
}
const cut = (t, W) => { const most = Math.floor(W / 18); return [...t].length > most ? `${[...t].slice(0, most - 1).join("")}…` : t; };

// ---------- the page ----------
// Metres, or a floor for those who do not know the metres.
export function heightField(id, text, changed) {
  const input = h("input", { id, type: "number", min: 1, max: 300, step: 1, inputmode: "numeric", placeholder: "not given", onchange: () => changed?.() });
  const floors = h("select", { id: `${id}-f`, onchange: () => { if (floors.value) { input.value = Number(floors.value) * 3; changed?.(); } floors.value = ""; } }, h("option", { value: "" }, "or by floors"), Array.from({ length: 30 }, (_, i) => h("option", { value: i + 1 }, `${plural(i + 1, "floor")} up, ${3 * (i + 1)} m`)));
  return { input, el: h("div", { class: "field" }, h("label", { for: id }, text), h("div", { class: "row" }, input, h("label", { class: "sr", for: floors.id }, `${text}, by floors`), floors)) };
}
const playground = (a, b, ha, hb) => `https://ridgehop.org/playground/#a=${a.lat.toFixed(5)},${a.lon.toFixed(5)}&b=${b.lat.toFixed(5)},${b.lon.toFixed(5)}&preset=meshtastic/EU_868/NARROW_SLOW&ha=${ha}&hb=${hb}`;
const out = (href, text, cls) => h("a", { href, target: "_blank", rel: "noopener noreferrer", class: cls }, cls && icon("external-link"), text);
function heard(g) {
  if (g.kind === "planned") return "Nothing yet: this relay does not exist.";
  return `${g.there.n.toLocaleString("en")} packets there, ${g.back.n.toLocaleString("en")} back in 7 days`;
}
const OF10 = { 8: "about 8 of 10 such pairs hear each other", 5: "about 5 of 10 such pairs hear each other", 2: "about 2 of 10 such pairs hear each other", 0: "hardly any such pair hears each other" };
function short(g, from) {
  const got = g.there.n >= 10 && g.back.n >= 10;
  if (g.kind === "past" || (got && g.verdict !== "reachable")) return `${g.sight ? "" : `${metres(g.top.above)} m of ${g.what === "cover" ? "trees or buildings" : "ground"} above the line, but p`}${g.sight ? "P" : ""}ackets get through, and they are the better witness.`;
  if (g.sight) return g.verdict === "reachable" ? "Nothing stands above the straight line between the antennas." : "Nothing stands above the straight line, but there is little signal left over the distance.";
  return `${g.what === "cover" ? "Trees or buildings" : "The ground"} ${g.top.km.toFixed(1)} km from ${from} ${g.what === "cover" ? "rise" : "rises"} ${metres(g.top.above)} m above the straight line between the antennas.`;
}

export async function groundPage(_, q) {
  const o = await overview(), by = new Map(o.nodes.map((n) => [n.key, n])), title = "Does the ground block it?";
  // An end is a relay, or a planned place written as latitude,longitude, whose height comes with the address.
  const end = (x) => { const t = q.get(x) || "", p = t.split(",").map(Number); return t.includes(",") && placed({ lat: p[0], lon: p[1] }) ? { key: null, ref: t, name: "Planned relay", status: "unknown", planned: true, lat: p[0], lon: p[1] } : by.get(t) && { ...by.get(t), ref: t }; };
  const a = end("a"), b = end("b"), ends = [a, b], ids = ["a", "b"];
  if (!placed(a) || !placed(b) || a.ref === b.ref) return [h("h1", {}, title), h("p", {}, "This needs two different relays that both tell their position."), h("p", { style: "margin-top:var(--s4)" }, h("a", { class: "btn", href: "#/route" }, icon("waypoints"), "Choose two relays"))];
  const from = a.planned ? "the planned relay" : a.name;
  const valid = (x) => { const v = Math.round(Number(q.get(`h${x}`))); return v >= 1 && v <= 300 ? v : null; }, tryout = ids.map(valid);
  let g = null, show = null, turn = 0, map = null, drawing = null;
  const answer = h("div", { "aria-live": "polite" }), side = h("div", {}), detail = h("div", {});
  const box = h("div", { class: "map", "data-ready": "", role: "region", "aria-label": "Map of the straight line between the two relays and where the ground is in the way. The table below has the same information." });
  const said = h("p", { class: "small", role: "status" });
  const fields = ends.map((n, i) => ({ ...heightField(`m-${ids[i]}`, "Antenna, metres above the ground"), note: h("div", { class: "small quiet" }) }));
  const save = h("button", { class: "btn", type: "button", onclick: () => keep(ends.map((n, i) => [n, fields[i].input.value === "" ? null : Number(fields[i].input.value)]).filter(([n, m], i) => !n.planned && m !== (g?.given[i] && !g.tried[i] ? [g.ha, g.hb][i] : null))) }, "Save for everyone");
  const form = h("form", { onsubmit: (e) => {
    e.preventDefault();
    said.textContent = "";
    fields.forEach((f, i) => { tryout[i] = f.input.value === "" ? null : Number(f.input.value); });
    address();
    work();
  } }, h("div", { class: "two" }, ends.map((n, i) => h("fieldset", { class: "sheet pad" }, h("legend", {}, n.name), fields[i].el, fields[i].note))),
  h("div", { class: "row", style: "margin-top:var(--s3)" }, h("button", { class: "btn main", type: "submit" }, icon("refresh-cw"), "Try these heights"), ends.some((n) => !n.planned) && save, said),
  h("p", { class: "small quiet", style: "margin-top:var(--s2)" }, "Trying changes nothing: the heights are only in this page's address. Save only heights you know. They count for all links of the relay, for everyone who uses this site, and can be undone here."));
  const address = () => history.replaceState(history.state, "", `#/ground?${new URLSearchParams([["a", a.ref], ["b", b.ref], ["ha", tryout[0]], ["hb", tryout[1]]].filter((x) => x[1]))}`.replaceAll("%2C", ","));

  async function keep(changes) {
    said.textContent = "";
    if (!changes.length) { said.textContent = "Nothing to save: these heights are the ones already used."; return; }
    save.disabled = true;
    try {
      for (const [n, m] of changes) {
        const r = await fetch("api/height", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: n.key, m, secret: secretOf(n.key) }) });
        if (!r.ok) { const why = (await r.json().catch(() => ({}))).detail; throw new Error(typeof why === "string" ? why : `the site answered with error ${r.status}.`); }
        tryout[ends.indexOf(n)] = null;
      }
      address();
      await work();
      if (g) said.textContent = "Saved. The other links of these relays are worked out again within a few minutes.";
    } catch (err) { said.textContent = `Not saved: ${err.message}`; }
    save.disabled = false;
  }
  const metre = (m) => (m == null ? "not given" : `${m} m`);
  const fact = (k, ...v) => [h("dt", {}, k), h("dd", {}, v)];

  async function work() {
    const my = ++turn;
    answer.replaceChildren(h("p", { class: "notice" }, dot("info"), "Reading the heights of the ground. The first time in a new area takes up to a minute."));
    try { const got = await ask(a.ref, b.ref, Object.fromEntries(ids.map((x, i) => [`h${x}`, tryout[i]]).filter((x) => x[1]))); if (my !== turn) return; g = got; }
    catch (e) { if (my !== turn) return; g = null; answer.replaceChildren(h("p", { class: "notice", role: "alert" }, dot("warn"), e.message)); side.replaceChildren(); detail.replaceChildren(); show?.([]); return; }
    ends.forEach((n, i) => {
      const m = [g.ha, g.hb][i], sea = Math.round(g.z.at(i ? -1 : 0)), last = g.changes[i][0];
      fields[i].input.value = n.planned || g.given[i] || g.tried[i] ? m : "";
      fields[i].note.replaceChildren(h("p", {}, `${n.planned ? "Planned: kept only in the address." : g.tried[i] ? `Only tried. ${g.given[i] ? "The saved height is another one." : `Nobody has given it; ${g.assumed} m is assumed otherwise.`}` : g.given[i] ? (g.owned[i] ? "Confirmed by its owner." : "Given by a reader.") : `Not given: ${g.assumed} m is assumed.`} The ground here is ${sea} m above the sea.`),
        !n.planned && !g.owned[i] ? h("p", {}, h("a", { href: `#/own/${n.key}` }, "Is it yours? Register it"), " (upcoming)") : "",
        last ? h("p", { class: "row" }, `Changed ${full(last.t)}: ${metre(last.was)} → ${metre(last.m)}.`, (!g.owned[i] || secretOf(n.key)) && h("button", { class: "btn", type: "button", onclick: () => keep([[n, last.was]]) }, icon("undo-2"), "Undo")) : "");
    });
    const [state, word] = verdict(g), why = hillText(g, from);
    answer.replaceChildren(h("div", { class: `verdict s-${state}` }, icon({ ok: "circle-check", warn: "triangle-alert", bad: "circle-x" }[state]), h("p", { class: "word" }, word), h("p", { class: "why" }, short(g, from))),
      h("div", { class: "sheet pad", style: "margin-top:var(--s3)" }, h("dl", { class: "facts" },
        fact("Distance", `${g.km.toFixed(1)} km`), fact("Signal", `${spare(g)}: ${OF10[g.of10]}`),
        fact("Highest point", g.top.above >= 0 ? `${metres(g.top.above)} m above the line, ${g.top.km.toFixed(1)} km from ${from}` : `${metres(-g.top.above)} m under the line, so it is free`),
        fact("Antennas", `${g.ha} m and ${g.hb} m${g.given.every(Boolean) || g.tried.some(Boolean) ? "" : `, ${g.given.some(Boolean) ? "one of them" : "both"} assumed`}`), fact("Really heard", heard(g))), why && h("details", {}, h("summary", {}, "What does it mean?"), h("p", { style: "max-width:var(--measure)" }, why))));
    drawing = profile(g, a, b, point);
    side.replaceChildren(section("mountain", "Height profile", null,
      h("div", { class: "sheet pad" }, drawing, h("div", { class: "key" }, h("span", {}, h("span", { class: "stroke straight" }), "straight line"), g.z0 && [h("span", {}, h("span", { class: "swatch land" }), "bare ground"), h("span", {}, h("span", { class: "swatch cover" }), "trees and buildings on it")], h("span", {}, h("span", { class: "stroke blocked" }), "blocks"), h("span", {}, h("span", { class: "stroke close" }), "weakens"), h("span", {}, "The curve of the Earth is included, so long distances bulge in the middle.")))));
    detail.replaceChildren(...[
      g.points.length > 0 && section("flag", "Ground in the way", "The worst point of each stretch, at most five, numbered as on the map. The bold one is the highest compared with the straight line.", h("div", { class: "sheet" }, table(["Point", `From ${from}`, "Ground", "Against the straight line"], g.points.map((p, i) => [p.km === g.top.km ? h("b", {}, String(i + 1)) : String(i + 1), `${p.km.toFixed(1)} km`, p.bare == null ? `${p.ground} m` : h("span", {}, `${p.ground} m`, h("br"), h("span", { class: "small quiet" }, `bare ${p.bare} m`)), h("span", { class: "tag wrap" }, dot(p.above >= 0 ? "bad" : "warn"), over(p))]), [1, 2]))),
      section("info", "How sure is this?", "It is a calculation, not a measurement. When packets get through on a path it calls blocked, believe the packets.",
        h("ul", { class: "steps" },
          h("li", {}, `Antenna heights are the biggest unknown. ${g.assumed} m is assumed for every relay until somebody gives the real height above.`),
          h("li", {}, "“Of 10 such pairs” comes from a comparison with 1,390 pairs of Finnish relays at most 60 km apart: how many with as much signal to spare had exchanged at least 10 packets in a week. Not every pair that could hear each other is seen doing so, so the real share is somewhat higher."),
          h("li", {}, "The height map has one value per 30 m and roughly includes roofs and treetops. On a roof, give only the height of the mast above the roof. Single buildings are not in it."),
          h("li", {}, g.z0 ? "Trees and buildings are told apart from hills with a second height map, of the bare ground, measured by laser. It is worked out again with the antennas standing on that ground. If the line is free then, only trees or buildings are in the way. They weaken the signal too, so “free over bare ground” does not mean free." : "So a “hill” can also be a forest or a block of houses. We can tell them apart only between two relays in Finland, where we have a height map of the bare ground too."),
          h("li", {}, `Radio used: ${g.radio.mhz} MHz, SF${g.radio.sf}, ${g.radio.khz} kHz, ${g.radio.dbm} dBm and ${g.radio.gain} dBi antennas, the Finnish MeshCore settings with ordinary equipment. Relays in other countries may differ.`),
          ...g.warnings.map((w) => h("li", {}, w))),
        h("p", { class: "row", style: "margin-top:var(--s4)" }, out(playground(a, b, g.ha, g.hb), "Try other settings in Ridgehop", "btn")),
        h("p", { class: "small quiet", style: "margin-top:var(--s2);max-width:var(--measure)" }, "Calculated here with ", out("https://github.com/Joaquincuevas/ridgehop", "Ridgehop"), ` ${g.version}, a free open source program. Its own site opens with both places filled in; it reads another height map, so its answer can differ by a few dB. Heights: ${g.source}${g.bare_source ? ` Bare ground: ${g.bare_source}.` : ""}`)),
    ].filter(Boolean));
    draw();
  }
  const draw = () => { if (show && g) show([{ g, points: g.points.map((p, i) => ({ ...p, no: i + 1 })) }]); };
  // The pointer on the profile and on the map show the same place.
  function point(share) {
    if (!map) return;
    map.getSource("here").setData(set(share == null ? [] : [{ type: "Feature", geometry: { type: "Point", coordinates: [a.lon + (b.lon - a.lon) * share, a.lat + (b.lat - a.lat) * share] }, properties: {} }]));
  }
  box.ready = async () => {
    try {
      const made = await base(box, { big: "touch", view: { bounds: [[Math.min(a.lon, b.lon), Math.min(a.lat, b.lat)], [Math.max(a.lon, b.lon), Math.max(a.lat, b.lat)]], fitBoundsOptions: { padding: 50, maxZoom: 15 } } });
      show = layers(made);
      crowd(made, "relays").set(ends.map((n) => ({ ...n, key: n.ref, mark: statusMark(n), keep: true, size: 1, rank: 0 })));
      made.addSource("here", { type: "geojson", data: set([]) });
      made.addLayer({ id: "here", type: "circle", source: "here", paint: { "circle-radius": 7, "circle-color": colour("action"), "circle-stroke-color": colour("surface"), "circle-stroke-width": 2 } });
      made.on("mousemove", (e) => {
        const [p, r] = ends.map((n) => made.project([n.lon, n.lat])), dx = r.x - p.x, dy = r.y - p.y, t = Math.max(0, Math.min(1, ((e.point.x - p.x) * dx + (e.point.y - p.y) * dy) / (dx * dx + dy * dy || 1)));
        const near = Math.hypot(p.x + t * dx - e.point.x, p.y + t * dy - e.point.y) < 20;
        drawing?.point(near ? t : null); point(near ? t : null);
      });
      made.on("mouseout", () => { drawing?.point(null); point(null); });
      map = made;
      draw();
    } catch (e) { broken(box, e); }
  };
  work();
  const name = (n) => (n.planned ? h("a", { href: `#/plan?at=${n.ref}${tryout[ends.indexOf(n)] ? `&h=${tryout[ends.indexOf(n)]}` : ""}` }, "your planned relay") : h("a", { href: `#/node/${n.key}` }, n.name));
  return [feedNotice(o), h("h1", {}, title), h("p", { class: "quiet", style: "max-width:var(--measure);margin-bottom:var(--s4)" }, name(a), " to ", name(b), ". Radio at these frequencies travels almost in a straight line, so hills in between weaken or stop it."),
    answer, side, section("antenna", "Antenna heights", "They change the answer more than anything else.", form), h("div", { style: "margin-top:var(--s6)" }, box), h("div", { class: "key" }, key(), ownKey()), detail];
}
