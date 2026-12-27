"""Conclusions a reader can use: what we saw, compared with what, how sure, and what to do. Every one carries a reference and a percentage, because a
bare number does not say whether it is little or much. Where there is too little to compare with, there is no conclusion."""
import asyncio
import datetime as dt
import logging
import statistics
import time
from zoneinfo import ZoneInfo

from . import logic
from .ground import apart
from .sources import MAIN

log = logging.getLogger("status-site")
HELSINKI = ZoneInfo("Europe/Helsinki")
PEERS, PEERS_EVERY = 10, 6 * 3600        # busy Finnish relays read for comparison, and how often
ENOUGH = 20                              # packets a day below which "more than usual" is chance
SNR_LIMIT, COMFORT = -10, 10             # dB: where SF8 reception ends, and the spare we call comfortable
HOPS_MIN, ADVERT_DEFAULT = 500, 47       # packets with a known hop; hours between announcements in current firmware
WORKING = ("repeater", "room")


def windows(hours, now):
    """Packets in the last seven stretches of 24 hours, newest first."""
    out = [0] * 7
    for x in hours or []:
        k = int((now - x["t"]) // logic.DAY)
        if 0 <= k < 7:
            out[k] += x["n"]
    return out


def change(hours, now):
    """-> (last 24 h, usual, change in %) or None when the relay is too quiet to compare."""
    w = windows(hours, now)
    usual = statistics.median(w[1:])
    return (w[0], round(usual), round(100 * (w[0] / usual - 1))) if usual >= ENOUGH else None


def rank(value, others):
    """Share of the others, in %, that have less; those with the same count half."""
    return round(100 * (sum(o < value for o in others) + 0.5 * sum(o == value for o in others)) / len(others)) if others else None


def item(state, title, text, sure, why, do=None, now=None, ref=None, ref_label=None, percent=None, says=None, unit="", scale=None):
    """now and ref are drawn as a bar with a mark at the reference; percent and says are the reading in words."""
    return {"state": state, "title": title, "text": text, "sure": sure, "why": why, "do": do,
            "measure": {"now": now, "ref": ref, "label": ref_label, "percent": percent, "says": says, "unit": unit, "scale": scale} if percent is not None else None}


def n_(v):
    return f"{v:,}"


def load(hours, now, peers):
    c = change(hours, now)
    if not c:
        return None
    today, usual, pct = c
    mesh = [p["change"] for p in peers if p.get("change") is not None]
    middle = round(statistics.median(mesh)) if len(mesh) >= 5 else None
    also = sum((x >= 40) if pct > 0 else (x <= -40) for x in mesh)
    others = "" if middle is None else f" The middle one of {len(mesh)} other busy Finnish relays: {'no change' if not middle else f'{middle:+d} %'}."
    text = f"{n_(today)} packets in the last 24 hours. Usual for it is {n_(usual)}, the middle of the six days before.{others}"
    kw = {"now": today, "ref": usual, "ref_label": "its usual", "percent": pct, "unit": "packets"}
    if abs(pct) < 40:
        return item("ok", "A normal day for it", text, "Sure", "It is compared with its own last six days.", **kw, says="normal: days often differ by up to 40 %")
    up = pct > 0
    word = "Busier" if up else "Quieter"
    if middle is None:
        return item("info", f"{word} than usual", text, "Fairly sure", "It is compared with its own last six days. We have no other relays to compare with, so the cause is open.", **kw, says="more than usual" if up else "less than usual")
    if (middle >= 20) if up else (middle <= -20):
        return item("ok", f"{word} than usual, and so is the whole mesh", text, "Fairly sure", "When many relays change together, the cause is the traffic or the listening stations, not one relay.", "Nothing. This is not about your relay.", **kw, says="much, but the others moved the same way")
    if up:
        return item("info", "Busier than usual, unlike most others", text, "Fairly sure", f"Of the {len(mesh)} relays we compare with, {also} rose as much, so it is not the whole mesh. Common causes: a new neighbour, a relay nearby that went down, or one busy sender.", "Look at “What has happened” below for new neighbours.", **kw, says="clearly more")
    return item("warn", "Quieter than usual, unlike most others", text, "Fairly sure", f"Of the {len(mesh)} relays we compare with, {also} fell as much, so look here first: antenna, power, or a neighbour that went down.", "Check the neighbours below. If they work, look at the antenna and its cable on your next visit.", **kw, says="clearly less")


def place(relayed, fleet):
    others = [x["relayed"] for x in fleet]
    if len(others) < 20:
        return None
    p, middle = rank(relayed, others), round(statistics.median(others))
    text = f"It passed on {n_(relayed)} packets in 24 hours. The middle one of {len(others)} working Finnish relays passed on {n_(middle)}."
    title = "One of the busiest relays in Finland" if p >= 90 else "Busier than most Finnish relays" if p >= 60 else "About as busy as most" if p >= 40 else "Quieter than most Finnish relays"
    return item("ok" if p >= 40 else "info", title, text, "Fairly sure", "The numbers count what listening stations overheard. A relay far from any station looks quieter than it is.",
                None if p >= 40 else "Nothing, if it stands at the edge of the mesh: few packets come by there. Being quiet is not a fault.",
                now=relayed, ref=middle, ref_label="the middle relay", percent=p, says="far above most" if p >= 90 else "above most" if p >= 60 else "about the middle" if p >= 40 else "below most", unit="packets", scale="rank")


def signal(listeners):
    good = [x for x in listeners if x["count"] >= 20 and (x["now"] if x["now"] is not None else x["snr"]) is not None]
    if not good:
        return None
    val = lambda x: x["now"] if x["now"] is not None else x["snr"]
    best = max(good, key=val)
    spare, before = val(best) - SNR_LIMIT, best["before"]
    pct = round(100 * spare / COMFORT)
    text = f"{best['name']} hears it best, at {val(best):+.1f} dB. Reception ends near {SNR_LIMIT} dB, so {max(0, spare):.1f} dB is to spare. {COMFORT} dB would be comfortable."
    kw = {"now": round(max(0, spare), 1), "ref": COMFORT, "ref_label": "comfortable", "percent": pct, "unit": "dB to spare"}
    if best["now"] is not None and before is not None and best["now"] - before <= -3:
        return item("warn", "Its signal has become weaker", f"{text} Earlier this week it was {before - best['now']:.1f} dB stronger.", "Fairly sure", "The same station heard it both times. Snow, water in the cable or a moved antenna do this; so does a new obstacle.", "Watch it for two days. If it stays, look at the antenna, the cable and the connectors.", **kw, says="weaker than before")
    if spare < 4:
        return item("warn", "Its signal arrives with little to spare", text, "A hint", "Only stations with internet are measured. If they are far away, a good relay looks weak, and its neighbours may hear it well.", "If neighbours have trouble hearing it too, try a higher place, a free line of sight or a better antenna.", **kw, says="little: rain, leaves or noise can cut it")
    return item("ok", "Its signal has plenty to spare" if spare >= COMFORT else "Its signal is good enough", text, "Fairly sure", f"Based on {n_(best['count'])} packets in 7 days.", None, **kw, says="good" if spare >= COMFORT else "enough on most days")


def lean(both):
    """Share of the packets exchanged over two-way links that go through the busiest neighbour."""
    total = sum(both.values())
    return 100 * max(both.values()) / total if len(both) >= 2 and total >= 100 else None


def reliance(link_rows, fleet):
    both = {x["name"]: x["hears"] + x["heard"] for x in link_rows if x["way"] == "both"}
    p, others = lean(both), [x["lean"] for x in fleet if x.get("lean") is not None]
    if p is None or len(others) < 20:
        return None
    middle, top, p = round(statistics.median(others)), max(both, key=both.get), round(p)
    text = f"{p} % of what it exchanges with its {len(both)} two-way neighbours goes to and from {top}. For the middle Finnish relay the busiest neighbour has {middle} %."
    kw = {"now": p, "ref": middle, "ref_label": "the middle relay", "percent": p, "unit": "%", "scale": "share"}
    if p >= 75:
        return item("warn", f"It leans heavily on {top}", text, "Fairly sure", "If that neighbour fails, most of its traffic has to find another way.", "A second strong neighbour would help. The Plan page finds places for one.", **kw, says="a lot on one neighbour")
    return item("ok", "Its traffic is spread over several neighbours" if p <= middle + 10 else f"{top} matters most to it", text, "Fairly sure", "If one neighbour fails, others are there.", None, **kw, says="less than most" if p < middle - 10 else "more than most" if p > middle + 10 else "typical")


def hop_limit(hist, peers):
    """A sharp end in the number of hops, where other relays still pass on a good part, means a limit in the settings."""
    total = sum(hist.values())
    if total < HOPS_MIN:
        return None
    top = max(k for k, v in hist.items() if v)
    beyond = [100 * sum(v for k, v in p["hops"].items() if k > top) / sum(p["hops"].values()) for p in peers if sum(p.get("hops", {}).values()) >= HOPS_MIN]
    if len(beyond) < 5 or hist[top] < 0.05 * total:                 # a tail that fades out is just the edge of the mesh
        return None
    usual = round(statistics.median(beyond))
    if usual < 2:
        return None
    limit = top + 1
    return item("info", f"It stops messages after {limit} hops", f"In 7 days it passed on {n_(hist[top])} packets as their hop number {limit} and none later, out of {n_(total)}. Other busy relays pass on {usual} % of theirs later than that.", "Fairly sure",
                f"A count that ends suddenly points to a setting. The firmware's own limit is 64 (announcements: 8, not counted here).", f"If you set this on purpose, all is well: it keeps far traffic off the air. If not, log in and run: get flood.max, get flood.max.unscoped",
                now=0, ref=usual, ref_label="other busy relays", percent=0, says="a sudden end, not the usual fading out", unit="%", scale="share")


def adverts(count, fleet):
    others = [x["adverts"] for x in fleet if x.get("adverts")]
    if not count or count < 3 or len(others) < 20:
        return None
    every, middle, p = 168 / count, statistics.median(others), rank(count, others)
    if every >= 24:
        return None
    return item("info", "It announces itself often", f"{count} announcements to the whole mesh in 7 days, about every {every:.0f} hours. The middle Finnish relay: {middle:.0f}. Current firmware does it every {ADVERT_DEFAULT} hours.", "Fairly sure",
                "Ones sent by hand are in the count. Every announcement is repeated by many relays and takes air time from messages.", f"If the interval was set years ago, log in and run: set flood.advert.interval {ADVERT_DEFAULT}",
                now=count, ref=round(middle), ref_label="the middle relay", percent=p, says="more often than most" if p >= 60 else "as most do, but more than the firmware does by itself", unit="in 7 days", scale="rank")


def quiet_time(hours, now):
    """The two hours of the day with the least traffic, in Finnish time."""
    by, days = [0] * 24, [set() for _ in range(24)]
    for x in hours or []:
        t = dt.datetime.fromtimestamp(x["t"], HELSINKI)
        if now - x["t"] < 7 * logic.DAY:
            by[t.hour] += x["n"]
            days[t.hour].add(t.date())
    total = sum(by)
    if total < 500:
        return None
    pair = [by[h] + by[(h + 1) % 24] for h in range(24)]
    h = min(range(24), key=pair.__getitem__)
    usual = total / 12
    pct = round(100 * pair[h] / usual)
    if pct > 60:
        return None
    clock = lambda x: f"{x % 24:02d}:00"
    return item("info", f"Best time to work on it: {clock(h)} to {clock(h + 2)}", f"In the last 7 days these two hours carried {n_(pair[h])} packets together. An average two hours carried {n_(round(usual))}.", "A hint", "One week of data; a single busy night changes it.",
                "Do updates and restarts then, and the fewest messages are lost.", now=pair[h], ref=round(usual), ref_label="an average two hours", percent=pct, says="clearly quieter", unit="packets")


def identity(key, size, relays):
    if not size or size > 4:
        return None
    same = [r for r in relays if r["key"] != key and r["key"][:2 * size] == key[:2 * size]]
    seen = {}
    for r in relays:
        seen[r["key"][:2 * size]] = seen.get(r["key"][:2 * size], 0) + 1
    shared = round(100 * sum(v for v in seen.values() if v > 1) / max(1, len(relays)))
    text = f"Relays sign the path of a message with the first {logic.plural(size, 'byte')} of their key, here {key[:2 * size].upper()}."
    if same:
        return item("warn", f"It shares its ID with {logic.plural(len(same), 'relay')}", f"{text} {', '.join(r['name'] for r in same[:3])} {'has' if len(same) == 1 else 'have'} the same. Of {len(relays)} active Finnish relays, {shared} % share theirs at this length.", "Sure", "Both keys are known.",
                    f"{'Change to 2 bytes: log in and run: set path.hash.mode 1' if size == 1 else 'Harmless if they are far apart. If close, a new key for one of them helps'}.", now=len(same), ref=0, ref_label="best", percent=shared, says="paths through it can be read wrongly", unit="others", scale="none")
    return item("ok", "Its ID is its own", f"{text} None of the other {len(relays) - 1} active Finnish relays has the same; {shared} % of them share one at this length.", "Sure", "Relays nobody has heard yet, or foreign ones, could still share it.", None, now=0, ref=0, ref_label="", percent=shared, says="good: paths through it are read correctly", unit="", scale="none")


def position(n, link_rows, fleet):
    """Does the place it announces fit with who it talks to? Radio neighbours are near; if none is, the place is probably wrong."""
    far = sorted(x["km"] for x in link_rows if x["way"] == "both" and x["km"] is not None)
    others = [x["km"] for x in fleet if x.get("km") is not None]
    if len(far) < 3 or len(others) < 20:
        return None
    middle, median = statistics.median(others), statistics.median(far)
    p = rank(median, others)
    text = f"Half of its {len(far)} two-way neighbours are within {median:.0f} km of the place it announces, the nearest at {far[0]:.1f} km. For the middle Finnish relay half are within {middle:.0f} km."
    kw = {"now": round(median, 1), "ref": round(middle, 1), "ref_label": "the middle relay", "percent": p, "unit": "km", "scale": "rank"}
    if far[0] > 40 and p >= 95:
        return item("warn", "The place it announces looks wrong", text, "Fairly sure", "Radio neighbours are usually near. When all of them are far, the announced place is the likelier mistake.", "Compare the pin on the map with where it stands. To correct it, log in and run: set lat, set lon.", **kw, says="far beyond most")
    return item("ok", "The place it announces fits its neighbours", text, "Fairly sure", "A wrong position of a few hundred metres would not show here.", None, **kw, says="unusually far-reaching" if p >= 80 else "typical" if p >= 20 else "a close neighbourhood")


def fleet(c):
    """What every working Finnish relay looks like, for comparison."""
    out, heard = [], c.directed()
    for k, n in c.nodes.items():
        if n["role"] not in WORKING or n.get("country") != "FI" or n["status"] != "up":
            continue
        mine, back = heard.get(k, {}), {a: x[k] for a, x in heard.items() if k in x}
        both = {a: mine[a] + back[a] for a in mine if a in back and min(mine[a], back[a]) >= 10}
        kms = [apart((n["lat"], n["lon"]), (c.nodes[a]["lat"], c.nodes[a]["lon"])) for a in both if a in c.nodes and logic.has_position(c.nodes[a]) and logic.has_position(n)]
        out.append({"key": k, "relayed": n.get("relay_count_24h") or 0, "adverts": n.get("flood_advert_count_7d"), "lean": lean(both), "km": statistics.median(kms) if len(kms) >= 3 else None})
    return out


def histogram(hop):
    out = {}
    for p in (hop or {}).get("packets") or []:
        if "advert" not in (p.get("tags") or []) and isinstance(p.get("hops"), int):
            out[p["hops"]] = out.get(p["hops"], 0) + 1
    return out


class Peers:
    """Busy Finnish relays, read a few times a day, so that "more than usual" can be told from "everybody has more"."""

    def __init__(self, collector):
        self.c, self.rows, self.t = collector, [], 0

    async def follow(self):
        while True:
            try:
                await self.read()
            except Exception as e:
                log.warning("comparison relays not read: %s", type(e).__name__)
            await asyncio.sleep(PEERS_EVERY if self.rows else 60)

    async def read(self):
        busy = sorted((n for n in self.c.nodes.values() if n["role"] in WORKING and n.get("country") == "FI" and n["src"] == MAIN and n["status"] == "up"), key=lambda n: -(n.get("relay_count_24h") or 0))[:PEERS]
        rows = []
        for n in busy:
            an, hop = await self.c.get(f"/nodes/{n['public_key']}/analytics?days=7"), await self.c.get(f"/nodes/{n['public_key']}/hop_analytics")
            hours = [{"t": int(logic.ts(b["bucket"])), "n": b["count"]} for b in an.get("activityTimeline") or []]
            rows.append({"key": n["key"], "hours": hours, "hops": histogram(hop)})
            await asyncio.sleep(1)
        if rows:
            self.rows, self.t = rows, time.time()

    def without(self, key, now):
        """The others, all judged at the moment they were read."""
        out = []
        for r in self.rows:
            if r["key"] != key:
                c = change(r["hours"], self.t)
                out.append({**r, "change": c[2] if c else None})
        return out


ORDER = {"bad": 0, "warn": 1, "info": 2, "ok": 3}


def conclusions(c, peers, n, link_rows, hours, listeners, hop):
    if n.get("country") != "FI" or n["status"] == "down" or n.get("gone"):
        return []                                                       # the comparison relays are Finnish; a dead relay needs its verdict, not these
    now, crowd = time.time(), fleet(c)
    others = [x for x in crowd if x["key"] != n["key"]]
    peer = peers.without(n["key"], now)
    active = [x for x in c.nodes.values() if x["role"] in WORKING and x.get("country") == "FI" and not x.get("gone") and x["headline"] != "Long silent"]
    found = [load(hours, now, peer), signal(listeners), hop_limit(histogram(hop), peer), adverts(n.get("flood_advert_count_7d"), others), reliance(link_rows, others),
             place(n.get("relay_count_24h") or 0, others), position(n, link_rows, others), quiet_time(hours, now), identity(n["key"], n.get("hash_size"), active)]
    return sorted((x for x in found if x), key=lambda x: ORDER[x["state"]])
