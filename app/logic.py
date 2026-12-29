"""Pure rules: no network, no database. Every verdict and its wording is decided here so it can be tested."""
import datetime as dt
import functools
import heapq
import json
import math
import pathlib
import re
from collections import defaultdict, deque

HOUR = 3600
DAY = 86400

COUNTRIES = {"FI": "Finland", "EE": "Estonia", "LV": "Latvia", "LT": "Lithuania", "SE": "Sweden", "NO": "Norway", "DK": "Denmark", "IS": "Iceland"}
BORDERS = [(code, ring, min(p[0] for p in ring), min(p[1] for p in ring), max(p[0] for p in ring), max(p[1] for p in ring))
           for code, rings in json.loads((pathlib.Path(__file__).parent.parent / "content" / "borders.json").read_text()).items() for ring in rings]
# Airport codes CoreScope groups its listening stations by. Only used for relays that tell no position.
AIRPORTS = {code: country for country, codes in {
    "FI": "HEL TMP TKU KOK SJY OUL MIK RVN JYV KUO JOE VAA POR LPP KAJ KEM MHQ IVL KTT SVL KAO", "EE": "TLL TAY URE EPU KDL", "LV": "RIX LPX VTS",
    "LT": "VNO KUN PLQ SQQ", "SE": "ARN BMA GOT MMX LPI NRK ORB VST VXO KLR RNB LLA UME OSD SDL VBY KSD JKG HAD AGH GVX", "NO": "OSL TRF BGO SVG TRD TOS BOO KRS AES",
    "DK": "CPH RKE BLL AAL AAR ODE EBJ RNN SGD KRP", "IS": "KEF RKV AEY EGS"}.items() for code in codes.split()}


def ts(value):
    """ISO text -> unix seconds, or None."""
    if not value:
        return None
    try:
        return dt.datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def latest(*values):
    found = [v for v in (ts(x) if isinstance(x, str) else x for x in values) if v]
    return max(found) if found else None


def in_polygon(lon, lat, poly):
    inside = False
    j = len(poly) - 1
    for i in range(len(poly)):
        (xi, yi), (xj, yj) = poly[i], poly[j]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def has_position(node):
    return bool(node.get("lat")) and bool(node.get("lon"))


@functools.lru_cache(maxsize=20000)
def country_at(lon, lat, reach=40):
    """Country of a point; at sea, that of the nearest coast within `reach` km. "other" outside the Nordics and Baltics."""
    kx, best = 111.3 * math.cos(math.radians(lat)), (reach, "other")
    for code, ring, x0, y0, x1, y1 in BORDERS:
        if not (x0 - 1 <= lon <= x1 + 1 and y0 - 0.4 <= lat <= y1 + 0.4):
            continue
        if in_polygon(lon, lat, ring):
            return code if code in COUNTRIES else "other"
        for (ax, ay), (bx, by) in zip(ring, ring[1:]):
            ax, ay, bx, by = (ax - lon) * kx, (ay - lat) * 111, (bx - lon) * kx, (by - lat) * 111
            dx, dy = bx - ax, by - ay
            t = max(0, min(1, -(ax * dx + ay * dy) / ((dx * dx + dy * dy) or 1)))
            away = math.hypot(ax + t * dx, ay + t * dy)
            if away < best[0]:
                best = (away, code)
    return best[1] if best[1] in COUNTRIES else "other"


def country(node):
    if has_position(node):
        return country_at(round(node["lon"], 3), round(node["lat"], 3))
    found = {AIRPORTS[r] for r in (node.get("region_placement") or {}).get("regions") or [] if r in AIRPORTS}
    return "FI" if "FI" in found else min(found) if found else "other"


# ---------- several servers ----------

def certain_only(v):
    """Another country's server, with only the relayed packets it is certain about. It matches short path IDs against the relays it knows,
    so a relay near it with the same short ID can pass for this one: on 2026-12-28 that hid part of a ten-hour silence of a relay in Helsinki."""
    sure, counted = v.get("last_certain_relay"), v.get("last_relayed")
    v = {**v, "last_relayed": sure}
    # Its count mixes in the others with the same short ID (2026-12-29: 765 for a relay whose own server counted 7), so all it proves is "at least one".
    v["relay_count_24h"] = int(bool(sure and v.get("relay_count_24h")) and (ts(sure) or 0) >= (ts(counted) or 0) - DAY)
    v["relay_count_1h"] = v["unscoped_relay_count_24h"] = 0
    return v


