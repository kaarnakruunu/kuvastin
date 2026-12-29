import asyncio
import contextlib
import html
import ipaddress
import json
import logging
import os
import pathlib
import time
from collections import Counter
from typing import Annotated
from urllib.parse import urlencode, urlsplit
from xml.sax.saxutils import escape

from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import VERSION, api, card, daily, detail, drive, ground, insight, logic, own, plan
from .collector import MACHINE_CHANNELS, Collector
from .sources import MAIN, SOURCES
from .store import Store

ROOT = pathlib.Path(__file__).resolve().parent.parent
logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)
(ROOT / "data").mkdir(exist_ok=True)
collector = Collector(Store(os.environ.get("STATUS_DB", str(ROOT / "data" / "status.db"))))


def finnish(*keys):
    return all((collector.nodes.get(k) or {}).get("country") == "FI" for k in keys)


survey = ground.Survey(collector.store, finnish)
owners = own.Owners(collector.store)
peers, drives, signals = insight.Peers(collector), drive.Drives(collector), daily.Signals(collector)


@contextlib.asynccontextmanager
async def lifespan(_):
    tasks = [asyncio.create_task(x) for x in (collector.run(), own_follow(), peers.follow(), signals.follow(), survey.follow(known_links), *(collector.follow(s) for s in SOURCES if s != MAIN), *(collector.crawl(s.id) for s in SOURCES.values() if s.pause))]
    yield
    for task in tasks:
        task.cancel()
    await collector.http.aclose()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(GZipMiddleware, minimum_size=2000)
# Only our own address: otherwise a foreign web page could point its own name at this machine and use the site as the reader (DNS rebinding).
app.add_middleware(TrustedHostMiddleware, allowed_hosts=[x for x in ("localhost", "127.0.0.1", os.environ.get("LISTEN_HOST"), urlsplit(os.environ.get("BASE_URL", "")).hostname, *os.environ.get("ALLOWED_HOSTS", "").split(",")) if x])
CSP = ("default-src 'self'; img-src 'self' data: blob: https://tiles.openfreemap.org; connect-src 'self' https://tiles.openfreemap.org; "
       "worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; "
       "report-uri /csp-report; report-to csp")
csp_seen = {}


@app.middleware("http")
async def headers(request: Request, call_next):
    r = await call_next(request)
    r.headers["Content-Security-Policy"] = CSP
    r.headers["Reporting-Endpoints"] = 'csp="/csp-report"'
    r.headers["X-Content-Type-Options"] = "nosniff"
    r.headers["Referrer-Policy"] = "no-referrer"
    r.headers.setdefault("Cache-Control", "no-cache")
    return r


@app.post("/csp-report", status_code=204)
async def csp_report(request: Request):
    body = b""
    async for chunk in request.stream():
        body += chunk
        if len(body) > 16384:
            return Response(status_code=413)
    try:
        data = json.loads(body)
    except ValueError:
        return Response(status_code=400)
    for item in data if isinstance(data, list) else [data]:
        b = item.get("csp-report") or item.get("body") or {} if isinstance(item, dict) else {}
        what = (str(b.get("violated-directive") or b.get("effectiveDirective"))[:80], str(b.get("blocked-uri") or b.get("blockedURL")).split("?")[0][:200])
        if len(csp_seen) < 200 and what not in csp_seen:
            logging.getLogger("status-site").warning("page blocked by our own policy: %r", what)
        if what in csp_seen or len(csp_seen) < 200:
            csp_seen[what] = csp_seen.get(what, 0) + 1
    return Response(status_code=204)


def content(name):
    path = ROOT / "content" / name
    return json.loads(path.read_text()) if path.exists() else None


def state():
    return {"version": VERSION, "now": int(time.time()), "read": collector.last_ok, "feed": collector.feed, "error": collector.error,
            "since": collector.store.meta("started"), "backup": last_backup()}


def last_backup():
    """When backup.py last made a good copy of the database. None: never. False: no backup is set up, so nothing to warn about."""
    try:
        return json.loads((ROOT / "data" / "backup.json").read_text())["t"]
    except (OSError, ValueError, KeyError):
        return None if os.environ.get("BACKUP_REMOTE") else False


def slim(n, seen=None, status=None, headline=None):
    return {"key": n["key"], "name": n["name"], "role": n["role"], "country": n["country"], "status": status or n["status"], "headline": headline or n["headline"],
            "seen": seen or logic.last_sign(n), "relayed": n.get("relay_count_24h") or 0, "neighbours": n["links"], "station": n["key"] in collector.stations,
            "importance": (n.get("importance") or [None])[0], "trouble": collector.troubles(n), "gone": bool(n.get("gone")), "long": n["headline"] == "Long silent",
            # Other people's companions are never put on our map, even though their radios publish a position.
            "lat": n.get("lat") if n["role"] != "companion" else None, "lon": n.get("lon") if n["role"] != "companion" else None}


