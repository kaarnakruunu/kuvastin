"""Builds one node's page: every line carries what we found, what is normal, and where it came from."""
import asyncio
import datetime as dt
import json
import logging
import time
from zoneinfo import ZoneInfo

from . import daily, insight, logic
from .sources import MAIN

log = logging.getLogger("status-site")
HELSINKI = ZoneInfo("Europe/Helsinki")


async def part(c, path, src=MAIN):
    """One CoreScope reading; a failure is shown on the page instead of silently leaving a gap."""
    try:
        return await c.cached(path, src), None
    except Exception as e:
        log.warning("detail %s from %s: %s", path, src, e)
        return None, f"{type(e).__name__}"


async def reach(c, n):
    """One relay's links from its own server, also kept for the map and the routes."""
    data, err = await part(c, f"/nodes/{n['public_key']}/reach", n["src"])
    if data is not None:
        c.save_reach(n["key"], data, n["src"])
    return data, err


# Why each check is worth reading. A new check without a reason here fails at once.
WHY = {
    "Heard on the air": "If nobody hears it, it is off or cut off, and nothing can travel through it.",
    "Passing on messages": "This is a relay's whole job. One that announces itself but passes nothing on can look alive without helping anyone.",
    "Two-way links": "An answer has to come back the same way or another. With only one two-way neighbour, this relay is cut off when that neighbour fails.",
    "One-way links": "Messages pass such a link in one direction only, so an answer or a login has to find another way.",
    "Heard straight by internet stations": "A station that hears it directly is the best proof that it is on the air. Without one, we cannot tell a broken relay from one with nothing to pass on.",
    "Region setting": "A message can be marked for a region. A relay that does not accept that region drops the message.",
    "Path ID length": "Every packet lists the relays it passed by the first bytes of their keys. Whoever sends the packet chooses how many bytes, so this setting covers only what this radio sends itself. One byte gives only 256 different IDs, so several relays share one and nobody can tell which of them carried it.",
    "Clock": "Every announcement carries the relay's own time, and radios that know the relay ignore one that is not newer than the last they saw. If the clock falls back, "
             "or is corrected after running ahead, the relay seems gone to them until time catches up. Passing on messages does not depend on the clock.",
    "Your clock": "Your messages carry this time, so others see a wrong time on them. A relay also refuses a login that is not newer than your last one, so a clock that falls back can lock you out until it is set.",
    "Firmware": "Newer versions fix faults and add functions that other relays start to use.",
    "Running since": "A restart you did not do points to power trouble, and it can also reset the clock.",
    "Radio noise around it": "Noise drowns weak signals, so a relay in a noisy place hears fewer radios.",
    "Supply voltage": "A relay with a nearly empty battery can go silent.",
    "Firmware, uptime, power": "Without these we cannot warn about a weak battery or an old version.",
    "Your messages get out": "A station that picked up your message proves that your radio sends and that somebody hears it.",
    "Your way in": "Everything you send starts at the first relay that hears you. If there is only one and it fails, you are silent.",
    "Announced itself": "Others usually get you as a contact this way, and they need the contact to write to you privately.",
    "Your position is public": "At home, it shows strangers where you live.",
    "Position not shared": "At home, a position would show strangers where you live.",
}


def check(state, icon, title, text, normal, source, url=None, tip=None, why=None):
    return {"state": state, "icon": icon, "title": title, "text": text, "why": WHY[why or title], "normal": normal, "source": source, "url": url, "tip": tip}


def brief(c, key):
    n = c.nodes.get(key)
    return {"key": key, "name": n["name"] if n else key[:8], "status": n["status"] if n else "unknown", "role": n["role"] if n else None,
            "lat": n.get("lat") if n else None, "lon": n.get("lon") if n else None}


def own_region(adverts):
    """Region on the newest flood announcement: a name, "" for none, None if unknown.

    CoreScope's stored default_scope is not used: it keeps the last region ever seen and is never cleared.
    Zero-hop announcements (route types 2 and 3) never carry a region, so they say nothing.
    """
    flood = [a for a in adverts or [] if a.get("route_type") in (0, 1) and a.get("first_seen")]
    if not flood:
        return None
    last = max(flood, key=lambda a: logic.ts(a["first_seen"]))
    return "" if last["route_type"] == 1 else last.get("scope_name") or None


