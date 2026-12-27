import { h, icon, dot, STATUS, ago, km, plural, placed, capped, section, table } from "./ui.js";
import { api, overview, feedNotice, place, store, isMine } from "./app.js";
import { COUNTRY, town } from "./places.js";
import { hillFeature, hillKey, hillLayer, hillText, link as terrain, spare } from "./ground.js";
import { drivesList, drivesMap, wayPoints, WINDOWS } from "./drive.js";
import { follow } from "./trail.js";
import { card, colour, crowd, groupKey, oneKey, oneWay, ownKey, path, pictures, set, tell } from "./crowd.js";

const live = new Set();
export function dropMaps() { for (const m of live) if (!m.getContainer().isConnected) { m.remove(); live.delete(m); } }
let loading;
function library() {
  return (loading ||= new Promise((ok, no) => {
    document.head.append(h("link", { rel: "stylesheet", href: "vendor/maplibre-gl.css" }), h("script", { src: "vendor/maplibre-gl.js", onload: ok, onerror: () => { loading = null; no(new Error("the map library did not load")); } }));
  }));
}
const dark = () => getComputedStyle(document.documentElement).colorScheme === "dark" || (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches);
export async function base(box, options) {
  await library();
  // Inside a page a map must not catch the finger that scrolls: there two fingers move it. "touch": only on touch screens, the wheel zooms at once.
  const calm = !options.big || (options.big === "touch" && matchMedia("(pointer: coarse)").matches);
  const map = new maplibregl.Map({ container: box, style: `https://tiles.openfreemap.org/styles/${dark() ? "dark" : "positron"}`, cooperativeGestures: calm, attributionControl: { compact: true }, ...options.view });
  live.add(map);
  map.on("styleimagemissing", (e) => { if (!map.hasImage(e.id)) map.addImage(e.id, new ImageData(1, 1)); });   // the dark style asks for a dot its icon set lacks
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }));
  const full = new maplibregl.FullscreenControl();         // iPhones cannot put a part of a page on the full screen; there the map fills the window instead
  map.addControl(full);
  if (calm) {                                      // on a page two fingers move the map, so the page can scroll; on the full screen one is enough
    full.on("fullscreenstart", () => map.cooperativeGestures.disable());
    full.on("fullscreenend", () => map.cooperativeGestures.enable());
  }
  await new Promise((ok, no) => { map.once("load", ok); setTimeout(() => no(new Error("the background map did not load")), 20000); });
  pictures(map);
  if (options.big) follow(map);
  // On a phone the open credit line would cover a tenth of the map: it folds into its "i" button after a few seconds, as OpenStreetMap's guideline allows.
  if (box.clientWidth < 640) setTimeout(() => box.querySelector(".maplibregl-compact-show")?.classList.remove("maplibregl-compact-show"), 5000);
  return map;
}
export const statusMark = (n) => (["up", "down", "unsure"].includes(n.status) ? n.status : "unknown");
export const broken = (box, e) => { console.warn(e); box.replaceChildren(h("p", { class: "pad" }, `The map is not available: ${e.message}. The table has the same information.`)); };

const hillCard = (a, b, g) => h("div", {}, h("p", {}, h("b", {}, `${a.name} – ${b.name}`)), h("p", {}, hillText(g, a.name)), h("p", {}, terrain(a, b, "Height profile and antenna heights")));

// ---------- one relay and its neighbours ----------
export function nodeMap(n, links) {
  const box = h("div", { class: "map", "data-ready": "", role: "region", "aria-label": `Map of ${n.name} and its neighbours. The table below has the same information.` });
  box.ready = async () => {
    try {
      const pts = [n, ...links], lon = pts.map((p) => p.lon), lat = pts.map((p) => p.lat), by = new Map(pts.map((p) => [p.key, p]));
      const map = await base(box, { view: { bounds: [[Math.min(...lon), Math.min(...lat)], [Math.max(...lon), Math.max(...lat)]], fitBoundsOptions: { padding: 44, maxZoom: 13 } } });
      map.addSource("links", { type: "geojson", data: set(links.filter((l) => l.way === "both" || l.way === "thin").map((l) => path(n, l, { both: l.way === "both" }))) });
      map.addLayer({ id: "thin", type: "line", source: "links", filter: ["!", ["get", "both"]], paint: { "line-color": colour("line-strong"), "line-width": 1.5, "line-dasharray": [1, 3] } });
      map.addLayer({ id: "both", type: "line", source: "links", filter: ["get", "both"], paint: { "line-color": colour("series"), "line-width": 3 } });
      oneWay(map, "one");
      map.getSource("one").setData(set(links.filter((l) => l.way === "in" || l.way === "out").map((l) => (l.way === "out" ? path(n, l, {}) : path(l, n, {})))));
      map.addSource("me", { type: "geojson", data: { type: "Feature", geometry: { type: "Point", coordinates: [n.lon, n.lat] }, properties: {} } });
      map.addLayer({ id: "me", type: "circle", source: "me", paint: { "circle-radius": 18, "circle-color": colour("mark"), "circle-opacity": 0.45 } });
      const relays = crowd(map, "relays");
      relays.set(pts.map((x) => ({ ...x, mark: statusMark(x), keep: x === n, rank: x === n ? 0 : 3 })));
      hillLayer(map, "hills");
      map.getSource("hills").setData(set(links.filter((l) => l.hill?.kind === "maybe").map((l) => hillFeature(l.hill, { key: l.key }))));
      map.on("click", (e) => {
        const hit = relays.at(e.point), say = (at, body) => tell(map, at, body);
        if (hit?.group) return relays.open(hit.group);
        if (hit) return say(hit.at, card(by.get(hit.key)));
        const f = map.queryRenderedFeatures(e.point, { layers: ["hills"] })[0], l = f && by.get(f.properties.key);
        if (l) say(l.hill.top.at, hillCard(n, l, l.hill));
      });
    } catch (e) { broken(box, e); }
  };
  return box;
}