def unmarked():
    """Per country: how much of what its working relays passed on in 24 hours carried no region, in %."""
    total = {}
    for n in collector.nodes.values():
        if n["role"] in ("repeater", "room") and n["status"] == "up" and n.get("relay_count_24h"):
            t = total.setdefault(n["country"], [0, 0])
            t[0] += n.get("unscoped_relay_count_24h") or 0
            t[1] += n["relay_count_24h"]
    return {k: {"without": a, "all": b, "percent": round(100 * a / b)} for k, (a, b) in total.items() if k in logic.COUNTRIES and b >= 1000}


@app.get("/api/overview")
def overview():
    names = Counter(n["name"].strip().lower() for n in collector.nodes.values() if n["role"] == "companion")
    writers = [dict(r) for r in collector.store.rows("SELECT sender name, MAX(t) seen FROM message GROUP BY sender COLLATE NOCASE")]
    wrote = {r["name"].strip().lower(): r["seen"] for r in writers}

    def row(n):
        """A companion's messages are signs of life too, if only one companion has that name."""
        name = n["name"].strip().lower()
        said = wrote.get(name) if n["role"] == "companion" and names[name] == 1 else None
        if not said or said <= (logic.last_sign(n) or 0):
            return slim(n)
        return slim(n, said, *logic.companion_status(said, time.time(), collector.feed)[:2])

    nodes = [row(n) for n in collector.nodes.values()]
    chat = [r for r in writers if r["name"].strip().lower() not in names]
    stations = {}
    for o in collector.stations.values():
        if o["src"] != MAIN:
            continue
        s = stations.setdefault(o.get("iata") or "?", {"all": 0, "live": 0})
        s["all"] += 1
        s["live"] += time.time() - (logic.ts(o.get("last_seen")) or 0) < 1800
    events = collector.store.rows("SELECT t,key,kind,text FROM event WHERE kind IN ('status-down','new','moved','restarted','power','firmware','renamed') ORDER BY t DESC LIMIT 300")
    for e in events:
        e["name"] = collector.nodes.get(e["key"], {}).get("name", e["key"][:8])
    events = [e for e in events if collector.nodes.get(e["key"], {}).get("country") == "FI"][:40]
    return {**state(), "nodes": nodes, "chat": chat, "stations": stations, "events": events, "servers": servers(), "registration": registration(), "unmarked": unmarked()}


@app.get("/api/events")
def events(keys: str, after: int = Query(0, ge=0, le=api.BIG)):
    wanted = [k.lower() for k in keys.split(",") if k][:50]
    marks = ",".join("?" * len(wanted))
    rows = collector.store.rows(f"SELECT id,t,key,kind,text FROM event WHERE id>? AND key IN ({marks}) ORDER BY id DESC LIMIT 100", after, *wanted) if wanted else []
    for e in rows:
        e["name"] = collector.nodes.get(e["key"], {}).get("name", e["key"][:8])
    return {**state(), "events": rows}


def find(key):
    n = collector.nodes.get(key.lower())
    if not n:
        raise HTTPException(404, "We have never seen this node.")
    return n


@app.get("/api/node/{key}")
async def node(key: str):
    n = find(key)
    newest = ((content("firmware.json") or {}).get("latest", {}).get("repeater") or {}).get("version", "")
    companion = n["role"] == "companion"
    body = await (detail.companion_page(collector, n, n["name"]) if companion else detail.relay_page(collector, n, newest, peers))
    if not companion:
        body["links"] = [{**x, "hill": hill(n["key"], x["key"])} for x in body["links"]]
        body["antenna"] = antenna(n["key"])
    facts = {"Public key": n["public_key"], "Role": n["role"], "First seen": n.get("first_seen"), "Last heard": n.get("last_heard"),
             "Last passed on": n.get("last_relayed"), "Announcements counted": n.get("advert_count"), "Region settings": n.get("configured_scope"),
             "Last region seen on its announcements (may be old)": n.get("default_scope"), "Path ID bytes": n.get("hash_size"),
             "CoreScope grade": f"{n['usefulness_grade']} ({n['usefulness_score']:.2f})" if n.get("usefulness_grade") else None}
    if not companion:
        now = time.time()
        facts |= {"Country": logic.COUNTRIES.get(n["country"]), "Details read from": SOURCES[n["src"]].url,
                  "Known to the servers of": ", ".join(f"{SOURCES[s].name} ({'last sign ' + logic.ago(now - t) if t else 'no sign yet'})" for s, t in n["servers"].items() if s in SOURCES)}
    station = collector.stations.get(n["key"])
    if station:
        facts |= {"Hardware": station.get("model"), "Firmware": station.get("firmware"), "Radio": station.get("radio"), "Listening station since": station.get("first_seen")}
    pos = {"lat": n.get("lat"), "lon": n.get("lon")} if companion and logic.has_position(n) else {}
    return {**state(), **slim(n), **pos, "reason": n["reason"], "since_status": n.get("since"), **body,
            "facts": {k: v for k, v in facts.items() if v not in (None, "")}, "corescope": f"{SOURCES[n['src']].url}/#/nodes/{n['public_key']}",
            "feed_url": f"/feed/{n['key']}.xml"}


