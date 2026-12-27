// "Can this relay reach that one?" Shows the best known chain each way, and lets you tap your own chain on the map.
import { h, icon, copyText, dot, km, placed, plural, section, table, tip } from "./ui.js";
import { picker, relayChoices } from "./picker.js";
import { ask, key as groundKey, layers as groundLayers, link as terrain, spare, verdict as groundVerdict, hillText } from "./ground.js";
import { api, overview, feedNotice, mine, place } from "./app.js";
import { bearing, side } from "./geo.js";
import { base, broken, statusMark } from "./map.js";
import { colour, crowd, groupKey, ownKey, path, set, tell } from "./crowd.js";

const STRENGTH = { often: ["ok", "often"], sometimes: ["info", "sometimes"], rarely: ["warn", "rarely"], never: ["bad", "never seen"] };
const strong = (x) => h("span", { class: "tag" }, dot(STRENGTH[x.strength][0]), x.n ? `${STRENGTH[x.strength][1]}, ${x.n.toLocaleString("en")}` : STRENGTH[x.strength][1]);

async function copy(value, said) {
  try { await copyText(value); said.textContent = "Copied."; } catch { said.textContent = "The browser did not allow copying. Select the text and copy it by hand."; }
}

export async function routePage(_, q) {
  const [o, single] = await Promise.all([overview(), api("api/oneway")]), oneWay = new Set(single.links.map((l) => `${l.a}>${l.b}`));
  const relays = o.nodes.filter((n) => (n.role === "repeater" || n.role === "room") && !n.gone && !n.long && n.country !== "other").sort((a, b) => a.name.localeCompare(b.name));
  const by = new Map(relays.map((n) => [n.key, n])), choices = relayChoices(relays), label = new Map(choices.map((x) => [x.value, x.name]));

  const s = { from: by.has(q.get("from")) ? q.get("from") : "", to: by.has(q.get("to")) ? q.get("to") : "", via: (q.get("via") || "").split(",").filter((k) => by.has(k)), own: q.has("own") || q.has("via"), ground: q.has("ground"), bytes: 2 };
  if (!s.from && s.to) {
    const p = place(), others = relays.filter((n) => n.key !== s.to && n.status === "up");
    s.from = mine().find((m) => m.key !== s.to && by.has(m.key))?.key || (p && others.filter(placed).sort((a, b) => km(p, a) - km(p, b))[0]?.key) || "";
  }
  let data = null, map = null, crowded = null, turn = 0, first = true;
  const name = (k) => by.get(k)?.name || data?.nodes[k]?.name || k.slice(0, 8);
  const shown = () => (s.own ? data?.own : data?.there);

  // ---- choosing the two ends ----
  const field = (side, text) => {
    const p = picker({ id: `pick-${side}`, items: choices, placeholder: "Relay name, or a part of it", none: "No active relay has that name.", onpick: (x) => { s[side] = x?.value || ""; changed(); } });
    return { ...p, el: h("div", { class: "end" }, h("label", { for: p.input.id }, text), p.el) };
  };
  const from = field("from", "Start: the relay that hears your radio"), to = field("to", "Destination: the relay you want to reach");
  const said = h("p", { class: "small", role: "status" });
  const ends = h("div", { class: "ends" }, from.el, h("button", { class: "btn", type: "button", "aria-label": "Swap start and destination", onclick: () => { [s.from, s.to] = [s.to, s.from]; s.via.reverse(); changed(); } }, icon("arrow-left-right"), h("span", { class: "word" }, "Swap")), to.el);

  // ---- suggested or own route ----
  const modeBtn = (own, ico, text) => h("button", { class: "btn", type: "button", onclick: () => { s.own = own; changed(); } }, icon(ico), text);
  const modes = [modeBtn(false, "waypoints", "Best known"), modeBtn(true, "map-pin", "My own hops")];
  const undo = h("button", { class: "btn", type: "button", onclick: () => { s.via.pop(); changed(); } }, icon("undo-2"), "Undo last hop");
  const adopt = h("button", { class: "btn", type: "button", onclick: () => { s.via = data.there.hops.slice(1, -1); changed(); } }, icon("waypoints"), "Start from the best known route");
  const hills = h("button", { class: "btn", type: "button", onclick: () => { s.ground = !s.ground; changed(); } }, icon("mountain"), "Show hills in the way");
  const help = h("p", { class: "quiet", role: "status", style: "margin:var(--s2) 0" });
  const box = h("div", { class: "map tall", "data-ready": "", role: "region", "aria-label": "Map of the route. The tables below have the same information, and hops can be added from the list below it." });
  const key = h("div", { class: "key" }, h("span", {}, h("span", { class: "stroke" }), "way there"), h("span", {}, h("span", { class: "stroke way-back" }), "best known way back"), h("span", {}, h("span", { class: "stroke dash" }), "next hop heard from the last one"), h("span", {}, h("span", { class: "stroke missing" }), "never seen working"), ownKey(), groupKey());
  const hillKey = h("div", { class: "key" }, groundKey()), ground = h("div", { "aria-live": "polite" });
  const verdict = h("div", { "aria-live": "polite" }), next = h("div", {}), details = h("div", {});

  function tapped(k) {
    if (!s.from) s.from = k;
    else if (!s.to && k !== s.from) s.to = k;
    else if (!s.own) return false;
    else if (k === s.from || k === s.to) return true;
    else if (s.via.includes(k)) s.via = s.via.filter((x) => x !== k);
    else s.via.push(k);
    changed();
    return true;
  }

  async function changed() {
    const my = ++turn;
    said.textContent = "";
    if (s.from && s.from === s.to) { s.to = ""; said.textContent = "Start and destination must be two different relays."; }
    s.via = s.via.filter((k) => k !== s.from && k !== s.to);
    const query = new URLSearchParams([["from", s.from], ["to", s.to], ...(s.own ? [["own", "1"], ["via", s.via.join(",")]] : []), ["ground", s.ground ? "1" : ""]].filter((x) => x[1]));
    history.replaceState(history.state, "", `#/route?${query}`.replaceAll("%2C", ","));
    from.show(s.from ? label.get(s.from) : "");
    to.show(s.to ? label.get(s.to) : "");
    if (s.from && s.to) {
      box.setAttribute("aria-busy", "true");
      try {
        const got = await api(`api/route?${query}`);
        if (my !== turn) return;
        data = got;
      } catch (e) {
        if (my !== turn) return;
        data = null;
        said.textContent = `The route could not be worked out: ${e.message}`;
      }
      box.removeAttribute("aria-busy");
    } else data = null;
    paint();
    draw();
    hillsOn(my);
  }

  // ---- hills: every leg shown, and the straight way between the two ends ----
  let show = null, found = [];
  async function hillsOn(my) {
    hills.setAttribute("aria-pressed", String(s.ground)); hillKey.hidden = !s.ground;
    found = []; show?.([]); ground.replaceChildren();
    if (!s.ground || !data) return;
    const at = (k) => by.get(k) || data.nodes[k], pairs = (shown()?.legs || []).map((x) => [x.a, x.b]);
    if (!pairs.some(([a, b]) => a === s.from && b === s.to)) pairs.push([s.from, s.to]);
    const rows = pairs.map(([a, b]) => ({ a: at(a), b: at(b), direct: a === s.from && b === s.to }));
    const tell = () => ground.replaceChildren(section("mountain", "Hills in the way", "Worked out from a height map, not from packets. The last line is the straight way between the two ends, whether or not it has ever worked. The red numbers are on the map. Antenna heights are assumed until somebody gives them: open a line to correct them.",
      h("ul", { class: "sheet list" }, rows.map((r) => h("li", { class: "check" }, r.g ? dot(groundVerdict(r.g)[0]) : dot(r.error ? "unknown" : "info"), h("div", {}, h("b", {}, r.a.name, " → ", r.b.name), r.direct && rows.length > 1 ? h("span", { class: "tag" }, "\u00a0(straight, no relays between)") : null,
        h("p", { class: "small" }, r.g ? `${groundVerdict(r.g)[1]}, ${spare(r.g)}.${r.points.length ? ` Ground above the line at ${r.points.map((p) => p.no).join(", ")}.` : ""} ` : r.error || "Calculating… ", r.g?.kind === "maybe" ? `${hillText(r.g, r.a.name)} ` : null, r.g ? terrain(r.a, r.b, "See the height profile") : null)))))));
    tell();
    let no = 0;
    for (const r of rows) {
      if (!placed(r.a) || !placed(r.b)) r.error = "One of them does not tell its position.";
      else try { r.g = await ask(r.a.key, r.b.key); } catch (e) { r.error = e.message; }
      if (my !== turn) return;
      r.points = r.g ? r.g.points.filter((p) => p.above >= 0).map((p) => ({ ...p, no: ++no })) : [];
      if (r.g) found.push(r);
      show?.(found);
      tell();
    }
  }

  // ---- words and tables ----
  function legs(judged, forward) {
    const weak = judged.weak_there;
    return h("div", { class: "sheet" }, table(["From", "To", "Heard, 7 days", forward ? "Other direction" : null, "Distance"].filter(Boolean), judged.legs.map((x, i) => {
      const a = by.get(x.a) || data.nodes[x.a], b = by.get(x.b) || data.nodes[x.b];
      return [h("a", { href: `#/node/${x.a}` }, name(x.a)), h("a", { href: `#/node/${x.b}` }, name(x.b)),
        h("span", {}, strong(x.there), judged.legs.length > 1 && i === weak.leg && weak.strength !== "often" ? h("b", { class: "small" }, " weakest") : null, oneWay.has(`${x.a}>${x.b}`) ? h("span", { class: "tag" }, " ", dot("warn"), "one way") : oneWay.has(`${x.b}>${x.a}`) ? h("span", { class: "tag" }, " ", dot("bad"), "against a one-way link") : null),
        ...(forward ? [strong(x.back)] : []), placed(a) && placed(b) ? h("span", {}, `${km(a, b).toFixed(1)} km ${side(bearing(a, b))}`, h("br"), terrain(a, b)) : "not known"];
    }), [forward ? 4 : 3]));
  }

  function appSteps(judged) {
    const relayHops = judged.hops.slice(0, -1), n = s.bytes, id = (k) => k.slice(0, n * 2).toUpperCase(), dest = judged.hops.at(-1);
    const clash = relayHops.filter((k) => data.same[k]?.[n - 1] > 1);
    const done = h("p", { class: "small", role: "status" });
    const line = (labelText, value) => { const f = h("input", { type: "text", readonly: true, class: "mono", value, "aria-label": labelText }); return h("div", { class: "copyline" }, h("span", {}, labelText), f, h("button", { class: "btn", type: "button", onclick: () => copy(value, done) }, icon("copy"), "Copy")); };
    return h("div", { id: "in-app", class: "anchor" }, section("smartphone", "Put this route in your app", `This only sets the way out. ${name(dest)} chooses its own way to answer.`,
      h("div", { class: "sheet pad stack" },
        h("ol", { class: "steps" },
          h("li", {}, "Open the contact ", h("b", {}, name(dest)), " in the MeshCore app, then the ⋮ menu, then ", h("b", {}, "Set Path"), "."),
          h("li", {}, "Press plus and add these relays in this order: ", relayHops.map((k, i) => [i ? " → " : "", h("b", {}, name(k))]), ". Leave the destination itself out."),
          h("li", {}, "Try to log in. A hand-set path is never replaced by a better one on its own, so if it does not work, use ", h("b", {}, "Reset Path"), " in the same menu: the app then asks the whole mesh again.")),
        h("div", { class: "row" }, h("span", {}, "ID length"), h("div", { class: "seg", role: "group", "aria-label": "ID length" }, [1, 2].map((x) => h("button", { class: "btn", type: "button", "aria-pressed": String(x === n), onclick: () => { s.bytes = x; paint(); } }, plural(x, "byte")))),
          tip("ID length", "A path stores only the start of each relay's key. One byte works on every firmware but often fits several relays. Two bytes need firmware 1.14 or newer on every relay on the way.")),
        clash.length ? h("p", { class: "tag" }, dot("warn"), `${clash.map(name).join(", ")}: the same ${plural(n, "byte")} also ${clash.length === 1 ? "fits" : "fit"} other relays, so more than one may pass the packet on.${n === 1 ? " Use 2 bytes if you can." : ""}`) : null,
        line("Path IDs", relayHops.map(id).join(", ")),
        line("To test it: Tools → Trace Path → Manual", [...relayHops, dest, ...relayHops.toReversed()].map(id).join(", ")),
        h("p", { class: "small quiet" }, "The trace goes out and back along the same relays and shows how strong the signal was at every hop. It is the real proof; this page only tells what others have overheard. Sources: ",
          h("a", { href: "https://wiki.wcmesh.com/meshcore-app/contacts/", target: "_blank", rel: "noopener" }, "app guide to contacts"), ", ", h("a", { href: "https://meshcore.ca/meshcore/general-howto/", target: "_blank", rel: "noopener" }, "how to trace"), "."),
        done)));
  }

  function paint() {
    modes.forEach((b, i) => b.setAttribute("aria-pressed", String(s.own === Boolean(i))));
    undo.hidden = !s.own || !s.via.length;
    adopt.hidden = !s.own || !(data?.there?.hops.length > 2) || data.there.hops.slice(1, -1).join() === s.via.join();
    help.textContent = !s.from ? "Tap a relay on the map, or type its name above, to choose where you start." : !s.to ? "Now choose the relay you want to reach." : s.own ? "Tap relays on the map in the order the message should pass them. Tap a chosen one again to remove it." : "Tap a relay to use it as the start or the destination.";
    verdict.replaceChildren(); next.replaceChildren(); details.replaceChildren();
    if (!data) return;
    const v = data.verdict, n = data.seen, chain = shown();
    verdict.replaceChildren(h("div", { class: `verdict s-${v.state}` }, icon({ ok: "circle-check", warn: "triangle-alert", bad: "circle-x" }[v.state]), h("p", { class: "word" }, v.headline), chain && h("p", { class: "why chain" }, chain.hops.map((k, i) => [i ? h("span", { class: "quiet" }, " → ") : null, h("b", {}, name(k))]), h("span", { class: "quiet" }, ` (${plural(chain.hops.length - 1, "hop")})`)), h("p", { class: "why" }, v.reason),
      h("p", { class: "why row" }, chain && chain.weak_there.strength !== "never" && h("button", { class: "btn", type: "button", onclick: () => document.getElementById("in-app")?.scrollIntoView() }, icon("smartphone"), "Set it in the app"), v.state !== "ok" && placed(by.get(s.from)) && placed(by.get(s.to)) && h("a", { class: "btn", href: `#/plan?a=${s.from}&b=${s.to}` }, icon("map-pin"), "Find a place for a relay in between")),
      h("p", { class: "when" }, n ? n.there || n.back ? `Overheard for real: of the ${plural(n.of, "newest packet")} CoreScope lists for ${name(data.to)}, ${n.there} had passed ${name(data.from)} before it${n.back ? `, and ${n.back} went the other way round` : ""}.` : `None of the ${plural(n.of, "newest packet")} CoreScope lists for ${name(data.to)} had passed ${name(data.from)}, so this is worked out link by link.` : "CoreScope did not give the recent packets, so there is no real example to show.",
        tip("what the counts mean", "CoreScope only sees packets that later reach a listening station, and a relay stays quiet when it hears another one pass the packet on first. So a high count proves a link, but a low count is not proof of a bad one."))));
    if (s.own) {
      const last = s.via.at(-1) || s.from, options = data.next.filter((x) => x.key !== s.from && !s.via.includes(x.key));
      const straight = options.find((x) => x.key === s.to);
      next.replaceChildren(section("plus", `Next hop after ${name(last)}`, "Relays that have been seen hearing it, best first.",
        h("div", { class: "sheet" }, h("ul", { class: "list" },
          straight && h("li", { class: "item" }, icon("flag"), h("span", { class: "grow" }, h("b", {}, name(s.to)), " hears it directly, so the route can end here."), strong(straight)),
          options.filter((x) => x.key !== s.to).slice(0, 8).map((x) => h("li", { class: "item" }, h("span", { class: "grow" }, h("b", {}, x.name)), strong(x), h("button", { class: "btn", type: "button", "aria-label": `Add ${x.name} as the next hop`, onclick: () => tapped(x.key) }, icon("plus"), "Add"))),
          !options.length && h("li", { class: "item" }, `Nobody has been seen hearing ${name(last)} in the last 7 days.`)))));
    }
    const main = shown(), hops = [...new Set([...(main?.hops || []), ...(data.back?.hops || [])])].map((k) => by.get(k)).filter((x) => x?.trouble?.length);
    details.replaceChildren(...[
      hops.length > 0 && section("triangle-alert", "Trouble on the way", "Relays on these routes that have a problem of their own.", h("ul", { class: "sheet list" }, hops.map((x) => h("li", { class: "check" }, dot(x.status === "down" ? "down" : "warn"), h("div", {}, h("a", { href: `#/node/${x.key}` }, x.name), x.trouble.map((t) => h("p", { class: "small" }, t.text))))))),
      main && section("arrow-right", s.own ? "Your route there" : "Best known way there", `${main.hops.map(name).join(" → ")}. The number is how many packets the next relay was seen receiving.`, legs(main, true)),
      main && main.weak_there.strength !== "never" && appSteps(main),
      data.back ? section("arrow-left", "Best known way back", `${data.back.hops.map(name).join(" → ")}. The answer does not have to follow your route: it looks for its own way.`, legs(data.back, false)) : section("arrow-left", "Way back", `No chain of links from ${name(data.to)} back to ${name(data.from)} is known from the last 7 days.`),
      data.read_links < 0.95 * data.of_relays && h("p", { class: "notice", style: "margin-top:var(--s5)" }, dot("info"), `Links have been read for ${data.read_links} of ${data.of_relays} relays so far. A better route may appear when the rest are in.`),
      data.missing.length > 0 && h("p", { class: "notice", style: "margin-top:var(--s5)" }, dot("warn"), "CoreScope did not answer every question just now, so older link counts were used."),
    ].filter(Boolean));
  }

  // ---- map ----
  const line = (a, b, way, strength) => placed(a) && placed(b) && path(a, b, { way: strength === "never" ? "missing" : way, weak: strength === "rarely" });
  function draw() {
    if (!map) return;
    const at = (k) => by.get(k) || data?.nodes[k], main = shown(), used = new Map(), lines = [];
    if (data) {
      for (const x of data.back?.legs || []) lines.push(line(at(x.a), at(x.b), "back", x.there.strength));
      for (const x of main?.legs || []) lines.push(line(at(x.a), at(x.b), "there", x.there.strength));
      if (s.own) for (const x of data.next) if (!s.via.includes(x.key) && x.key !== s.from && x.key !== s.to) lines.push(line(at(s.via.at(-1) || s.from), at(x.key), "next", x.strength));
      for (const k of data.back?.hops || []) used.set(k, "");
    }
    for (const k of [s.from, s.to]) if (k) used.set(k, "");
    (main?.hops || []).forEach((k, i) => used.set(k, `${i + 1}. `));
    const near = new Set(s.own && data ? data.next.map((x) => x.key) : []);
    map.getSource("lines").setData(set(lines.filter(Boolean)));
    map.getSource("ring").setData(set([...used.keys()].map(at).filter(placed).map((n) => ({ type: "Feature", geometry: { type: "Point", coordinates: [n.lon, n.lat] }, properties: {} }))));
    crowded.set(relays.filter(placed).map((n) => ({ ...n, mark: statusMark(n), lead: used.get(n.key) || "", keep: used.has(n.key), size: used.has(n.key) ? 1 : near.has(n.key) ? 0.85 : 0.6, rank: used.has(n.key) ? 0 : near.has(n.key) ? 1 : 5 })));
    const on = [...used.keys()].map(at).filter(placed);
    if (on.length && first) {
      first = false;
      const lon = on.map((n) => n.lon), lat = on.map((n) => n.lat);
      map.fitBounds([[Math.min(...lon), Math.min(...lat)], [Math.max(...lon), Math.max(...lat)]], { padding: 60, maxZoom: 13, animate: false });
    }
  }
  box.ready = async () => {
    try {
      const p = place(), made = await base(box, { big: "touch", view: p ? { center: [p.lon, p.lat], zoom: 9 } : { bounds: [[24.3, 59.98], [25.4, 60.42]] } });
      made.addSource("lines", { type: "geojson", data: set([]) }); made.addSource("ring", { type: "geojson", data: set([]) });
      const only = (way) => ["==", ["get", "way"], way], round = { "line-cap": "round" };
      made.addLayer({ id: "next", type: "line", source: "lines", filter: only("next"), paint: { "line-color": colour("line-strong"), "line-width": ["case", ["get", "weak"], 1, 2], "line-dasharray": [2, 2] } });
      made.addLayer({ id: "missing", type: "line", source: "lines", filter: only("missing"), paint: { "line-color": colour("bad"), "line-width": 3, "line-dasharray": [1, 2] } });
      // The two directions run side by side: each is moved to its own right-hand side.
      made.addLayer({ id: "back", type: "line", source: "lines", layout: round, filter: only("back"), paint: { "line-color": colour("mark"), "line-width": ["case", ["get", "weak"], 2, 4], "line-offset": 4, "line-dasharray": [2, 1.5] } });
      made.addLayer({ id: "there", type: "line", source: "lines", layout: round, filter: only("there"), paint: { "line-color": colour("series"), "line-width": ["case", ["get", "weak"], 2, 5], "line-offset": 4 } });
      for (const way of ["back", "there"]) made.addLayer({ id: `arrow-${way}`, type: "symbol", source: "lines", filter: only(way), layout: { "symbol-placement": "line-center", "icon-image": `arrow-${way}`, "icon-allow-overlap": true, "icon-offset": [0, 4] } });
      show = groundLayers(made); show(found);
      made.addLayer({ id: "ring", type: "circle", source: "ring", paint: { "circle-radius": 17, "circle-color": colour("mark"), "circle-opacity": 0.4 } });
      crowded = crowd(made, "relays");
      made.on("click", (e) => {
        const hit = crowded.at(e.point), k = hit?.key;
        if (hit?.group) return crowded.open(hit.group);
        if (!k || tapped(k)) return;
        const n = by.get(k);
        let pop;
        const act = (ico, text, fn) => h("button", { class: "btn", type: "button", onclick: () => { pop.remove(); fn(); changed(); } }, icon(ico), text);
        pop = tell(made, hit.at, h("div", { class: "stack" }, h("p", {}, dot(n.status), " ", h("b", {}, n.name)), n.trouble.map((t) => h("p", {}, dot(t.state), " ", t.text)), h("div", { class: "row" }, act("radio-tower", "Start here", () => { s.from = k; }), act("flag", "Go here", () => { s.to = k; })), h("p", {}, h("a", { href: `#/node/${k}` }, "Details"))));
      });
      map = made;
      draw();
    } catch (e) { broken(box, e); }
  };
  await changed();
  return [feedNotice(o), h("h1", {}, "Route between two relays"), h("p", { class: "quiet", style: "max-width:var(--measure);margin-bottom:var(--s4)" }, "Can a message get from one relay to another, and can the answer get back? Radio links often work better one way than the other, so both directions are shown."),
    ends, said, h("div", { style: "margin-top:var(--s4)" }, verdict), h("div", { class: "row", style: "margin-top:var(--s4)" }, h("div", { class: "seg even", role: "group", "aria-label": "Which route" }, modes), undo, adopt, hills), help, box, key, hillKey, ground, next, details];
}
