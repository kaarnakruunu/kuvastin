import { h, icon, STATUS, dot, ago, clock, full } from "./ui.js";
import { TOWNS } from "./places.js";
import * as pages from "./pages.js";
import { mapPage, dropMaps } from "./map.js";
import { routePage } from "./route.js";
import { sightPage } from "./sight.js";
import { groundPage } from "./ground.js";
import { apiPage } from "./apidoc.js";
import { planPage } from "./plan.js";
import { whatIfPage } from "./whatif.js";
import { drivePage } from "./drive.js";
import { ownPage } from "./own.js";
import { aboutPage } from "./about.js";

// ---- what stays in this browser: your radios, your place, theme, which news you have seen ----
export const store = {
  get(k, fallback) { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { toast("info", "This browser does not let the page remember anything", "Your radios and settings are forgotten when you close it."); } },
};
export const mine = () => store.get("mine", []);
export const isMine = (r) => mine().some((m) => (r.key ? m.key === r.key : m.name === r.name));
export function toggleMine(r) {
  store.set("mine", isMine(r) ? mine().filter((m) => (r.key ? m.key !== r.key : m.name !== r.name)) : [...mine(), { key: r.key, name: r.name, role: r.role }]);
}
export const place = () => store.get("place", null);

// ---- data ----
export async function api(path) {
  const r = await fetch(path);
  if (!r.ok) throw Object.assign(new Error((await r.json().catch(() => ({}))).detail || `The site answered with error ${r.status}.`), { status: r.status });
  return r.json();
}
let over = null, overAt = 0, texts = null;
export async function overview(force) {
  if (force || !over || Date.now() - overAt > 120000) { over = await api("api/overview"); overAt = Date.now(); foot(over); }
  return over;
}
export async function content() { return (texts ||= await api("api/content")); }

function foot(o) {
  const quiet = o.servers.filter((x) => x.problem).length;
  document.getElementById("foot").replaceChildren(
    h("p", {}, `Last read ${o.read ? clock(o.read) : "not yet"}, Finnish time. Version ${o.version}.`),
    o.backup !== false && !(o.now - o.backup < 2 * 86400) && h("p", {}, dot("warn"), o.backup ? ` The history was last backed up ${ago(o.backup)}; it should happen every night.` : " The history has never been backed up.") || "",
    h("p", {}, h("a", { href: "#/about" }, "About this site and its sources"), quiet ? ` (${quiet} of ${o.servers.length} sources not answering now)` : "", "."));
}
export function feedNotice(o) {
  const why = o.feed || o.error;
  return why && h("div", { class: "notice s-unsure", role: "alert" }, dot("unsure"), h("div", {}, h("b", {}, "We are partly blind right now. "), `${why} This says nothing about your radio. Alerts are paused until it is back.`));
}

// ---- alerts ----
export function toast(status, title, text, href) {
  const box = h("div", { class: `toast s-${status}` }, dot(status), h("div", { style: "flex:1" }, h("b", {}, href ? h("a", { href }, title) : title), h("p", { class: "small" }, text)),
    h("button", { class: "tip-btn", "aria-label": "Dismiss", onclick: () => box.remove() }, icon("x")));
  const all = document.getElementById("toasts");
  for (const old of all.children) if (old.textContent === box.textContent) old.remove();      // the same message never piles up
  all.append(box);
}
async function news() {
  const keys = mine().map((m) => m.key).filter(Boolean);
  if (!keys.length) return;
  try {
    const seen = store.get("newsSeen", null);
    const got = await api(`api/events?keys=${keys.join(",")}&after=${seen ?? 0}`);
    if (got.events.length) store.set("newsSeen", Math.max(seen ?? 0, ...got.events.map((e) => e.id)));
    if (seen === null) return store.set("newsSeen", Math.max(0, ...got.events.map((e) => e.id)));   // first visit: history is not news
    if (got.feed) return;
    for (const e of got.events.filter((x) => x.kind === "status-down" || (x.kind === "status-up" && /^(Probably down|Long silent)/.test(x.text))).reverse()) {
      const status = e.kind.slice(7), href = `#/node/${e.key}`;
      toast(status, `${e.name}: ${STATUS[status][1].toLowerCase()}`, e.text, href);
      if (isSecureContext && "Notification" in window && Notification.permission === "granted") {
        const n = new Notification(`${e.name}: ${STATUS[status][1].toLowerCase()}`, { body: e.text, tag: e.key });
        n.onclick = () => { focus(); location.hash = href; };
      }
    }
  } catch (e) { console.warn("alerts not checked:", e.message); }
}
setInterval(news, 60000);