def companions(name):
    return [n for n in collector.nodes.values() if n["role"] == "companion" and n["name"].strip().lower() == name.strip().lower()]


@app.get("/api/person")
async def person(name: str):
    rows, match = detail.message_rows(collector, name, 1), companions(name)
    if len(match) == 1:
        return await node(match[0]["key"])
    if not rows:
        raise HTTPException(404, "Nobody with this name has written in the public channels in the last 7 days.")
    status, headline, reason = logic.companion_status(rows[0]["t"], time.time(), collector.feed)
    return {**state(), "key": None, "name": name, "role": "companion", "status": status, "headline": headline, "reason": reason, "seen": rows[0]["t"],
            **await detail.companion_page(collector, None, name), "facts": {}, "same_name": len(match)}


def drawable(n):
    return n and n["role"] in ("repeater", "room") and not n.get("gone") and n["headline"] != "Long silent" and logic.has_position(n)


@app.get("/api/links")
def link_lines():
    """Links between relays on the map: [index, index, packets], busiest last, one-way ones left out. Names and places come with /api/overview."""
    one, keys, out = collector.report()["one"], {}, []
    for e in collector.edges:
        a, b = e["source"].lower(), e["target"].lower()
        if not e.get("ambiguous") and (a, b) not in one and (b, a) not in one and drawable(collector.nodes.get(a)) and drawable(collector.nodes.get(b)):
            out.append([keys.setdefault(a, len(keys)), keys.setdefault(b, len(keys)), e["weight"]])
    return {"keys": list(keys), "lines": sorted(out, key=lambda x: x[2])}


@app.get("/api/oneway")
def one_way():
    """Links where a gets through to b but b hardly gets through to a, and how far the reading has come."""
    out = [{"a": a, "b": b, "n": n, "back": back} for (a, b), (n, back) in collector.report()["one"].items()
           if all(drawable(collector.nodes.get(k)) and collector.nodes[k]["status"] != "down" for k in (a, b))]
    wanted, read = collector.reach_wanted(), {k for _, k in collector.reach}
    return {**state(), "links": sorted(out, key=lambda x: -x["n"]), "read_links": sum(k in read for k in wanted), "of_relays": len(wanted),
            "countries": sorted({c for s in SOURCES.values() if s.pause for c in s.home})}


@app.get("/api/servers")
def servers():
    count = Counter(s for n in collector.nodes.values() if not n.get("gone") and n["role"] in ("repeater", "room") and n["headline"] != "Long silent" for s in n["servers"])
    return [{"id": s.id, "name": s.name, "url": s.url, "read": collector.last_ok if s.id == MAIN else collector.others.get(s.id, {}).get("t"), "every": s.every,
             "links": bool(s.pause), "relays": count[s.id], "problem": collector.blind(s.id)} for s in SOURCES.values()]


