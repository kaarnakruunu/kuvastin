// "Line up your own drive": the reader's GPS track and what the mesh heard of that radio, matched by time. The track stays in the browser.
import { h, icon, dot, ago, clock, full, km, plural, placed, section, table, insights, openToAll } from "./ui.js";
import { api, isMine, mine, store } from "./app.js";
import { base, broken, statusMark } from "./map.js";
import { colour, crowd, ink, set, short, tell } from "./crowd.js";
import { myTrail } from "./trail.js";
import { align, hourShift, metres, parse, silences, trimmed } from "./track.js";

const pct = (a, b) => (b ? Math.round(100 * a / b) : 0), middle = (v) => [...v].sort((a, b) => a - b)[v.length >> 1];
const heard = (p) => [...new Set([...p.first, ...Object.keys(p.direct)])];
const STEPS = [[1, "heat-2", "1 relay"], [2, "heat-4", "2 or 3"], [4, "heat-5", "4 or more"]];
const step = (n) => STEPS.findLast(([least]) => n >= least) || STEPS[0];
const line = (pts) => ({ type: "Feature", geometry: { type: "LineString", coordinates: pts.map((p) => [p.lon, p.lat]) }, properties: {} });
const measure = (now, ref, label, says, unit, scale = null, percent = 0) => ({ now, ref, label, says, unit, scale, percent });
const walked = (pts) => pts.slice(1).reduce((s, p, i) => s + (p.t - pts[i].t < 600 ? metres(pts[i], p) : 0), 0) / 1000;

