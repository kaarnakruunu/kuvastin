// "On which wall should it be?" Directions from a relay to its neighbours, on top of the building it stands on.
import { h, icon, dot, km, placed, plural, section, table } from "./ui.js";
import { link as terrain } from "./ground.js";
import { api, overview, feedNotice, mine } from "./app.js";
import { picker, relayChoices } from "./picker.js";
import { base, broken, statusMark } from "./map.js";
import { card, colour, crowd, ink, ownKey, set, tell } from "./crowd.js";
import { OPEN, ahead, bearing, building, compare, open, placeOf, side, walls } from "./geo.js";

const deg = (d) => `${Math.round(d) % 360}°`;
const where = (s) => (s.corner ? `Corner between ${side(s.faces[0])} and ${side(s.faces[1])}` : `Wall facing ${side(s.faces[0])}`);
const google = (at, more) => `https://www.google.com/maps/@?api=1&${new URLSearchParams(more(`${at.lat.toFixed(6)},${at.lon.toFixed(6)}`))}`;

export async function sightPage(key, q) {
  const [o, n] = await Promise.all([overview(), api(`api/node/${encodeURIComponent(key)}`)]);
  if (n.role === "companion" || !placed(n)) return [h("h1", {}, `What ${n.name} faces`), h("p", {}, "This needs a relay that tells its position. This one does not."), h("p", {}, h("a", { href: `#/node/${n.key}` }, "Back to its page"))];
  const given = (q.get("at") || "").split(",").map(Number);
  let spot = given.length === 2 && placed({ lat: given[0], lon: given[1] }) ? { lat: given[0], lon: given[1] } : { lat: n.lat, lon: n.lon };
  let faces = (q.get("wall") || "").split(",").filter((x) => x !== "").map(Number).filter(Number.isFinite).slice(0, 2), sides = null, house = null, map = null, relaysOn = null, close = true;
  const relays = o.nodes.filter((x) => (x.role === "repeater" || x.role === "room") && x.key !== n.key && placed(x) && !x.gone && !x.long && x.country !== "other"), byKey = new Map(relays.map((x) => [x.key, x]));
  let want = (q.has("want") ? q.get("want").split(",") : mine().map((m) => m.key)).filter((k) => byKey.has(k));
  const linked = new Set(n.links.map((l) => l.key));
  const others = relays.filter((x) => x.status === "up" && !linked.has(x.key) && km(spot, x) <= 10);
  const aim = (x) => ({ ...x, dir: bearing(spot, x), far: km(spot, x) });
  const links = () => [...n.links.filter((l) => placed(l) && l.role !== "companion"), ...want.filter((k) => !linked.has(k)).map((k) => ({ ...byKey.get(k), hears: 0, heard: 0 }))].map((x) => ({ ...aim(x), want: want.includes(x.key) }));

  const box = h("div", { class: "map tall", "data-ready": "", role: "region", "aria-label": "Map of the building and the directions to the neighbours. The tables below have the same information." });
  const answer = h("div", { "aria-live": "polite" }), detail = h("div", {}), wallName = h("output", { for: "wall" });
  const slider = h("input", { id: "wall", type: "range", min: 0, max: 355, step: 5, value: 0, oninput: () => { faces = [Number(slider.value)]; paint(); } });
  const zoom = (near, ico, text) => h("button", { class: "btn", type: "button", "aria-pressed": String(near === close), onclick: (e) => { close = near; for (const b of e.currentTarget.parentNode.children) b.setAttribute("aria-pressed", String(b === e.currentTarget)); frame(true); } }, icon(ico), text);

  const counted = (xs) => xs.filter((x) => x.want || x.status !== "down");      // no point in aiming at a relay that is off
  const list = (xs) => xs.map((x) => x.name).join(", ");
  const isHere = (ranked, here) => here.length > 0 && ranked.length > 0 && ranked[0].faces.every((f) => here.includes(f));
  const wish = picker({ id: "want", placeholder: "Relay name, or a part of it", items: relayChoices(relays), keep: false, none: "No active relay with a position has that name.", onpick: (x) => {
    if (!x) return;
    if (!want.includes(x.value)) want = [...want, x.value];
    choose();
  } }), wishes = h("div", { class: "row" });
  function choose() {                          // what counts has changed: suggest again
    faces = [];
    suggest();
    paint();
  }
  function suggest() {
    const r = sides?.length ? compare(sides, counted(links())) : [];
    if (faces.length || !r.length) return;
    const one = r.find((x) => !x.corner), two = r.find((x) => x.corner);
    faces = two && two.share - one.share >= 0.1 ? two.faces : one.faces;
  }
  function paint() {
    wishes.replaceChildren(...want.map((k) => h("button", { class: "btn", type: "button", "aria-label": `Stop aiming at ${byKey.get(k).name}`, onclick: () => { want = want.filter((x) => x !== k); choose(); } }, icon("flag"), byKey.get(k).name, icon("x"))));
    const all = links(), moved = spot.lat !== n.lat || spot.lon !== n.lon;
    const query = [moved && `at=${spot.lat.toFixed(6)},${spot.lon.toFixed(6)}`, faces.length && `wall=${faces.map(Math.round).join(",")}`, (want.length || q.has("want")) && `want=${want.join(",")}`].filter(Boolean).join("&");
    history.replaceState(history.state, "", `#/sight/${n.key}${query ? `?${query}` : ""}`);
    wallName.textContent = faces.length ? `${faces.map((f) => `${deg(f)}, ${side(f)}`).join(" and ")}` : "not chosen";
    if (faces.length) slider.value = Math.round(faces[0]);
    const ranked = sides?.length ? compare(sides, counted(all)) : [], best = ranked.find((x) => !x.corner), corner = ranked.find((x) => x.corner);
    const here = (sides || []).filter((w) => w.near < 5).map((w) => w.faces), stays = isHere(ranked, here);
    const through = here.length && !stays ? counted(all).filter((x) => !open(here, x.dir) && x.hears >= 100 && x.heard >= 100) : [];
    const total = counted(all).length, gain = best && corner && corner.share - best.share >= 0.1, pick = gain ? corner : best;
    answer.replaceChildren(!all.length ? h("p", { class: "notice" }, dot("info"), "No neighbour with a known position has been confirmed in the last 7 days, so there is nothing to aim at yet.") : pick ? h("div", { class: "verdict s-info" }, icon("antenna"), h("p", { class: "word" }, where(pick)),
      h("p", { class: "why" }, `${pick.behind.length ? `${pick.front.length} of the ${total} relays that count are` : `All ${total} relays that count are`} in front of it: ${list(pick.front)}.`, pick.behind.length ? ` The building stands in the way of ${list(pick.behind)}.` : "",
        gain ? ` If it has to be flat on one wall, the one facing ${side(best.faces[0])} is best; it loses ${list(best.behind.filter((x) => !corner.behind.includes(x)))}.` : ""),
      stays ? h("p", { class: "why" }, "That is where it is now.") : through.length ? h("p", { class: "why" }, `Moving is not urgent: from today's spot ${list(through)} ${through.length === 1 ? "gets" : "get"} through regularly although the building is in the way.`) : "",
      h("p", { class: "when" }, "Worked out from the building's outline on OpenStreetMap and who it has exchanged packets with in 7 days. Heights, other buildings and other antennas are not known here: check by eye.")) : h("p", { class: "notice" }, dot("info"), sides === null ? "Looking for the building on the map…" : "No building was found at this spot on the map. Set the direction of your wall below."));
    const rows = (xs, wide) => xs.map((x) => { const seen = !faces.length || open(faces, x.dir); return [h("span", {}, h("a", { href: `#/node/${x.key}` }, x.name), " ", x.way === "in" || x.way === "out" ? h("span", { class: "tag" }, dot("warn"), x.way === "in" ? "it hears them only" : "they hear it only") : null, x.want ? h("span", { class: "tag" }, icon("flag"), "you want this") : x.status === "down" ? h("span", { class: "tag" }, dot("down"), "not counted") : null), `${deg(x.dir)} ${side(x.dir)}`, `${x.far.toFixed(1)} km`, ...(wide ? [`${x.hears.toLocaleString("en")} / ${x.heard.toLocaleString("en")}`] : []), faces.length ? h("span", { class: "tag" }, dot(seen ? "ok" : "warn"), seen ? "in front" : "behind") : "choose a wall",
      h("span", {}, h("a", { href: google(spot, (c) => ({ map_action: "pano", viewpoint: c, heading: Math.round(x.dir > 180 ? x.dir - 360 : x.dir), pitch: 10 })), target: "_blank", rel: "noopener" }, "Street View"), h("br"), terrain(n, x))]; });
    const near = others.map(aim).sort((a, b) => a.far - b.far).slice(0, 12);
    detail.replaceChildren(...[
      ranked.length > 0 && section("scale", "Its walls compared", "The share counts how many packets each neighbour has exchanged with it. Neighbours it cannot reach from today's spot are missing from the share, so look at the last table too. Close neighbours often get through even from behind.", h("div", { class: "sheet" }, table(["Place", "Faces", "Neighbours in front", "Share of today's links", "Behind the building", "Map"], ranked.map((r) => [h("span", {}, where(r), sides.filter((w) => r.faces.includes(w.faces)).every((w) => w.near < 5) ? h("b", { class: "small" }, " (it is here now)") : ""), r.faces.map(deg).join(" + "), `${r.front.length} of ${total}`, `${Math.round(r.share * 100)} %`, list(r.behind) || "nobody", h("button", { class: "btn", type: "button", "aria-label": `Show ${where(r)} on the map`, onclick: () => { faces = r.faces; paint(); box.scrollIntoView({ block: "nearest" }); } }, icon("eye"), "Show")]), [2, 3]))),
      all.length > 0 && section("network", "Where its neighbours are", "Directions from true north. A plain compass points a little east of it in Finland, about 9° in Helsinki, so it shows that much less; many phones have a true north setting. Street View opens at street level, turned the right way. Terrain shows whether hills are in the way.",
        h("div", { class: "sheet" }, table(["Neighbour", "Direction", "Distance", "In / out", "From this wall", "Look"], rows(all.sort((a, b) => b.hears + b.heard - a.hears - a.heard), true), [2, 3], 10))),
      near.length > 0 && section("radio-tower", "Close, but not linked", "Working relays within 10 km that it has not been seen exchanging packets with. A better spot might reach some of them.",
        h("div", { class: "sheet" }, table(["Relay", "Direction", "Distance", "From this wall", "Look"], rows(near, false), [2], 10))),
    ].filter(Boolean));
    draw();
  }

  // ---- map ----
  const ray = (x, kind) => ({ type: "Feature", geometry: { type: "LineString", coordinates: [[spot.lon, spot.lat], [x.lon, x.lat]] }, properties: { kind, seen: !faces.length || open(faces, x.dir) } });
  function draw() {
    if (!map) return;
    const all = links();
    map.getSource("rays").setData(set(all.map((x) => ray(x, "link"))));
    relaysOn.set([...all, ...others].map((x) => ({ ...x, mark: statusMark(x), size: 0.8, rank: x.want ? 0 : linked.has(x.key) ? 1 : 5, keep: x.want })));
    map.getSource("spot").setData(set([{ type: "Feature", geometry: { type: "Point", coordinates: [spot.lon, spot.lat] }, properties: {} }]));
    // Shade from the chosen wall or corner itself, which need not be where the antenna is today.
    const off = house && faces.length ? placeOf(house, faces) : null, from = off ? { lat: spot.lat + off[1] / 110574, lon: spot.lon + off[0] / (111320 * Math.cos(spot.lat * Math.PI / 180)) } : spot;
    map.getSource("goal").setData(set(faces.length ? [{ type: "Feature", geometry: { type: "Point", coordinates: [from.lon, from.lat] }, properties: {} }] : []));
    const fans = faces.map((f) => { const arc = []; for (let a = -OPEN; a <= OPEN; a += 5) { const p = ahead(from, f + a, 70); arc.push([p.lon, p.lat]); } return { type: "Feature", geometry: { type: "Polygon", coordinates: [[[from.lon, from.lat], ...arc, [from.lon, from.lat]]] }, properties: {} }; });
    map.getSource("fan").setData(set(fans));
    signs();
  }
  // Direction signs sit on a ring around the spot, or at the neighbour itself when that is closer on the screen.
  function signs() {
    const c = map.project([spot.lon, spot.lat]), r = Math.min(box.clientWidth, box.clientHeight) * 0.36;
    map.getSource("signs").setData(set(links().sort((a, b) => b.hears + b.heard - a.hears - a.heard).slice(0, 14).flatMap((x, i) => {
      const e = map.project([x.lon, x.lat]), d = Math.hypot(e.x - c.x, e.y - c.y), k = Math.min(1, r / (d || 1)), near = d <= r, at = map.unproject([c.x + (e.x - c.x) * k, c.y + (e.y - c.y) * k]);
      if (near) return [];                              // its own mark and name are in view
      return { type: "Feature", geometry: { type: "Point", coordinates: [at.lng, at.lat] }, properties: { text: `${x.name}\n${deg(x.dir)}, ${x.far.toFixed(1)} km`, rank: i } };
    })));
  }
  function frame(animate) {
    if (!map) return;
    const pts = [spot, ...links()];
    if (close || pts.length < 2) map.easeTo({ center: [spot.lon, spot.lat], zoom: 17.2, animate });
    else map.fitBounds([[Math.min(...pts.map((p) => p.lon)), Math.min(...pts.map((p) => p.lat))], [Math.max(...pts.map((p) => p.lon)), Math.max(...pts.map((p) => p.lat))]], { padding: 60, animate });
  }
  function findWalls() {
    const rings = map.querySourceFeatures("openmaptiles", { sourceLayer: "building" }).flatMap((f) => (f.geometry.type === "Polygon" ? [f.geometry.coordinates[0]] : f.geometry.type === "MultiPolygon" ? f.geometry.coordinates.map((p) => p[0]) : []));
    house = building(spot, rings);
    sides = house ? walls(house) : [];
    map.getSource("house").setData(set(house ? [{ type: "Feature", geometry: { type: "Polygon", coordinates: [house.ring] }, properties: {} }] : []));
    suggest();
    paint();
  }
  box.ready = async () => {
    try {
      const made = await base(box, { big: true, view: { center: [spot.lon, spot.lat], zoom: 17.2 } });
      for (const id of ["fan", "house", "rays", "signs", "spot", "goal"]) made.addSource(id, { type: "geojson", data: set([]) });
      made.addLayer({ id: "house", type: "line", source: "house", paint: { "line-color": colour("ink"), "line-width": 2 } });
      made.addLayer({ id: "fan", type: "fill", source: "fan", maxzoom: 20, paint: { "fill-color": colour("series"), "fill-opacity": 0.18 } });
      made.addLayer({ id: "behind", type: "line", source: "rays", filter: ["!", ["get", "seen"]], paint: { "line-color": colour("warn"), "line-width": 2, "line-dasharray": [2, 2] } });
      made.addLayer({ id: "front", type: "line", source: "rays", filter: ["get", "seen"], paint: { "line-color": colour("series"), "line-width": 2.5 } });
      relaysOn = crowd(made, "relays");
      made.addLayer({ id: "spot", type: "circle", source: "spot", paint: { "circle-radius": 8, "circle-color": colour("mark"), "circle-stroke-color": colour("surface"), "circle-stroke-width": 2 } });
      made.addLayer({ id: "goal", type: "circle", source: "goal", paint: { "circle-radius": 13, "circle-opacity": 0, "circle-stroke-color": colour("ink"), "circle-stroke-width": 3 } });
      made.addLayer({ id: "signs", type: "symbol", source: "signs", layout: { "text-field": ["get", "text"], "text-font": ["Noto Sans Regular"], "text-size": 12, "symbol-sort-key": ["get", "rank"], "text-variable-anchor": ["center", "top", "bottom", "left", "right"], "text-radial-offset": 0.8, "text-padding": 1 }, paint: { ...ink(), "text-halo-width": 2.5 } });
      map = made;
      made.on("move", signs);
      made.on("click", (e) => {
        const hit = relaysOn.at(e.point);
        if (hit?.group) return relaysOn.open(hit.group);
        if (hit) { tell(made, hit.at, card(hit.item.name && byKey.get(hit.key) || hit.item)); return; }
        if (made.getZoom() < 15) return; spot = { lat: e.lngLat.lat, lon: e.lngLat.lng }; findWalls(); });
      draw();
      if (made.loaded()) findWalls(); else made.once("idle", findWalls);
    } catch (e) { sides = []; paint(); broken(box, e); }
  };
  paint();
  return [feedNotice(o), h("h1", {}, `Which wall suits ${n.name}?`), h("p", { class: "quiet", style: "max-width:var(--measure);margin-bottom:var(--s4)" }, "A radio on a wall reaches what is in front of the wall. The building itself blocks most of what is behind it, so the best wall is the one that looks towards the relays you need."),
    h("div", { class: "aim" }, h("label", { for: "want" }, "Relays you want it to reach (your starred ones are here already)"), wish.el, wishes),
    h("div", { style: "margin-top:var(--s4)" }, answer), h("div", { class: "row", style: "margin-top:var(--s4)" }, h("div", { class: "seg even", role: "group", "aria-label": "Map view" }, zoom(true, "house", "The building"), zoom(false, "map", "All neighbours")),
      h("a", { class: "btn", href: google(spot, (c) => ({ map_action: "map", center: c, zoom: 19, basemap: "satellite" })), target: "_blank", rel: "noopener" }, icon("external-link"), "Google satellite view")),
    h("p", { class: "quiet", style: "margin:var(--s2) 0" }, "Lines point straight at each neighbour: follow one on the map to see which landmark it passes over. Not quite the right spot? Tap where the antenna really is."), box,
    h("div", { class: "key" }, h("span", {}, h("span", { class: "stroke" }), "in front of the chosen wall"), h("span", {}, h("span", { class: "stroke hidden-side" }), "behind it"), h("span", {}, "orange dot: today's spot"), h("span", {}, "black ring: the chosen wall or corner"), h("span", {}, "shaded: what it looks at"), ownKey()),
    h("div", { class: "aim" }, h("label", { for: "wall" }, "Try another direction for the wall"), slider, wallName), detail,
    h("p", { style: "margin-top:var(--s5)" }, h("a", { href: `#/node/${n.key}` }, `Back to ${n.name}`))];
}