def merge(views, homes):
    """One relay as seen by several CoreScope servers -> one record. views: {server: record}, homes: {server: its countries}.
    Names, places and settings come from one server, so they do not flip back and forth. Signs of life count from all of them."""
    where = country(next((v for v in views.values() if has_position(v)), next(iter(views.values()))))
    base = max(views, key=lambda s: (where in homes[s], views[s].get("advert_count") or 0, s))
    views = {s: v if s == base else certain_only(v) for s, v in views.items()}
    n = dict(views[base], src=base, servers={s: last_sign(v) for s, v in views.items()})
    for v in views.values():
        for f in ("last_heard", "last_seen", "last_relayed"):
            if (ts(v.get(f)) or 0) > (ts(n.get(f)) or 0):
                n[f] = v[f]
        n["relay_count_24h"] = max(n.get("relay_count_24h") or 0, v.get("relay_count_24h") or 0)
        for f in ("configured_scope", "hash_size", "region_placement"):
            n[f] = n.get(f) or v.get(f)
        if not has_position(n) and has_position(v):
            n["lat"], n["lon"] = v["lat"], v["lon"]
    n["transported_scopes"] = sorted({x for v in views.values() for x in v.get("transported_scopes") or []})
    n["country"] = country(n)
    return n


def ago(seconds):
    if seconds is None:
        return "never"
    s = max(0, int(seconds))
    if s < 90:
        return "just now"
    if s < 90 * 60:
        return f"{round(s / 60)} min ago"
    return span(s) + " ago"


def span(seconds):
    s = max(0, int(seconds))
    if s < 90:
        return f"{s} s"
    if s < 90 * 60:
        return f"{round(s / 60)} min"
    if s < 36 * HOUR:
        return f"{round(s / HOUR)} h"
    return f"{round(s / DAY)} days"


def plural(n, one, many=None):
    return f"{n:,} {one if n == 1 else (many or one + 's')}"


def cadence(node):
    """Average time between this node's own announcements, 1-48 h. None when it has been seen too little to say."""
    first, last, count = ts(node.get("first_seen")), ts(node.get("last_seen")), node.get("advert_count") or 0
    if not first or not last or count < 5 or last - first < 3 * DAY:
        return None
    return min(max((last - first) / count, HOUR), 48 * HOUR)


def last_sign(node):
    """Heard at all: its own announcement OR a packet it passed on. Announcements alone give mostly false alarms
    (measured on another CoreScope network: https://github.com/Kpa-clawbot/CoreScope/issues/1845)."""
    return latest(node.get("last_heard"), node.get("last_seen"), node.get("last_relayed"))


def feed_problem(mqtt, now, last_ok, newest_packet, who="CoreScope", late=20 * 60):
    """Text when the data source itself is down, so nobody's relay gets blamed for it."""
    if last_ok is None or now - last_ok > late:
        return f"We cannot reach {who} right now, so nothing there can be judged."
    sources = (mqtt or {}).get("sources") or []
    if sources and not any(s.get("connected") for s in sources):
        return f"{who} has lost its connection to the listening stations."
    if newest_packet and now - newest_packet > late:
        return f"{who} has received nothing from any station for {span(now - newest_packet)}."
    return None


LOW_MV = 3300             # CoreScope calls less than this low, and MeshCore will not start several boards below it


def patience(usual):
    """How long a silence is still normal: twice its own usual time between announcements, so one may go missing. At least 3 h, at most 36 h.
    Measured 23 to 29 December 2026: with a flat 3 h, 92 % of the Finnish "Not sure" ended in "Working"; this avoids 72 % of those, and no failure is reported later."""
    return min(max(3 * HOUR, 2 * (usual or 0)), 36 * HOUR)


LONG = 14 * 86400          # after this a relay no longer counts as part of today's mesh


