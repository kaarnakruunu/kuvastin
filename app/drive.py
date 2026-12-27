"""Wardriving: what the mesh heard of one radio's test messages. The GPS track never comes here; the page lines the two up in the reader's browser."""
import asyncio
import json
import math
import re
import time
from statistics import median
from urllib.parse import urlencode

from . import logic

KEEP = 7 * logic.DAY           # CoreScope keeps packets that long
PAGE, PAGES = 500, 8
FRESH = 60                     # s between two questions to CoreScope about the same channel
LONGEST = KEEP + 28 * 3600     # s: all that CoreScope keeps, and room on both sides for a file in another time zone
PAUSE = 30 * 60                # s without a message that end a drive
CLOCK_OK = 120                 # s: a radio's own time is used only when it agrees this well with the listening station
AROUND = 300                   # s before and after a message whose relays together give a rough place
HOLE = 600                     # s without a place that interrupt a drawn route
FASTEST = 200                  # km/h: a faster jump is a wrong position, not a drive
STILL = 0.3                    # km: a rough place that moved less than this is the same place
PLACE = re.compile(r"^MM:[\w-]+:(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)$")       # MeshMapper adds the position when the driver has switched that on


def told(text, sender):
    """The position in a test message, or None."""
    m = PLACE.match((text or "").removeprefix(f"{sender}: ").strip())
    at = m and (float(m[1]), float(m[2]))
    return at if at and abs(at[0]) <= 90 and abs(at[1]) <= 180 and at != (0, 0) else None


def apart(a, b):
    """km between two (lat, lon), good enough for one drive."""
    return 111.2 * math.hypot(a[0] - b[0], (a[1] - b[1]) * math.cos(math.radians(a[0])))


def rough(rows, nodes):
    """For each message (one radio, by time) the middle of the relays that heard the radio within 5 minutes of it, or None."""
    seen = [[(n["lat"], n["lon"]) for k in {*r["first"], *r["direct"]} if logic.has_position(n := nodes.get(k) or {})] for r in rows]
    out, a, b = [], 0, 0
    for r in rows:
        while rows[a]["t"] < r["t"] - AROUND:
            a += 1
        while b < len(rows) and rows[b]["t"] <= r["t"] + AROUND:
            b += 1
        near = [x for xs in seen[a:b] for x in xs]
        out.append((median(x[0] for x in near), median(x[1] for x in near)) if near else None)
    return out


def way(rows, nodes):
    """The route of one drive: from the positions the radio sent, or, when it sent none, roughly from who heard it.
    Points are [time, lat, lon, relays that heard it]; a new part begins where the route is interrupted."""
    sure = [(r, r["at"]) for r in rows if r.get("at")]
    exact = len(sure) >= 2
    pts = sure if exact else [(r, at) for r, at in zip(rows, rough(rows, nodes)) if at]
    parts, last = [], None
    for r, at in pts:
        if last:
            gap, km = r["t"] - last[0]["t"], apart(last[1], at)
            if exact and km > 1 and km > FASTEST * max(gap, 1) / 3600:
                continue
            if not exact and km < STILL:
                last = (r, last[1])
                continue
        if not last or gap > HOLE:
            parts.append([])
        parts[-1].append([r["t"], round(at[0], 5), round(at[1], 5), len({*r["first"], *r["direct"]})])
        last = (r, at)
    return {"exact": exact, "told": len(sure), "parts": parts}


def ping(p, keys):
    """One test message: when it was sent, which relays (or stations) heard the radio itself, and which stations it reached. None if it is not a readable message."""
    try:
        body = json.loads(p.get("decoded_json") or "{}")
    except ValueError:
        return None
    heard, sent, sender = logic.ts(p.get("first_seen")), body.get("sender_timestamp"), body.get("sender")
    if not heard or not sender:
        return None
    first, direct, stations, unnamed = set(), {}, set(), 0
    for o in p.get("observations") or [p]:
        hops, named = json.loads(o.get("path_json") or "[]"), o.get("resolved_path") or []
        if o.get("observer_name"):
            stations.add(o["observer_name"])
        if not hops:                                      # no relay in between: the station itself heard the radio
            key = (o.get("observer_id") or "").lower()
            if key:
                direct[key] = max(x for x in (direct.get(key), o.get("snr"), -99) if x is not None)
            continue
        key = (named[0] or "").lower() if named else logic.resolve_prefix(hops[0], keys)
        if key:
            first.add(key)
        else:
            unnamed += 1
    trusted = isinstance(sent, (int, float)) and abs(heard - sent) <= CLOCK_OK
    return {"sender": sender, "t": int(sent if trusted else heard), "late": round(heard - sent) if trusted else None, "first": sorted(first), "direct": direct, "stations": sorted(stations), "unnamed": unnamed, "at": told(body.get("text"), sender)}


