// GPS tracks from any wardriving tool, lined up by time with what the mesh heard. Pure functions, except that XML needs a browser. Nothing leaves the page.
const R = Math.PI / 180;
export const metres = (a, b) => Math.hypot((b.lon - a.lon) * 111320 * Math.cos((a.lat + b.lat) / 2 * R), (b.lat - a.lat) * 110574);
const CLOCK = 3;            // s: how far a radio's time and a listening station's usually differ (measured: middle 2 s, 90 of 100 within 0 to 6 s)
const NEAR = 250, GAP = 600; // m a position may be uncertain, and s between two fixes, before we refuse to place a message there

// -> {t: seconds, loose: true when the text has no time zone}
export function when(v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  if (Number.isFinite(n)) return n > 1e12 ? { t: n / 1000 } : n > 1e9 ? { t: n } : null;
  let s = String(v).trim().replace(/^(\d{4})[/.](\d\d)[/.](\d\d)/, "$1-$2-$3").replace(/^(\d{4}-\d\d-\d\d) +/, "$1T").replace(/ (UTC|GMT)$/, "Z");
  s = s.replace(/(\.\d{3})\d+/, "$1").replace(/ ([+-]\d\d:?\d\d)$/, "$1");
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? { t: ms / 1000, loose: !/(Z|[+-]\d\d:?\d\d)$/i.test(s) } : null;
}
export function csv(text) {
  const rows = [], sep = (text.split("\n", 1)[0].match(/;/g) || []).length > (text.split("\n", 1)[0].match(/,/g) || []).length ? ";" : ",";
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += c; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}
const LAT = ["lat", "latitude", "currentlatitude", "rx lat"], LON = ["lon", "lng", "long", "longitude", "currentlongitude", "rx long"], TIME = ["timestamp", "time", "datetime", "date_time", "firstseen", "created_at", "utc"], ACC = ["accuracy", "accuracymeters", "acc"];
const yes = (v) => (v === true || /^(true|1|yes)$/i.test(v ?? "") ? true : v === false || /^(false|0|no)$/i.test(v ?? "") ? false : null);