@app.get("/api/route")
async def route(start: str = Query(alias="from"), end: str = Query(alias="to"), via: str = "", own: bool = False):
    """The best known chain each way, and, with own=1, the reader's own chain through `via`."""
    a, b = find(start), find(end)
    middle = [find(k) for k in via.split(",") if k][:62]
    chain = [a, *middle, b]
    if any(n["role"] not in ("repeater", "room") for n in chain):
        raise HTTPException(400, "Only relays can be part of a route. Choose the relay nearest to the radio instead.")
    if len({n["key"] for n in chain}) < len(chain):
        raise HTTPException(400, "A route cannot pass the same relay twice.")

    async def fresh(n):
        return (await detail.reach(collector, n))[1]
    errors = await asyncio.gather(*(fresh(n) for n in (a, b) if not n.get("gone")))
    seen, seen_err = await detail.part(collector, f"/nodes/{b['public_key']}/paths", b["src"]) if not b.get("gone") else (None, None)
    out = collector.directed()
    usable = {k for k in collector.reach_wanted() if collector.nodes[k]["status"] != "down"}
    there, back = (logic.find_route(out, x["key"], y["key"], usable) for x, y in ((a, b), (b, a)))
    body = {"there": logic.judge_route(out, there) if there else None, "back": logic.judge_route(out, back) if back else None, "own": None}
    names = {k: n["name"] for k, n in collector.nodes.items()}

    def weak(judged, way):
        if not judged:
            return None
        w = judged["weak_" + way]
        x, y = judged["legs"][w["leg"]]["a"], judged["legs"][w["leg"]]["b"]
        return {**w, "a": x if way == "there" else y, "b": y if way == "there" else x}
    dead = next((n["name"] for n in chain if n["status"] == "down" or n.get("gone")), None)
    if own:
        body["own"] = logic.judge_route(out, [n["key"] for n in chain])
        # The answer picks its own way, so it is judged by the best way back, not by the chain chosen for the way there.
    verdict = logic.route_verdict(weak(body["own"] or body["there"], "there"), weak(body["back"], "there"), names, dead)
    last = chain[-2]["key"]
    onward = [{**detail.brief(collector, k), **logic.leg(out, last, k), "back": logic.leg(out, k, last)} for k in out.get(last, {}) if k in usable]
    used = {k for part in body.values() if part for k in part["hops"]} | {n["key"] for n in chain}
    wanted, read, around = collector.reach_wanted(), {k for _, k in collector.reach}, {n["country"] for n in chain}
    # Two relays with the same ID only get in each other's way if both can hear the packet: count the countries on the way.
    relays = [n["key"] for n in collector.nodes.values() if n["role"] in ("repeater", "room") and not n.get("gone") and n["country"] in around]
    return {**state(), "from": a["key"], "to": b["key"], "via": [n["key"] for n in middle], **body,
            "verdict": dict(zip(("state", "headline", "reason"), verdict)), "seen": logic.sightings((seen or {}).get("paths"), a["key"], b["key"]) if seen else None,
            "next": sorted(onward, key=lambda x: -x["n"]), "nodes": {k: detail.brief(collector, k) for k in used},
            "same": {k: [sum(r.startswith(k[:n * 2]) for r in relays) for n in (1, 2)] for k in used},
            "read_links": sum(k in read for k in wanted), "of_relays": len(wanted), "missing": [e for e in [*errors, seen_err] if e]}


def known_links():
    """Every pair of placed relays that has been seen exchanging packets, for the terrain survey."""
    pairs = {tuple(sorted((a, b))) for a, to in collector.directed().items() for b in to if a != b}
    pairs |= {tuple(sorted((e["source"].lower(), e["target"].lower()))) for e in collector.edges if not e.get("ambiguous")}
    spots = {k: ground.spot((n["lat"], n["lon"])) for k, n in collector.nodes.items() if drawable(n)}
    return {(a, b): (spots[a], spots[b]) for a, b in pairs if a in spots and b in spots and ground.NEAR <= ground.apart(spots[a], spots[b]) <= ground.FAR}


def judged(a, b):
    """Would packets between the two have been noticed? One of them is well heard by somebody, and the other hears somebody well."""
    r = collector.report()
    return any(r["heard"].get(x, 0) >= logic.MANY and r["hears"].get(y, 0) >= logic.MANY for x, y in ((a, b), (b, a)))


def hill(a, b):
    """The terrain answer for a link, with what it may mean for how the link works; None while it is not worked out."""
    g, out = survey.of(a, b), collector.directed()
    if not g:
        return None
    there, back = logic.leg(out, a, b), logic.leg(out, b, a)
    return {**g, "kind": logic.hill(there, back, g, judged(a, b)), "what": logic.standing(g), "there": there["n"], "back": back["n"]}


@app.get("/api/hills")
def hills():
    """Links that work badly and have ground above the straight line: the presumed trouble spots, least signal to spare first."""
    out = [{"a": a, "b": b, **h} for a, b in known_links() if (h := hill(a, b)) and h["kind"] == "maybe" and all(collector.nodes[k]["status"] != "down" for k in (a, b))]
    return {"links": sorted(out, key=lambda x: x["margin"]), "done": survey.done, "total": survey.total, "assumed": ground.HEIGHT}


class Height(BaseModel):
    key: str
    m: int | None = Field(None, ge=1, le=300)
    secret: str | None = Field(None, max_length=64)


class Claim(BaseModel):
    key: str
    secret: str = Field(max_length=64)


CHANGES, given_by = 20, {}          # heights one visitor may change in an hour: plenty for a careful person, too few to spoil the map


def visitor(request):
    """An address, or for IPv6 the network it is in: one connection there has countless addresses."""
    host = request.client.host if request.client else ""
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return host
    return str(ipaddress.ip_network((ip, 64), strict=False)) if ip.version == 6 and not ip.ipv4_mapped else host


def may_change(who, now):
    """Remembers visitors for an hour, in memory only."""
    for k in [k for k, times in given_by.items() if times[-1] < now - logic.HOUR]:
        del given_by[k]
    times = [t for t in given_by.get(who, []) if t > now - logic.HOUR]
    if len(times) >= CHANGES:
        return False
    given_by[who] = [*times, now]
    return True