// ---------- the whole mesh ----------
const AREAS = {
  hel: ["Helsinki area", ["FI"], [[24.3, 59.98], [25.4, 60.42]], true],
  FI: ["Finland", ["FI"], [[20.3, 58.4], [30.5, 65.8]]], gulf: ["Finland and Estonia", ["FI", "EE"], [[21.5, 57.6], [28.6, 61.8]]], EE: ["Estonia", ["EE"], [[21.7, 57.5], [28.3, 59.8]]],
  baltic: ["Estonia, Latvia, Lithuania", ["EE", "LV", "LT"], [[20.8, 53.8], [28.3, 59.8]]], LV: ["Latvia", ["LV"], [[20.9, 55.6], [28.3, 58.1]]], LT: ["Lithuania", ["LT"], [[20.9, 53.9], [26.9, 56.5]]],
  SE: ["Sweden", ["SE"], [[10.9, 55.2], [24.2, 66]]], NO: ["Norway", ["NO"], [[4.5, 57.9], [16, 65]]], DK: ["Denmark", ["DK"], [[7.9, 54.5], [15.2, 57.8]]], IS: ["Iceland", ["IS"], [[-24.6, 63.2], [-13.4, 66.6]]],
  all: ["All Nordic and Baltic countries", Object.keys(COUNTRY), [[4.5, 53.8], [30.5, 67.5]]],
};
const VIEWS = {
  status: ["check", "Status", "Is each relay working? Tap one to see more."],
  trouble: ["triangle-alert", "Trouble spots", ""],
  paths: ["route", "Most used paths", "Lines are links CoreScope has seen used. Thicker means more packets. Zoom in to see the quieter ones and the one-way links."],
  heat: ["thermometer", "Busy areas", "Where packets are passed on, last 24 hours. This is traffic at the relays, not radio coverage: a pale area can still have good reception. Names appear when you zoom in."],
  drives: ["car", "Wardrives", "Which relays picked up the test messages people sent while driving around. A bigger circle means a larger share. Solid routes come from positions the radios sent themselves. Dashed ones are rough: the radio sent no position, so they follow the relays that heard it. Each dot is a message, and straight lines join them. The map opens at the newest drive; zoom out for the others."],
};
const is = (...kinds) => (n) => n.trouble.some((t) => kinds.includes(t.kind));
const KINDS = {
  through: ["Getting through", is("down", "hearing", "other"), "Relays that are probably down, or that work but have trouble hearing or being heard, and links that work one way only."],
  down: ["Probably down", is("down"), "Silent for longer than usual for them, while relays next to them are still heard."],
  oneway: ["One-way links", () => false, "One relay hears the other well, but hardly gets through back. Messages pass, answers do not."],
  clock: ["Wrong clock", is("clock"), "An hour or more off. They still pass messages on, but others may ignore their announcements. Very common: a known firmware bug adds 28 hours at a time, and a clock that was never set starts years in the past."],
  hills: ["Hills in the way", () => false, "Weak links with a hill above the straight line between the antennas. The mark shows the highest point in the way: it might play a part. Presumed until somebody gives the real antenna heights."],
  better: ["Better than calculated", () => false, "Relays that keep getting through where the calculation says it should not work. Their antenna probably stands higher than assumed, or they are not where they say. Giving the real height makes every hint about them better."],
  all: ["Everything", (n) => n.trouble.length > 0, "Every problem we can see, wrong clocks included."],
};
const troubleMark = (n) => (is("down")(n) ? "down" : is("hearing", "other")(n) ? "trouble" : is("clock")(n) ? "clock" : statusMark(n));

