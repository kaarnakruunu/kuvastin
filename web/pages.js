import { insights, openToAll, h, icon, copyText, dot, STATUS, role, tip, section, table, week, line, ago, full, clock, day, dayKey, plural, placed, km } from "./ui.js";
import { link as terrain, hillKey, obstacle } from "./ground.js";
import { antennaPart } from "./own.js";
import { RHYME } from "./about.js";
import { api, overview, content, feedNotice, mine, isMine, toggleMine, place, openSettings } from "./app.js";
import { nodeMap } from "./map.js";
import { oneKey, ownKey } from "./crowd.js";
import { daily, uptime } from "./uptime.js";
import { bearing, side } from "./geo.js";

const link = (n) => (n.key ? `#/node/${n.key}` : `#/person/${encodeURIComponent(n.name)}`);
const WRONG = { hearing: "trouble hearing or being heard", clock: "wrong clock", other: "worth a look" };
const LAND = { EE: "Estonia", LV: "Latvia", LT: "Lithuania", SE: "Sweden", NO: "Norway", DK: "Denmark", IS: "Iceland" };
const ALARM = { up: 1, unsure: 1, down: 1, unknown: 1, quiet: 1 };

function radioRow(n, extra) {
  return h("li", {}, h("a", { class: "item", href: link(n) }, dot(ALARM[n.status] ? n.status : "unknown"),
    h("span", { class: "grow" }, h("b", {}, n.name), isMine(n) && " ", isMine(n) && h("span", { class: "dot s-own" }, icon("star"), h("span", { class: "sr" }, "One of your radios")), h("br"), h("span", { class: "small quiet" }, extra || `${role(n.role)[1]}. ${n.headline}, heard ${ago(n.seen)}.`),
      n.trouble?.some((t) => WRONG[t.kind]) && h("span", { class: "tag" }, h("br"), dot("warn"), [...new Set(n.trouble.map((t) => WRONG[t.kind]).filter(Boolean))].join(", "))), icon("chevron-right")));
}

// ---------- home ----------
export async function home() {
  const [o, one] = await Promise.all([overview(), api("api/oneway")]), saved = mine();
  const byKey = new Map(o.nodes.map((n) => [n.key, n]));
  const rows = saved.map((m) => byKey.get(m.key) || (!m.key && o.nodes.filter((n) => n.role === "companion" && n.name === m.name)[0]) || o.chat.filter((c) => c.name === m.name).map((c) => ({ ...c, role: "companion", status: Date.now() / 1000 - c.seen < 86400 ? "up" : "quiet", headline: "Seen in chat" }))[0] || { role: "companion", ...m, status: "unknown", headline: "Not seen lately", seen: null });
  const fi = o.nodes.filter((n) => n.country === "FI" && (n.role === "repeater" || n.role === "room") && !n.gone), long = fi.filter((n) => n.long).length;
  const count = (s) => fi.filter((n) => n.status === s && !n.long).length;
  const st = Object.values(o.stations).reduce((a, x) => ({ all: a.all + x.all, live: a.live + x.live }), { all: 0, live: 0 });
  const wrong = (k) => fi.filter((n) => n.trouble.some((t) => t.kind === k)).length, home = new Set(fi.map((n) => n.key)), single = one.links.filter((l) => home.has(l.a) || home.has(l.b)).length;
  const p = place();
  const near = p ? o.nodes.filter((n) => (n.role === "repeater" || n.role === "room") && !n.gone).filter((n) => placed(n) && !n.long).map((n) => ({ ...n, km: km(p, n) })).sort((a, b) => a.km - b.km).slice(0, 6) : [];
  return [
    feedNotice(o),
    h("h1", {}, saved.length ? "Your radios" : "Is my radio working?"),
    saved.length ? h("ul", { class: "sheet list", style: "margin:var(--s3) 0 var(--s5)" }, rows.map((n) => radioRow(n)))
      : h("p", { style: "max-width:var(--measure);margin:var(--s2) 0 var(--s4)" }, "Type the name of your relay or companion. You get a plain answer, why we think so, and its history."),
    !saved.length && h("p", { class: "small", style: "margin-bottom:var(--s4)" }, h("a", { href: "#/about/name", lang: "fi" }, RHYME)),
    finder(o),
    section("activity", "Finnish relays right now", null,
      h("div", { class: "counts" }, [["up", "working"], ["unsure", "not sure yet"], ["down", "probably down"], ["unknown", "can't tell"]].map(([s, label]) =>
        h("a", { href: `#/map?show=${s}` }, h("strong", { class: "num" }, String(count(s))), h("span", { class: "row small" }, dot(s), label)))),
      h("p", { class: "small quiet", style: "margin-top:var(--s2)" }, `“Can't tell” is common: many relays are far from a listening station, and then silence proves nothing. ${st.live} of ${st.all} listening stations are reporting. Not counted: ${plural(long, "relay")} not heard for over two weeks.`)),
    section("triangle-alert", "Trouble spots in Finland", null,
      h("div", { class: "counts" }, [["down", "down", "circle-x", "probably down"], ["oneway", "warn", "arrow-right", "one-way links"], ["through", "warn", "ear-off", "hard to hear, or hard of hearing"], ["clock", "warn", "clock", "clock wrong"]].map(([k, s, ico, label]) =>
        h("a", { href: `#/map?view=trouble&kind=${k}&area=FI` }, h("strong", { class: "num" }, String(k === "oneway" ? single : wrong(k === "through" ? "hearing" : k))), h("span", { class: "row small" }, h("span", { class: `dot s-${s}` }, icon(ico)), label)))),
      h("p", { class: "small quiet", style: "margin-top:var(--s2)" }, "One-way link: a relay gets through to another, but hardly anything comes back, so answers get lost. Choose a number to see the places on the map.")),
    o.unmarked?.FI && section("globe", "Messages without a region", null, h("div", { class: "sheet pad stack" },
      h("p", {}, h("b", {}, `${o.unmarked.FI.percent} %`), ` of the packets Finnish relays passed on in 24 hours carried no region (${o.unmarked.FI.without.toLocaleString("en")} of ${o.unmarked.FI.all.toLocaleString("en")}).`),
      h("p", { class: "small quiet" }, "To compare: ", Object.entries(o.unmarked).filter(([k]) => k !== "FI").sort((a, b) => a[1].percent - b[1].percent).map(([k, x]) => `${LAND[k] || k} ${x.percent} %`).join(", "), ". Lower is better."),
      h("p", { class: "small" }, h("b", {}, "Why it matters: "), "a message marked #fi stays with relays that accept #fi. One without a region spreads wherever it is let through, also abroad, and takes air time from others. ", h("b", {}, "What to do: "), "set the region #fi in your app."))),
    h("div", { class: "two" },
      section("map-pin", p ? `Relays near ${p.label}` : "Relays near you", p ? null : "Choose your place to see which relays you could reach, and whether they work.",
        near.length ? h("ul", { class: "sheet list" }, near.map((n) => radioRow(n, `${n.km < 10 ? n.km.toFixed(1) : Math.round(n.km)} km away. ${n.headline}, heard ${ago(n.seen)}.`))) : null,
        h("p", { style: "margin-top:var(--s3)" }, h("button", { class: "btn", onclick: openSettings }, icon("map-pin"), p ? "Change place" : "Choose place"))),
      section("history", "Latest in Finland", null, o.events.length ? h("ul", { class: "sheet list" }, o.events.slice(0, 8).map((e) => eventRow(e, true)))
        : h("p", { class: "quiet" }, `Nothing yet. This site has watched since ${o.since ? full(o.since) : "just now"}, and notes here when a relay goes down, appears, moves or restarts.`))),
  ];
}