@app.post("/api/height")
async def set_height(h: Height, request: Request):            # async on purpose: it wakes the survey, which only works from the main loop
    """The real antenna height of a relay, given by a reader; null goes back to the assumed one. All its links are worked out again."""
    n = find(h.key)
    if n["role"] not in ("repeater", "room"):
        raise HTTPException(400, "Only relays have an antenna height here.")
    if owners.owned(n["key"]) and not owners.is_owner(n["key"], h.secret):
        raise HTTPException(403, "The owner of this relay has registered it, so only they can change its height.")
    if survey.heights.get(n["key"]) != h.m and not may_change(visitor(request), time.time()):
        raise HTTPException(429, f"More than {CHANGES} antenna heights were changed from here in an hour. Go on a little later.")
    was = survey.set_height(n["key"], h.m)
    return {"key": n["key"], "m": survey.height(n["key"]), "given": h.m is not None, "was": was}


def registration():
    """Registering a relay is an upcoming feature: shown, but no codes are given out until .env has REGISTRATION=1."""
    return os.environ.get("REGISTRATION") == "1"


def antenna(key):
    return {"m": survey.height(key), "given": key in survey.heights, "owned": owners.owned(key), "register": registration()}


@app.post("/api/own")
async def own_start(h: Height, request: Request):
    """Asks for a code that the relay has to announce. The height is kept only once that has happened."""
    if not registration():
        raise HTTPException(503, "Registering a relay is an upcoming feature. It is not open yet.")
    n = find(h.key)
    if n["role"] not in ("repeater", "room"):
        raise HTTPException(400, "Only relays can be registered: a companion has no antenna height here.")
    if not may_change("own " + visitor(request), time.time()):
        raise HTTPException(429, f"More than {CHANGES} codes were asked for from here in an hour. Go on a little later.")
    got = owners.start(n["key"], h.m)
    placed = logic.has_position(n)
    # An announcement cuts long names short, so the name we know may not be the whole one.
    return {**got, "name": n["name"], "maybe_cut": len(n["name"].encode()) >= own.FULL - 1 - 8 * placed - 1, "say": own.with_code(got["code"], n["name"], placed)}


@app.post("/api/own/check")
async def own_check(c: Claim):
    """Has the relay announced the code? Looked up at most every 15 s for each relay."""
    n = find(c.key)
    if owners.is_owner(n["key"], c.secret):
        return {"state": "done", "m": survey.heights.get(n["key"])}
    row = owners.waiting(n["key"], c.secret)
    if not row:
        return {"state": "gone"}
    try:
        await own_look(n)
    except Exception as e:
        logging.getLogger("status-site").warning("announcements of a relay not read: %s", type(e).__name__)
        return {"state": "waiting", "problem": "CoreScope did not answer just now."}
    return {"state": "done", "m": survey.heights.get(n["key"])} if owners.is_owner(n["key"], c.secret) else {"state": "waiting"}


asked = {}


async def own_adverts(n, since):
    """Everything the relay announced since then, from CoreScope's 7 days. The answer also holds announcements it only passed on; their signatures do not fit."""
    out = []
    for i in range(5):
        q = {"type": 4, "node": n["public_key"], "since": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(since)), "limit": 1000, "offset": i * 1000}
        got = (await collector.get(f"/packets?{urlencode(q)}", n["src"])).get("packets") or []
        out += got
        if len(got) < 1000:
            break
    return out


async def own_look(n):
    now, since = time.time(), owners.open().get(n["key"])
    if not since or now - asked.get(n["key"], 0) < 15:
        return
    asked[n["key"]] = now
    row = owners.settle(n["key"], await own_adverts(n, since))
    if row:
        survey.set_height(n["key"], row["m"])


async def own_follow():
    """Confirms codes also when nobody has the page open: the owner may be on a roof without a connection."""
    while True:
        await asyncio.sleep(600)
        wanted = owners.open()
        for k in [k for k in asked if k not in wanted]:
            del asked[k]
        for key in sorted(wanted, key=lambda k: asked.get(k, 0))[:60]:         # the ones not looked at for longest; codes nobody uses must not become a load on CoreScope
            n = collector.nodes.get(key)
            try:
                if n and not n.get("gone"):
                    await own_look(n)
            except Exception as e:
                logging.getLogger("status-site").warning("announcements of a relay not read: %s", type(e).__name__)
            await asyncio.sleep(1)


@app.post("/api/own/drop")
async def own_drop(c: Claim):
    n = find(c.key)
    if not owners.is_owner(n["key"], c.secret):
        raise HTTPException(403, "This browser is not the one that registered the relay.")
    owners.drop(n["key"])
    return {"state": "gone"}


def end(key, m):
    """One end of a terrain check: a relay, or a planned place written as "lat,lon"."""
    if "," in key:
        return {"key": None, "name": "Planned relay", "role": "repeater", "status": "planned", "lat": (p := point(key))[0], "lon": p[1], "m": m or ground.HEIGHT}
    n = find(key)
    if n["role"] not in ("repeater", "room"):
        raise HTTPException(400, "Choose two different relays.")
    if not logic.has_position(n):
        raise HTTPException(400, "Both relays must tell their position for this.")
    return {**detail.brief(collector, n["key"]), "lat": n["lat"], "lon": n["lon"], "m": m or survey.height(n["key"])}


