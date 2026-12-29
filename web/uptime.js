// How much of the time a relay worked, the way status pages show it: a percentage per period and one bar per day.
import { h, day, dayKey, full, hint, hour, plural, table } from "./ui.js";

const DAY = 86400, sum = (t) => t.up + t.unsure + t.down + t.unknown;
// Only the time we could judge counts. Below half of it the percentage would mislead.
const share = (t) => { const known = t ? t.up + t.down : 0; return !t || known < 0.5 * sum(t) ? null : 100 * t.up / known; };
const percent = (v) => (v == null ? "Can't tell" : v === 100 || v === 0 ? `${v} %` : `${(Math.floor(v * 10) / 10).toFixed(1)} %`);
const hours = (s) => (s >= 5400 ? `${Math.round(s / 3600)} h` : `${Math.max(1, Math.round(s / 60))} min`);
function words(t) {
  if (!t) return "not watched yet";
  return [["up", "working"], ["down", "probably down"], ["unsure", "not sure"], ["unknown", "can't tell"]].filter(([k]) => t[k] >= 60).map(([k, w]) => `${w} ${hours(t[k])}`).join(", ") || "just started";
}
const tone = (t) => (!t ? "none" : t.down >= 300 ? "down" : share(t) == null ? "unsure" : "up");

// Packets per day from CoreScope's hourly counts: {day: {n, heard, of}}. The oldest day is only partly in its 7 days, so it is left out.
function traffic(timeline) {
  const by = new Map(), now = Date.now() / 1000, oldest = dayKey(now - 7 * DAY);
  if (!timeline?.length) return by;                 // no answer from CoreScope: not the same as nothing heard
  for (let i = 0; i < 7; i++) if (dayKey(now - i * DAY) !== oldest) by.set(dayKey(now - i * DAY), { n: 0, heard: 0 });      // it leaves out hours without packets
  for (const x of timeline) {
    const k = dayKey(x.t);
    if (k === oldest) continue;
    const d = by.get(k) || { n: 0, heard: 0 };
    d.n += x.n; d.heard += x.n > 0 ? 1 : 0;
    by.set(k, d);
  }
  return by;
}

export function uptime(u, timeline) {
  const watched = Date.now() / 1000 - u.since;
  const tile = (w) => { const short = watched < (w.days - 0.02) * DAY; return h("div", {}, h("span", { class: "small quiet" }, w.days === 1 ? "24 hours" : `${w.days} days`), h("strong", { class: "num" }, percent(share(w.time))), h("span", { class: "small quiet" }, short ? `only ${watched < 2 * DAY ? hours(watched) : `${Math.floor(watched / DAY)} days`} watched so far` : words(w.time))); };
  // Start at the first day anything is known about: a row of empty boxes looks like a fault.
  const heard = traffic(timeline), known = u.days.findIndex((d) => d.time || heard.get(dayKey(d.t))?.n), days = u.days.slice(Math.min(known < 0 ? 23 : known, 23));
  const early = (d) => !d.time && heard.get(dayKey(d.t))?.n, say = (d) => `${day(d.t)}: ${early(d) ? `${plural(heard.get(dayKey(d.t)).n, "packet")} heard, before we began to watch` : d.time ? words(d.time) : heard.has(dayKey(d.t)) ? "nothing heard" : "nothing known"}`;
  const bars = h("div", { class: "bars", role: "img", style: `grid-template-columns:repeat(${days.length}, minmax(0, 1fr))`, "aria-label": `One bar per day, ${days.length} days. ${days.map(say).join(". ")}` }, days.map((d) => {
    const show = (e) => hint(say(d), e.clientX, e.clientY);
    return h("span", { class: `bar ${early(d) ? "early" : tone(d.time)}`, onpointermove: show, onpointerdown: show, onpointerleave: () => hint("") });
  }));
  return [h("div", { class: "counts three" }, u.windows.map(tile)), h("div", { class: "sheet pad", style: "margin-top:var(--s2)" }, bars, h("div", { class: "bar-ends small quiet" }, h("span", {}, day(days[0].t)), h("span", {}, "today")),
    h("div", { class: "key" }, h("span", {}, h("span", { class: "bar up" }), "worked"), h("span", {}, h("span", { class: "bar down" }), "probably down for a while"), h("span", {}, h("span", { class: "bar unsure" }), "mostly not sure"), days.some(early) ? h("span", {}, h("span", { class: "bar early" }), "heard, before we began to watch") : null, days.some((d) => !d.time && !early(d)) ? h("span", {}, h("span", { class: "bar none" }), "nothing heard") : null)),
  h("p", { class: "small quiet", style: "margin-top:var(--s2)" }, `Watched since ${full(u.since)}. The percentage counts only the time we could tell; silence far from a listening station proves nothing. ${(u.silences || []).map((g) => `The ${g.hours} h of silence from ${full(g.from)} count as probably down: we saw only afterwards how unusual they were. `).join("")}Source: this site's own checks every 5 minutes.`)];
}

const off = (s) => { const a = Math.abs(s); return a < 120 ? "under 2 min" : `${a < 5400 ? `${Math.round(a / 60)} min` : a < 172800 ? `${Math.round(a / 3600)} h` : plural(Math.round(a / 86400), "day")} ${s > 0 ? "ahead" : "behind"}`; };
// One row per day: CoreScope's own counts for the last 7 days, and what this site has written down since it began to watch.
export function daily(kept, timeline) {
  const heard = traffic(timeline), mine = new Map(kept.map((x) => [x.day, x])), now = Date.now() / 1000, today = dayKey(now);
  const none = () => h("span", { class: "none" }, "–");
  const rows = [...new Set([...heard.keys(), ...mine.keys()])].sort().reverse().slice(0, 30).map((k) => {
    const a = heard.get(k), b = mine.get(k);
    return [k === today ? "Today, so far" : day(Date.parse(`${k}T12:00:00Z`) / 1000), a ? a.n.toLocaleString("en") : none(), a ? `${a.heard} of ${k === today ? hour(now) + 1 : 24}` : none(), b ? `${Math.round(100 * b.good / b.polls)} %` : none(), b ? String(b.links) : none(), b?.clock != null ? off(b.clock) : none(), b?.unmarked != null ? `${Math.round(b.unmarked)} %` : none()];
  });
  return rows.length ? h("div", { class: "sheet" }, table(["Day", "Packets heard", "Hours with traffic", "Working when checked", "Neighbours", "Clock off by", "Without region"], rows, [1, 2, 3, 4, 5, 6], 4)) : null;
}