// What the drive tells, each time against something. `all` = everybody's drives of the last 7 days.
export function lessons({ track, got, gaps, relays, shift, all }) {
  const { placed: put, during, err } = got, out = [];
  if (!during.length) return out;
  const wide = during.filter((p) => heard(p).length >= 2).length, share = pct(wide, during.length), everyone = pct(all.drives.reduce((s, d) => s + d.wide, 0), all.pings);
  if (all.pings >= 50) out.push({ state: share >= everyone - 10 ? "ok" : "warn", title: share > everyone + 10 ? "Better covered than most drives" : share >= everyone - 10 ? "Covered like most drives" : "Thinner cover than on most drives", text: `${wide} of your ${during.length} messages were picked up by at least two relays. When only one hears you, a single fault silences you.`,
    sure: during.length >= 30 ? "Fairly sure" : "A hint", why: `${plural(during.length, "message")} from you, ${all.pings.toLocaleString("en")} from everybody in 7 days. Antenna, power and the road all differ between drivers.`, do: share < everyone - 10 ? "Drive the same road with the antenna on the roof: that separates the car from the mesh." : null,
    measure: measure(share, everyone, "all drives this week", share >= everyone - 10 ? "good" : "less than usual", "%", "share") });
  const count = new Map();
  for (const p of during) for (const k of heard(p)) count.set(k, (count.get(k) || 0) + 1);
  const [first, second] = [...count].sort((a, b) => b[1] - a[1]);
  if (first && during.length >= 10) {
    const a = pct(first[1], during.length), b = second ? pct(second[1], during.length) : 0, name = relays[first[0]].name;
    out.push({ state: a >= 60 && b < a / 2 ? "warn" : "ok", title: a >= 60 && b < a / 2 ? `The area leans on ${name}` : `${name} heard you most`, text: `It picked up ${first[1]} of ${during.length} messages.${second ? ` Next: ${relays[second[0]].name} with ${second[1]}.` : " No other relay did."}`, sure: "Fairly sure",
      why: "A relay keeps quiet when it has already heard another pass the message on, so the second one may hear you better than it looks.", do: a >= 60 && b < a / 2 ? "If that relay stops, this road goes silent. The Plan page finds places for another one." : null, measure: measure(a, b, second ? "the next relay" : "no other relay", a >= 60 && b < a / 2 ? "far ahead of the rest" : "others help", "%", "share") });
  }
  const tries = track.tries;
  if (tries.length >= 10) {
    const won = tries.filter((p) => p.ok).length, w = pct(won, tries.length);
    out.push({ state: w >= 80 ? "ok" : w >= 50 ? "info" : "warn", title: w >= 80 ? "Nearly every try was answered" : w >= 50 ? "Most tries were answered" : "Many tries stayed without an answer", text: `Your app logged ${plural(tries.length, "try", "tries")} and an answer to ${won}. Hollow marks on the map had none.`, sure: "Fairly sure",
      why: "An answer needs both directions. A message without one may still have reached a relay.", do: null, measure: measure(w, 80, "where the MeshCore Wardrive app starts to call a place good", w >= 80 ? "good" : w >= 50 ? "fair" : "poor", "%", "share") });
  }
  if (put.length >= 5) {
    const total = walked(track.points.filter((p) => p.t + shift >= put[0].t && p.t + shift <= put.at(-1).t)), quiet = gaps.gaps.reduce((s, g) => s + g.way, 0) / 1000, q = Math.min(100, pct(quiet, total));
    out.push({ state: q >= 25 ? "warn" : q ? "info" : "ok", title: q ? `Nothing heard on ${quiet.toFixed(1)} of ${total.toFixed(1)} km` : "No silent stretch", text: q ? `${plural(gaps.gaps.length, "stretch", "stretches")} went by without a message that the mesh passed on, although one came every ${Math.round(gaps.usual)} s otherwise. Dashed on the map.` : `A message was heard about every ${Math.round(gaps.usual)} s all along.`, sure: q ? "A hint" : "Fairly sure",
      why: q ? "Either nobody picked you up there, or your app did not send. CoreScope only knows what was heard, so your app's own log decides." : "A gap counts when it is three times your usual pause, at least 3 minutes, and you moved at least 300 m.", do: q ? "Look in your app whether it sent there. If it did, this is a real hole in the cover." : null, measure: measure(q, 0, "a drive without holes", q >= 25 ? "a lot" : q ? "little" : "good", "%", "share") });
  }
  const fit = pct(put.length, during.length);
  out.push({ state: fit >= 80 ? "ok" : "warn", title: fit >= 80 ? "Your track and the messages fit together" : "Many messages have no position", text: `${put.length} of ${during.length} messages sent during the track got a place${err === null ? "" : `, half of them within ${err} m`}.${shift ? ` The times in the file were ${Math.abs(shift / 3600)} h ${shift > 0 ? "behind" : "ahead"}, so we moved them.` : ""}`, sure: "Fairly sure",
    why: "Matched by time: radio and station clocks usually differ by 2 s, 90 of 100 times by less than 6 s. A place is given only when the track is good to 250 m.", do: fit < 80 ? "Let the phone record a point at least every 10 s, and keep the recorder from sleeping." : null, measure: measure(fit, 100, "every message placed", fit >= 80 ? "good" : "the track has holes", "%", "share") });
  const rank = { warn: 0, info: 1, ok: 2 };
  return out.sort((a, b) => rank[a.state] - rank[b.state]);
}