def point(text):
    try:
        lat, lon = (float(x) for x in text.split(","))
    except ValueError:
        raise HTTPException(400, "A place is written as latitude,longitude, for example 60.17,24.94.") from None
    if not (53 <= lat <= 72 and -25 <= lon <= 32):          # also refuses "nan"
        raise HTTPException(400, "That place is outside the Nordic and Baltic countries.")
    return lat, lon


# Annotated, not a shared default: with a shared Query() object FastAPI gives every parameter the name of the first one.
Trial = Annotated[int | None, Query(ge=1, le=300, description="Antenna height in metres to calculate with")]
Mast = Annotated[int, Query(ge=1, le=300, description="Antenna height in metres")]


async def answered(work):
    try:
        return await work
    except ground.Problem as e:
        raise HTTPException(e.status, str(e)) from e


@app.get("/api/ground")
async def ground_check(a: str, b: str, ha: Trial = None, hb: Trial = None):
    """Does the ground let a reach b? Ridgehop's calculation, next to what was really heard. ha and hb: heights to try, which are not kept."""
    x, y = end(a, ha), end(b, hb)
    tried = [bool(n["key"] and n["m"] != survey.height(n["key"])) for n in (x, y)]
    if x["key"] == y["key"] and x["key"]:
        raise HTTPException(400, "Choose two different relays.")
    real, spots = bool(x["key"] and y["key"]), [(n["lat"], n["lon"]) for n in (x, y)]
    in_fi = all(finnish(n["key"]) if n["key"] else logic.country_at(n["lon"], n["lat"]) == "FI" for n in (x, y))
    body = await answered(ground.check(collector.store if real and not any(tried) else None, *spots, x["m"], y["m"], in_fi))
    of10, chance = plan.odds(body["margin"])
    body = {**body, "given": [not n["key"] or n["key"] in survey.heights for n in (x, y)], "tried": tried, "assumed": ground.HEIGHT, "a": x, "b": y, "of10": of10, "chance": chance, "what": logic.standing(body),
            "owned": [bool(n["key"]) and owners.owned(n["key"]) for n in (x, y)], "changes": [survey.changes(n["key"]) if n["key"] else [] for n in (x, y)]}
    out = collector.directed() if real else {}
    there, back = logic.leg(out, x["key"], y["key"]), logic.leg(out, y["key"], x["key"])
    return {**body, "there": there, "back": back, "kind": logic.hill(there, back, body, judged(x["key"], y["key"])) if real else "planned"}


def standing_relays():
    """Relays a new one could talk to: active, with a position, and not known to be down."""
    return {k: (n["lat"], n["lon"]) for k, n in collector.nodes.items() if drawable(n) and n["status"] != "down"}


@app.get("/api/plan")
async def plan_place(at: str, h: Mast = ground.HEIGHT):
    """Which relays would probably hear a new one at this place. The place is not kept anywhere."""
    got = await answered(plan.neighbours(point(at), h, standing_relays(), survey.height))
    return {**got, "links": [{**x, **detail.brief(collector, x["key"])} for x in got["links"]], "assumed": ground.HEIGHT, "reach": plan.REACH}


@app.get("/api/between")
async def plan_between(a: str, b: str, h: Mast = ground.HEIGHT):
    """Places where one new relay would join two that do not hear each other, and relays that already do."""
    x, y = end(a, 0), end(b, 0)
    if not (x["key"] and y["key"]) or x["key"] == y["key"]:
        raise HTTPException(400, "Choose two different relays.")
    got = await answered(plan.between((x["lat"], x["lon"]), (y["lat"], y["lon"]), x["m"], y["m"], h, finnish(x["key"], y["key"])))
    out = collector.directed()

    usable = {k for k in collector.reach_wanted() if collector.nodes[k]["status"] != "down"} | {x["key"], y["key"]}
    chain = logic.find_route(out, x["key"], y["key"], usable)
    solid = chain and len(chain) > 2 and all(logic.leg(out, p, q)["strength"] != "rarely" for p, q in zip(chain, chain[1:]))
    joined = [{**detail.brief(collector, j["key"]), "weak": j["weak"] and {"a": detail.brief(collector, j["weak"][0])["name"], "b": detail.brief(collector, j["weak"][1])["name"], "n": j["weak"][2]}}
              for j in logic.joins(out, x["key"], y["key"], standing_relays())]
    return {**got, "a": x, "b": y, "heard": {"there": out.get(x["key"], {}).get(y["key"], 0), "back": out.get(y["key"], {}).get(x["key"], 0)},
            "chain": [detail.brief(collector, k) for k in chain] if solid else None, "joined": joined[:5]}