function finder(o) {
  const out = h("ul", { class: "results sheet list", hidden: true }), said = h("p", { class: "sr", role: "status" });
  const all = o.nodes.concat(o.chat.map((c) => ({ ...c, role: "companion", status: "quiet", headline: "Known from chat", country: "FI" })));
  const look = (e) => {
    const q = e.target.value.trim().toLowerCase();
    if (q.length < 2) { out.hidden = true; said.textContent = ""; return; }
    const score = (n) => (n.name.toLowerCase().startsWith(q) ? 0 : 2) + (n.country === "FI" ? 0 : 1) + (n.gone ? 4 : 0);
    const hit = all.filter((n) => n.name.toLowerCase().includes(q) || n.key?.startsWith(q)).sort((a, b) => score(a) - score(b) || (b.seen || 0) - (a.seen || 0));
    out.hidden = false;
    said.textContent = plural(hit.length, "match", "matches");
    out.replaceChildren(...hit.slice(0, 12).map((n) => radioRow(n)), ...(hit.length > 12 ? [h("li", { class: "item quiet" }, `${hit.length - 12} more. Type a little more of the name.`)] : []),
      ...(hit.length ? [] : [h("li", { class: "item" }, h("span", {}, h("b", {}, "No radio with that name has been heard. "), "New radio? Send an advert (“flood” type) from its app, or write a message in #finland, and look again after five minutes. If it still does not show, no listening station can hear you yet."))]));
  };
  return h("div", { role: "search" }, h("label", { class: "small quiet", for: "q" }, mine().length ? "Find another radio" : "Radio name, or the start of its public key"),
    h("div", { class: "find" }, icon("search"), h("input", { id: "q", type: "search", autocomplete: "off", spellcheck: "false", placeholder: "a relay's name, or part of it", oninput: look, onkeydown: (e) => { if (e.key === "Enter") out.querySelector("a")?.click(); } })), said, out);
}