def scope_check(n, adverts=None):
    if n.get("country") != "FI":
        known = n.get("configured_scope")
        return check("info", "globe", "Region setting", f"Set to {', '.join(x for x in known.split(',') if x)}." if known else "Not known.",
                     "Each country has its own custom. Ask in the local channel which region your relay should pass on.", "CoreScope: scopes")
    known = [s for s in (n.get("configured_scope") or "").split(",") if s]
    carried = n.get("transported_scopes") or []
    normal = "Finnish relays let #fi traffic through."
    own = own_region(adverts)
    mark = {None: "", "": " Its own announcements carry no region."}.get(own, f" Its own announcements are marked {own}.")
    source = "CoreScope: scopes, recent adverts"
    if n.get("country") == "FI" and own and not own.startswith("#fi"):
        return check("warn", "globe", "Region setting", f"Its newest announcement is marked {own}, not #fi. Relays that only accept Finnish regions may "
                     "not carry it. If that is not on purpose, log in to the relay and run: region default fi, then region save.", normal, source)
    if "#fi" in carried or "#fi" in known or "*" in known:
        how = f"Seen passing on {', '.join(carried)} traffic." if carried else f"Set to {', '.join(known)}."
        extra = f" Its settings list {', '.join(known)}." if carried and known else ""
        return check("ok", "globe", "Region setting", how + extra + mark, normal, source)
    if known:
        return check("warn", "globe", "Region setting", f"Set to {', '.join(known)}, without #fi.{mark}", normal, source, tip="no_scope")
    return check("info", "globe", "Region setting", "Not known yet: nobody has seen it pass on region-marked traffic." + mark, normal, source, tip="no_scope")


def path_check(n):
    size = n.get("hash_size")
    normal = "Two bytes or more."
    if not size:
        return check("info", "fingerprint", "Path ID length", "Not known yet.", normal, "CoreScope: hash size")
    if size == 1:
        return check("warn", "fingerprint", "Path ID length", "Uses 1 byte.", normal, "CoreScope: hash size", tip="one_byte")
    return check("ok", "fingerprint", "Path ID length", f"Uses {size} bytes.", normal, "CoreScope: hash size")


def clock_line(c, key, own=False):
    skew = c.clock.get(key)
    state, text, value = logic.clock_check(skew)
    jumps = logic.clock_jumps((skew or {}).get("recentMedianSkewSec"))
    if jumps:
        text += f" The error matches {logic.plural(jumps, 'jump')} of 28 h from a known firmware bug, so the board is probably an nRF52 type."
    return check(state, "clock", "Clock", text, "Under 2 minutes off. This limit is ours, and it is strict: CoreScope warns from 5 minutes. An error this small is over before the next "
                 "far-reaching announcement, because those are hours apart. Many boards have no battery-backed clock, so a power cut can put them back to 2024."
                 if not own else "Under 2 minutes off. This limit is ours, and it is strict: CoreScope warns from 5 minutes. Your app can set the clock when it connects.",
                 "CoreScope: clock skew", tip="clock_jump" if jumps else "clock_off" if state in ("warn", "bad") else None, why="Your clock" if own else None), value


