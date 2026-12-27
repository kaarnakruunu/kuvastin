// Small helpers. Names and messages come from strangers' radios, so everything goes in as text, never as HTML.
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat(9).filter((x) => x != null && x !== false && x !== ""));
  return el;
}
const SVG = "http://www.w3.org/2000/svg";
export function s(tag, props, ...kids) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(props || {})) if (v != null) el.setAttribute(k, v);
  el.append(...kids.flat(9).filter((x) => x != null && x !== false));
  return el;
}
export const icon = (name) => s("svg", { class: "icon", "aria-hidden": "true" }, s("use", { href: `icons.svg#${name}` }));
export const STATUS = {
  up: ["circle-check", "Working"], unsure: ["circle-help", "Not sure"], down: ["circle-x", "Probably down"], unknown: ["circle-dot", "Can't tell"],
  quiet: ["circle-minus", "Quiet"], ok: ["circle-check", "Fine"], warn: ["triangle-alert", "Worth a look"], bad: ["circle-x", "Problem"], info: ["info", "For information"],
};
export const dot = (status) => h("span", { class: `dot s-${status}` }, icon(STATUS[status][0]), h("span", { class: "sr" }, STATUS[status][1]));
export const ROLE = { repeater: ["radio-tower", "Relay (repeater)"], room: ["server", "Room server, also relays"], companion: ["smartphone", "Companion"], sensor: ["thermometer", "Sensor"] };
export const role = (r) => ROLE[r] || ["radio-tower", r];

const tz = "Europe/Helsinki";
const fmt = (o) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, ...o });
const F = { time: fmt({ hour: "2-digit", minute: "2-digit" }), day: fmt({ weekday: "short", day: "numeric", month: "short" }), full: fmt({ day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }), hour: fmt({ hour: "2-digit", hourCycle: "h23" }), key: new Intl.DateTimeFormat("en-CA", { timeZone: tz }), wd: fmt({ weekday: "short" }) };
const d = (t) => new Date(t * 1000);
export const clock = (t) => F.time.format(d(t));
export const day = (t) => F.day.format(d(t));
export const full = (t) => F.full.format(d(t));
export const dayKey = (t) => F.key.format(d(t));
export const hour = (t) => Number(F.hour.format(d(t)));
export const weekday = (t) => F.wd.format(d(t));
export function ago(t) {
  if (!t) return "never";
  const n = Math.max(0, Date.now() / 1000 - t);
  if (n < 90) return "just now";
  if (n < 5400) return `${Math.round(n / 60)} min ago`;
  if (n < 129600) return `${Math.round(n / 3600)} h ago`;
  return `${Math.round(n / 86400)} days ago`;
}
export const plural = (n, one, many = one + "s") => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
export const placed = (n) => n && Number.isFinite(n.lat) && Number.isFinite(n.lon) && (Math.abs(n.lat) > 0.01 || Math.abs(n.lon) > 0.01);
export function km(a, b) {
  const r = Math.PI / 180, x = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
}

// Tooltip with extra depth: native popover, works with mouse, keyboard and touch. The meaning itself is always visible on the page.
let tipId = 0;
export function tip(label, text) {
  const id = `tip${++tipId}`;
  const box = h("div", { id, popover: "auto", class: "tip" }, text);
  const btn = h("button", { type: "button", class: "tip-btn", popovertarget: id, "aria-label": `More about: ${label}` }, icon("circle-help"));
  box.addEventListener("toggle", (e) => {
    if (e.newState !== "open") return;
    const b = btn.getBoundingClientRect(), w = box.offsetWidth, t = box.offsetHeight;
    box.style.left = `${Math.max(16, Math.min(b.left, innerWidth - w - 16))}px`;
    box.style.top = `${b.bottom + t + 8 > innerHeight ? Math.max(8, b.top - t - 6) : b.bottom + 6}px`;
  });
  return h("span", {}, btn, box);
}

const float = h("div", { class: "float", hidden: true });
document.body.append(float);
export function hint(text, x, y) {
  float.hidden = !text;
  if (!text) return;
  float.textContent = text;
  float.style.left = `${Math.max(8, Math.min(x + 12, innerWidth - float.offsetWidth - 8))}px`;
  float.style.top = `${y - float.offsetHeight - 12 < 8 ? y + 18 : y - float.offsetHeight - 12}px`;
}
addEventListener("scroll", () => hint(""), { passive: true });