class Drives:
    """Reads a channel when somebody asks, and after that only what is new."""

    def __init__(self, collector):
        self.c, self.rows, self.read, self.locks = collector, {}, {}, {}

    async def channel(self, name):
        async with self.locks.setdefault(name, asyncio.Lock()):
            if not self.c.nodes:                       # just started: short relay IDs would stay unknown for 7 days
                raise RuntimeError("no relays read yet")
            now, before = time.time(), self.read.get(name)
            rows = self.rows.setdefault(name, {})
            if before and now - before < FRESH:
                return rows
            since = max(before - 900 if before else 0, now - KEEP)        # a quarter of an hour again: late copies of the same message still come in
            keys = [k for k, n in self.c.nodes.items() if n["role"] in ("repeater", "room")]
            fresh = {}
            for i in range(PAGES):
                q = {"type": 5, "channel": name, "limit": PAGE, "offset": i * PAGE, "since": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(since)), "expand": "observations"}
                got = (await self.c.get(f"/packets?{urlencode(q)}")).get("packets") or []
                fresh |= {p["hash"]: r for p in got if (r := ping(p, keys))}
                if len(got) < PAGE:
                    break
            rows |= fresh
            for k in [k for k, r in rows.items() if r["t"] < now - KEEP]:
                del rows[k]
            self.read[name] = now
            return rows

    async def latest(self, hours, channel="#wardriving"):
        """Everybody's drives in the last hours: which relays took the messages up, and how each drive went."""
        after = time.time() - hours * 3600
        rows = sorted((r for r in (await self.channel(channel)).values() if r["t"] >= after), key=lambda r: r["t"])
        relays, last, drives = {}, {}, []
        for r in rows:
            d = last.get(r["sender"])
            if not d or r["t"] - d["to"] > PAUSE:
                d = last[r["sender"]] = {"name": r["sender"], "from": r["t"], "to": r["t"], "n": 0, "wide": 0, "first": {}, "rows": []}
                drives.append(d)
            d["rows"].append(r)
            d["to"], d["n"], d["wide"] = r["t"], d["n"] + 1, d["wide"] + (len({*r["first"], *r["direct"]}) >= 2)
            for k in {*r["first"], *r["direct"]}:
                d["first"][k] = d["first"].get(k, 0) + 1
                x = relays.setdefault(k, {"n": 0, "people": set(), "last": 0})
                x["n"], x["last"] = x["n"] + 1, max(x["last"], r["t"])
                x["people"].add(r["sender"])
        for d in drives:
            d["way"] = way(d.pop("rows"), self.c.nodes)
        return {"pings": len(rows), "people": len(last), "rough": self.checked(channel), "relays": {k: {**x, "people": len(x["people"])} for k, x in relays.items()}, "drives": drives[::-1]}

    def checked(self, channel):
        """How far the rough places are off, measured on the messages of the last days that do tell their position."""
        by = {}
        for r in sorted(self.rows[channel].values(), key=lambda r: r["t"]):
            by.setdefault(r["sender"], []).append(r)
        off = sorted(apart(r["at"], at) for rows in by.values() if any(r["at"] for r in rows) for r, at in zip(rows, rough(rows, self.c.nodes)) if r["at"] and at)
        return {"n": len(off), "radios": sum(any(r["at"] for r in rows) for rows in by.values()), "half": round(off[len(off) // 2], 1), "most": round(off[len(off) * 9 // 10], 1)} if len(off) >= 20 else None

    async def of(self, name, channel, start, end):
        want = name.strip().casefold()
        return sorted(({k: v for k, v in r.items() if k != "sender"} for r in (await self.channel(channel)).values() if start <= r["t"] <= end and r["sender"].strip().casefold() == want), key=lambda r: r["t"])