def station_checks(c, st, newest, restarts=0):
    out = []
    fw_state, fw_text = logic.firmware_check(st.get("firmware"), newest)
    out.append(check(fw_state, "cpu", "Firmware", fw_text, "Within one version of the newest is fine; you do not have to chase every release.",
                     "Reported by the relay itself", tip="firmware_behind" if fw_state == "warn" else None))
    if st.get("uptime_secs"):
        up = st["uptime_secs"]
        many = restarts >= insight.RESTARTS
        out.append(check("warn" if many else "info" if up < logic.DAY else "ok", "power", "Running since",
                         f"On for {logic.span(up)} since its last restart." + (f" It restarted {logic.plural(restarts, 'time')} in the last 7 days." if restarts else ""), "Weeks without a restart. One after an update is fine.",
                         "Reported by the relay itself; restarts counted by this site", tip="restarted" if many or up < logic.DAY else None))
    if st.get("noise_floor"):
        noise, usual = st["noise_floor"], c.noise_median
        loud = usual is not None and noise - usual >= 15
        out.append(check("warn" if loud else "ok", "audio-lines", "Radio noise around it", f"{noise:.0f} dBm.",
                         f"Lower is quieter. The middle value of all stations now is {usual:.0f} dBm." if usual is not None else "Lower is quieter.",
                         "Reported by the relay itself", tip="high_noise" if loud else None))
    if st.get("battery_mv"):
        mv = st["battery_mv"]
        state = "bad" if mv < 3000 else "warn" if mv < logic.LOW_MV else "ok"
        out.append(check(state, "battery-medium", "Supply voltage", f"{mv / 1000:.2f} V.",
                         "CoreScope calls under 3.3 V low and under 3.0 V critical. On USB power this number means little.", "Reported by the relay itself"))
    return out


def links(c, n, reach):
    out, seen, report = [], c.directed(), c.report()
    for link in (reach or {}).get("links") or []:
        k = link["pubkey"].lower()
        # The other end, or another server, may have counted more of the same packets: use the larger number, as everywhere else.
        hears = max(link.get("we_hear") or 0, seen.get(k, {}).get(n["key"], 0))
        heard = max(link.get("they_hear") or 0, seen.get(n["key"], {}).get(k, 0))
        way = logic.link_way(report, n["key"], k, hears, heard)
        out.append({**brief(c, k), "name": link["name"], "hears": hears, "heard": heard, "way": way,
                    "km": link["distance_km"] if logic.has_position(link) and logic.has_position(n) else None})
    return sorted(out, key=lambda x: (x["way"] != "both", -min(x["hears"], x["heard"]), -(x["hears"] + x["heard"])))


def history(c, key, analytics):
    hours = [{"t": int(logic.ts(b["bucket"])), "n": b["count"]} for b in (analytics or {}).get("activityTimeline") or []]
    days = c.store.rows("SELECT day,polls,good,bad,relayed,links,noise,battery,battery_low,clock,unmarked FROM node_day WHERE key=? ORDER BY day", key)
    events = c.store.rows("SELECT t,kind,text FROM event WHERE key=? ORDER BY t DESC LIMIT 100", key)
    return hours, days, events


def uptime(c, n, gaps=()):
    """How much of the time a relay worked: the last 24 hours, 7 and 30 days, and day by day. Only from the moment this site began to watch it."""
    rows = c.store.rows("SELECT t,kind,text FROM event WHERE key=? AND (kind LIKE 'status-%' OR kind='new') ORDER BY t,id", n["key"])
    now, start = int(time.time()), max([int(c.store.meta("started") or time.time())] + [r["t"] for r in rows if r["kind"] == "new"])
    spans = logic.timeline([(r["t"], r["kind"][7:], r["text"]) for r in rows if r["kind"] != "new" and r["t"] >= start], n["status"], start, now)
    spans = logic.overlay(spans, gaps)
    today = dt.datetime.now(HELSINKI).replace(hour=0, minute=0, second=0, microsecond=0)
    edges = [int((today - dt.timedelta(days=d)).replace(tzinfo=HELSINKI).timestamp()) for d in range(29, -1, -1)] + [now + 1]
    return {"since": start, "silences": [g for g in gaps if g["to"] > start], "windows": [{"days": d, "time": logic.availability(spans, now - d * logic.DAY, now)} for d in (1, 7, 30)],
            "days": [{"t": a, "time": logic.availability(spans, a, b)} for a, b in zip(edges, edges[1:])]}