function driveMap(track, got, gaps, relays, shift) {
  const box = h("div", { class: "map tall", "data-ready": "", role: "region", "aria-label": "Map of your drive. The table below has the same information by relay." });
  box.ready = async () => {
    try {
      const pts = track.points, lon = pts.map((p) => p.lon), lat = pts.map((p) => p.lat), map = await base(box, { big: "touch", view: { bounds: [[Math.min(...lon), Math.min(...lat)], [Math.max(...lon), Math.max(...lat)]], fitBoundsOptions: { padding: 50, maxZoom: 14 } } });
      const parts = Object.values(Object.groupBy(pts, (p) => p.part)).filter((x) => x.length > 1);
      map.addSource("track", { type: "geojson", data: set(parts.map(line)) });
      map.addLayer({ id: "track", type: "line", source: "track", paint: { "line-color": colour("line-strong"), "line-width": 2 } });
      map.addSource("gaps", { type: "geojson", data: set(gaps.gaps.filter((g) => g.line.length > 1).map((g) => line(g.line))) });
      map.addLayer({ id: "gaps", type: "line", source: "gaps", paint: { "line-color": colour("bad"), "line-width": 4, "line-dasharray": [1, 1] } });
      const at = (p, props) => ({ type: "Feature", geometry: { type: "Point", coordinates: [p.lon, p.lat] }, properties: props });
      map.addSource("tries", { type: "geojson", data: set(track.tries.filter((p) => !p.ok).map((p) => at(p, {}))) });
      map.addLayer({ id: "tries", type: "circle", source: "tries", paint: { "circle-radius": 5, "circle-color": colour("surface"), "circle-stroke-color": colour("bad"), "circle-stroke-width": 2 } });
      const keys = [...new Set(got.placed.flatMap(heard))].map((k) => relays[k]).filter(placed), names = crowd(map, "relays");
      names.set(keys.map((n) => ({ ...n, mark: statusMark(n), rank: 3 })));
      map.addSource("pings", { type: "geojson", data: set(got.placed.map((p, i) => at(p, { i, c: colour(step(heard(p).length)[1]) }))) });
      map.addLayer({ id: "pings", type: "circle", source: "pings", paint: { "circle-radius": 6, "circle-color": ["get", "c"], "circle-stroke-color": colour("ink"), "circle-stroke-width": 1 } });
      map.on("click", (e) => {
        const f = map.queryRenderedFeatures([[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]], { layers: ["pings"] })[0], hit = !f && names.at(e.point);
        if (f) { const p = got.placed[f.properties.i], by = heard(p).map((k) => relays[k]); tell(map, [p.lon, p.lat], h("div", {}, h("p", {}, h("b", {}, clock(p.t)), `, within ${p.err} m`), h("p", {}, by.length ? `Picked up by ${by.map((n) => n.name + (placed(n) ? ` (${km(p, n).toFixed(1)} km)` : "")).join(", ")}.` : "The first relay is not known by name."), h("p", { class: "small quiet" }, `Reached ${plural(p.stations.length, "listening station")}.`))); }
        else if (hit?.group) names.open(hit.group);
        else if (hit) tell(map, hit.at, h("p", {}, h("a", { href: `#/node/${hit.key}` }, h("b", {}, hit.item.name)), `: ${plural(got.placed.filter((p) => heard(p).includes(hit.key)).length, "message")} of yours.`));
      });
    } catch (e) { broken(box, e); }
  };
  return box;
}

function result(track, answer, all, cut, by) {
  const { pings, relays } = answer, shift = by ?? (track.loose ? hourShift(track.points, pings) : 0), got = align(track.points, pings, shift), from = track.points[0].t + shift, to = track.points.at(-1).t + shift;
  if (!got.during.length) {
    const near = pings.length && middle(pings.map((p) => p.t));
    return [h("div", { class: "verdict slim s-unknown" }, icon("circle-help"), h("p", { class: "word" }, "Nothing to line up"), h("p", { class: "why" }, pings.length ? `Your track runs from ${full(from)} to ${full(to)}. The mesh heard ${plural(pings.length, "message")} from this name shortly before or after, but none in that time${near ? ` (most around ${full(near)})` : ""}.` : `The mesh has heard no message from this name in this channel around that time. The name must be exactly the one your radio sends.${Date.now() / 1000 - to > 7 * 86400 ? " Your track is also older than the 7 days CoreScope keeps." : ""}`, track.loose && pings.length > 0 && " The times in your file do not say their time zone, so they may be off by whole hours: try a correction above."))];
  }
  const gaps = silences(track.points, got.placed, shift), seen = cut ? trimmed(track.points, got.placed) : { points: track.points, placed: got.placed };
  const shown = { ...track, points: seen.points, tries: cut ? track.tries.filter((p) => seen.points.includes(p)) : track.tries }, hits = new Map();
  for (const p of got.during) for (const k of heard(p)) hits.set(k, (hits.get(k) || 0) + 1);
  const far = (k) => { const n = relays[k], d = placed(n) ? got.placed.filter((p) => heard(p).includes(k)).map((p) => km(p, n)) : []; return d.length ? Math.max(...d) : null; };
  const nearest = got.placed.map((p) => Math.min(...heard(p).map((k) => relays[k]).filter(placed).map((n) => km(p, n)))).filter(Number.isFinite);
  return [
    nearest.length >= 3 && middle(nearest) > 100 && h("p", { class: "notice" }, dot("warn"), `Half of the messages were picked up more than ${Math.round(middle(nearest))} km from where your track was. Then the name or the time is probably wrong.`),
    seen.points.length > 1 ? driveMap(shown, { ...got, placed: seen.placed }, cut ? { gaps: gaps.gaps.map((g) => ({ ...g, line: g.line.filter((p) => seen.points.includes(p)) })) } : gaps, relays, shift) : h("p", { class: "quiet" }, "The whole drive is within 500 m of its ends, so nothing is left to show."),
    h("div", { class: "key" }, h("span", {}, "Picked up by:"), STEPS.map(([, c, text]) => h("span", {}, h("span", { class: "spot", style: `background:var(--${c})` }), text)), gaps.gaps.length > 0 && h("span", {}, h("span", { class: "stroke missing" }), "nothing heard"), track.tries.some((p) => !p.ok) && h("span", {}, h("span", { class: "spot none" }), "your app got no answer")),
    section("sparkles", "What this tells us", "The mark on each bar is what we compare with.", insights(lessons({ track, got, gaps, relays, shift, all }), 5)),
    section("radio-tower", "Who picked you up", `Relays that heard your radio directly. One message can be in several rows.${got.during.some((p) => p.unnamed) ? " Relays whose short ID fits several names are left out." : ""}`, h("div", { class: "sheet" }, table(["Relay", "Messages", "Share of yours", "Farthest"], [...hits].sort((a, b) => b[1] - a[1]).map(([k, n]) => [h("a", { href: `#/node/${k}` }, relays[k].name), n, `${pct(n, got.during.length)} %`, far(k) === null ? "place not known" : `${far(k).toFixed(1)} km`]), [1, 2, 3], 15))),
  ].filter(Boolean);
}