const EVENT = { "status-up": "up", "status-down": "down", "status-unsure": "unsure", "status-unknown": "unknown" };
const EVENT_ICON = { new: "sparkles", renamed: "info", "renamed-radio": "info", moved: "map-pin", scope: "globe", restarted: "power", power: "battery-medium", firmware: "cpu", gained: "arrow-left-right", lost: "circle-minus" };
function eventRow(e, named) {
  return h("li", { class: "check" }, EVENT[e.kind] ? dot(EVENT[e.kind]) : h("span", { class: "dot s-info" }, icon(EVENT_ICON[e.kind] || "info")),
    h("div", {}, named && h("a", { href: `#/node/${e.key}` }, e.name), named && ": ", e.text, h("div", { class: "small quiet" }, full(e.t))));
}

// ---------- one radio ----------
export async function node(key) { return radio(await api(`api/node/${encodeURIComponent(key)}`)); }
export async function person(name) { return radio(await api(`api/person?name=${encodeURIComponent(name)}`)); }

async function radio(n) {
  const { tips = [] } = await content(), companion = n.role === "companion";
  const ref = { key: n.key, name: n.name, role: n.role }, [ico, kind] = role(n.role);
  const star = h("button", { class: "btn", "aria-pressed": String(isMine(ref)), onclick: () => { toggleMine(ref); paint(); } });
  const paint = () => { const on = isMine(ref); star.setAttribute("aria-pressed", String(on)); star.replaceChildren(icon("star"), on ? "In my radios" : "Add to my radios"); };
  paint();
  return [
    feedNotice(n),
    h("div", { class: "who" }, h("div", {}, h("h1", {}, n.name), h("p", { class: "quiet" }, icon(ico), ` ${kind}`, n.station ? ", also a listening station" : "", n.gone ? ". CoreScope no longer lists it; this is what we remember." : "")), star),
    h("div", { class: `verdict s-${n.status}` }, icon(STATUS[n.status][0]), h("p", { class: "word" }, n.headline), h("p", { class: "why" }, n.reason),
      h("p", { class: "when" }, `Checked ${clock(n.read)}.`, n.since_status && !companion ? ` In this state since ${full(n.since_status)}${n.since_status <= n.since + 60 ? " or longer (we started watching then)" : ""}.` : "")),
    !companion && h("div", { class: "row actions" }, h("a", { class: "btn main", href: `#/route?to=${n.key}` }, icon("waypoints"), "Route to here"), placed(n) && h("a", { class: "btn", href: `#/map?view=status&at=${n.lat.toFixed(4)},${n.lon.toFixed(4)},12` }, icon("map"), "Show on map"), placed(n) && h("a", { class: "btn", href: `#/sight/${n.key}` }, icon("antenna"), "Best wall"), shareButton(n)),
    n.missing?.length ? h("p", { class: "notice" }, dot("warn"), "CoreScope did not answer some of our questions, so parts of this page are missing. Try again in a few minutes.") : null,
    n.same_name > 1 ? h("p", { class: "notice" }, dot("info"), `${n.same_name} radios announce themselves with this name, so we cannot say which one wrote these messages.`) : null,
    // The worst news comes first: a failed check goes above our conclusions, otherwise the conclusions lead.
    ...((parts) => (Math.min(...n.checks.map(WORST)) < Math.min(9, ...(n.told || []).map(WORST)) && n.checks.some((c) => ["bad", "warn"].includes(c.state)) ? parts.reverse() : parts))([
      n.told?.length ? section("sparkles", "What this tells us", "Our own reading of the numbers, always against something: the mark on each bar is what we compare with.", insights(n.told)) : null,
      section("eye", "What we checked", null, ...checked(n.checks, tips, companion)),
    ]),
    !companion && n.uptime && section("gauge", "How much of the time it has worked", null, uptime(n.uptime, n.hours)),
    section("activity", "The last 7 days, hour by hour", companion ? "Each square is one hour. A companion only shows up when you send something, so empty squares are normal." : "Each square is one hour. Coloured means the mesh heard something from this relay or through it. A long empty stretch is worth a look.",
      n.hours?.length ? week(n.hours, companion ? "messages or announcements" : "packets") : h("p", { class: "quiet" }, "No hourly readings for this radio.")),
    ...(companion ? companionParts(n) : relayParts(n)),
    section("history", "What has happened", `Kept by this site since ${n.since ? full(n.since) : "now"}. CoreScope itself keeps packets for 7 days.`, events(n)),
    companion ? openToAll() : antennaPart(n),
    section("hash", "Details", null, h("div", { class: "sheet pad" }, h("dl", { class: "facts" }, Object.entries(n.facts).flatMap(([k, v]) => [h("dt", {}, k), h("dd", { class: k === "Public key" ? "mono" : null }, /^\d{4}-\d\d-\d\dT/.test(v) ? full(Date.parse(v) / 1000) : String(v))]))),
      h("p", { class: "row", style: "margin-top:var(--s4)" }, n.corescope && h("a", { class: "btn", href: n.corescope, target: "_blank", rel: "noopener" }, icon("external-link"), "Open in CoreScope"), n.feed_url && !companion && h("a", { class: "btn", href: n.feed_url }, icon("rss"), "News feed (Atom)")),
      n.feed_url && !companion && h("p", { class: "small quiet" }, "CoreScope has every packet. The news feed tells your feed reader when this relay goes down or comes back.")),
  ];
}