def repeater_status(node, now, feed=None, neighbours_alive=None):
    """-> (code, headline, reason). neighbours_alive: True / False / None (none known)."""
    seen = last_sign(node)
    if feed:
        return "unknown", "Can't tell", feed
    if not seen:
        return "unknown", "Can't tell", "No listening station has ever heard it."
    age = now - seen
    usual = cadence(node)
    fine = patience(usual)
    worry = min(max(24 * HOUR, 3 * (usual or 0)), 96 * HOUR)
    relayed = node.get("relay_count_24h") or 0
    if age <= fine and relayed:
        return "up", "Working", f"Heard {ago(age)}. It passed on {plural(relayed, 'packet')} in the last 24 hours."
    if age <= 3 * HOUR:
        return "up", "On the air", f"Heard {ago(age)}, but nobody has seen it pass on a packet in the last 24 hours."
    if age <= fine:
        return "up", "On the air", f"Heard {ago(age)}. It announces itself about every {span(usual)}, so this silence is normal. Nobody has seen it pass on a packet in the last 24 hours."
    usual_text = f" It normally announces itself about every {span(usual)}." if usual else ""
    if age <= worry:
        if usual and age <= 2 * usual:                 # only for the rarest announcers, whose rhythm is longer than we wait
            return "unsure", "Not sure", f"Last heard {ago(age)}. It announces itself only about every {span(usual)}, so this can still be normal."
        return "unsure", "Not sure", f"Last heard {ago(age)}. That is longer than usual, but too early to call it down.{usual_text}"
    if age > LONG:
        if usual is None:
            return "unknown", "Long silent", f"Nothing heard for {span(age)}, and it was only ever heard a few times. It may be off, moved, or out of reach."
        return "down", "Long silent", f"Nothing heard for {span(age)}, though it used to be heard about every {span(usual)}. It is off, broken or out of reach, or the station that used to hear it is gone."
    if usual is None:
        return "unknown", "Can't tell", f"Last heard {ago(age)}, and it was only ever heard a few times. It may just be out of reach of the listening stations."
    if neighbours_alive is False:
        return "unknown", "Can't tell", f"Last heard {ago(age)}, but the relays around it are silent too. The problem may be in the listening, not in this relay."
    if neighbours_alive is None:
        return "unknown", "Can't tell", f"Last heard {ago(age)}, and we know of no neighbour that could confirm it.{usual_text}"
    return "down", "Probably down", f"Last heard {ago(age)}, while relays next to it are still being heard.{usual_text}"


def companion_status(seen, now, feed=None):
    """A companion only transmits when its user does, so silence is never reported as a fault."""
    if feed:
        return "unknown", "Can't tell", feed
    if not seen:
        return "unknown", "Not seen yet", "No listening station has picked up anything from it."
    age = now - seen
    if age <= DAY:
        return "up", "Getting through", f"The mesh picked up something under this name {ago(age)}."
    if age <= 7 * DAY:
        return "quiet", "Quiet", f"Last picked up {ago(age)}. That is normal: a companion only transmits when you send or announce something."
    return "unknown", "Can't tell", f"Last picked up {ago(age)}. Send a message in a public channel and look here again after five minutes."


# ---------- importance ----------

def build_graph(edges, allowed):
    graph = defaultdict(set)
    for e in edges:
        if e.get("ambiguous"):
            continue
        a, b = e["source"].lower(), e["target"].lower()
        if a in allowed and b in allowed and a != b:
            graph[a].add(b)
            graph[b].add(a)
    return graph


def component(graph, start, removed=None):
    seen, queue = {start}, deque([start])
    while queue:
        for nxt in graph[queue.popleft()]:
            if nxt != removed and nxt not in seen:
                seen.add(nxt)
                queue.append(nxt)
    return seen


def cut_off(graph, node):
    """Who loses every known path to the rest of the mesh when this node is switched off."""
    if node not in graph:
        return []
    parts, left = [], component(graph, node) - {node}
    while left:
        part = component(graph, next(iter(left)), removed=node)
        parts.append(part)
        left -= part
    if len(parts) < 2:
        return []
    parts.sort(key=lambda p: (len(p), min(p)))   # equal halves: same answer on every read
    return sorted(k for part in parts[:-1] for k in part)