function fromRows(rows) {
  const at = rows.slice(0, 5).findIndex((r) => { const l = r.map((x) => x.trim().toLowerCase()); return LAT.some((x) => l.includes(x)) && LON.some((x) => l.includes(x)); });
  if (at < 0) throw new Error("This table has no columns for latitude and longitude.");
  const head = rows[at].map((x) => x.trim().toLowerCase()), col = (names) => head.findIndex((x) => names.includes(x)), [la, lo, ti, ac] = [LAT, LON, TIME, ACC].map(col), date = head.indexOf("date"), won = head.indexOf("pingsuccess");
  if (ti < 0) throw new Error("This table has no column with the time, so it cannot be lined up.");
  return rows.slice(at + 1).filter((r) => r.length > Math.max(la, lo, ti)).map((r) => ({ lat: r[la], lon: r[lo], time: date >= 0 && date !== ti ? `${r[date]}T${r[ti]}` : r[ti], acc: ac >= 0 ? r[ac] : null, ok: won >= 0 ? yes(r[won]) : null }));
}
function fromJson(d) {
  if (Array.isArray(d?.pings)) return d.pings.map((p) => ({ lat: p.lat, lon: p.lon, time: p.timestamp, ok: p.type === "TX" ? Boolean(p.heard_repeats && p.heard_repeats !== "None") : null }));         // MeshMapper, saved offline
  const list = Array.isArray(d) ? d : d?.samples;
  if (Array.isArray(list)) return list.map((p) => ({ lat: p.lat ?? p.latitude, lon: p.lon ?? p.lng ?? p.longitude, time: p.timestamp ?? p.time, acc: p.accuracy, ok: yes(p.pingSuccess) }));                  // MeshCore Wardrive
  const parts = d?.type === "FeatureCollection" ? d.features : d?.type === "Feature" ? [d] : null;
  if (!parts) throw new Error("This JSON file is of a kind the page does not know.");
  return parts.flatMap((f) => {
    const c = f.geometry?.coordinates || [], p = f.properties || {}, times = p.coordTimes || p.coordinateProperties?.times || p.times;
    if (f.geometry?.type === "Point") return [{ lat: c[1], lon: c[0], time: p.time ?? p.timestamp ?? p.when }];
    if (f.geometry?.type === "LineString" && times) return c.map((x, i) => ({ lat: x[1], lon: x[0], time: times[i] }));
    return [];
  });
}
function fromXml(text) {
  const doc = new DOMParser().parseFromString(text, "application/xml"), all = (el, n) => [...el.getElementsByTagNameNS("*", n)], one = (el, n) => all(el, n)[0]?.textContent.trim();
  if (doc.getElementsByTagName("parsererror").length) throw new Error("This file is damaged: it is not complete XML.");
  const gpx = [...(all(doc, "trkpt").length ? all(doc, "trkpt") : all(doc, "wpt"))].map((p) => ({ lat: p.getAttribute("lat"), lon: p.getAttribute("lon"), time: one(p, "time"), acc: one(p, "hdop") ? 5 * Number(one(p, "hdop")) : null, part: p.parentNode }));
  if (gpx.length) { const parts = new Map(); return gpx.map(({ part, ...p }) => { if (!parts.has(part)) parts.set(part, parts.size); return { ...p, part: parts.get(part) }; }); }
  const tracks = all(doc, "Track").flatMap((k, part) => { const c = all(k, "coord").map((x) => x.textContent.trim().split(/\s+/)); return all(k, "when").map((w, i) => ({ lat: c[i]?.[1], lon: c[i]?.[0], time: w.textContent.trim(), part })); });
  return tracks.length ? tracks : all(doc, "Placemark").map((p) => { const c = (one(p, "coordinates") || "").split(","); return { lat: c[1], lon: c[0], time: one(p, "when") }; });
}

// Any file -> {points in order of time, tries: messages the tool itself logged, loose: times without a zone}
export function parse(text) {
  const body = text.replace(/^\ufeff/, "").trimStart(), raw = body[0] === "<" ? fromXml(body) : body[0] === "{" || body[0] === "[" ? fromJson(JSON.parse(body)) : fromRows(csv(body));
  let loose = 0, timeless = 0;
  const points = raw.flatMap((p) => {
    const lat = parseFloat(p.lat), lon = parseFloat(p.lon), w = when(p.time), acc = parseFloat(p.acc);
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180) || (lat === 0 && lon === 0)) return [];
    if (!w) { timeless++; return []; }
    if (w.loose) loose++;
    if (acc > 100) return [];                             // a fix this poor would put a message in the wrong street
    return [{ t: w.t, lat, lon, acc: acc >= 0 ? acc : 10, part: p.part ?? 0, ok: p.ok ?? null }];
  }).sort((a, b) => a.t - b.t);
  if (!points.length) throw new Error(timeless ? "The points in this file have no time, so they cannot be lined up. Export the track with times (GPX has them)." : "No positions were found in this file.");
  return { points, tries: points.filter((p) => p.ok !== null), loose: loose > points.length / 2 };
}