export async function mapPage(_, q) {
  const [o, lines, one, hilly, odd] = await Promise.all([overview(), api("api/links"), api("api/oneway"), api("api/hills"), api("api/surprises")]);
  const all = o.nodes.filter((n) => (n.role === "repeater" || n.role === "room") && !n.gone && !n.long && n.country !== "other"), nodes = all.filter(placed), by = new Map(all.map((n) => [n.key, n])), p = place();
  let view = VIEWS[q.get("view")] ? q.get("view") : q.get("show") ? "status" : store.get("mapView", "status"), show = q.get("show") || "", kind = KINDS[q.get("kind")] ? q.get("kind") : "through";
  let area = AREAS[q.get("area")] ? q.get("area") : store.get("mapArea", "FI"), map = null, relays = null, picking = q.has("pick");
  if (!VIEWS[view]) view = "status";
  let hours = WINDOWS[q.get("hours")] ? q.get("hours") : String(store.get("driveHours", 24)), drives = null, week = null, asked = "", routes = null, fit = !q.has("at");
  if (!AREAS[area]) area = "FI";
  const links = one.links.map((l) => ({ ...l, from: by.get(l.a), to: by.get(l.b) })).filter((l) => l.from && l.to);
  const hills = hilly.links.map((x) => ({ ...x, from: by.get(x.a), to: by.get(x.b) })).filter((x) => x.from && x.to);      // least signal to spare first
  const ways = (k) => links.filter((l) => l.a === k || l.b === k).map((l) => (l.a === k ? `${l.to.name} hears it, but it hardly hears ${l.to.name} (${l.n.toLocaleString("en")} / ${l.back} packets).` : `It hears ${l.from.name}, but ${l.from.name} hardly hears it (${l.n.toLocaleString("en")} / ${l.back} packets).`));
  const here = (n) => { const [, countries, [[w, s], [e, no]], only] = AREAS[area]; return countries.includes(n.country) && (!only || (placed(n) && n.lon > w && n.lon < e && n.lat > s && n.lat < no)); };
  const used = lines.lines.map(([a, b, n]) => ({ a: by.get(lines.keys[a]), b: by.get(lines.keys[b]), n })).filter((l) => l.a && l.b).reverse();      // busiest first
  const busiest = () => used.filter((l) => here(l.a) || here(l.b));

  const better = odd.relays.filter((x) => by.has(x.key)).map((x) => ({ ...by.get(x.key), ...x })), seen = (q.get("at") || "").split(",").map(Number);
  let at = seen.length === 3 && placed({ lat: seen[0], lon: seen[1] }) && seen[2] > 0 ? seen : null;          // where the reader left the map: latitude, longitude, zoom
  const box = h("div", { class: "map tall", "data-ready": "", role: "region", "aria-label": "Map of relays. The list below has the same information." });
  const about = h("p", { class: "quiet", role: "status", style: "margin:var(--s2) 0" }), key = h("div", { class: "key" }), list = h("div", {}), kinds = h("div", { class: "field", style: "display:contents" });
  const seg = (label, items, now, pick) => h("div", { class: "seg slide", role: "group", "aria-label": label }, items.map(([v, ico, text]) => h("button", { class: "btn", type: "button", "aria-pressed": String(v === now), onclick: (e) => { for (const b of e.currentTarget.parentNode.children) b.setAttribute("aria-pressed", String(b === e.currentTarget)); pick(v); } }, ico && icon(ico), text)));
  const choose = (label, items, now, pick) => { const s = h("select", { id: "show", onchange: () => { pick(s.value); document.getElementById("show")?.focus(); } }, items.map(([v, text]) => h("option", { value: v, selected: v === now }, text))); return h("div", { class: "field" }, h("label", { for: "show" }, label), s); };
  const relayCell = (n) => h("span", {}, isMine(n) && h("span", { class: "dot s-own" }, icon("star"), h("span", { class: "sr" }, "Yours: ")), " ", h("a", { href: `#/node/${n.key}` }, n.name));
  const fly = (n) => h("button", { class: "btn", type: "button", "aria-label": `Show ${n.name} on the map`, onclick: () => { map?.easeTo({ center: [n.lon, n.lat], zoom: Math.max(11, map.getZoom()) }); box.scrollIntoView({ block: "nearest" }); } }, icon("map-pin"), "Show");

  const rows = (items) => capped(items.map(([title, body, n]) => h("li", { class: "item" }, h("div", { class: "grow" }, title, body), n && placed(n) ? fly(n) : null)));
  const small = (...text) => h("p", { class: "small quiet" }, text);
  const pair = (a, sign, b) => h("p", {}, relayCell(a), " ", sign, " ", relayCell(b));
  function statusList() {
    const got = all.filter((n) => here(n) && (!show || n.status === show)).sort((a, b) => b.relayed - a.relayed), hidden = got.filter((n) => !placed(n)).length;
    return section("radio-tower", `${AREAS[area][0]}: ${show ? STATUS[show][1].toLowerCase() : "all relays"}`, `${plural(got.length, "relay")}, busiest first.${hidden ? ` ${plural(hidden, "relay does", "relays do")} not tell a position and so ${hidden === 1 ? "is" : "are"} missing from the map.` : ""} Relays not heard for over two weeks are left out.`,
      h("div", { class: "sheet" }, table(["Relay", "State", "Heard", "Passed on in 24 h"], got.map((n) => [relayCell(n), h("span", { class: "tag" }, dot(n.status), n.headline), ago(n.seen), n.relayed.toLocaleString("en")]), [3], 20)));
  }
  function troubleList(bad, single, ridges, surprising) {
    const spots = new Map(), at = (n) => { const t = town(n) || "Position not told"; if (!spots.has(t)) spots.set(t, { t, relays: [], links: [] }); return spots.get(t); };
    for (const n of bad) at(n).relays.push(n);
    for (const l of single) at(l.from).links.push(l);
    if (kind === "hills") for (const l of ridges) at(l.from).links.push(l);
    const rank = (n) => (is("down")(n) ? 0 : is("hearing")(n) ? 1 : is("other")(n) ? 2 : 3);
    bad.sort((a, b) => rank(a) - rank(b) || b.relayed - a.relayed);
    const unread = one.of_relays - one.read_links, blank = AREAS[area][1].filter((c) => !one.countries.includes(c));
    const near = (n) => `${town(n) ? `Near ${town(n)}` : "Does not tell its position"}`, first = (t) => t.split(/(?<=\.) /)[0];
    const sick = (ico, title, lead, wanted) => { const got = bad.filter(is(wanted)); return got.length > 0 && section(ico, `${title} (${got.length})`, lead, rows(got.map((n) => [relayCell(n), small(`${first(n.trouble.find((t) => t.kind === wanted).text)} ${near(n)}${wanted === "down" ? "" : `, heard ${ago(n.seen)}`}.`), n]))); };
    const show = (k) => kind === "all" || (kind === "clock") === (k === "clock");
    return [
      kind !== "better" && section("map-pin", `Where the trouble is: ${AREAS[area][0]}`, "Counted by the nearest larger town. Choose one to see it on the map.", spots.size ? h("ul", { class: "sheet list spots" }, [...spots.values()].sort((a, b) => b.relays.length + b.links.length - a.relays.length - a.links.length).slice(0, 12).map((x) => {
        const first = x.relays.find(placed) || x.links[0]?.from, text = [x.relays.length && plural(x.relays.length, "relay"), x.links.length && plural(x.links.length, kind === "hills" ? "weak link" : "one-way link")].filter(Boolean).join(", ");
        return h("li", { class: "item" }, h("span", { class: "grow" }, h("b", {}, x.t), h("br"), h("span", { class: "small quiet" }, text)), first ? h("button", { class: "btn", type: "button", "aria-label": `Show ${x.t} on the map`, onclick: () => { zoomTo([...x.relays.filter(placed), ...x.links.flatMap((l) => [l.from, l.to])]); box.scrollIntoView({ block: "nearest" }); } }, icon("map-pin"), "Show") : null);
      })) : h("p", { class: "quiet" }, "Nothing of this kind right now.")),
      show("down") && sick("circle-x", "Probably down", "Silent for longer than usual for them, while relays next to them are still heard. “Not sure” and “can't tell” are not counted: they only mean that we have to wait.", "down"),
      show("hearing") && sick("ear-off", "Trouble hearing or being heard", "They work, but only in one direction. Its receiver may be weak or drowned in noise, or repeating may be switched off. Open a relay to see what we checked.", "hearing"),
      show("other") && sick("triangle-alert", "Worth a look", "Reported by the relays that are also listening stations: radio noise, restarts, a weak battery.", "other"),
      show("clock") && sick("clock", "Wrong clock", "They still pass messages on, but others may ignore their announcements until the clock is set.", "clock"),
      single.length > 0 && section("arrow-right", `One-way links (${single.length})`, "Packets counted over 7 days by stations that overheard them. A relay keeps quiet when another one passed the packet on first, so this is a strong sign, not proof. A trace in the MeshCore app is the proof. Usual reasons: one end has a weaker transmitter or antenna, or sits in more radio noise.",
        rows(single.map((l) => [pair(l.from, [icon("arrow-right"), h("span", { class: "sr" }, "gets through to")], l.to), small(`${l.n.toLocaleString("en")} packets there, ${l.back.toLocaleString("en")} back. ${km(l.from, l.to).toFixed(1)} km.`), l.to]))),
      ridges.length > 0 && section("mountain", `Weak links with a hill in the way (${ridges.length.toLocaleString("en")})`, `Least signal to spare first. Presumed, not proven: worked out from a height map, with ${hilly.assumed} m assumed for every antenna whose height nobody has given. Only what rises at least 20 m above the line is listed, unless both heights are known. In Finland a second map, of the bare ground, tells a hill from trees or buildings.`,
        rows(ridges.map((l) => [pair(l.from, "–", l.to), [small(dot(l.verdict === "reachable" ? "warn" : "bad"), ` ${l.what === "cover" ? "Trees or buildings" : "Hill"} ${l.top.km.toFixed(1)} km from ${l.from.name}, ${Math.round(l.top.above)} m above the line. ${l.km.toFixed(1)} km, ${spare(l)}. `, terrain(l.from, l.to, "Height profile"))], { ...l.from, name: "the hill", lon: l.top.at[0], lat: l.top.at[1] }]))),
      kind === "better" && (surprising.length ? section("sparkles", `Better than calculated (${surprising.length})`, `Links that work both ways although the calculation leaves 5 dB too little or worse. Three or more at one relay are no luck: of 100 such pairs only about 3 hear each other. ${odd.assumed} m is assumed for antennas nobody has given.`,
        rows(surprising.map((n) => [relayCell(n), small(`${n.with.length} of its ${n.works} working links should not work with an antenna at ${n.height} m${n.given ? ", the height given" : ""}: ${n.with.slice(0, 3).map((x) => x.name).join(", ")}${n.with.length > 3 ? " and others" : ""}. `, terrain(n, by.get(n.with[0].key), "Give its real height")), n]))) : h("p", { class: "quiet" }, "Nobody here does better than the calculation.")),
      ["hills", "better"].includes(kind) && hilly.done < 0.98 * hilly.total && h("p", { class: "notice", style: "margin-top:var(--s5)" }, dot("info"), `Worked out for ${hilly.done.toLocaleString("en")} of ${hilly.total.toLocaleString("en")} links so far.`),
      (kind === "through" || kind === "oneway" || kind === "all") && (unread > 0.05 * one.of_relays || blank.length > 0) && h("p", { class: "notice", style: "margin-top:var(--s5)" }, dot("info"), h("span", {}, unread > 0.05 * one.of_relays && `Links have been read for ${one.read_links.toLocaleString("en")} of ${one.of_relays.toLocaleString("en")} relays so far, so more one-way links may appear. `, blank.length > 0 && `Not searched for one-way links: ${blank.map((c) => COUNTRY[c]).join(", ")}. The servers there are too slow to be asked about every relay.`)),
    ];
  }
  function pathList() {
    const top = busiest().slice(0, 30);
    return section("route", `${AREAS[area][0]}: most used links`, "How many times CoreScope has seen a packet go from one of the two straight to the other. The relays of the first ten are named on the map first, as far as there is room.", top.length ? rows(top.map((l) => [pair(l.a, "–", l.b), small(`Seen used ${plural(l.n, "time")}. ${km(l.a, l.b).toFixed(1)} km.`), l.a])) : h("p", { class: "quiet" }, "No links seen here yet."));
  }
  function zoomTo(pts) {
    if (!map || !pts.length) return;
    const lon = pts.map((x) => x.lon), lat = pts.map((x) => x.lat);
    map.fitBounds([[Math.min(...lon), Math.min(...lat)], [Math.max(...lon), Math.max(...lat)]], { padding: box.clientWidth < 560 ? 30 : 60, maxZoom: 11 });
  }
  const remember = () => { const [path, query] = location.hash.split("?"), now = new URLSearchParams(query); if (at) now.set("at", at.join(",")); history.replaceState(history.state, "", `${path}?${now}`.replaceAll("%2C", ",")); };
  const goArea = () => map?.fitBounds(AREAS[area][2], { padding: 10 });

  const ready = () => drives && String(drives.hours) === hours;
  async function getDrives() {
    if (ready() || asked === hours) return;
    const want = asked = hours;
    try {
      const [a, b] = await Promise.all([api(`api/drives?hours=${want}`), week || api("api/drives?hours=168")]);
      week = b;
      if (want === hours) { drives = a; if (view === "drives") { apply(); showWays(); } }
    } catch (e) { if (view === "drives" && want === hours) list.replaceChildren(h("p", { class: "notice", role: "alert" }, dot("warn"), e.message)); } finally { if (asked === want) asked = ""; }
  }
  // The first look goes to the newest drive in this area, one with sent positions if there is any, unless the address says which piece of map to show.
  function showWays() {
    if (!fit || !map || !ready() || view !== "drives") return;
    const [[w, s], [e, no]] = AREAS[area][2], near = drives.drives.filter((d) => d.n >= 3 && wayPoints(d).some((x) => x.lon > w && x.lon < e && x.lat > s && x.lat < no)), d = near.find((x) => x.way.exact) || near[0];
    fit = false;
    if (d) zoomTo(wayPoints(d));
  }
  const showDrive = (d) => { routes?.pick(d); zoomTo(wayPoints(d)); box.scrollIntoView({ block: "nearest" }); };
  const apply = () => {
    const [, wanted, why] = KINDS[kind], bad = view === "trouble" ? (kind === "better" ? better : all.filter(wanted)) : [], single = ["through", "oneway", "all"].includes(kind) ? links : [], ridges = view === "trouble" && ["through", "hills", "all"].includes(kind) ? hills : [];
    about.textContent = view === "trouble" ? why : VIEWS[view][2];
    history.replaceState(history.state, "", `#/map?${new URLSearchParams([["view", view], ...(view === "status" && show ? [["show", show]] : []), ...(view === "trouble" ? [["kind", kind]] : []), ...(view === "drives" ? [["hours", hours]] : []), ["area", area], ...(at ? [["at", at.join(",")]] : []), ...(picking ? [["pick", "1"]] : [])])}`.replaceAll("%2C", ","));
    kinds.replaceChildren(...[view === "status" && choose("Show", [["", "All relays"], ...["up", "unsure", "down", "unknown"].map((x) => [x, STATUS[x][1]])], show, (v) => { show = v; apply(); }),
      view === "trouble" && choose("Show", Object.entries(KINDS).map(([k, x]) => [k, x[0]]), kind, (v) => { kind = v; apply(); }),
      view === "drives" && choose("Time", Object.entries(WINDOWS).sort((a, b) => a[0] - b[0]), hours, (v) => { hours = v; store.set("driveHours", v); apply(); })].flat().filter(Boolean));
    key.replaceChildren(...(view === "status" ? ["up", "unsure", "down", "unknown"].map((x) => h("span", {}, dot(x), " ", STATUS[x][1])) : view === "heat" ? [h("span", {}, "less traffic ", h("span", { class: "ramp" }), " more")] : view === "paths" ? [h("span", {}, h("span", { class: "stroke" }), "both ways, or not known better"), oneKey()]
      : view === "drives" ? [h("span", {}, h("span", { class: "spot", style: "background:var(--heat-3)" }), "relay: share of all test messages, in %"), h("span", {}, h("span", { class: "stroke" }), "route by the positions sent"), h("span", {}, h("span", { class: "stroke dash" }), "rough route by who heard it")]
      : kind === "better" ? [h("span", {}, "marks with a name: better than calculated")] : [h("span", {}, dot("down"), " probably down"), h("span", {}, dot("warn"), " works, but has a problem"), ["clock", "all"].includes(kind) && h("span", {}, h("span", { class: "dot s-warn" }, icon("clock")), " wrong clock"), single.length > 0 && oneKey(), ...(ridges.length ? hillKey(ridges) : []), h("span", {}, "small dots: other relays")].filter(Boolean)), ownKey(), groupKey());
    list.replaceChildren(...(view === "trouble" ? troubleList(bad.filter(here), single.filter((l) => here(l.from) || here(l.to)), kind === "through" ? [] : ridges.filter((l) => here(l.from) || here(l.to)), better.filter(here)).filter(Boolean) : view === "drives" ? (ready() ? drivesList(drives, Number(hours), week, relayCell, showDrive) : [h("div", { class: "spinner", role: "status", "aria-label": "Loading" })]) : [view === "paths" ? pathList() : statusList()]));
    if (view === "drives") getDrives();
    if (!map) return;
    const vis = (id, on) => map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
    vis("heat", view === "heat"); vis("both", view === "paths"); vis("drives", view === "drives"); routes.show(view === "drives"); vis("small", view === "trouble"); vis("hills", ridges.length > 0); vis("hill-lines", ridges.length > 0);
    map.setLayerZoomRange("hills", kind === "hills" ? 0 : 10, 24); map.setLayerZoomRange("hill-lines", kind === "hills" ? 8.5 : 11, 24);
    for (const id of ["one", "one-arrow"]) vis(id, view === "paths" || (view === "trouble" && single.length > 0));
    relays.from(view === "heat" || view === "drives" ? 8 : 0);
    for (const id of ["one", "one-arrow"]) map.setLayerZoomRange(id, view === "paths" ? 8.5 : 0, 24);
    if (view === "trouble") {
      const ends = new Set([...single, ...(kind === "hills" ? ridges : [])].flatMap((l) => [l.a, l.b])), sick = new Set(bad.map((n) => n.key));
      relays.set(nodes.filter((n) => sick.has(n.key) || ends.has(n.key) || isMine(n)).map((n) => ({ ...n, mark: sick.has(n.key) && kind !== "better" ? troubleMark(n) : statusMark(n), size: sick.has(n.key) ? 0.95 : 0.6, rank: is("down")(n) ? 1 : sick.has(n.key) ? 2 : 4 })));
    } else if (view === "status") relays.set(nodes.filter((n) => !show || n.status === show).map((n) => ({ ...n, mark: statusMark(n), rank: { down: 1, unsure: 2, up: 3 }[n.status] || 4 })));
    else if (view === "drives") {
      const got = ready() ? Object.entries(drives.relays).map(([k, x]) => ({ ...drives.names[k], ...by.get(k), ...x, key: k, share: 100 * x.n / drives.pings })).filter(placed) : [];
      map.getSource("drives").setData(set(got.map((n) => ({ type: "Feature", geometry: { type: "Point", coordinates: [n.lon, n.lat] }, properties: { r: 8 + 4 * Math.sqrt(n.share) } }))));
      routes.set(ready() ? drives.drives : []);
      relays.set(got.map((n) => ({ ...n, mark: "plain", lead: `${n.share < 1 ? "<1" : Math.round(n.share)} % `, keep: n.share >= 10 && "soft", rank: 100 - n.share })));
    } else if (view === "paths") {
      const named = [...new Set(busiest().slice(0, 10).flatMap((l) => [l.a.key, l.b.key]))], ends = new Set([...used.flatMap((l) => [l.a.key, l.b.key]), ...links.flatMap((l) => [l.a, l.b])]);
      relays.set(nodes.filter((n) => ends.has(n.key) || isMine(n)).map((n) => ({ ...n, mark: "plain", keep: named.includes(n.key) && "soft", rank: named.includes(n.key) ? 1 + named.indexOf(n.key) / 100 : 9 - Math.log10(1 + n.relayed) })));
    } else relays.set(nodes.map((n) => ({ ...n, mark: "plain", rank: 9 - Math.log10(1 + n.relayed) })));
  };
  box.ready = async () => {
    try {
      const made = await base(box, { big: true, view: at ? { center: [at[1], at[0]], zoom: at[2] } : p && !q.has("area") ? { center: [p.lon, p.lat], zoom: 9 } : { bounds: AREAS[area][2] } });
      const top = Math.max(1, ...nodes.map((n) => n.relayed)), most = Math.max(2, ...lines.lines.map((l) => l[2])), ends = lines.keys.map((k) => by.get(k));
      made.addSource("nodes", { type: "geojson", data: set(nodes.map((n) => ({ type: "Feature", geometry: { type: "Point", coordinates: [n.lon, n.lat] }, properties: { relayed: n.relayed } }))) });
      made.addSource("lines", { type: "geojson", data: set(lines.lines.filter(([a, b]) => ends[a] && ends[b]).map(([a, b, n]) => path(ends[a], ends[b], { n, w: Math.log(n + 1) / Math.log(most + 1), title: `${ends[a].name} – ${ends[b].name}` }))) });
      const clear = colour("heat-1").replace(/^rgba?\(([^)]+)\)$/, (_m, c) => `rgba(${c.split(",").slice(0, 3).join(",")},0)`);
      made.addLayer({ id: "heat", type: "heatmap", source: "nodes", filter: [">", ["get", "relayed"], 0], paint: { "heatmap-weight": ["/", ["ln", ["+", 1, ["get", "relayed"]]], Math.log(top + 1)], "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 4, 12, 7, 34, 11, 80], "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 4, 0.5, 11, 1.4], "heatmap-opacity": 0.8,
        "heatmap-color": ["interpolate", ["linear"], ["heatmap-density"], 0, clear, 0.1, colour("heat-1"), 0.35, colour("heat-2"), 0.55, colour("heat-3"), 0.75, colour("heat-4"), 1, colour("heat-5")] } });
      made.addLayer({ id: "both", type: "line", source: "lines", filter: [">", ["get", "w"], ["step", ["zoom"], 0.5, 7, 0.35, 9, 0]], paint: { "line-color": colour("series"), "line-width": ["interpolate", ["linear"], ["get", "w"], 0, 0.5, 0.5, 1.5, 1, 7] } });
      made.addLayer({ id: "small", type: "circle", source: "nodes", paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 5, 1.2, 11, 3.5], "circle-color": colour("neutral") } });
      made.addSource("drives", { type: "geojson", data: set([]) });
      made.addLayer({ id: "drives", type: "circle", source: "drives", paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 5, ["*", 0.3, ["get", "r"]], 11, ["get", "r"]], "circle-color": colour("heat-3"), "circle-opacity": 0.35, "circle-stroke-color": colour("series"), "circle-stroke-width": 1 } });
      routes = drivesMap(made);
      oneWay(made, "one");
      made.getSource("one").setData(set(links.map((l) => path(l.from, l.to, { n: l.n, title: `${l.from.name} → ${l.to.name}`, back: l.back }))));
      made.addSource("hill-lines", { type: "geojson", data: set(hills.map((l) => path(l.from, l.to, {}))) });
      made.addLayer({ id: "hill-lines", type: "line", source: "hill-lines", paint: { "line-color": colour("line-strong"), "line-width": 1, "line-dasharray": [3, 3] } });
      relays = crowd(made, "relays", { note: (items) => { const n = view === "trouble" || view === "status" ? items.filter((x) => x.status === "down").length : 0; return n && n < items.length ? `${n} down` : ""; } });
      hillLayer(made, "hills");
      made.getSource("hills").setData(set(hills.map((l, i) => hillFeature(l, { i }))));
      if (p) new maplibregl.Marker({ element: h("span", { class: "dot", style: "color:var(--mark)", role: "img", "aria-label": "Your place" }, icon("house")) }).setLngLat([p.lon, p.lat]).addTo(made);
      made.on("click", (e) => {
        if (picking) { picking = false; store.set("place", { label: "the point you chose", lat: e.lngLat.lat, lon: e.lngLat.lng }); location.hash = "#/"; return; }
        const hit = relays.at(e.point), say = (at, body) => tell(made, at, body), stop = view === "drives" && routes.at(e.point);
        if (stop) { routes.pick(stop.drive); return say(stop.at, stop.body); }
        if (view === "drives") routes.pick(null);
        if (hit?.group) return relays.open(hit.group);
        if (hit) return say(hit.at, view === "drives" ? h("div", {}, h("p", {}, h("b", {}, hit.item.name)), h("p", {}, `${plural(hit.item.n, "message")} from ${plural(hit.item.people, "driver")}, ${hit.item.share.toFixed(0)} % of all in this time. Last ${ago(hit.item.last)}.`), h("p", {}, h("a", { class: "btn", href: `#/node/${hit.key}` }, "Details"))) : card(by.get(hit.key), ways(hit.key)));
        const ridge = made.queryRenderedFeatures([[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]], { layers: ["hills"] })[0];
        if (ridge) { const l = hills[ridge.properties.i]; return say(l.top.at, hillCard(l.from, l.to, l)); }
        const f = made.queryRenderedFeatures([[e.point.x - 6, e.point.y - 6], [e.point.x + 6, e.point.y + 6]], { layers: ["one", "one-arrow", "both"] })[0];
        if (f) say(e.lngLat, h("div", {}, h("b", {}, f.properties.title), h("p", {}, "back" in f.properties ? `Works one way: ${f.properties.n.toLocaleString("en")} packets got through this way in 7 days, ${f.properties.back} the other way.` : `CoreScope saw this link used ${plural(f.properties.n, "time")}.`)));
      });
      map = made;
      apply();
      showWays();
      // Kept in the address, so Back and a shared link show the same piece of map.
      made.on("moveend", () => { if (!made.getContainer().isConnected || !location.hash.startsWith("#/map")) return; const c = made.getCenter(); at = [c.lat.toFixed(4), c.lng.toFixed(4), made.getZoom().toFixed(1)].map(Number); remember(); });
    } catch (e) { broken(box, e); }
  };
  apply();
  const areaPick = h("select", { id: "area", onchange: () => { area = areaPick.value; at = null; store.set("mapArea", area); apply(); goArea(); } }, Object.entries(AREAS).map(([k, a]) => h("option", { value: k, selected: k === area }, a[0])));
  return [feedNotice(o), h("h1", {}, "Map"), picking && h("p", { class: "notice" }, dot("info"), "Tap the map where you are. The point stays in this browser."),
    h("div", { class: "row", style: "margin:var(--s2) 0 0" }, seg("What to show", Object.entries(VIEWS).map(([v, x]) => [v, x[0], x[1]]), view, (v) => { view = v; store.set("mapView", v); apply(); })),
    h("div", { class: "filters" }, h("div", { class: "field" }, h("label", { for: "area" }, "Area"), areaPick), kinds, p && h("button", { class: "btn", type: "button", onclick: () => map?.flyTo({ center: [p.lon, p.lat], zoom: 10.5 }) }, icon("house"), "Near me")),
    box, about, key, list, h("p", { class: "small quiet", style: "margin-top:var(--s4)" }, "Marks that would cover each other are pushed apart; a thin line leads to the real place. Companions are not drawn here, even though many of them publish a position: they are people, not infrastructure.")];
}