export async function drivePage(_arg, q) {
  const saved = store.get("drive", {}), radios = mine().filter((m) => m.role === "companion"), channels = await api("api/channels").then((r) => (r.channels || []).map((c) => c.name).filter((x) => /drive|test|range|map/i.test(x)), () => []);
  const name = h("input", { id: "who", type: "text", autocomplete: "off", list: "radios", maxlength: 64, value: q.get("name") || saved.name || radios[0]?.name || "" }), channel = h("select", { id: "channel" }, [...new Set(["#wardriving", ...channels])].map((c) => h("option", { value: c, selected: c === saved.channel }, c)));
  const file = h("input", { id: "track", type: "file", accept: ".gpx,.kml,.csv,.json,.geojson,.txt" }), out = h("div", { "aria-live": "polite", style: "margin-top:var(--s5)" }), cut = h("input", { type: "checkbox", onchange: () => last && draw() }), go = h("button", { class: "btn main", type: "submit" }, icon("route"), "Line them up");
  const walk = myTrail();
  let last = null, by = null;
  const zone = () => { const s = h("select", { id: "zone", onchange: () => { by = s.value === "" ? null : Number(s.value); draw(); document.getElementById("zone").focus(); } }, h("option", { value: "", selected: by === null }, "Find out by itself"), Array.from({ length: 27 }, (_, i) => i - 12).map((x) => h("option", { value: x * 3600, selected: by === x * 3600 }, x ? `${x > 0 ? "+" : "−"}${Math.abs(x)} h` : "As they are"))); return h("div", { class: "field", style: "margin-bottom:var(--s4)" }, h("label", { for: "zone" }, "Correct the times in the file"), s, h("p", { class: "small quiet" }, "They carry no time zone. A file in UTC needs +2 h in Finland in winter, +3 h in summer.")); };
  const draw = () => { out.replaceChildren(...(last[0].loose ? [zone()] : []), ...result(...last, cut.checked, by)); out.querySelectorAll("[data-ready]").forEach((el) => el.ready()); };
  const wrong = (text, field) => { last = null; out.replaceChildren(h("p", { class: "notice", role: "alert" }, dot("warn"), text)); field?.focus(); };
  const run = async (e, own) => {
    e.preventDefault();
    if (!name.value.trim()) return wrong("Type the name your radio sends.", name);
    if (!own && !file.files[0]) return wrong("Choose the file with your track.", file);
    if (!own && file.files[0].size > 50e6) return wrong("This file is larger than 50 MB. Export only the drive itself.", file);
    let track;
    try { track = own ? { points: walk.map(([t, lat, lon, acc]) => ({ t, lat, lon, acc, part: 0, ok: null })), tries: [], loose: false } : parse(await file.files[0].text()); } catch (x) { return wrong(x instanceof SyntaxError ? "This file is damaged: it is not complete JSON." : x.message, file); }
    store.set("drive", { name: name.value.trim(), channel: channel.value });
    const around = track.loose ? 14 * 3600 : 3600;              // the site is asked only about the time of the drive
    go.disabled = true; out.replaceChildren(h("div", { class: "spinner", role: "status", "aria-label": "Loading" }));
    by = null;
    try { last = [track, ...(await Promise.all([api(`api/drive?${new URLSearchParams({ name: name.value.trim(), channel: channel.value, start: Math.floor(track.points[0].t) - around, end: Math.ceil(track.points.at(-1).t) + around })}`), api("api/drives?hours=168")]))]; draw(); } catch (x) { wrong(x.message); } finally { go.disabled = false; }
  };
  return [h("h1", {}, "Line up your own drive"), h("p", { class: "lead" }, "Your GPS track says where you were. The mesh says when it heard you, and which relay picked you up. Matched by time, they show where you got through."),
    h("form", { class: "sheet pad stack", style: "margin-top:var(--s4)", onsubmit: run },
      h("div", { class: "field" }, h("label", { for: "who" }, "Name of your radio"), name, h("datalist", { id: "radios" }, radios.map((r) => h("option", { value: r.name }))), h("p", { class: "small quiet" }, "Exactly as it shows in chats.")),
      h("div", { class: "field" }, h("label", { for: "channel" }, "Channel of the test messages"), channel, h("p", { class: "small quiet" }, "MeshMapper uses #wardriving.")),
      h("div", { class: "field" }, h("label", { for: "track" }, "Your track"), file, h("p", { class: "small quiet" }, "GPX, KML, CSV or GeoJSON with times, or a file saved by MeshMapper or MeshCore Wardrive. From the last 7 days, because CoreScope keeps no more.")),
      h("label", { class: "tick" }, cut, "Hide the first and last 500 m, for a picture you want to share"),
      h("div", { class: "row" }, go, walk.length > 1 && h("button", { class: "btn", type: "button", onclick: (e) => run(e, true) }, icon("locate"), `Use my trail since ${full(walk[0][0])}`), h("a", { class: "btn", href: "#/map?view=drives" }, icon("car"), "Latest wardrives")),
      h("p", { class: "small quiet" }, icon("eye"), " The track is read in this browser and not sent to this site. Only the background map comes from outside: its server sees which area you look at.")),
    out, openToAll()];
}