export function section(ico, title, lead, ...kids) {
  return h("section", { class: "section" }, h("h2", {}, icon(ico), title), lead && h("p", { class: "lead" }, lead), ...kids);
}
// most: a long table starts with that many rows and a button for the rest.
export function table(head, rows, right = [], most = Infinity) {
  const row = (r) => h("tr", { role: "row" }, r.map((c, i) => h("td", { role: "cell", "data-label": head[i], class: right.includes(i) ? "right num" : null }, c))), body = h("tbody", {}, rows.slice(0, most).map(row));
  const box = h("div", { class: "scroll", tabindex: "0", role: "region", "aria-label": head.join(", ") }, h("table", { role: "table" }, h("thead", {}, h("tr", {}, head.map((x, i) => h("th", { scope: "col", class: right.includes(i) ? "right" : null }, x)))), body));
  if (rows.length <= most) return box;
  const all = h("p", { class: "rest" }, h("button", { class: "btn", type: "button", onclick: () => { body.append(...rows.slice(most).map(row)); all.remove(); body.children[most].querySelector("a, button")?.focus(); } }, `Show all ${rows.length.toLocaleString("en")}`));
  return h("div", {}, box, all);
}

// A long list starts short: the first few, and a button for the rest.
export function capped(rows, most = 10, cls = "sheet list") {
  const list = h("ul", { class: cls }, rows.slice(0, most));
  if (rows.length <= most) return list;
  const all = h("button", { class: "btn", type: "button", onclick: () => { const next = rows[most]; list.append(...rows.slice(most)); all.remove(); next.querySelector("a, button")?.focus(); } }, `Show all ${rows.length.toLocaleString("en")}`);
  return h("div", {}, list, h("p", { style: "margin-top:var(--s3)" }, all));
}
// Conclusions: what a number means, against what, and how sure we are. The bar always carries a mark at the reference.
function meter(m) {
  const say = (v) => v.toLocaleString("en");
  if (m.scale === "none") return h("p", { class: "small quiet" }, `${m.percent} % in Finland share theirs. `, h("b", {}, m.says), ".");
  const top = Math.max(2 * m.ref, 0.01), at = m.scale === "rank" ? m.percent : m.scale === "share" ? m.now : 100 * m.now / top, mark = m.scale === "rank" ? 50 : m.scale === "share" ? m.ref : 50;
  const lead = m.scale === "rank" ? `Higher than ${m.percent} % of them` : m.scale === "share" ? `${say(m.now)} %` : `${Math.round(100 * m.now / (m.ref || 1))} %`;
  const ref = m.scale === "rank" ? ` (${say(m.now)} against ${say(m.ref)} ${m.unit})` : m.scale === "share" ? ` against ${say(m.ref)} % (${m.label})` : ` of ${m.label} (${say(m.now)} against ${say(m.ref)} ${m.unit})`;
  return h("div", {}, h("div", { class: "meter", "aria-hidden": "true" }, h("span", { class: "fill", style: `width:${Math.min(100, Math.max(0, at))}%` }), h("span", { class: "mark", style: `left:${Math.min(99, mark)}%` })),
    h("p", { class: "small" }, h("b", {}, lead), h("span", { class: "quiet" }, ref), ": ", m.says, "."));
}
export function insights(list, most = 3) {
  return capped(list.map((x) => h("li", { class: "check told" }, dot(x.state), h("div", {}, h("h3", {}, x.title), h("p", {}, x.text), x.measure && meter(x.measure),
    x.do && h("p", { class: "small" }, h("b", {}, "What to do: "), x.do), h("details", { class: "small quiet" }, h("summary", {}, `${x.sure}. Why?`), h("p", {}, x.why))))), most);
}
// The protocol shows more than people expect. We say so where it shows, instead of hiding it.
export function openToAll() {
  return section("eye", "Anybody can see this", null, h("div", { class: "sheet pad stack" },
    h("p", {}, "The name of a # channel is also its key, so everybody who knows the name can read it. Each message carries its sender's name, and the network notes which relay heard it first. That relay tells roughly where the sender was, and some wardriving apps can add the exact position to every message."),
    h("p", {}, "This is how MeshCore works, not something this site adds: any listening station sees the same."),
    h("p", {}, h("b", {}, "What to do: "), "use a radio name that does not point to you, and do not start or end test drives at home, or switch off sending the position in the app. For talk between friends, use a private channel with a random key: its text and names stay unreadable to others."),
    h("p", { class: "small quiet" }, "Source: ", h("a", { href: "https://github.com/Kpa-clawbot/CoreScope" }, "CoreScope"), "'s developer notes: a # channel's key is computed from its name.")));
}
// The clipboard needs https in browsers; on plain http the older way still works.
export async function copyText(text) {
  if (navigator.clipboard && isSecureContext) return navigator.clipboard.writeText(text);
  const f = h("textarea", { class: "sr", "aria-hidden": "true" }, text);
  document.body.append(f); f.select();
  const done = document.execCommand("copy");
  f.remove();
  if (!done) throw new Error("the browser did not allow copying");
}