def site(request):
    """The address people use, without the last slash."""
    return (os.environ.get("BASE_URL") or str(request.base_url)).rstrip("/")


def preview(base, path, title, text, image, alt):
    """What chat programs and social sites read (https://ogp.me). They need whole addresses, so the page cannot carry these ready-made."""
    rows = [("property", "og:type", "website"), ("property", "og:site_name", "Kuvastin"), ("property", "og:locale", "en_GB"), ("property", "og:title", title),
            ("property", "og:description", text), ("property", "og:url", base + path), ("property", "og:image", base + image), ("property", "og:image:type", "image/png"),
            ("property", "og:image:width", card.WIDE), ("property", "og:image:height", card.HIGH), ("property", "og:image:alt", alt), ("name", "twitter:card", "summary_large_image")]
    return "".join(f'<meta {kind}="{name}" content="{html.escape(str(value))}">\n' for kind, name, value in rows)


@app.api_route("/", methods=["GET", "HEAD"])
@app.api_route("/index.html", methods=["GET", "HEAD"])
def home(request: Request):
    page = (ROOT / "web" / "index.html").read_text()
    text = "Is my MeshCore radio working? Plain answers for relay owners and companion users."
    return HTMLResponse(page.replace("<!-- preview -->\n", preview(site(request), "/", "Kuvastin", text, "/card.png", f"Kuvastin. {text}")))


@app.api_route("/r/{key}.png", methods=["GET", "HEAD"])
def share_picture(key: str):
    n = find(key)
    if n["role"] not in ("repeater", "room"):
        raise HTTPException(404, "Only relays have a page to share.")
    kind = "Room server, also relays" if n["role"] == "room" else "Relay (repeater)"
    status = n["status"] if n["status"] in card.TONE else "unknown"
    return Response(card.draw(status, n["name"], n["headline"], n["reason"], f"{kind}. Checked {detail.when(collector.last_ok or time.time())}."), media_type="image/png", headers={"Cache-Control": "public, max-age=900"})


@app.api_route("/r/{key}", methods=["GET", "HEAD"])
def share(key: str, request: Request):
    """The address to share: chat programs read its title and text for their preview, people land on the relay's page."""
    n = find(key)
    if n["role"] not in ("repeater", "room"):
        raise HTTPException(404, "Only relays have a page to share.")
    link, checked = f"/#/node/{n['key']}", detail.when(collector.last_ok or time.time())
    title, text = f"{n['name']}: {n['headline'].lower()}", f"{n['reason']} Checked {checked}."
    tags = preview(site(request), f"/r/{n['key']}", title, text, f"/r/{n['key']}.png?v={int(collector.last_ok or 0) // 900}", f"{n['headline']}. {text}")
    return HTMLResponse(f'<!doctype html><html lang="en" prefix="og: https://ogp.me/ns#"><meta charset="utf-8"><title>{html.escape(title)}</title><meta name="description" content="{html.escape(text)}">{tags}'
                        f'<link rel="icon" href="/favicon.ico" sizes="32x32"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png">'
                        f'<meta name="robots" content="noindex"><meta http-equiv="refresh" content="0;url={link}"><p><a href="{link}">{html.escape(title)}</a></p></html>')


@app.get("/api/whatif")
def what_if(off: str = "", country: str = Query("FI", min_length=2, max_length=5)):
    """Who loses every known path when these relays fail together, and the relays that matter most in a country."""
    gone = [find(k)["key"] for k in off.split(",") if k][:50]
    relays = [n for n in collector.nodes.values() if drawable(n) and (country == "all" or n["country"] == country)]
    busy = sorted(relays, key=lambda n: -(n.get("relay_count_24h") or 0))[:20]
    weighty = sorted((n for n in relays if n.get("cut")), key=lambda n: -len(n["cut"]))[:20]
    lost = logic.cut_by(collector.graph, gone)

    def row(n):
        return {**slim(n), "cuts": len(n.get("cut") or [])}
    return {**state(), "off": [row(collector.nodes[k]) for k in gone], "lost": [slim(collector.nodes[k]) for k in lost if k in collector.nodes],
            "busiest": [row(n) for n in busy], "weighty": [row(n) for n in weighty]}


@app.get("/api/surprises")
def surprises():
    """Relays that get through where the calculation says no: their real antenna height is worth asking for."""
    out, links = collector.directed(), []
    for a, b in known_links():
        g = survey.of(a, b)
        if g and min(out.get(a, {}).get(b, 0), out.get(b, {}).get(a, 0)) >= 10:
            links.append((a, b, g["margin"]))
    return {"assumed": ground.HEIGHT, "relays": [{**slim(collector.nodes[k]), "with": [detail.brief(collector, x) for x in odd], "works": works, "height": survey.height(k), "given": k in survey.heights}
                                                 for k, odd, works in logic.better_than_ground(links)]}