// ---------- everybody's latest drives, for the map page ----------
export const WINDOWS = { 6: "Last 6 hours", 24: "Last 24 hours", 72: "Last 3 days", 168: "Last 7 days" };
export const wayPoints = (d) => d.way.parts.flat().map(([t, lat, lon, n]) => ({ t, lat, lon, n }));
const sameDrive = (a, b) => a && b && a.name === b.name && a.from === b.from;
// Every drive as a line with a dot for each message, and the radio's name at the place where it was heard last.
export function drivesMap(map) {
  let all = [], picked = null;
  const point = (p, properties) => ({ type: "Feature", geometry: { type: "Point", coordinates: [p.lon, p.lat] }, properties }), ids = ["way-exact", "way-rough", "way-dots", "way-names"];
  for (const k of ["ways", "way-dots", "way-names"]) map.addSource(k, { type: "geojson", data: set([]) });
  const lines = (exact) => ({ type: "line", source: "ways", filter: ["==", ["get", "exact"], exact], layout: { "line-join": "round" } });
  map.addLayer({ id: "way-rough", ...lines(false), paint: { "line-color": colour("line-strong"), "line-width": 2.5, "line-dasharray": [2, 1.5], "line-opacity": ["get", "o"] } });
  map.addLayer({ id: "way-exact", ...lines(true), paint: { "line-color": colour("series"), "line-width": 4, "line-opacity": ["get", "o"] } });
  map.addLayer({ id: "way-dots", type: "circle", source: "way-dots", paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 1.5, 8, 2.5, 11, 4, 14, 6], "circle-color": ["case", ["get", "exact"], colour("series"), colour("surface")], "circle-stroke-color": ["case", ["get", "exact"], colour("surface"), colour("line-strong")], "circle-stroke-width": 1.5, "circle-opacity": ["get", "o"], "circle-stroke-opacity": ["get", "o"] } });
  map.addLayer({ id: "way-names", type: "symbol", source: "way-names", layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 12, "text-variable-anchor": ["left", "right", "top", "bottom"], "text-radial-offset": 0.9, "text-justify": "auto" }, paint: { ...ink(), "text-color": colour("series"), "text-opacity": ["get", "o"] } });
  function draw() {
    const o = (d) => (!picked || sameDrive(d, picked) ? 1 : 0.2), some = all.map((d, i) => ({ d, i })).filter(({ d }) => d.way.parts.length);
    map.getSource("ways").setData(set(some.flatMap(({ d, i }) => d.way.parts.filter((p) => p.length > 1).map((p) => ({ type: "Feature", geometry: { type: "LineString", coordinates: p.map(([, lat, lon]) => [lon, lat]) }, properties: { i, exact: d.way.exact, o: o(d) } })))));
    map.getSource("way-dots").setData(set(some.flatMap(({ d, i }) => wayPoints(d).map((p) => point(p, { i, t: p.t, n: p.n, exact: d.way.exact, o: o(d) })))));
    map.getSource("way-names").setData(set(some.map(({ d }) => point(wayPoints(d).at(-1), { name: short(d), o: o(d) }))));
  }
  return {
    set(drives) { all = drives; if (!all.some((d) => sameDrive(d, picked))) picked = null; draw(); },
    pick(d) { if (d === picked) return; picked = d; draw(); },
    show(on) { for (const id of ids) map.setLayoutProperty(id, "visibility", on ? "visible" : "none"); },
    at(pt) {
      const box = [[pt.x - 10, pt.y - 10], [pt.x + 10, pt.y + 10]], f = map.queryRenderedFeatures(box, { layers: ["way-dots"] }).map((x) => { const c = map.project(x.geometry.coordinates); return { x, far: Math.hypot(c.x - pt.x, c.y - pt.y) }; }).sort((a, b) => a.far - b.far)[0]?.x;
      if (!f) return null;
      const d = all[f.properties.i], { t, n } = f.properties;
      return { drive: d, at: f.geometry.coordinates, body: h("div", {}, h("p", {}, d.page ? h("a", { href: `#/person/${encodeURIComponent(d.name)}` }, h("b", {}, d.name)) : h("b", {}, d.name)), h("p", {}, `${full(t)}, heard directly by ${plural(n, "relay")}.`),
        h("p", { class: "small quiet" }, `${d.way.exact ? "The radio sent this position itself." : "Rough place: the middle of the relays that heard it within 5 minutes."} The drive: ${full(d.from)} to ${clock(d.to)}, ${plural(d.n, "message")}.`)) };
    },
  };
}