def cut_points(graph):
    """Relays whose loss splits their part of the mesh (Tarjan, without recursion). Only these need cut_off()."""
    order, low, found = {}, {}, set()
    for root in list(graph):
        if root in order:
            continue
        order[root] = low[root] = len(order)
        stack, children = [(root, None, iter(graph[root]))], 0
        while stack:
            here, parent, rest = stack[-1]
            nxt = next(rest, None)
            if nxt is None:
                stack.pop()
                if parent is not None:
                    low[parent] = min(low[parent], low[here])
                    if parent == root:
                        children += 1
                    elif low[here] >= order[parent]:
                        found.add(parent)
            elif nxt not in order:
                order[nxt] = low[nxt] = len(order)
                stack.append((nxt, here, iter(graph[nxt])))
            elif nxt != parent:
                low[here] = min(low[here], order[nxt])
        if children > 1:
            found.add(root)
    return found


def importance(links, cut, relayed, busy_limit, where="its country"):
    """-> (code, label, reason)."""
    if not links:
        return "unknown", "Can't tell", "No confirmed link to another relay is known."
    base = f"It has {plural(links, 'known neighbour')} and passed on {plural(relayed, 'packet')} in 24 hours."
    if len(cut) >= 3:
        return "critical", "Critical", f"Without it, {len(cut)} relays lose their only known path to the rest of the mesh. {base}"
    if cut:
        return "important", "Important", f"Without it, {plural(len(cut), 'relay loses its', 'relays lose their')} only known path to the rest of the mesh. {base}"
    if busy_limit and relayed >= busy_limit:
        return "important", "Important", f"It is among the busiest tenth of relays in {where}, but others could take over: nobody depends on it alone. {base}"
    if relayed >= 10:
        return "helpful", "Helpful", f"It carries traffic, and nobody depends on it alone. {base}"
    return "backup", "Backup", f"It carries little right now, and nobody depends on it alone. {base}"


def cut_by(graph, off):
    """Who loses every known path to the largest rest of its part of the mesh when all the relays in `off` fail together."""
    off, seen, lost = set(off) & set(graph), set(), []
    for start in sorted(off):
        if start in seen:
            continue
        whole = component(graph, start)
        seen |= whole
        left, parts = whole - off, []
        while left:
            part, queue = set(), [next(iter(left))]
            while queue:
                k = queue.pop()
                if k in left:
                    left.discard(k)
                    part.add(k)
                    queue.extend(graph[k])
            parts.append(part)
        parts.sort(key=lambda p: (-len(p), min(p)))
        lost += [k for part in parts[1:] for k in part]
    return sorted(lost)


# ---------- availability ----------

WORDS = {"Working": "up", "On the air": "up", "Not sure": "unsure", "Probably down": "down"}


def timeline(events, status, start, now):
    """[(from, to, status)] between start and now. events: this relay's status changes [(t, new status, text)], oldest first; the text begins with the old headline."""
    out, t, state = [], start, status
    if events:
        state = WORDS.get(events[0][2].split(" → ")[0], "unknown")
    for at, new, _ in events:
        at = min(max(at, start), now)
        if at > t:
            out.append((t, at, state))
        t, state = max(t, at), new
    if now > t:
        out.append((t, now, state))
    return out


def availability(spans, first, last):
    """Seconds in each state between first and last, or None when nothing was watched then."""
    got = {"up": 0, "unsure": 0, "down": 0, "unknown": 0}
    for a, b, state in spans:
        got[state if state in got else "unknown"] += max(0, min(b, last) - max(a, first))
    return got if any(got.values()) else None