const LOOK = new Set(["warn", "bad", "down", "unsure"]), WORST = (c) => ({ bad: 0, down: 0, warn: 1, unsure: 1 }[c.state] ?? 2);
const normal = (c) => h("p", { class: "normal" }, h("b", {}, "What is normal: "), c.normal, h("span", {}, ` Source: ${c.source}.`));
// The phone's own share menu where the browser has one, else the address goes to the clipboard.
function shareButton(n) {
  const url = new URL(`r/${n.key}`, location.href.split("#")[0]).href, text = h("span", {}, "Share");
  return h("button", { class: "btn", type: "button", onclick: async () => {
    try {
      if (navigator.share) await navigator.share({ title: n.name, url });
      else { await copyText(url); text.textContent = "Link copied"; setTimeout(() => { text.textContent = "Share"; }, 4000); }
    } catch (e) { if (e.name !== "AbortError") text.textContent = "Copying is not allowed here"; }
  } }, icon("share-2"), h("span", { "aria-live": "polite" }, text));
}
function checkRow(c, tips, companion) {
  const help = c.tip ? tips.filter((t) => t.trigger === c.tip && (t.for === "both" || t.for === (companion ? "companion" : "repeater"))) : [];
  return h("li", { class: `check s-${c.state}` }, dot(c.state), h("div", {}, h("h3", {}, icon(c.icon), c.title), h("p", {}, c.text), h("p", { class: "normal" }, h("b", {}, "Why it matters: "), c.why),
    LOOK.has(c.state) ? normal(c) : h("details", {}, h("summary", { class: "small" }, "What is normal"), normal(c)),
    help.length ? h("details", {}, h("summary", {}, `What you can do (${help.length})`), help.map(tipBody)) : null));
}
// What needs a look is open. The rest is one tap away, named, so the page stays short.
function checked(checks, tips, companion) {
  const rows = (list) => h("ul", { class: "sheet list" }, list.map((c) => checkRow(c, tips, companion)));
  const look = checks.filter((c) => LOOK.has(c.state)).sort((a, b) => WORST(a) - WORST(b)), rest = checks.filter((c) => !LOOK.has(c.state));
  if (companion || rest.length < 4) return [rows([...look, ...rest])];
  return [look.length ? rows(look) : null, h("details", { class: "sheet pad more" }, h("summary", {}, dot("ok"), h("span", {}, h("b", {}, look.length ? `${rest.length} more with nothing to do` : `All ${rest.length} checks: nothing to do`), h("span", { class: "small quiet" }, ` ${rest.map((c) => c.title).join(", ")}`))), rows(rest))];
}
const tipBody = (t) => h("div", { class: "help" }, h("b", {}, t.title), h("p", {}, t.text), h("p", {}, h("b", {}, "Do this: "), t.do), sourceLine(t));
const sourceLine = (t) => h("p", { class: "small quiet" }, t.confirmed ? "" : "One person's report, not confirmed. ", "Source: ", h("a", { href: t.source_url, target: "_blank", rel: "noopener" }, t.source_kind), t.source_date ? `, ${t.source_date}` : "", t.affects ? `. Affects: ${t.affects}` : "", t.status && t.status !== "n/a" ? `. Status: ${t.status}` : "", ".", t.quote ? h("span", {}, " It says: “", h("q", { class: "plain" }, t.quote), "”") : "");

function events(n) {
  if (!n.events?.length) return h("p", { class: "quiet" }, "Nothing has changed since we started watching. That is good news.");
  const shown = n.events.slice(0, 5), rest = n.events.slice(5);
  return h("div", { class: "sheet" }, h("ul", { class: "list" }, shown.map((e) => eventRow(e))), rest.length ? h("details", { style: "padding:0 var(--s4)" }, h("summary", {}, `${rest.length} older`), h("ul", { class: "list" }, rest.map((e) => eventRow(e)))) : null);
}

const IMPORTANT = { critical: "shield-alert", important: "scale", helpful: "check", backup: "circle-minus", unknown: "circle-help" };
const hillNote = (l) => l.hill?.kind === "maybe" ? [h("br"), h("span", { class: "tag" }, dot(l.hill.verdict === "reachable" ? "warn" : "bad"), `${obstacle(l.hill)} ${l.hill.top.km.toFixed(1)} km away may play a part`)]
  : l.hill?.kind === "clear" ? [h("br"), h("span", { class: "small quiet" }, "no hill in the way")]
  : l.hill?.kind === "low" && l.hill.what === "cover" ? [h("br"), h("span", { class: "small quiet" }, `trees or buildings ${l.hill.top.km.toFixed(1)} km away reach into the line`)] : null;