export function drivesList(got, hours, usual, cell, show) {
  const rows = Object.entries(got.relays).sort((a, b) => b[1].n - a[1].n), wide = got.drives.reduce((s, d) => s + d.wide, 0), share = pct(wide, got.pings), everyone = pct(usual.drives.reduce((s, d) => s + d.wide, 0), usual.pings), perDay = usual.pings / 7, expected = Math.round(perDay * hours / 24);
  if (!got.pings) return [h("p", { class: "quiet" }, "Nobody's test messages were heard in this time. Choose a longer one.")];
  const drives = got.drives.filter((d) => d.n >= 3), told = [];
  if (hours < 168 && expected >= 5) { const p = pct(got.pings, expected); told.push({ state: "info", title: p >= 140 ? "More wardriving than usual" : p <= 60 ? "Less wardriving than usual" : "As much wardriving as usual", text: `${got.pings.toLocaleString("en")} test messages were heard from ${plural(got.people, "radio")}.`, sure: "Fairly sure", why: "Compared with the average of the last 7 days for the same length of time. Night hours are always quieter.", do: null, measure: measure(got.pings, expected, "the week's average", p >= 140 ? "a lot" : p <= 60 ? "little" : "normal", "messages") }); }
  const [key, top] = rows[0] || [];
  if (key) { const a = pct(top.n, got.pings), b = rows[1] ? pct(rows[1][1].n, got.pings) : 0; told.push({ state: "info", title: `${got.names[key].name} picked up the most`, text: `${top.n.toLocaleString("en")} of ${got.pings.toLocaleString("en")} messages, from ${plural(top.people, "radio")}.`, sure: top.people > 2 ? "Fairly sure" : "A hint", why: top.people > 2 ? "Several people drove past it." : "It rests on one or two drivers, so it says more about where they drove than about the relay.", do: null, measure: measure(a, b, "the next relay", a >= 2 * b ? "far ahead" : a >= 1.3 * b ? "ahead" : "close together", "%", "share") }); }
  if (hours < 168 && got.pings >= 20) told.push({ state: share < everyone - 10 ? "warn" : "ok", title: share < everyone - 10 ? "Thinner cover than usual" : "Cover as usual or better", text: `${wide.toLocaleString("en")} messages were picked up by at least two relays.`, sure: "A hint", why: "It depends on where people happened to drive.", do: null, measure: measure(share, everyone, "the last 7 days", share < everyone - 10 ? "less than usual" : "good", "%", "share") });
  const withWay = got.drives.filter((d) => d.way.exact), r = got.rough;
  { const a = pct(withWay.length, got.drives.length), b = pct(usual.drives.filter((d) => d.way.exact).length, usual.drives.length);
    told.unshift({ state: "info", title: withWay.length ? `${plural(withWay.length, "drive")} told where ${withWay.length === 1 ? "it" : "they"} went` : "No drive told where it went", text: `${withWay.length} of ${plural(got.drives.length, "drive")} sent positions, which anybody can read. The other routes on the map are rough.`, sure: "Fairly sure",
      why: r ? `Tested on ${plural(r.n, "message")} from ${plural(r.radios, "radio")} that did send a position this week: half of the rough places were within ${r.half} km of it, 90 of 100 within ${r.most} km. Few radios, so other areas may differ.` : "Too few messages with a position this week to test how good the rough routes are.", do: null, measure: hours < 168 ? measure(a, b, "the last 7 days", a >= b + 10 ? "more than usual" : a <= b - 10 ? "less than usual" : "normal", "%", "share") : measure(a, 100, "every drive with positions", a >= 50 ? "many" : "few", "%", "share") }); }
  return [
    section("sparkles", "What this tells us", "All countries together. The mark on each bar is what we compare with.", insights(told)),
    section("radio-tower", "Relays that picked them up", "Counted when the relay, or a listening station, heard the driver directly.", h("div", { class: "sheet" }, table(["Relay", "Messages", "Share", "Drivers", "Last"], rows.map(([k, x]) => [got.names[k].role ? cell(got.names[k]) : `Unknown relay ${k.slice(0, 8)}`, x.n.toLocaleString("en"), `${pct(x.n, got.pings)} %`, x.people, ago(x.last)]), [1, 2, 3], 15))),
    section("car", `Drives (${drives.length})`, "A drive ends after 30 quiet minutes; fewer than 3 messages are not listed.", drives.length ? h("div", { class: "sheet" }, table(["Radio", "Started", "Lasted", "Messages", "Heard by two or more", "Most by", "Route"], drives.map((d) => { const best = Object.entries(d.first).sort((a, b) => b[1] - a[1])[0]; return [d.page ? h("a", { href: `#/person/${encodeURIComponent(d.name)}` }, d.name) : d.name, full(d.from), `${Math.max(1, Math.round((d.to - d.from) / 60))} min`, d.n, `${pct(d.wide, d.n)} %`, best ? h("a", { href: `#/node/${best[0]}` }, got.names[best[0]].name) : "not known", d.way.parts.length ? h("button", { class: "btn", type: "button", "aria-label": `Show the ${d.way.exact ? "" : "rough "}route of ${d.name} from ${full(d.from)}`, onclick: () => show(d) }, icon("map-pin"), d.way.exact ? "Route" : "Rough route") : "not known"]; }), [2, 3, 4], 10)) : h("p", { class: "quiet" }, "No drive of three messages or more in this time.")),
    openToAll(),
    h("p", { style: "margin-top:var(--s4)" }, h("a", { class: "btn", href: "#/drive" }, icon("route"), "Line up your own drive")),
  ];
}