@app.get("/api/drives")
async def latest_drives(hours: Annotated[int, Query(ge=1, le=168)] = 24):
    try:
        got = await drives.latest(hours)
    except Exception as e:
        logging.getLogger("status-site").warning("latest drives not read: %s", type(e).__name__)
        raise HTTPException(502, "CoreScope did not answer. Try again in a few minutes.") from None
    names = {k for d in got["drives"] for k in d["first"]}
    has = {n: bool(len(companions(n)) == 1 or detail.message_rows(collector, n, 1)) for n in {d["name"] for d in got["drives"]}}
    for d in got["drives"]:
        d["page"] = has[d["name"]]        # some radios only wardrive: never announced, never chatted, so we have no page for them
    return {**state(), "hours": hours, **got, "names": {k: detail.brief(collector, k) for k in names}}


@app.get("/api/drive")
async def drive_pings(name: Annotated[str, Query(min_length=1, max_length=64)], start: int, end: int, channel: Annotated[str, Query(max_length=40)] = "#wardriving"):
    """What the mesh heard of one radio's messages in one channel. The reader's GPS track is lined up with it in the browser and never sent here.
    Everything in the answer is public on CoreScope already."""
    if not 0 <= end - start <= drive.LONGEST:
        raise HTTPException(422, "CoreScope keeps 7 days, so the track may not cover more than that.")
    listed = {x["name"] for x in collector.raw.get("channels", {}).get("channels") or []}
    if channel not in listed:
        raise HTTPException(404, "CoreScope does not list a channel with that name.")
    try:
        rows = await drives.of(name, channel, start, end)
    except Exception as e:
        logging.getLogger("status-site").warning("channel for a drive not read: %s", type(e).__name__)
        raise HTTPException(502, "CoreScope did not answer. Try again in a few minutes.") from None
    keys = {k for r in rows for k in (*r["first"], *r["direct"])}
    return {**state(), "channel": channel, "pings": rows, "relays": {k: detail.brief(collector, k) for k in keys}}


@app.get("/api/channels")
def channels():
    kept = {r["channel"]: r for r in collector.store.rows("SELECT channel, COUNT(*) n, COUNT(DISTINCT sender) people, MAX(t) last FROM message GROUP BY channel")}
    listed = collector.raw.get("channels", {}).get("channels") or []
    machine = [{"name": c["name"], "last": logic.ts(c.get("lastActivity")), "total": c.get("messageCount")} for c in listed if c["name"] in MACHINE_CHANNELS]
    return {**state(), "channels": sorted(({"name": k, "n": r["n"], "people": r["people"], "last": r["last"]} for k, r in kept.items()), key=lambda x: -x["last"]),
            "machine": sorted(machine, key=lambda x: -(x["last"] or 0))}


@app.get("/api/channel")
def channel(name: str):
    rows = collector.store.rows("SELECT id,t,sender,text,hops,stations,repeats,scope FROM message WHERE channel=? ORDER BY t DESC LIMIT 600", name)
    keys = {}
    for n in collector.nodes.values():
        if n["role"] == "companion":
            keys.setdefault(n["name"].strip().lower(), []).append(n["key"])
    for r in rows:
        r["stations"] = len(json.loads(r["stations"]))
        hit = keys.get(r["sender"].strip().lower(), [])
        r["key"] = hit[0] if len(hit) == 1 else None
    return {**state(), "name": name, "threads": logic.threads(rows)}


@app.get("/api/content")
def texts():
    return {"firmware": content("firmware.json"), "tips": content("tips.json") or []}


@app.get("/feed/{key}.xml")
def feed(key: str, request: Request):
    n = find(key)
    base = site(request)
    link = f"{base}/#/node/{n['key']}"
    rows = collector.store.rows("SELECT id,t,kind,text FROM event WHERE key=? ORDER BY t DESC LIMIT 50", n["key"])
    items = "".join(f"<entry><id>{base}/feed/{n['key']}/{e['id']}</id><title>{escape(n['name'] + ': ' + e['text'])}</title>"
                    f"<updated>{detail.iso(e['t'])}</updated><link href=\"{escape(link)}\"/><summary>{escape(e['text'])}</summary></entry>" for e in rows)
    updated = detail.iso(rows[0]["t"] if rows else collector.last_ok or time.time())
    return Response(f'<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom"><id>{base}/feed/{n["key"]}</id>'
                    f"<title>{escape(n['name'])} status</title><updated>{updated}</updated><author><name>Kuvastin</name></author>"
                    f'<link href="{escape(link)}"/>{items}</feed>', media_type="application/atom+xml")


app.mount("/api/v1", api.build(collector, survey, VERSION, known_links, hill, servers))
app.mount("/", StaticFiles(directory=ROOT / "web", html=True), name="web")