def silences(hours, now, crowd):
    """Long gaps of a relay that is otherwise heard nearly every hour: [{"from", "to", "hours", "usual", "share"}], oldest first. Only gaps that are over.
    hours: [{"t", "n"}] of 7 days. crowd: (read at, [set of hours other busy relays were heard]); a gap they share is a fault in the listening."""
    read, others = crowd
    heard = {int(x["t"]) // HOUR for x in hours or [] if x["n"] and x["t"] <= now}
    if len(heard) < 24 or len(others) < 3:
        return []
    first, last, runs, start = min(heard), max(heard), [], None
    for i in range(first, last + 1):
        if i not in heard:
            start = i if start is None else start
        elif start is not None:
            runs.append((start, i))
            start = None
    usual = max((b - a for a, b in runs if b - a < 4), default=0)
    long = [(a, b) for a, b in runs if b - a >= max(4, 2 * usual)]
    rest = last + 1 - first - sum(b - a for a, b in long)
    if len(heard) < 0.8 * rest:
        return []                                       # it is often quiet for an hour or two: a gap says little
    out = []
    for a, b in long:
        known = [i for i in range(a, b) if (i + 1) * HOUR <= read]
        if 2 * len(known) >= b - a and sum(i in o for i in known for o in others) >= 0.6 * len(known) * len(others):
            out.append({"from": a * HOUR, "to": b * HOUR, "hours": b - a, "usual": usual, "share": round(100 * len(heard) / rest)})
    return out


def overlay(spans, gaps):
    """What we wrote down at the time, corrected by what we know now: a proven long silence was no working time."""
    for g in gaps:
        cut = []
        for a, b, state in spans:
            x, y = max(a, g["from"]), min(b, g["to"])
            cut += [(a, b, state)] if x >= y else [p for p in ((a, x, state), (x, y, "down"), (y, b, state)) if p[0] < p[1]]
        spans = cut
    return spans


# ---------- routes ----------

LEG_COST = {"often": 1, "sometimes": 2, "rarely": 5}


def directed(reach):
    """{relay: [(neighbour, packets it heard from there, packets heard there from it)]} -> {sender: {listener: packets}}.
    Both ends describe the same link, so the larger count of the two is kept."""
    out = defaultdict(dict)
    for me, links in reach.items():
        for other, hears, heard in links:
            if hears:
                out[other][me] = max(hears, out[other].get(me, 0))
            if heard:
                out[me][other] = max(heard, out[me].get(other, 0))
    return out


def leg(out, a, b):
    """How often b was seen receiving a. Compared with a's best listener too: 74 packets are few when another relay got 14,000."""
    n = out.get(a, {}).get(b, 0)
    if not n:
        return {"n": 0, "strength": "never"}
    share = n / max(out[a].values())
    return {"n": n, "strength": "often" if n >= 100 and share >= 0.05 else "rarely" if n < 10 or share < 0.01 else "sometimes"}


def joins(out, x, y, among):
    """Relays that x and y both exchange packets with, best first: [{"key", "weak": (sender, listener, packets) or None}].
    weak is the worst of the four directions when it is only seen rarely: such a relay is not to be relied on."""
    got = []
    for k in among:
        if k in (x, y):
            continue
        legs = [(a, b, leg(out, a, b)) for a, b in ((x, k), (k, x), (y, k), (k, y))]
        if min(l["n"] for _, _, l in legs) < 10:
            continue
        a, b, worst = min((q for q in legs if q[2]["strength"] == "rarely"), key=lambda q: q[2]["n"], default=(None, None, None))
        got.append({"key": k, "weak": worst and (a, b, worst["n"]), "least": min(l["n"] for _, _, l in legs)})
    return sorted(got, key=lambda g: (bool(g["weak"]), -g["least"]))


def curve(ground):
    """Is it the curve of the Earth and not a hill? True when the bulge alone is as high as what stands above the straight line."""
    top = ground["top"]
    return top["above"] <= top["km"] * (ground["km"] - top["km"]) / (2 * 8495) * 1000      # 8495 km: Earth's radius as radio waves see it


def standing(ground):
    """What stands in the way, where the bare ground is known too: "cover" (only trees or buildings), "ground" (the ground itself), None: free or not known."""
    bare = ground.get("bare")
    return None if ground["sight"] or not bare else "cover" if bare["sight"] else "ground"


RIDGE = 20          # metres above the line before a hill is suspected while an antenna height is only assumed


def hill(there, back, ground, judged=True):
    """What the ground may have to do with how a link works. There and back are legs, ground is the calculation; heard packets always win.
    judged: at least one direction has a sender others hear well and a listener that hears others well. Without that a low count says nothing.

    maybe: weak, and a hill rises above the straight line. low: weak, but the ground rises so little above it that a wrong antenna height explains it.
    end: one direction works well. Hills weaken both the same, so the cause is at one end. past: works although ground rises above the line.
    far: weak because of the distance. clear: weak, and the ground is not the likely reason. ok: works and is clear. unread: too little to judge.

    Why so careful: checked against the packets of 3,489 links (docs/how-it-decides.md), hills decide mostly whether two relays hear each
    other at all. Among links that are heard, 49 % of the weak and 43 % of the good ones of the same length have one."""
    strengths = {there["strength"], back["strength"]}
    good = "often" in strengths and strengths <= {"often", "sometimes"}
    if good:
        return "ok" if ground["sight"] else "past"
    if not there["n"] and not back["n"]:
        return "unread"
    if ground["sight"]:
        return "far" if ground["verdict"] == "unreachable" else "clear"
    if "often" in strengths:
        return "end"
    if not judged:
        return "unread"
    if curve(ground):
        return "far"
    return "maybe" if ground["top"]["above"] >= (0 if all(ground["given"]) else RIDGE) else "low"


BEATS, HARD = 3, -5          # so many links that work with so little to spare (dB) are no luck: 3 of 100 such pairs of relays hear each other (docs/how-it-decides.md)


def better_than_ground(links):
    """Relays that keep getting through where the calculation says no: probably a higher antenna than assumed, or a wrong position.
    links: [(a, b, margin)] that work both ways. Each surprising link is blamed on one end only, the one that surprises most often.
    -> [(key, [neighbours it surprises with], how many of its links work)], most surprising first."""
    odd, works = defaultdict(set), defaultdict(int)
    for a, b, margin in links:
        works[a] += 1
        works[b] += 1
        if margin <= HARD:
            odd[a].add(b)
            odd[b].add(a)
    out = []
    while odd:
        k = max(odd, key=lambda x: (len(odd[x]), len(odd[x]) / works[x], x))
        if len(odd[k]) < BEATS:
            break
        out.append((k, sorted(odd[k]), works[k]))
        for x in odd.pop(k):
            odd[x].discard(k)
    return out


MANY = 100          # packets in 7 days that make a missing answer worth mentioning


def link_report(out):
    """Which links work one way only, and how well each relay is known to hear and to be heard.

    One way: b often receives a (100 packets or more), while a was seen receiving b fewer than 10 times or under 2 % as often.
    It only counts when b is well heard by somebody else and a hears somebody else well. Otherwise the silence has a simpler
    explanation: b hardly sends anything, or a hardly passes anything on, and then nobody can see what a hears."""
    heard = {a: max(to.values()) for a, to in out.items() if to}
    hears, two, one = defaultdict(int), defaultdict(int), {}
    for to in out.values():
        for b, n in to.items():
            hears[b] = max(hears[b], n)
    for a, to in out.items():
        for b, n in to.items():
            back = out.get(b, {}).get(a, 0)
            if min(n, back) >= 10 and min(n, back) >= 0.02 * max(n, back):
                two[a] += 1
            elif leg(out, a, b)["strength"] == "often" and back < max(10, 0.02 * n) and heard.get(b, 0) >= MANY and hears[a] >= MANY:
                one[a, b] = (n, back)
    return {"heard": heard, "hears": hears, "two": two, "one": one}


def link_way(report, me, other, hears, heard):
    """How one neighbour link looks from `me`: both, in (it hears them only), out (they hear it only), or thin (too little to say)."""
    if (other, me) in report["one"]:
        return "in"
    if (me, other) in report["one"]:
        return "out"
    return "both" if min(hears, heard) >= 10 and min(hears, heard) >= 0.02 * max(hears, heard) else "thin"


def troubles(n, report, skew=None, station=None, noise_median=None):
    """What is wrong with a relay, worst first: [{kind, state, text}]. "Not sure" is not trouble: it only means we wait."""
    if n["status"] == "unknown" or n.get("gone") or n["headline"] == "Long silent":
        return []
    out, key = [], n["key"]
    if n["status"] == "down":
        out.append({"kind": "down", "state": "bad", "text": n["reason"]})
    else:
        heard, hears = report["heard"].get(key, 0), report["hears"].get(key, 0)
        if heard >= MANY and hears < 10 and not n.get("relay_count_24h"):
            out.append({"kind": "hearing", "state": "warn", "text": f"Others hear it well (one of them {heard:,} times in 7 days), but nothing shows that it hears anyone. "
                        "Its receiver may be weak or drowned in noise, or repeating may be switched off."})
        if hears >= MANY and heard < 10:
            out.append({"kind": "hearing", "state": "warn", "text": f"It hears others well (one of them {hears:,} times in 7 days), but hardly anyone hears it. "
                        "Its transmitter or antenna may be weak, or it is set only to listen."})
    state, text, off = clock_check(skew)
    if off is not None and abs(off) >= HOUR:
        out.append({"kind": "clock", "state": state, "text": f"Its clock is {text[0].lower()}{text[1:]}"})
    if n.get("country") == "FI" and lacks_fi(n):
        out.append({"kind": "other", "state": "warn", "text": f"Its region setting is {n['configured_scope']}, without #fi, so Finnish region messages stop there."})
    st = station or {}
    if st.get("battery_mv") and st["battery_mv"] < 3300:
        out.append({"kind": "other", "state": "warn", "text": f"It reports a low supply voltage, {st['battery_mv'] / 1000:.2f} V. On USB power this number means little."})
    if st.get("noise_floor") and noise_median is not None and st["noise_floor"] - noise_median >= 15:
        out.append({"kind": "other", "state": "warn", "text": f"It is noisy around it: {st['noise_floor']:.0f} dBm, while the middle value of all stations is {noise_median:.0f} dBm."})
    return out


def lacks_fi(n):
    known = [s for s in (n.get("configured_scope") or "").split(",") if s]
    return bool(known) and not {"#fi", "*"} & set(known) and "#fi" not in (n.get("transported_scopes") or [])


def find_route(out, start, end, usable):
    """Cheapest chain of relays from start to end, or None. Prefers well-proven links over few hops."""
    done, queue = set(), [(0, start, (start,))]
    while queue:
        cost, here, path = heapq.heappop(queue)
        if here == end:
            return list(path)
        if here in done:
            continue
        done.add(here)
        for nxt in out.get(here, {}):
            if nxt not in done and (nxt == end or nxt in usable):
                x = leg(out, here, nxt)
                heapq.heappush(queue, (cost + LEG_COST[x["strength"]] + 1 / (1 + x["n"]), nxt, path + (nxt,)))
    return None


def judge_route(out, hops):
    """Every leg of a chain in both directions, and the weakest leg each way."""
    legs = [{"a": a, "b": b, "there": leg(out, a, b), "back": leg(out, b, a)} for a, b in zip(hops, hops[1:])]
    order = ["never", "rarely", "sometimes", "often"]

    def weakest(way):
        i = min(range(len(legs)), key=lambda i: (order.index(legs[i][way]["strength"]), legs[i][way]["n"]))
        return {"leg": i, **legs[i][way]}
    return {"hops": hops, "legs": legs, "weak_there": weakest("there"), "weak_back": weakest("back")}


def route_verdict(there, back, names, down=None):
    """-> (state, headline, reason). there/back: weakest leg as {"n","strength","a","b"}, or None when no chain is known."""
    def spot(x):
        a, b = names[x["a"]], names[x["b"]]
        return (f"{b} was never seen hearing {a} in 7 days" if x["strength"] == "never" else
                f"the weak spot is {a} → {b}, seen only {plural(x['n'], 'time')} in 7 days")

    def poor(x):
        return x is None or x["strength"] in ("never", "rarely")
    if down:
        return "bad", "Not right now", f"{down} is not being heard, so nothing can pass it."
    if there is None or there["strength"] == "never":
        return "bad", "No known way there", (f"{spot(there)[0].upper()}{spot(there)[1:]}. Put a relay between them." if there else
                                                "No chain of working links between these two is known from the last 7 days.")
    if poor(there):
        return "warn", "Weak on the way there", f"A chain exists, but {spot(there)}. Expect many tries to fail."
    if back is None or back["strength"] == "never":
        return "warn", "Gets there, no known way back", ("The way there is proven, but " + (spot(back) if back else "no chain of links back is known") +
                                                         ". Logging in needs an answer, so it may look dead from your side.")
    if poor(back):
        return "warn", "Gets there, the answer may not", f"The way there is proven, but on the way back {spot(back)}. Logging in needs an answer."
    return "ok", "The links are there", "Both ways, every link has been seen carrying packets regularly in the last 7 days. If you still get no answer, set this route by hand (below) and try again."


def sightings(paths, a, b):
    """In the packet routes CoreScope returned: how many packets passed a before b, b before a, and how many it returned at all."""
    there = back = total = 0
    for p in paths or []:
        keys = [(h.get("pubkey") or "").lower() for h in p["hops"]]
        total += p["count"]
        if a in keys and b in keys:
            if keys.index(a) < keys.index(b):
                there += p["count"]
            else:
                back += p["count"]
    return {"there": there, "back": back, "of": total}


# ---------- firmware ----------

def version(text):
    """Official-style MeshCore version from a firmware string, or None for other software."""
    if not text:
        return None
    m = re.match(r"^v?(1)\.(\d{1,2})(?:\.(\d{1,2}))?(?=[^\d]|$)", text.strip())
    return (int(m[1]), int(m[2]), int(m[3] or 0)) if m else None


def firmware_check(text, newest):
    if not text:
        return "info", "Not reported. Only relays that report over the internet tell their version; check it in your app after logging in to the relay."
    have, want = version(text), version(newest)
    if not have or not want:
        return "info", f"Runs {text}, which has its own version numbers, so it is not compared with official MeshCore."
    if have[:2] == want[:2]:
        return "ok", f"Runs {text}. The newest official release is {newest}."
    if have > want:
        return "ok", f"Runs {text}, newer than the newest official release {newest}."
    behind = want[1] - have[1]
    return ("info" if behind == 1 else "warn"), f"Runs {text}. The newest official release is {newest}, {plural(behind, 'version')} ahead. Custom builds often follow later."


# ---------- clock ----------

CLOCK_JUMP = 100663.296      # s; nRF52 clocks gain this every 48.5 days of uptime, MeshCore issue 3565


def clock_jumps(seconds):
    """How many of those jumps explain this clock error, 0 if they do not."""
    k = round((seconds or 0) / CLOCK_JUMP)
    return k if 1 <= k <= 20 and abs(seconds - k * CLOCK_JUMP) < 600 else 0


def clock_check(skew):
    if not skew or skew.get("recentMedianSkewSec") is None:
        return "info", "Nobody has measured its clock yet.", None
    s = skew.get("recentMedianSkewSec") or skew.get("medianSkewSec") or 0
    off, way = abs(s), "ahead" if s > 0 else "behind"
    if off < 120:
        return "ok", f"{round(off)} s {way}, too little to cause trouble.", s
    if off < HOUR:
        return "warn", f"{span(off)} {way}. It still works, but sync it when you next log in.", s
    after = "Set it soon. Radios that saw the wrong time will ignore its announcements until real time catches up." if s > 0 else \
        "Radios that saw a later time ignore its announcements until the clock is set."
    return "bad", f"{span(off)} {way}. {after}", s


# ---------- channel threads ----------

MENTION = re.compile(r"@\[([^\]]+)\]")


def threads(messages, gap=20 * 60, reach=DAY):
    """Group channel messages into conversations. The radio protocol has no reply field, so this is our grouping:
    an @[name] joins that person's latest message, anything else joins what was said in the last 20 minutes."""
    out, where, last_by = [], {}, {}
    for m in sorted(messages, key=lambda x: x["t"]):
        target = None
        for name in MENTION.findall(m["text"]):
            prev = last_by.get(name.strip().lower())
            if prev and m["t"] - prev["t"] <= reach:
                target = prev
                break
        if target:
            thread = where[target["id"]]
            m["reply_to"] = target["sender"]
        elif out and m["t"] - max(t["last"] for t in out) <= gap:
            thread = max(out, key=lambda t: t["last"])
        else:
            thread = {"messages": [], "last": 0}
            out.append(thread)
        thread["messages"].append(m)
        thread["last"] = m["t"]
        where[m["id"]] = thread
        last_by[m["sender"].strip().lower()] = m
    for t in out:
        t["people"] = list(dict.fromkeys(m["sender"] for m in t["messages"]))
    return sorted(out, key=lambda t: -t["last"])


def resolve_prefix(prefix, keys):
    """A relay leaves only the start of its key in a path. Name it only when exactly one relay fits and the
    prefix has at least two bytes."""
    p = prefix.lower()
    if len(p) < 4:
        return None
    hits = [k for k in keys if k.startswith(p)]
    return hits[0] if len(hits) == 1 else None