// Where was the radio at time t? null when the track cannot say it well enough.
export function whereAt(points, t) {
  let lo = 0, hi = points.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (points[m].t <= t) lo = m + 1; else hi = m; }
  const a = points[lo - 1], b = points[lo];
  if (!a || !b) { const p = a || b; return p && Math.abs(p.t - t) <= 5 ? { lat: p.lat, lon: p.lon, err: Math.round(p.acc) } : null; }      // just outside the track; never guessed further
  const gap = b.t - a.t, d = metres(a, b), f = gap ? (t - a.t) / gap : 0;
  if (gap > GAP || (a.part !== b.part && gap > 10)) return null;
  const err = Math.max(a.acc, b.acc) + (gap ? d / gap : 0) * CLOCK + (gap > 10 ? d * Math.min(f, 1 - f) : 0);           // the straight line between two far fixes cuts corners
  return err <= NEAR ? { lat: a.lat + f * (b.lat - a.lat), lon: a.lon + f * (b.lon - a.lon), err: Math.round(err) } : null;
}
const fits = (points, pings, shift) => pings.filter((p) => whereAt(points, p.t - shift)).length;
/* A file whose times carry no zone was read as this computer's time. If that misses and exactly one whole-hour shift fits, use that one. */
export function hourShift(points, pings) {
  const asIs = fits(points, pings, 0);
  if (!pings.length || asIs >= 0.5 * pings.length) return 0;
  const got = Array.from({ length: 27 }, (_, i) => (i - 12) * 3600).map((s) => [fits(points, pings, s), s]).sort((a, b) => b[0] - a[0]);
  return got[0][0] >= 3 && got[0][0] >= 2 * got[1][0] && got[0][0] >= 3 * asIs ? got[0][1] : 0;
}
export function align(points, pings, shift = 0) {
  const from = points[0].t + shift, to = points.at(-1).t + shift, during = pings.filter((p) => p.t >= from - 60 && p.t <= to + 60);
  const placed = during.flatMap((p) => { const at = whereAt(points, p.t - shift); return at ? [{ ...p, ...at }] : []; });
  return { during, placed, outside: pings.length - during.length, err: placed.length ? placed.map((p) => p.err).sort((a, b) => a - b)[placed.length >> 1] : null };
}
// Stretches where the radio moved but nothing of it was heard for much longer than its own rhythm.
export function silences(points, placed, shift = 0) {
  if (placed.length < 5) return { usual: null, gaps: [] };
  const step = placed.slice(1).map((p, i) => p.t - placed[i].t).sort((a, b) => a - b), usual = step[step.length >> 1], limit = Math.max(3 * usual, 180), gaps = [];
  for (let i = 1; i < placed.length; i++) {
    const a = placed[i - 1], b = placed[i];
    if (b.t - a.t < limit) continue;
    const line = points.filter((p) => p.t + shift >= a.t && p.t + shift <= b.t), way = line.slice(1).reduce((s, p, k) => s + metres(line[k], p), 0);
    if (way >= 300) gaps.push({ from: a.t, to: b.t, way, line });
  }
  return { usual, gaps };
}
// What may be shown to others: the first and last 500 m tell where somebody lives.
export function trimmed(points, placed, radius = 500) {
  const ends = [points[0], points.at(-1)], open = (p) => ends.every((e) => metres(e, p) > radius);
  return { points: points.filter(open), placed: placed.filter(open) };
}

// ---------- the trail of this browser's own position: [t, lat, lon, accuracy] ----------
export const LIFE = 24 * 3600;            // s until a piece of trail has faded away
const MOST = 6000;
// Adds a fix when it says something new: moved more than the fix is uncertain (at least 10 m), or a minute has passed.
export function remember(trail, [t, lat, lon, acc]) {
  const kept = trail.filter((p) => p[0] > t - LIFE), last = kept.at(-1);
  if (acc > 100 || (last && t <= last[0])) return kept;
  if (last && t - last[0] < 60 && metres({ lat: last[1], lon: last[2] }, { lat, lon }) < Math.max(10, Math.min(acc, 30))) return kept;
  return [...kept, [t, +lat.toFixed(5), +lon.toFixed(5), Math.round(acc)]].slice(-MOST);
}
// -> pieces of line with their strength, 1 = just now. Pieces are not joined over a pause of 5 minutes.
export function faded(trail, now) {
  return trail.slice(1).flatMap((b, i) => { const a = trail[i], left = 1 - (now - b[0]) / LIFE; return left > 0 && b[0] - a[0] <= 300 ? [{ from: [a[2], a[1]], to: [b[2], b[1]], left: Math.min(1, left) }] : []; });
}
