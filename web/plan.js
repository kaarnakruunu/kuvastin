// "Where should a new relay stand?" A pin on the map, like in any map service: tap to drop it, drag it, read who would probably hear it.
import { h, icon, dot, km, placed, plural, tip } from "./ui.js";
import { api, overview, feedNotice, place } from "./app.js";
import { base, broken, statusMark } from "./map.js";
import { card, colour, crowd, groupKey, ownKey, path, set, tell } from "./crowd.js";
import { bearing, side } from "./geo.js";
import { HEIGHT as START, heightField, spare } from "./ground.js";
import { picker, relayChoices } from "./picker.js";
import { TOWNS } from "./places.js";

const CHANCE = { likely: ["ok", "Likely"], possible: ["warn", "Possible"], unlikely: ["quiet", "Unlikely"], no: ["bad", "Hardly"] };
const chance = (x) => h("span", { class: "tag" }, dot(CHANCE[x.chance][0]), CHANCE[x.chance][1]);
const round = (v) => Number(v.toFixed(5));
const spotRef = (p) => `${round(p.lat)},${round(p.lon)}`;

export async function planPage(_, q) {
  const o = await overview(), relays = o.nodes.filter((n) => (n.role === "repeater" || n.role === "room") && !n.gone && !n.long && n.country !== "other" && placed(n)).sort((a, b) => a.name.localeCompare(b.name));
  const by = new Map(relays.map((n) => [n.key, n])), choices = relayChoices(relays), label = new Map(choices.map((x) => [x.value, x.name]));
  const given = (q.get("at") || "").split(",").map(Number), start = { lat: given[0], lon: given[1] };
  const s = { at: placed(start) ? start : null, h: Math.min(300, Math.max(1, Math.round(Number(q.get("h"))) || START)), a: by.has(q.get("a")) ? q.get("a") : "", b: by.has(q.get("b")) ? q.get("b") : "", pair: q.has("a") || q.has("pair") };
  let map = null, pin = null, crowded = null, turn = 0, seek = 0, heard = null, found = null, markers = [], past = [];

  const said = h("p", { class: "small", role: "status" });
  const answer = h("div", { class: "answer", "aria-live": "polite" }), joined = h("div", { "aria-live": "polite" });
  const box = h("div", { class: "map tall", "data-ready": "", role: "region", "aria-label": "Map for choosing a place. The place can also be typed into the search field, and the list has the same information as the map." });

  // ---- one place ----
  function put(at, { look = false, back = false } = {}) {
    if (!back) past.push(s.at);
    s.at = at && { lat: round(at.lat), lon: round(at.lon) };
    if (look && s.at) map?.easeTo({ center: [s.at.lon, s.at.lat], zoom: Math.max(map.getZoom(), 11) });
    work();
  }
  const goto = picker({ id: "plan-find", placeholder: "Town, relay, or 60.17, 24.94", none: "Nothing here has that name. Try a larger town, or a relay's name.",
    items: [...Object.entries(TOWNS).map(([t, [lat, lon]]) => ({ name: t, icon: "map", rank: -1, value: { lat, lon, zoom: 11.5 } })), ...choices.map((x) => ({ ...x, value: { ...by.get(x.value), zoom: 13 } }))],
    other: (text) => { const m = text.match(/^(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)$/), p = m && { lat: Number(m[1]), lon: Number(m[2]) }; return p && { name: `${p.lat}, ${p.lon}`, note: "drop the pin here", value: { ...p, pin: true } }; },
    onpick: (x) => {
      said.textContent = "";
      if (!x) return;
      if (x.value.pin) return put(x.value, { look: true });
      map?.easeTo({ center: [x.value.lon, x.value.lat], zoom: x.value.zoom });
      said.textContent = "Now tap the map where the relay could stand.";
    } });
  const undo = h("button", { class: "btn", type: "button", onclick: () => put(past.pop(), { back: true }) }, icon("undo-2"), "Undo");
  const away = h("button", { class: "btn", type: "button", onclick: () => put(null) }, icon("trash-2"), "Remove pin");
  const mast = heightField("plan-h", "Antenna height, metres above the ground or roof", () => { s.h = Math.min(300, Math.max(1, Math.round(Number(mast.input.value)) || START)); mast.input.value = s.h; work(); if (s.pair) between(); });
  mast.input.value = s.h;

  // ---- between two relays ----
  const field = (end, text) => {
    const p = picker({ id: `plan-${end}`, items: choices, placeholder: "Relay name, or a part of it", none: "No active relay with a position has that name.", onpick: (x) => { s[end] = x?.value || ""; said.textContent = ""; between(); } });
    p.show(s[end] ? label.get(s[end]) : "");
    return { ...p, el: h("div", { class: "field" }, h("label", { for: p.input.id }, text), p.el) };
  };
  const from = field("a", "First relay"), to = field("b", "Second relay");
  const mode = (pair, ico, text) => h("button", { class: "btn", type: "button", onclick: () => { s.pair = pair; said.textContent = ""; address(); paint(); if (pair) between(); else { joined.replaceChildren(); found = null; marks(); } } }, icon(ico), text);
  const modes = [mode(false, "map-pin", "Try a place"), mode(true, "waypoints", "Join two relays")];
  const one = h("div", { class: "field" }, h("label", { for: "plan-find" }, "Go to"), goto.el), two = h("div", { class: "stack" }, from.el, to.el);
  const controls = h("div", { class: "controls stack" }, h("div", { class: "seg fill", role: "group", "aria-label": "What to plan" }, modes), one, two, mast.el, said);

  const address = () => history.replaceState(history.state, "", `#/plan?${new URLSearchParams([["at", s.at ? spotRef(s.at) : ""], ["h", s.h === START ? "" : s.h], ["a", s.pair ? s.a : ""], ["b", s.pair ? s.b : ""], ["pair", s.pair && !s.a ? "1" : ""]].filter((x) => x[1]))}`.replaceAll("%2C", ","));

  async function between() {
    const my = ++seek;
    address(); found = null; marks(); joined.replaceChildren();
    if (!s.a || !s.b) return paint();
    if (s.a === s.b) { said.textContent = "Choose two different relays."; return paint(); }
    joined.replaceChildren(h("p", { class: "notice" }, dot("info"), "Trying places between them. This takes a few seconds."));
    try { const got = await api(`api/between?${new URLSearchParams({ a: s.a, b: s.b, h: s.h })}`); if (my !== seek) return; found = got; }
    catch (e) { if (my !== seek) return; joined.replaceChildren(h("p", { class: "notice", role: "alert" }, dot("warn"), e.message)); return; }
    marks(); paint();
    const pts = [found.a, found.b], lon = pts.map((p) => p.lon), lat = pts.map((p) => p.lat);
    map?.fitBounds([[Math.min(...lon), Math.min(...lat)], [Math.max(...lon), Math.max(...lat)]], { padding: 70, maxZoom: 13 });
  }
  function offer() {
    const f = found, a = f.a.name, b = f.b.name, both = f.heard.there >= 10 && f.heard.back >= 10;
    return [
      both ? h("p", { class: "notice" }, dot("ok"), h("span", {}, `They already hear each other directly: ${f.heard.there.toLocaleString("en")} packets there and ${f.heard.back.toLocaleString("en")} back in 7 days.`)) : null,
      f.chain ? h("p", { class: "notice" }, dot("ok"), h("span", {}, `Relays already join them: ${f.chain.map((n) => n.name).join(" → ")}. `, h("a", { href: `#/route?from=${f.a.key}&to=${f.b.key}` }, "See the route"))) : null,
      ...f.joined.slice(0, 3).map((n) => h("p", { class: "notice" }, dot(n.weak ? "warn" : "ok"), h("span", {}, h("a", { href: `#/node/${n.key}` }, n.name), n.weak ? ` hears both and is heard by both, but one direction is weak: ${n.weak.a} → ${n.weak.b}, ${n.weak.n.toLocaleString("en")} packets in 7 days. Do not count on it alone.` : " already exchanges packets with both, both ways."))),
      h("h2", {}, f.places.length ? "Best places in between" : "No good place found"),
      h("p", { class: "small quiet" }, `The best of ${f.tried} high points between them.`, tip("how the places are chosen", "We take the highest point of each small square of land between the two, trees and roofs included, and calculate the signal from there to both. Whether you may put a relay there, and whether there is power, only you can find out.")),
      h("ol", { class: "sheet list" }, f.places.map((x, i) => {
        const at = { lat: x.at[1], lon: x.at[0] }, on = s.at && km(s.at, at) < 0.02;
        return h("li", {}, h("button", { type: "button", class: "item pick", "aria-pressed": String(Boolean(on)), onclick: () => put(at, { look: false }) }, h("span", { class: "peak place" }, String(i + 1)),
          h("span", { class: "grow" }, h("b", {}, `${km(f.a, at).toFixed(1)} km ${side(bearing(f.a, at))} of ${a}`), h("br"), h("span", { class: "small quiet" }, high(x.ground, x.bare)), h("br"), h("span", { class: "small" }, a, " ", chance(x.legs[0]), " ", b, " ", chance(x.legs[1]))), icon("chevron-right")));
      })),
    ];
  }
  const high = (ground, bare) => (bare == null ? `${Math.round(ground)} m above the sea, trees and roofs included.` : ground - bare >= 5 ? `Ground ${Math.round(bare)} m above the sea, with trees or a building of about ${Math.round(ground - bare)} m on it.` : `Open ground, ${Math.round(bare)} m above the sea.`);

  // ---- the pin's answer ----
  async function work() {
    const my = ++turn;
    address(); heard = null; draw();
    if (!s.at) return paint();
    answer.setAttribute("aria-busy", "true");
    answer.replaceChildren(h("p", { class: "notice" }, dot("info"), "Calculating who would hear it. A new area takes up to a minute the first time."));
    try { const got = await api(`api/plan?at=${spotRef(s.at)}&h=${s.h}`); if (my !== turn) return; heard = got; }
    catch (e) { if (my !== turn) return; answer.replaceChildren(h("p", { class: "notice", role: "alert" }, dot("warn"), e.message)); answer.removeAttribute("aria-busy"); buttons(); return; }
    answer.removeAttribute("aria-busy");
    paint(); draw();
  }
  const row = (x) => h("li", {}, h("a", { class: "item", href: `#/ground?a=${spotRef(s.at)}&ha=${s.h}&b=${x.key}` }, dot(CHANCE[x.chance][0]), h("span", { class: "grow" }, h("b", {}, x.name), h("br"), h("span", { class: "small quiet" }, `${CHANCE[x.chance][1]}. ${x.km.toFixed(1)} km ${side(bearing(s.at, x))}, ${spare(x)}`)), icon("chevron-right")));
  function result() {
    const n = (c) => heard.links.filter((x) => x.chance === c).length, likely = n("likely"), maybe = n("possible"), want = s.pair ? [s.a, s.b].filter(Boolean) : [];
    const rows = [...heard.links].sort((a, b) => want.includes(b.key) - want.includes(a.key)), top = rows.slice(0, 8), rest = rows.slice(8);
    return [
      h("div", { class: `verdict slim s-${likely ? "ok" : maybe ? "warn" : "bad"}` }, icon(likely ? "circle-check" : maybe ? "triangle-alert" : "circle-x"), h("p", { class: "word" }, likely ? `Likely heard by ${plural(likely, "relay")}` : maybe ? `Might be heard by ${plural(maybe, "relay")}` : "Probably heard by nobody"),
        h("p", { class: "why" }, likely && maybe ? `${maybe} more ${maybe === 1 ? "is" : "are"} possible. ` : "", heard.ground == null ? `No active relay within ${heard.reach} km.` : `The top of the ground, trees or roof here is ${Math.round(heard.ground)} m above the sea.`, !likely && heard.tried ? " A higher antenna or a higher place may help." : "")),
      top.length ? h("ul", { class: "sheet list" }, top.map(row)) : null,
      rest.length ? h("details", {}, h("summary", {}, `${rest.length} more`), h("ul", { class: "sheet list" }, rest.map(row))) : null,
      h("details", {}, h("summary", {}, "How sure is this?"), h("ul", { class: "bullets small" },
        h("li", {}, "A calculation from a height map, not a measurement. We compared it with 1,390 pairs of Finnish relays: with 40 dB or more to spare, 8 of 10 pairs had been heard together (“likely”), with 20 to 40 dB about 5 of 10 (“possible”), with 10 to 20 dB 2 of 10 (“unlikely”)."),
        h("li", {}, `${plural(heard.tried, "active relay")} within ${heard.reach} km ${heard.tried === 1 ? "was" : "were"} tried, the nearest first. Where nobody has given the antenna height, ${heard.assumed} m is assumed.`),
        h("li", {}, "The height map includes roofs and treetops, one value per 30 m. On a roof, give the height of the mast above the roof."),
        h("li", {}, "The place is not saved on the site. It is only in this page's address, so you can bookmark it or send it to somebody."))),
    ].filter(Boolean);
  }
  const empty = () => h("p", { class: "hintline" }, icon("map-pin"), s.pair ? h("span", {}, "Choose two relays, above or by tapping them on the map. You get the best places for one relay in between.") : h("span", {}, h("b", {}, "Tap the map"), " where a relay could stand. You see who would probably hear it."));
  function buttons() {
    undo.hidden = !past.length; away.hidden = !s.at;
    answer.append(h("div", { class: "row", style: "margin-top:var(--s3)" }, undo, away));
  }
  function paint() {
    modes.forEach((b, i) => b.setAttribute("aria-pressed", String(s.pair === Boolean(i))));
    one.hidden = s.pair; two.hidden = !s.pair;
    if (s.pair && found) joined.replaceChildren(...offer().filter(Boolean));
    if (heard) answer.replaceChildren(...result()); else if (!answer.hasAttribute("aria-busy") || !s.at) answer.replaceChildren(...(s.pair && found ? [] : [empty()]));
    buttons();
  }

  // ---- map ----
  function marks() {
    for (const m of markers) m.remove();
    markers = [];
    if (!map || !crowded) return;
    crowded.set(relays.map((n) => ({ ...n, mark: statusMark(n), keep: n.key === s.a || n.key === s.b, size: n.key === s.a || n.key === s.b ? 1 : 0.7, rank: n.key === s.a || n.key === s.b ? 0 : 5 })));
    map.getSource("ends").setData(set((s.pair ? [s.a, s.b] : []).map((k) => by.get(k)).filter(Boolean).map((n) => ({ type: "Feature", geometry: { type: "Point", coordinates: [n.lon, n.lat] }, properties: {} }))));
    markers = (found?.places || []).map((x, i) => {
      const el = h("button", { type: "button", class: "peak place", "aria-label": `Place ${i + 1}` }, String(i + 1));
      el.addEventListener("click", (e) => { e.stopPropagation(); put({ lat: x.at[1], lon: x.at[0] }); });
      return new maplibregl.Marker({ element: el }).setLngLat(x.at).addTo(map);
    });
  }
  function draw() {
    if (!map) return;
    if (!s.at) { pin?.remove(); pin = null; }
    else if (pin) pin.setLngLat([s.at.lon, s.at.lat]);
    else {
      pin = new maplibregl.Marker({ draggable: true, color: colour("action") }).setLngLat([s.at.lon, s.at.lat]).addTo(map);
      pin.getElement().setAttribute("aria-label", "The planned relay. Drag it to move it.");
      pin.getElement().addEventListener("click", (e) => e.stopPropagation());
      pin.on("dragend", () => { const p = pin.getLngLat(); put({ lat: p.lat, lon: p.lng }); });
    }
    map.getSource("reach").setData(set(s.at && heard ? heard.links.filter(placed).map((x) => path(s.at, x, { chance: x.chance })).reverse() : []));
  }
  box.ready = async () => {
    try {
      const p = place(), c = s.at || (s.a && by.get(s.a)) || p;
      const made = await base(box, { big: "touch", view: c ? { center: [c.lon, c.lat], zoom: s.at ? 11 : 9.5 } : { bounds: [[24.3, 59.98], [25.4, 60.42]] } });
      for (const id of ["reach", "ends"]) made.addSource(id, { type: "geojson", data: set([]) });
      const only = (c) => ["==", ["get", "chance"], c];
      made.addLayer({ id: "unlikely", type: "line", source: "reach", filter: only("unlikely"), minzoom: 9, paint: { "line-color": colour("neutral"), "line-width": 1, "line-dasharray": [1, 4] } });
      made.addLayer({ id: "possible", type: "line", source: "reach", filter: only("possible"), paint: { "line-color": colour("warn"), "line-width": 2, "line-dasharray": [3, 2] } });
      made.addLayer({ id: "likely", type: "line", source: "reach", filter: only("likely"), paint: { "line-color": colour("good"), "line-width": 3 } });
      made.addLayer({ id: "ends", type: "circle", source: "ends", paint: { "circle-radius": 17, "circle-color": colour("mark"), "circle-opacity": 0.4 } });
      crowded = crowd(made, "relays");
      made.on("click", (e) => {
        const hit = crowded.at(e.point);
        if (hit?.group) return crowded.open(hit.group);
        if (hit && s.pair && (!s.a || !s.b) && hit.key !== s.a) { const end = s.a ? "b" : "a"; s[end] = hit.key; (end === "a" ? from : to).show(label.get(hit.key)); return between(); }
        if (hit) return tell(made, hit.at, card(by.get(hit.key)));
        put({ lat: e.lngLat.lat, lon: e.lngLat.lng });
      });
      map = made;
      marks(); draw();
      if (found) map.fitBounds([[Math.min(found.a.lon, found.b.lon), Math.min(found.a.lat, found.b.lat)], [Math.max(found.a.lon, found.b.lon), Math.max(found.a.lat, found.b.lat)]], { padding: 70, maxZoom: 13, animate: false });
    } catch (e) { broken(box, e); }
  };
  paint();
  if (s.at) work();
  if (s.pair && s.a && s.b) between();
  return [feedNotice(o), h("h1", {}, "Plan a relay"), h("p", { class: "quiet", style: "max-width:var(--measure);margin-bottom:var(--s4)" }, "Try a place before you carry anything up to a roof. Nothing you do here is saved or shown to others."),
    h("div", { class: "planner" }, controls, h("div", { class: "where" }, box, h("div", { class: "key" }, h("span", {}, h("span", { class: "stroke likely" }), "likely"), h("span", {}, h("span", { class: "stroke possible" }), "possible"), h("span", {}, h("span", { class: "stroke dash" }), "unlikely (when zoomed in)"), ownKey(), groupKey())), h("div", { class: "found stack" }, joined, answer))];
}