function relayParts(n) {
  const i = n.importance, near = n.links.filter(placed), way = { both: ["arrow-left-right", "Both ways"], in: ["arrow-left", "It hears them only"], out: ["arrow-right", "They hear it only"], thin: ["circle-help", "Too little to judge"] };
  const snr = (v) => (v == null ? "?" : `${v > 0 ? "+" : ""}${v.toFixed(1)} dB`);
  return [
    i && section("scale", "How much the mesh depends on it", null, h("div", { class: "sheet pad stack" }, h("p", {}, icon(IMPORTANT[i.code]), " ", h("b", {}, i.label), ". ", i.reason),
      n.cut.length ? h("details", {}, h("summary", {}, `Who would be cut off (${n.cut.length})`), h("ul", {}, n.cut.map((c) => h("li", {}, dot(c.status), " ", h("a", { href: link(c) }, c.name))))) : null,
      h("p", { class: "small quiet" }, "How we work it out: we take every neighbour link CoreScope is sure about, remove this relay, and see who is left without a path. Real radios may know paths CoreScope has not seen, so treat it as an upper limit.", n.grade ? ` CoreScope's own usefulness grade is ${n.grade}; it can change several times a day.` : ""), h("p", {}, h("a", { class: "btn", href: `#/whatif?off=${n.key}` }, icon("power"), "What if it fails together with others?")))),
    section("network", "Who it talks to", "A link counts as working both ways only when both ends have heard each other at least 10 times. Hearing someone does not mean they hear you.",
      n.links.length ? [placed(n) && near.length ? nodeMap(n, near) : null,
        h("div", { class: "key" }, h("span", {}, h("span", { class: "stroke" }), "both ways"), oneKey(), h("span", {}, h("span", { class: "stroke dash" }), "too little to judge"), near.some((l) => l.hill?.kind === "maybe") && hillKey(near.map((l) => l.hill)), ownKey(), h("span", {}, "In = packets this relay heard from the neighbour, out = packets the neighbour heard from it, 7 days.")),
        h("div", { class: "sheet", style: "margin-top:var(--s3)" }, table(["Neighbour", "Distance", "In / out"], n.links.map((l) => [h("span", {}, dot(l.status), " ", h("a", { href: link(l) }, l.name), h("br"), h("span", { class: "tag" }, l.way === "in" || l.way === "out" ? dot("warn") : null, icon(way[l.way][0]), way[l.way][1])), l.km == null ? "?" : h("span", {}, `${l.km.toFixed(1)} km`, hillNote(l), placed(l) && placed(n) ? h("span", { class: "small quiet" }, h("br"), side(bearing(n, l)), h("br"), terrain(n, l)) : ""), `${l.hears.toLocaleString("en")} / ${l.heard.toLocaleString("en")}`]), [1, 2], 5)), placed(n) && near.length ? h("p", { class: "small quiet", style: "margin-top:var(--s2)" }, "Terrain shows whether hills are in the way between the two. “May play a part” is presumed: calculated for weak links only, with an assumed antenna height unless somebody has given the real one. Open Terrain to give it.") : null]
        : h("p", { class: "quiet" }, "CoreScope has not been able to name any neighbour with certainty in the last 7 days.")),
    n.routes.length ? section("route", "Busiest routes through it", `The paths packets took most often, out of ${n.route_total ?? n.routes.length} seen.`, h("ul", { class: "sheet list" }, n.routes.slice(0, 5).map((r) => h("li", { class: "item" }, h("span", { class: "grow" }, r.hops.map((x, k) => [k ? h("span", { class: "quiet" }, " → ") : null, x.key === n.key ? h("b", {}, x.name) : x.key ? h("a", { href: `#/node/${x.key}` }, x.name) : x.name])), h("span", { class: "num quiet small" }, plural(r.n, "packet")))))) : null,
    n.listeners.length ? section("satellite-dish", "How well stations hear it", "Signal compared with noise, higher is better. LoRa works even below 0 dB: at the Finnish settings (SF8) the usual limit is about −10 dB, so values near it have little to spare. A steady drop points to the antenna, its cable or water.",
      h("div", { class: "sheet" }, table(["Station", "Now", "Earlier this week", "Packets"], n.listeners.map((l) => [h("a", { href: `#/node/${l.key}` }, l.name), h("span", {}, snr(l.now ?? l.snr), l.now != null && l.before != null && l.now - l.before <= -3 ? h("span", { class: "tag s-warn" }, " ", dot("warn"), "weaker") : ""), snr(l.before), String(l.count)]), [1, 2, 3])), kept(n.signals)) : null,
    n.clock.length > 2 ? section("clock", "Its clock", "A flat line near zero is good. A sudden drop usually means it lost power, because many boards forget the time then. After a drop, radios that know this relay ignore its announcements until the clock is set.", h("div", { class: "sheet pad" }, line(n.clock, { label: "Seconds ahead (+) or behind (−)", unit: "s" }))) : null,
    n.noise?.length > 2 ? section("audio-lines", "Radio noise around it, 24 hours", "Lower is quieter. A step up that stays often means a new noisy device nearby, such as a power supply or LED lamp.", h("div", { class: "sheet pad" }, line(n.noise.map((v, k) => ({ v, t: n.read - 86400 + 86400 * (k + 1) / n.noise.length })), { label: "Noise floor", unit: "dBm" }))) : null,
    n.days.length || n.hours?.length ? section("history", "Day by day", "Packets and hours come from CoreScope, which keeps 7 days. This site adds its own checks every 5 minutes and the number of neighbours, from the day it began to watch.", daily(n.days, n.hours)) : null,
  ];
}