async def entry_points(c, messages, adverts):
    """Which relays carried this companion into the mesh: the first hop of its own packets."""
    relay_keys = [k for k, n in c.nodes.items() if n["role"] in ("repeater", "room")]
    counts, unnamed = {}, 0
    paths = []
    for a in adverts or []:
        for o in a.get("observations") or [a]:
            paths.append((o.get("path_json"), logic.ts(a.get("first_seen"))))
    found = await asyncio.gather(*(part(c, f"/packets/{m['id']}") for m in messages[:5]))
    for data, _ in found:
        for o in (data or {}).get("observations") or []:
            paths.append((o.get("path_json"), logic.ts(o.get("timestamp"))))
    for raw, t in paths:
        hops = json.loads(raw or "[]")
        if not hops:
            continue
        k = logic.resolve_prefix(hops[0], relay_keys)
        if k:
            seen = counts.setdefault(k, {"n": 0, "last": 0})
            seen["n"] += 1
            seen["last"] = max(seen["last"], t or 0)
        else:
            unnamed += 1
    best = sorted(counts.items(), key=lambda kv: -kv[1]["n"])
    return [{**brief(c, k), "n": v["n"], "last": v["last"]} for k, v in best[:8]], unnamed


def message_rows(c, name, limit=30):
    rows = c.store.rows("SELECT id,channel,t,text,hops,stations,repeats,scope,path_bytes FROM message WHERE sender=? COLLATE NOCASE ORDER BY t DESC LIMIT ?", name, limit)
    for r in rows:
        r["stations"] = json.loads(r["stations"])
    return rows