// ---- settings ----
export function openSettings() {
  const box = document.getElementById("settings"), p = place(), theme = store.get("themeName", "auto");
  const status = h("p", { class: "small", role: "status" }, p ? `Your place: ${p.label}.` : "No place chosen.");
  const setPlace = (v) => { store.set("place", v); status.textContent = v ? `Your place: ${v.label}.` : "No place chosen."; render(); };
  const themeBtn = (v, ico, label) => h("button", { class: "btn", type: "button", "aria-pressed": String(theme === v), onclick: (e) => {
    store.set("themeName", v);
    try { if (v === "auto") localStorage.removeItem("theme"); else localStorage.setItem("theme", v); } catch { /* handled by store.set */ }
    if (v === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = v;
    for (const b of e.currentTarget.parentNode.children) b.setAttribute("aria-pressed", String(b === e.currentTarget));
    render();
  } }, icon(ico), label);
  const canNotify = isSecureContext && "Notification" in window;
  box.replaceChildren(
    h("div", { class: "row" }, h("h2", { id: "settings-title", style: "flex:1" }, "Settings"), h("button", { class: "btn bare", "aria-label": "Close settings", onclick: () => box.close() }, icon("x"))),
    h("p", { class: "small quiet" }, "Everything here is kept in this browser only."),
    h("fieldset", {}, h("legend", {}, "Theme"), h("div", { class: "seg" }, themeBtn("auto", "monitor", "As my device"), themeBtn("light", "sun", "Light"), themeBtn("dark", "moon", "Dark"))),
    h("fieldset", { class: "stack" }, h("legend", {}, "Your place"), h("p", { class: "small quiet" }, "Used to list the relays nearest to you. Pick a town if you would rather not be exact."),
      h("div", { class: "row" }, h("label", { class: "sr", for: "town" }, "Town"), h("select", { id: "town", onchange: (e) => e.target.value && setPlace({ label: e.target.value, lat: TOWNS[e.target.value][0], lon: TOWNS[e.target.value][1] }) },
        h("option", { value: "" }, "Choose a town"), Object.keys(TOWNS).map((t) => h("option", { value: t, selected: p?.label === t }, t))),
      isSecureContext && navigator.geolocation && h("button", { class: "btn", type: "button", onclick: () => navigator.geolocation.getCurrentPosition((g) => setPlace({ label: "this device's position", lat: g.coords.latitude, lon: g.coords.longitude }), (e) => { status.textContent = `The device did not give a position: ${e.message}`; }) }, icon("locate"), "Use my position"),
      h("button", { class: "btn", type: "button", onclick: () => { box.close(); location.hash = "#/map?pick=1"; } }, icon("map-pin"), "Point on the map"),
      p && h("button", { class: "btn bare", type: "button", "aria-label": "Forget my place", onclick: () => { setPlace(null); openSettings(); } }, icon("trash-2"))), status,
      !isSecureContext && h("p", { class: "small quiet" }, "Browsers give the exact position only to https pages, and this one runs on plain http.")),
    h("fieldset", { class: "stack" }, h("legend", {}, "Alerts"),
      h("p", {}, "While this page is open, a message pops up when one of your relays probably goes down, and once more when it is back. Companions never raise an alarm, because silence is normal for them."),
      canNotify ? h("button", { class: "btn", type: "button", onclick: async () => { const r = await Notification.requestPermission(); toast(r === "granted" ? "ok" : "warn", r === "granted" ? "Browser alerts are on" : "The browser said no", r === "granted" ? "They appear even when this tab is in the background." : "Allow notifications for this page in the browser's site settings."); } }, icon("bell"), "Also show browser notifications")
        : h("p", { class: "small quiet" }, "Browser notifications also need https, so they are off on this page."),
      h("p", { class: "small quiet" }, "With the page closed: every radio's page has a news feed link (Atom) for a feed reader or a home automation system. The person running this site can also turn on e-mail alerts for chosen relays.")));
  if (!box.open) box.showModal();
}

// ---- router ----
const main = document.getElementById("main");
let turn = 0;
export async function render(moved) {
  const my = ++turn, back = history.state?.y || 0, [path, query] = location.hash.replace(/^#/, "").split("?");
  const [, view = "", ...rest] = (path || "/").split("/"), arg = decodeURIComponent(rest.join("/")), q = new URLSearchParams(query || "");
  const go = { "": pages.home, node: pages.node, person: pages.person, map: mapPage, route: routePage, sight: sightPage, ground: groundPage, plan: planPage, whatif: whatIfPage, drive: drivePage, own: ownPage, about: aboutPage, more: pages.more, api: apiPage, channels: pages.channels, channel: pages.channel, firmware: pages.firmware, tips: pages.tips }[view];
  const tab = { "": "home", node: "home", person: "home", sight: "home", ground: "route", channel: "channels", whatif: "more", drive: "more", own: "more", api: "more" }[view] || view;
  // On a phone the last tabs live under "More", so that one is lit for them there.
  for (const a of document.querySelectorAll("[data-tab]")) { const on = a.dataset.tab.split(" ").includes(tab); if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); }
  if (moved) { dropMaps(); main.replaceChildren(h("div", { class: "spinner", role: "status", "aria-label": "Loading" })); }
  try {
    if (!go) throw Object.assign(new Error("There is no such page."), { status: 404 });
    const out = await go(arg, q);
    if (my !== turn) return;
    dropMaps();
    main.replaceChildren(...[out].flat().filter(Boolean));
    main.querySelectorAll("[data-ready]").forEach((el) => el.ready?.());
    document.title = `${main.querySelector("h1")?.textContent || "Kuvastin"} · Kuvastin`;
    if (moved) { scrollTo(0, back); main.focus({ preventScroll: true }); }
  } catch (e) {
    if (my !== turn) return;
    if (!moved && main.querySelector("h1")) return console.warn("refresh failed, keeping the last view:", e.message);
    main.replaceChildren(h("h1", {}, e.status === 404 ? "Not found" : "This did not load"), h("p", {}, e.status ? e.message : `Kuvastin itself is not answering (${e.message}). Your radio is not affected.`),
      h("p", { class: "row", style: "margin-top:var(--s4)" }, h("button", { class: "btn", onclick: () => render(true) }, icon("refresh-cw"), "Try again"), h("a", { class: "btn", href: "#/" }, icon("house"), "Home")));
  }
}
// Back returns to where you were on the page: the browser cannot do it alone, because the page is built after the jump.
history.scrollRestoration = "manual";
let still;
addEventListener("scroll", () => { clearTimeout(still); const at = location.hash; still = setTimeout(() => { if (at === location.hash && !main.querySelector(":scope > .spinner")) history.replaceState({ y: Math.round(scrollY) }, ""); }, 200); }, { passive: true });
addEventListener("hashchange", () => render(true));
document.getElementById("open-settings").onclick = openSettings;
document.getElementById("settings").addEventListener("click", (e) => e.target.id === "settings" && e.target.close());
// Refresh every 5 minutes, but never under the reader's hands: not while typing, reading a tooltip, or on a map.
setInterval(() => { if (!document.hidden && !["INPUT", "SELECT"].includes(document.activeElement?.tagName) && !document.querySelector("dialog[open], :popover-open, main details[open]") && !/^#\/(map|route|sight|ground|plan|whatif|drive|own)/.test(location.hash)) render(); }, 300000);
overview().catch(() => {});
render(true);
news();