// CoreScope forgets signals after 7 days; this site keeps the middle one of each day, so that a move or a new antenna can be judged later.
function kept(stations) {
  const days = [...new Set((stations || []).flatMap((x) => x.days.map((d) => d.day)))].sort().reverse();
  if (!days.length) return h("p", { class: "small quiet lead" }, "From tomorrow on, this site also keeps the signal of each day. CoreScope forgets it after 7 days.");
  const at = (x, k) => x.days.find((d) => d.day === k), noon = (k) => Date.parse(`${k}T12:00:00Z`) / 1000, best = stations[0];
  return h("div", { class: "stack after" }, h("h3", {}, "Day by day, kept by this site"),
    h("p", { class: "small quiet" }, "The middle signal of each finished day, in dB. Compare the days before and after you move the antenna: 3 dB more is twice the strength. In brackets: packets measured, 500 a day at most."),
    best.days.length >= 5 ? h("div", { class: "sheet pad" }, line(best.days.map((d) => ({ t: noon(d.day), v: d.snr })), { label: `Signal at ${best.name}`, unit: "dB", digits: 1 })) : null,
    h("div", { class: "sheet" }, table(["Day", ...stations.map((x) => x.name)], days.map((k) => [day(noon(k)), ...stations.map((x) => { const d = at(x, k); return d ? `${d.snr > 0 ? "+" : ""}${d.snr.toFixed(1)} (${d.n})` : "–"; })]), stations.map((_, i) => i + 1), 4)));
}

function companionParts(n) {
  return [
    section("door-open", "Your way into the mesh", "The first relay that carried what you sent. If there is only one, you depend on it.",
      n.entries.length ? h("ul", { class: "sheet list" }, n.entries.map((e) => radioRow({ ...e }, `Carried ${plural(e.n, "copy", "copies")} of your packets, last ${ago(e.last)}.`))) : h("p", { class: "quiet" }, "No relay could be named yet. This needs a recent message or announcement sent with 2-byte path IDs."),
      n.unnamed && n.entries.length ? h("p", { class: "small quiet" }, `${plural(n.unnamed, "more copy", "more copies")} came through a relay we could not name.`) : null),
    section("send", "Your messages that the mesh carried", "Public channels only, 7 days. The app shows “heard repeats”; this shows how far a message really got.",
      n.messages.length ? h("ul", { class: "sheet list" }, n.messages.slice(0, 15).map((m) => h("li", { class: "check" }, dot("ok"), h("div", {}, h("p", {}, m.text), h("p", { class: "small quiet" }, `${full(m.t)} in ${m.channel}. Picked up by `, m.stations.length ? h("b", {}, m.stations.slice(0, 5).join(", ")) : "a station", m.stations.length > 5 ? ` and ${m.stations.length - 5} more` : "", m.hops ? `, ${plural(m.hops, "hop")}` : "", m.scope ? `, region ${m.scope}` : "", ".")))))
        : h("p", { class: "quiet" }, "None yet. Private messages are encrypted and never appear here.")),
  ];
}

// ---------- channels ----------
export async function channels() {
  const c = await api("api/channels");
  return [feedNotice(c), h("h1", {}, "Chat"), h("p", { class: "lead quiet", style: "margin:var(--s2) 0 var(--s4);max-width:var(--measure)" }, "What people wrote in public channels in the last 7 days, gathered into conversations. Anyone with a radio can read these. Private messages are encrypted and not here."),
    h("ul", { class: "sheet list" }, c.channels.map((x) => h("li", {}, h("a", { class: "item", href: `#/channel/${encodeURIComponent(x.name)}` }, icon("messages-square"), h("span", { class: "grow" }, h("b", {}, x.name), h("br"), h("span", { class: "small quiet" }, `${plural(x.n, "message")} from ${plural(x.people, "person", "people")}, latest ${ago(x.last)}`)), icon("chevron-right"))))),
    c.machine.length ? section("activity", "Channels used by machines", "Test and telemetry channels. Listed so you know what they are, but not shown as chat.", h("ul", { class: "sheet list" }, c.machine.map((x) => h("li", { class: "item" }, h("span", { class: "grow" }, x.name), h("span", { class: "small quiet" }, `latest ${ago(x.last)}`))))) : null];
}