async def relay_page(c, n, newest, peers=None):
    key, up = n["key"], n["public_key"]
    (an, e1), (links_read, e2), (paths, e3), (det, e4), (hop, _) = await asyncio.gather(
        part(c, f"/nodes/{up}/analytics?days=7", n["src"]), reach(c, n), part(c, f"/nodes/{up}/paths", n["src"]), part(c, f"/nodes/{up}", n["src"]), part(c, f"/nodes/{up}/hop_analytics", n["src"])) if not n.get("gone") else (
        (None, None),) * 5
    link_rows = links(c, n, links_read)
    both = [x for x in link_rows if x["way"] == "both"]
    heard_by = [x for x in link_rows if x["heard"]]
    hears_only = [x for x in link_rows if x["hears"] and not x["heard"]]
    one_way = [x for x in link_rows if x["way"] in ("in", "out")]
    # In CoreScope's reach data "we_hear" counts packets this node received from the neighbour, "they_hear" the reverse.
    relayed = n.get("relay_count_24h") or 0
    seen = logic.last_sign(n)
    age = time.time() - seen if seen else None
    usual = logic.cadence(n)
    listeners = (an or {}).get("heardBy") or []
    checks = [check("ok" if n["status"] == "up" else "bad" if n["status"] == "down" else "warn" if n["status"] == "unsure" else "info",
                    "radio-tower", "Heard on the air", f"Last heard {logic.ago(age)}.",
                    f"This one announces itself about every {logic.span(usual)}, and is also heard whenever it passes something on." if usual else
                    "Seen too few times to know its normal rhythm.", "CoreScope: last heard, last relayed",
                    tip="quiet_adverts" if n["status"] == "unsure" else None),
              check("ok" if relayed else "warn", "repeat", "Passing on messages",
                    f"{logic.plural(relayed, 'packet')} in 24 hours, {n.get('relay_count_1h') or 0} in the last hour." if relayed else "Nobody saw it pass on anything in 24 hours.",
                    "Any number above zero proves it repeats. A quiet spot can be zero and still be fine. Our conclusions and the 7-day graph count more: also its own announcements and packets addressed to it.", "CoreScope: relay count", tip=None if relayed else "not_relaying")]
    if links_read is not None:
        if both:
            checks.append(check("ok", "arrow-left-right", "Two-way links", f"{logic.plural(len(both), 'neighbour')} both hear it and are heard by it.",
                                "At least two, so one neighbour can fail.", "CoreScope: reach, 7 days", tip="few_links" if len(both) < 2 else None))
        elif heard_by:
            checks.append(check("warn", "arrow-left-right", "Two-way links", f"No proven two-way link. {logic.plural(len(heard_by), 'neighbour hears', 'neighbours hear')} it.",
                                "At least two, so one neighbour can fail.", "CoreScope: reach, 7 days", tip="few_links"))
        elif hears_only:
            checks.append(check("warn", "ear-off", "Two-way links", f"It hears {logic.plural(len(hears_only), 'neighbour')}, but nobody is recorded hearing it.",
                                "At least two, so one neighbour can fail.", "CoreScope: reach, 7 days", tip="hears_not_heard"))
        else:
            checks.append(check("info", "arrow-left-right", "Two-way links", "No neighbour is known for certain in the last 7 days.",
                                "At least two, so one neighbour can fail.", "CoreScope: reach, 7 days", tip="few_links"))
    if one_way:
        out, back = ([x["name"] for x in one_way if x["way"] == w] for w in ("out", "in"))
        text = " ".join(t for t in (f"They hear it, but it hardly hears them: {', '.join(out)}." if out else "", f"It hears them, but they hardly hear it: {', '.join(back)}." if back else "") if t)
        checks.append(check("warn", "triangle-alert", "One-way links", text, "None.",
                            "CoreScope: reach, 7 days", tip="hears_not_heard"))
    if an is not None and "heardBy" in an:                       # some servers' versions leave this list out: then we do not know
        checks.append(check("ok" if listeners else "info", "satellite-dish", "Heard straight by internet stations",
                            f"{', '.join(x['observer_name'] for x in listeners[:4])}." if listeners else "None. We only know about it through other relays.",
                            "Nice to have. With none, a silent spell is harder to judge.", "CoreScope: heard by, 7 days"))
    line, skew = clock_line(c, key)
    checks += [line, scope_check(n, (det or {}).get("recentAdverts")), path_check(n)]
    st = c.stations.get(key)
    if st:
        checks += station_checks(c, st, newest, insight.restarts(c.store, time.time()).get(key, 0))
    else:
        checks.append(check("info", "cpu", "Firmware, uptime, power", "Not reported, because this relay has no internet connection of its own.",
                            "Normal: most relays only have their radio. Your app can read these after you log in to the relay.", "CoreScope: stations"))
    hours, days, events = history(c, key, an)
    trend = [{"name": x["observer_name"], "key": x["observer_id"].lower(), "count": x["count"], "snr": x["medianSnr"],
              "now": x.get("recentMedianSnr"), "before": x.get("earlierMedianSnr")} for x in listeners]
    routes = [{"n": p["count"], "last": logic.ts(p.get("lastSeen")), "hops": [{"key": (h.get("pubkey") or "").lower(), "name": h.get("name") or h.get("prefix"),
               "lat": h.get("lat"), "lon": h.get("lon")} for h in p["hops"]]}
              for p in sorted((p for p in (paths or {}).get("paths") or [] if len(p["hops"]) > 1), key=lambda p: -p["count"])[:8]]
    skews = [{"t": s["ts"], "v": round(s["skew"], 1)} for s in ((an or {}).get("clockSkew") or {}).get("samples") or []]
    gaps = logic.silences(hours, time.time(), peers.crowd(key)) if peers and n["src"] == MAIN else []
    told = insight.conclusions(c, peers, n, link_rows, hours, trend, hop, days, gaps) if peers else []
    return {"checks": checks, "told": told, "links": link_rows, "hours": hours, "days": days, "uptime": uptime(c, n, gaps), "signals": daily.signals(c.store, key, lambda k: c.nodes.get(k, {}).get("name") or c.stations.get(k, {}).get("name") or k[:8]), "events": events, "listeners": trend, "routes": routes,
            "route_total": (paths or {}).get("totalPaths"), "clock": skews, "clock_now": skew,
            "noise": (st or {}).get("metrics", {}).get("sparkline"), "missing": [x for x in (e1, e2, e3, e4) if x],
            "importance": dict(zip(("code", "label", "reason"), n["importance"])) if n.get("importance") else None,
            "cut": [brief(c, k) for k in n.get("cut") or []], "grade": n.get("usefulness_grade")}