// 7 days x 24 hours in Helsinki time
export function week(hours, what) {
  const byHour = new Map(hours.map((x) => [x.t - (x.t % 3600), x.n]));
  const now = Math.floor(Date.now() / 3600000) * 3600, days = new Map();
  for (let t = now - 7 * 86400 + 3600; t <= now; t += 3600) {
    const k = dayKey(t);
    if (!days.has(k)) days.set(k, { t, cells: Array(24).fill(null) });
    days.get(k).cells[hour(t)] = { t, n: byHour.get(t) || 0 };
  }
  const rows = [...days.values()], values = [...byHour.values()].filter(Boolean).sort((a, b) => a - b);
  const cut = [0.2, 0.4, 0.6, 0.8].map((q) => values[Math.floor(values.length * q)] || 1), top = values.at(-1) || 0;
  const step = (n) => (n ? 1 + cut.filter((c) => n > c).length : 0);
  const active = rows.flatMap((r) => r.cells).filter((c) => c?.n).length, all = rows.flatMap((r) => r.cells).filter(Boolean).length;
  const grid = h("div", { class: "week", role: "img", "aria-label": `Activity by hour over 7 days: ${what} in ${active} of ${all} hours. The same numbers are in the table below.` },
    h("span", {}), Array.from({ length: 24 }, (_, i) => h("span", { class: "hour" }, i % 6 ? "" : String(i).padStart(2, "0"))),
    rows.map((r) => [h("span", { class: "day" }, day(r.t).replace(",", "")), r.cells.map((c) => {
      if (!c) return h("span", { class: "cell none" });
      const text = `${day(c.t)} ${clock(c.t)}–${clock(c.t + 3600)}: ${c.n ? `${c.n} ${what}` : "nothing seen"}`;
      return h("span", { class: `cell h${step(c.n)}`, onpointermove: (e) => hint(text, e.clientX, e.clientY), onpointerdown: (e) => hint(text, e.clientX, e.clientY), onpointerleave: () => hint("") });
    })]));
  return h("div", { class: "sheet pad" }, grid,
    h("div", { class: "key" }, h("span", {}, h("span", { class: "cell" }), "nothing seen"), h("span", {}, "fewer ", h("span", { class: "ramp" }), ` more (most in one hour: ${top})`), h("span", {}, `Something was seen in ${active} of ${all} hours`)),
    h("details", {}, h("summary", {}, "Show as a table, per day"), table(["Day", "Hours with activity", what[0].toUpperCase() + what.slice(1)], rows.map((r) => [day(r.t), String(r.cells.filter((c) => c?.n).length), String(r.cells.reduce((a, c) => a + (c?.n || 0), 0))]), [1, 2])));
}

export function line(points, { label, unit, digits = 0 }) {
  const pts = points.filter((p) => Number.isFinite(p.v));
  if (pts.length < 3) return h("p", { class: "quiet" }, "Not enough readings yet for a chart.");
  const W = Math.max(280, Math.min(document.documentElement.clientWidth, 1120) - 66), H = 140, L = 52, B = 22, T = 10;
  const t0 = pts[0].t, t1 = pts.at(-1).t;
  let lo = Math.min(...pts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v));
  if (hi - lo < 1) { lo -= 1; hi += 1; }
  const x = (t) => L + (W - L - 8) * (t - t0) / (t1 - t0 || 1), y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo)), say = (v) => `${v.toFixed(digits)} ${unit}`;
  const cross = s("line", { class: "cross", y1: T, y2: H - B, visibility: "hidden" });
  const svg = s("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `${label}: from ${say(pts[0].v)} to ${say(pts.at(-1).v)}, lowest ${say(lo)}, highest ${say(hi)}` },
    [lo, (lo + hi) / 2, hi].map((v) => [s("line", { class: "grid", x1: L, x2: W - 8, y1: y(v), y2: y(v) }), s("text", { x: L - 6, y: y(v) + 4, "text-anchor": "end" }, v.toFixed(digits))]),
    s("text", { x: L, y: H - 6 }, `${day(t0)} ${clock(t0)}`), s("text", { x: W - 8, y: H - 6, "text-anchor": "end" }, `${day(t1)} ${clock(t1)}`),
    s("path", { class: "trace", d: pts.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join("") }), cross);
  svg.addEventListener("pointermove", (e) => {
    const b = svg.getBoundingClientRect(), t = t0 + ((e.clientX - b.left) / b.width * W - L) / (W - L - 8) * (t1 - t0);
    const p = pts.reduce((a, c) => (Math.abs(c.t - t) < Math.abs(a.t - t) ? c : a));
    cross.setAttribute("x1", x(p.t)); cross.setAttribute("x2", x(p.t)); cross.setAttribute("visibility", "visible");
    hint(`${say(p.v)}, ${day(p.t)} ${clock(p.t)}`, e.clientX, e.clientY);
  });
  svg.addEventListener("pointerleave", () => { cross.setAttribute("visibility", "hidden"); hint(""); });
  return h("figure", {}, svg, h("figcaption", { class: "small quiet" }, `${label}, ${unit}. Lowest ${say(Math.min(...pts.map((p) => p.v)))}, highest ${say(Math.max(...pts.map((p) => p.v)))}, now ${say(pts.at(-1).v)}.`));
}