export async function channel(name) {
  const c = await api(`api/channel?name=${encodeURIComponent(name)}`);
  const who = (m) => h("a", { href: m.key ? `#/node/${m.key}` : `#/person/${encodeURIComponent(m.sender)}` }, m.sender);
  return [feedNotice(c), h("p", {}, h("a", { href: "#/channels" }, icon("arrow-left"), " All channels")), h("h1", {}, name),
    h("p", { class: "quiet row", style: "margin:var(--s1) 0 var(--s4)" }, "Newest conversation first.", tip("how conversations are made", "MeshCore messages carry no “reply to”. We put a message under the person it mentions with @, and otherwise join messages sent within 20 minutes of each other. So the grouping is ours, and it can be wrong.")),
    c.threads.length ? h("div", { class: "stack" }, c.threads.slice(0, 60).map((t) => h("article", { class: "sheet thread" },
      h("p", { class: "small quiet" }, `${day(t.messages[0].t)}, ${plural(t.messages.length, "message")}, ${plural(t.people.length, "person", "people")}`),
      t.messages.map((m) => h("div", { class: `msg${m.reply_to ? " reply" : ""}` }, h("div", {}, h("b", {}, who(m)), m.reply_to && h("span", { class: "small quiet" }, ` to ${m.reply_to}`), h("p", { class: "body" }, m.text.replace(/@\[([^\]]+)\]/g, "@$1"))),
        h("p", { class: "meta small quiet" }, `${dayKey(m.t) === dayKey(t.messages[0].t) ? "" : `${day(m.t)} `}${clock(m.t)}, heard by ${plural(m.stations, "station")}${m.hops ? `, ${plural(m.hops, "hop")}` : ""}`)))))) : h("p", { class: "quiet" }, "No messages here in the last 7 days.")];
}