async def companion_page(c, n, name):
    """n is None for people who chat but whose radio never announced itself."""
    messages = message_rows(c, name)
    det = err = None
    if n and not n.get("gone"):
        det, err = await part(c, f"/nodes/{n['public_key']}")
    entries, unnamed = await entry_points(c, messages, (det or {}).get("recentAdverts"))
    last = messages[0] if messages else None
    seen_advert = logic.last_sign(n) if n else None
    checks = []
    if last:
        count = len(last["stations"])
        checks.append(check("ok", "send", "Your messages get out",
                            f"Latest: {logic.ago(time.time() - last['t'])} in {last['channel']}, picked up by {logic.plural(count, 'listening station')}"
                            + (f" after {logic.plural(last['hops'], 'hop')}." if last["hops"] else "."),
                            "One station is already proof that the mesh carried it. We match messages by name, because MeshCore channel messages carry no key: anyone using the same name would be counted as you.", "CoreScope: channel messages, 7 days"))
    else:
        checks.append(check("info", "send", "Your messages get out", "No chat message with this name in the public channels in the last 7 days. Automatic ones, as in #wardriving, are not counted here.",
                            "Private messages are encrypted and never shown here. Send one in #finland and check again after five minutes.",
                            "CoreScope: channel messages, 7 days", tip="companion_quiet"))
    checks.append(check("ok" if entries else "info", "door-open", "Your way in",
                        f"{entries[0]['name']} carries most of what you send" + (f"; {logic.plural(len(entries) - 1, 'other relay')} also heard you." if len(entries) > 1 else ", and it is the only one we could name.")
                        if entries else ("Your packets use 1-byte path IDs, so the first relay cannot be named." if unnamed else "No packet to trace yet."),
                        "Two or more relays.", "First hop of your own packets",
                        tip="one_byte" if unnamed and not entries else "few_links" if len(entries) == 1 else None))
    skew = None
    if n:
        checks.append(check("ok" if seen_advert and time.time() - seen_advert < 7 * logic.DAY else "info", "megaphone", "Announced itself",
                            f"Last announcement heard {logic.ago(time.time() - seen_advert if seen_advert else None)}.",
                            "Only needed so others can add you as a contact. Companions do it when you press the button.", "CoreScope: adverts"))
        line, skew = clock_line(c, n["key"], own=True)
        checks += [line, path_check(n)]
        if logic.has_position(n):
            checks.append(check("warn", "map-pin", "Your position is public", "Your announcements carry a position, and anyone can see it on public maps.",
                                "Fine for a relay. For a radio at home or in your pocket, decide on purpose.", "CoreScope: adverts", tip="position_shared"))
        else:
            checks.append(check("ok", "map-pin-off", "Position not shared", "Your announcements carry no position.", "The private choice.", "CoreScope: adverts"))
    else:
        checks.append(check("info", "megaphone", "Announced itself", "We know this name only from chat; no radio with this name has announced itself.",
                            "Fine. Announce once if you want others to be able to add you as a contact.", "CoreScope: adverts"))
    scopes = {m["scope"] for m in messages if m["scope"]}
    if messages:
        checks.append(check("ok" if scopes else "info", "globe", "Region setting", f"You send with {', '.join(sorted(scopes))}." if scopes else "Your messages carry no region.",
                            "With #fi your messages stay in Finland and pass relays that only accept regions.", "CoreScope: message scope", tip=None if scopes else "no_scope"))
    since = int(time.time()) // logic.HOUR * logic.HOUR - 7 * logic.DAY
    buckets = {since + i * logic.HOUR: 0 for i in range(7 * 24 + 1)}
    stamps = [m["t"] for m in message_rows(c, name, 1000)] + [logic.ts(a["first_seen"]) for a in (det or {}).get("recentAdverts") or []]
    for t in stamps:
        b = int(t) // logic.HOUR * logic.HOUR
        if b in buckets:
            buckets[b] += 1
    return {"checks": checks, "messages": messages, "entries": entries, "unnamed": unnamed, "clock_now": skew,
            "hours": [{"t": t, "n": v} for t, v in buckets.items()], "missing": [err] if err else [],
            "events": c.store.rows("SELECT t,kind,text FROM event WHERE key=? ORDER BY t DESC LIMIT 50", n["key"]) if n else []}


def when(t):
    d = dt.datetime.fromtimestamp(t, HELSINKI)
    return f"{d.day} {d:%b %Y, %H:%M}"


def iso(t):
    return dt.datetime.fromtimestamp(t, dt.timezone.utc).isoformat().replace("+00:00", "Z")