// ---------- firmware ----------
const KIND = { new: ["sparkles", "New"], fix: ["wrench", "Fixed"], changed: ["refresh-cw", "Changed"], watch: ["triangle-alert", "Watch out"] };
const FOR = { repeater: ["radio-tower", "Relay"], companion: ["smartphone", "Companion"], both: ["network", "Both"] };
const forTag = (x) => h("span", { class: "tag" }, icon(FOR[x][0]), FOR[x][1]);
const nice = (x) => (x ? new Date(`${x}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "date unknown");
function choose(label, options, now, set) {
  return h("div", { class: "seg", role: "group", "aria-label": label }, options.map(([v, text, ico]) => h("button", { class: "btn", type: "button", "aria-pressed": String(v === now), onclick: (e) => { for (const b of e.currentTarget.parentNode.children) b.setAttribute("aria-pressed", String(b === e.currentTarget)); set(v); } }, ico && icon(ico), text)));
}
export async function firmware() {
  const { firmware: f } = await content();
  if (!f) return [h("h1", {}, "Firmware"), h("p", {}, "The firmware notes have not been written yet.")];
  const list = h("div", {});
  const show = (who) => list.replaceChildren(...f.releases.map((r, i) => {
    const got = r.changes.filter((c) => !who || c.for === "both" || c.for === who).sort((a, b) => (b.kind === "watch") - (a.kind === "watch"));
    return h("details", { class: "sheet pad", style: "margin-bottom:var(--s3)", open: i === 0 }, h("summary", {}, h("b", {}, r.version), ` – ${nice(r.date)}`, got.some((c) => c.kind === "watch") ? h("span", { class: "tag s-warn" }, " ", dot("warn"), "behaviour change") : ""),
      h("p", {}, r.summary), h("ul", { class: "list" }, got.map((c) => h("li", { class: `check s-${c.kind === "watch" ? "warn" : "info"}` }, h("span", { class: "dot" }, icon(KIND[c.kind][0])), h("div", {}, h("p", {}, h("b", {}, `${KIND[c.kind][1]}: `), c.text), h("p", { class: "small quiet" }, c.why, " ", forTag(c.for)))))),
      h("p", { class: "small" }, h("a", { href: r.url, target: "_blank", rel: "noopener" }, "Official release notes")));
  }));
  show("");
  return [h("h1", {}, "Firmware"), h("p", { class: "quiet", style: "margin:var(--s2) 0 var(--s4);max-width:var(--measure)" }, `What each MeshCore version changed, in plain words. Checked ${nice(f.checked)}. A working relay does not need every update; update when a fix or feature below matters to you.`),
    h("div", { class: "counts", style: "grid-template-columns:repeat(2,1fr);margin-bottom:var(--s4)" }, ["repeater", "companion"].map((k) => h("a", { href: f.latest[k].url, target: "_blank", rel: "noopener" }, h("span", { class: "small quiet" }, `Newest for ${k === "repeater" ? "relays" : "companions"}`), h("strong", {}, f.latest[k].version), h("span", { class: "small quiet" }, nice(f.latest[k].date))))),
    choose("Show changes for", [["", "Everything"], ["repeater", "Relays", "radio-tower"], ["companion", "Companions", "smartphone"]], "", show), h("div", { style: "margin-top:var(--s4)" }, list),
    section("cpu", "Builds made by others", "The official firmware is the safe choice. These add something specific, and you depend on one person or a small group for fixes.",
      h("ul", { class: "sheet list" }, f.builds.map((b) => h("li", { class: "check" }, h("span", { class: "dot s-info" }, icon("cpu")), h("div", {}, h("h3", {}, h("a", { href: b.url, target: "_blank", rel: "noopener" }, b.name), forTag(b.for)), h("p", {}, b.what), h("p", {}, h("b", {}, "Good for: "), b.good_for), b.watch_out && h("p", {}, h("b", {}, "Watch out: "), b.watch_out), h("p", { class: "small quiet" }, [b.latest && `Latest ${b.latest}${b.latest_date ? `, ${b.latest_date}` : ""}`, b.health].filter(Boolean).join(". ")))))))];
}

// ---------- good to know ----------
const SEV = { bug: ["bug", "bad", "Known bug"], warning: ["triangle-alert", "warn", "Warning"], quirk: ["info", "info", "Quirk"], tip: ["lightbulb", "ok", "Tip"] };
export async function tips() {
  const { tips: all } = await content();
  const list = h("div", { style: "margin-top:var(--s3)" }), said = h("p", { class: "small quiet", role: "status" });
  let who = "", sev = "", words = [];
  const show = () => {
    const got = all.filter((t) => (!who || t.for === "both" || t.for === who) && (!sev || t.severity === sev) && words.every((w) => `${t.title} ${t.text} ${t.do}`.toLowerCase().includes(w))).sort((a, b) => Object.keys(SEV).indexOf(a.severity) - Object.keys(SEV).indexOf(b.severity));
    said.textContent = got.length ? plural(got.length, "note") : "Nothing fits. Try another word.";
    list.replaceChildren(h("div", { class: "sheet folds" }, got.map((t) => h("details", { open: got.length === 1 }, h("summary", {}, h("span", { class: `dot s-${SEV[t.severity][1]}` }, icon(SEV[t.severity][0]), h("span", { class: "sr" }, `${SEV[t.severity][2]}: `)), h("span", { class: "grow" }, t.title), h("span", { class: "opt" }, forTag(t.for))), h("div", { class: "fold" }, h("p", {}, t.text), h("p", {}, h("b", {}, "Do this: "), t.do), sourceLine(t))))));
  };
  show();
  const find = h("input", { id: "tip-q", type: "search", autocomplete: "off", placeholder: "for example clock, battery, region", oninput: () => { words = find.value.toLowerCase().split(/\s+/).filter(Boolean); show(); } });
  return [h("h1", {}, "Tips and known bugs"), h("p", { class: "quiet", style: "margin:var(--s2) 0 var(--s4);max-width:var(--measure)" }, "Bugs, quirks and habits that catch people out, each with what to do and where it comes from."),
    all.length ? [h("div", { role: "search" }, h("label", { class: "small quiet", for: "tip-q" }, "Search the notes"), h("div", { class: "find" }, icon("search"), find)),
      h("div", { class: "row", style: "margin:var(--s3) 0 var(--s2)" }, choose("I have a", [["", "Everything"], ["repeater", "Relay", "radio-tower"], ["companion", "Companion", "smartphone"]], "", (v) => { who = v; show(); }), choose("Kind", [["", "All kinds"], ["bug", "Bugs", "bug"], ["warning", "Warnings", "triangle-alert"], ["quirk", "Quirks", "info"], ["tip", "Tips", "lightbulb"]], "", (v) => { sev = v; show(); })), said, list] : h("p", {}, "Not written yet.")].flat();
}

// ---------- the rest of the menu ----------
export function more() {
  const row = (href, ico, title, text) => h("li", {}, h("a", { class: "item", href }, icon(ico), h("span", { class: "grow" }, h("b", {}, title), h("br"), h("span", { class: "small quiet" }, text)), icon("chevron-right")));
  return [h("h1", {}, "More"), h("ul", { class: "sheet list", style: "margin-top:var(--s4)" },
    row("#/channels", "messages-square", "Chat", "Public channels as conversations, the last 7 days"), row("#/firmware", "cpu", "Firmware", "What each MeshCore version changed, in plain words"), row("#/tips", "lightbulb", "Tips and known bugs", "What catches people out, and what to do"),
    row("#/whatif", "power", "What if relays fail?", "Switch relays off here and see who would be left alone"), row("#/map?view=trouble&kind=better", "sparkles", "Better than calculated", "Relays whose real antenna height would be good to know"), row("#/api", "network", "Use this data", "An interface for your own program or home automation"),
    row("#/map?view=drives", "car", "Latest wardrives", "Which relays picked up people's test drives, by time window"), row("#/drive", "route", "Line up your own drive", "Your GPS track and what the mesh heard, on one map"),
    row("#/own", "badge-check", "Register your relay", "Upcoming: confirm its antenna height with a code that the relay itself sends"),
    row("#/about", "info", "About Kuvastin", "Where the data comes from, and why the site is called a mirror"),
    h("li", {}, h("button", { class: "item", type: "button", onclick: openSettings }, icon("settings"), h("span", { class: "grow" }, h("b", {}, "Settings"), h("br"), h("span", { class: "small quiet" }, "Theme, your place, alerts")), icon("chevron-right"))))];
}
