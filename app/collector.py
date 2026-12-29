"""Reads the public data of CoreScope servers (ours every five minutes, the neighbours' less often) and keeps the latest picture in memory, history in SQLite."""
import asyncio
import datetime as dt
import json
import logging
import os
import statistics
import time
from urllib.parse import quote
from zoneinfo import ZoneInfo

import httpx

from . import AGENT, logic, notify, own
from .sources import MAIN, SLOW_EVERY, SOURCES

log = logging.getLogger("status-site")
EVERY = 300
MESSAGE_DAYS = 7
REACH_EVERY = 6 * 3600      # each relay's link counts cover 7 days, so four readings a day are plenty
HOMES = {s.id: s.home for s in SOURCES.values()}
HELSINKI = ZoneInfo("Europe/Helsinki")
MACHINE_CHANNELS = {"#wardriving", "#telemetry", "#test", "#testing", "#bot", "#ping", "#parrot"}
FEEDS = {"nodes": "/nodes?limit=5000", "observers": "/observers", "graph": "/analytics/neighbor-graph", "mqtt": "/mqtt/status",
         "metrics": "/observers/metrics/summary", "clock": "/nodes/clock-skew", "channels": "/channels"}


class Collector:
    def __init__(self, store):
        self.store = store
        self.http = httpx.AsyncClient(timeout=60, headers={"User-Agent": AGENT})
        self.gates = {s: asyncio.Semaphore(3 if s == MAIN else 2) for s in SOURCES}
        self.cache, self.locks = {}, {}
        self.raw = {}
        self.nodes, self.stations, self.clock = {}, {}, {}
        self.main_nodes = []
        self.graph, self.edges = {}, []
        self.last_ok, self.error, self.feed = None, "Starting up.", "Starting up: the first reading takes a few seconds."
        self.busy_limit = self.noise_median = None
        self.flipped = []
        self.others = {}            # what the neighbours' servers told last: {server: {"nodes", "clock", "stations", "edges", "mqtt", "t"}}
        self.other_errors = {}
        self.reach = {(r["src"], r["key"]): (r["t"], json.loads(r["json"])) for r in store.rows("SELECT src,key,t,json FROM reach_by")}
        self.directed_cache = self.report_cache = None

    async def get(self, path, src=MAIN):
        async with self.gates[src]:
            r = await self.http.get(f"{SOURCES[src].url}/api{path}")
        r.raise_for_status()
        if "json" not in r.headers.get("content-type", ""):
            raise ValueError(f"{path}: CoreScope answered with a web page, not data")   # its way of saying 'no such address'
        return r.json()

    async def cached(self, path, src=MAIN):
        """Shared by all visitors: one request per address per five minutes, per hour for servers that need seconds to answer."""
        ttl, address = (EVERY if SOURCES[src].pause else 3600), path
        path = (src, address)
        hit = self.cache.get(path)
        if hit and time.time() - hit[0] < ttl:
            return hit[1]
        async with self.locks.setdefault(path, asyncio.Lock()):
            hit = self.cache.get(path)
            if hit and time.time() - hit[0] < ttl:
                return hit[1]
            data = await self.get(address, src)
            if len(self.cache) > 600:
                for old in sorted(self.cache, key=lambda k: self.cache[k][0])[:200]:
                    self.cache.pop(old)
                    self.locks.pop(old, None)
            self.cache[path] = (time.time(), data)
            return data

    async def run(self):
        first = [asyncio.create_task(self.read_other(src)) for src in SOURCES if src != MAIN]
        await asyncio.wait(first, timeout=45)            # so that the first picture is not judged on half the evidence
        while True:
            started = time.time()
            try:
                await self.poll()
            except Exception as e:                       # keep polling, but say so on the page and in the log
                self.error = f"{type(e).__name__}: {e}"
                log.exception("poll failed")
            self.feed = self.feed_problem()
            await asyncio.sleep(max(30, EVERY - (time.time() - started)))

    async def follow(self, src):
        """Keeps one neighbour's server up to date at its own pace. run() makes the first reading."""
        while True:
            await asyncio.sleep(SOURCES[src].every)
            await self.read_other(src)

    async def read_other(self, src):
        old = self.others.get(src, {})
        try:
            nodes = (await self.get("/nodes?limit=5000", src)).get("nodes") or []
            if len(nodes) < 0.5 * len(old.get("nodes", [])) or not nodes:
                raise ValueError(f"only {len(nodes)} nodes returned; ignoring this reading")
            new = {**old, "nodes": nodes, "mqtt": await self.get("/mqtt/status", src), "t": time.time()}
            self.others[src] = new
            self.other_errors.pop(src, None)
            if time.time() - old.get("slow_t", 0) > SLOW_EVERY:
                clock, stations, graph = [await self.get(p, src) for p in ("/nodes/clock-skew", "/observers", "/analytics/neighbor-graph")]
                self.others[src] = {**new, "slow_t": time.time(), "clock": clock or [], "stations": stations.get("observers") or [], "edges": graph.get("edges") or []}
        except Exception as e:
            self.other_errors[src] = f"{type(e).__name__}: {e}"
            log.warning("server %s not read: %s: %s", src, type(e).__name__, e)

    def reach_wanted(self, src=None):
        """Active relays of the Nordics and Baltics whose links we read: on one server, or on any."""
        return [k for k, n in self.nodes.items() if n["role"] in ("repeater", "room") and not n.get("gone") and n["country"] != "other"
                and n["headline"] != "Long silent" and (src in n["servers"] if src else any(SOURCES[s].pause for s in n["servers"]))]

    def save_reach(self, key, data, src=MAIN):
        links = [[x["pubkey"].lower(), x.get("we_hear") or 0, x.get("they_hear") or 0] for x in data.get("links") or []]
        self.reach[src, key] = (int(time.time()), links)
        self.directed_cache = self.report_cache = None
        with self.store.lock, self.store.db:
            self.store.db.execute("INSERT OR REPLACE INTO reach_by VALUES(?,?,?,?)", (src, key, int(time.time()), json.dumps(links)))

    def directed(self):
        """Who hears whom, by direction, from all readings of the last two days."""
        if self.directed_cache is None:
            fresh = time.time() - 2 * logic.DAY
            links = {}
            for (_, k), (t, x) in list(self.reach.items()):        # two servers overhear many of the same packets: logic.directed keeps the larger count, it never adds
                if t > fresh:
                    links.setdefault(k, []).extend(x)
            self.directed_cache = logic.directed(links)
        return self.directed_cache

    def report(self):
        if self.report_cache is None:
            self.report_cache = logic.link_report(self.directed())
        return self.report_cache

    def troubles(self, n):
        if n["role"] not in ("repeater", "room") or n.get("blind"):
            return []
        return logic.troubles(n, self.report(), self.clock.get(n["key"]), self.stations.get(n["key"]), self.noise_median)

    async def crawl(self, src):
        """One relay's links at a time, oldest reading first. Backs off when the server says it is busy."""
        while True:
            pause = SOURCES[src].pause
            due = [k for k in self.reach_wanted(src) if time.time() - self.reach.get((src, k), (0,))[0] > REACH_EVERY]
            if self.blind(src) or not due:
                pause = 60
            else:
                key = min(due, key=lambda k: self.reach.get((src, k), (0,))[0])
                try:
                    self.save_reach(key, await self.get(f"/nodes/{self.nodes[key]['public_key']}/reach", src), src)
                except Exception as e:
                    log.warning("links of %s not read from %s: %s: %s", self.nodes[key]["name"], src, type(e).__name__, e)
                    if getattr(getattr(e, "response", None), "status_code", None) == 404:
                        self.save_reach(key, {}, src)       # known to the node list but without link data: ask again next round
                    else:
                        pause = 60
            await asyncio.sleep(pause)

    def blind(self, src):
        """Why a server cannot be used to judge silence right now, or None."""
        if src == MAIN:
            return self.feed
        o = self.others.get(src)
        if not o:
            return logic.feed_problem(None, time.time(), None, None, f"the CoreScope server of {SOURCES[src].name}")
        newest = max((logic.last_sign(n) or 0 for n in o["nodes"]), default=None)
        return logic.feed_problem(o["mqtt"], time.time(), o["t"], newest, f"the CoreScope server of {SOURCES[src].name}", max(3 * logic.HOUR, 3 * SOURCES[src].every))

    def feed_problem(self):
        newest = max((logic.last_sign(n) or 0 for n in self.main_nodes), default=None)
        return logic.feed_problem(self.raw.get("mqtt"), time.time(), self.last_ok, newest)

    async def poll(self):
        now, problem = time.time(), None
        try:
            await self.read_main(now)
        except Exception as e:                           # the neighbours' servers may still hear our relays
            problem = e
        if self.main_nodes:
            await asyncio.to_thread(self.build, now)
            await self.alert()
        if problem:
            raise problem

    async def read_main(self, now):
        names = list(FEEDS)
        results = await asyncio.gather(*(self.get(FEEDS[n]) for n in names))
        fresh = dict(zip(names, results))
        nodes = fresh["nodes"].get("nodes") or []
        if len(nodes) < 0.5 * len(self.main_nodes) or not nodes:
            raise ValueError(f"CoreScope returned only {len(nodes)} nodes; ignoring this reading")
        self.raw, self.main_nodes = fresh, nodes
        self.last_ok, self.error = now, None
        await self.read_messages(fresh["channels"].get("channels") or [], now)      # first: chat tells whether companions get through

    def side_data(self):
        """Stations, clocks and links from all servers; ours comes first where two know the same thing."""
        stations = {o["id"].lower(): {**o, "src": MAIN} for o in self.raw["observers"].get("observers") or []}
        for m in self.raw["metrics"].get("observers") or []:
            stations.get(m["observer_id"].lower(), {})["metrics"] = m
        clock = {c["pubkey"].lower(): c for c in self.raw["clock"] or []}
        edges = {}
        for e in self.raw["graph"].get("edges") or []:
            edges[tuple(sorted((e["source"].lower(), e["target"].lower())))] = e
        for src, o in self.others.items():
            for x in o.get("stations", []):
                stations.setdefault(x["id"].lower(), {**x, "src": src})
            for c in o.get("clock", []):
                have = clock.get(c["pubkey"].lower())
                if not have or (c.get("lastObservedTS") or 0) > (have.get("lastObservedTS") or 0) + logic.DAY:
                    clock[c["pubkey"].lower()] = c
            for e in o.get("edges", []):
                k = tuple(sorted((e["source"].lower(), e["target"].lower())))
                have = edges.get(k)
                if not have or have.get("ambiguous") or (not e.get("ambiguous") and (e.get("weight") or 0) > (have.get("weight") or 0)):
                    edges[k] = e
        self.stations, self.clock, self.edges = stations, clock, list(edges.values())

    def gather(self, now):
        """{key: record} of everything the servers list now, plus what we remember and they no longer list."""
        views = {}
        for n in self.main_nodes:
            views.setdefault(n["public_key"].lower(), {})[MAIN] = n
        for src, o in self.others.items():
            for n in o["nodes"]:                         # people's companions abroad are none of our business
                if n["role"] in ("repeater", "room") and now - (logic.last_sign(n) or 0) < logic.LONG:
                    views.setdefault(n["public_key"].lower(), {})[src] = n
        current = {k: {**logic.merge(v, HOMES), "key": k} for k, v in views.items()}
        for row in self.store.rows("SELECT key, json FROM node"):
            if row["key"] not in current:
                old = json.loads(row["json"])
                old.setdefault("servers", {MAIN: None})
                old.setdefault("src", MAIN)
                old["gone"] = all(s == MAIN or s in self.others for s in old["servers"])      # a server we have not reached yet proves nothing
                old["relay_count_24h"] = old["relay_count_1h"] = 0
                current[row["key"]] = old
        return current

    def build(self, now):
        self.side_data()
        current = self.gather(now)
        relays = {k for k, n in current.items() if n["role"] in ("repeater", "room") and not n.get("gone")}
        graph = logic.build_graph(self.edges, relays)
        busy = {}
        for k in relays:
            if current[k].get("relay_count_24h"):
                busy.setdefault(current[k]["country"], []).append(current[k]["relay_count_24h"])
        limits = {c: sorted(x)[int(len(x) * 0.9)] for c, x in busy.items() if len(x) >= 20}
        noise = [o["noise_floor"] for o in self.stations.values() if o.get("noise_floor")]
        self.noise_median = statistics.median(noise) if noise else None
        self.feed = self.feed_problem()
        blind = {src: self.blind(src) for src in SOURCES}
        remembered = {}
        for r in self.store.rows("SELECT a,b FROM edge"):
            remembered.setdefault(r["a"], []).append(r["b"])
            remembered.setdefault(r["b"], []).append(r["a"])
        points = logic.cut_points(graph)
        for k, n in current.items():
            n["links"] = len(graph.get(k, ()))
            around = [current[x] for x in graph.get(k) or remembered.get(k, ()) if x in current]
            n["status"], n["headline"], n["reason"], n["blind"] = self.judge(n, now, around, blind)
            if k in relays:
                n["cut"] = logic.cut_off(graph, k) if k in points else []
                n["importance"] = logic.importance(n["links"], n["cut"], n.get("relay_count_24h") or 0, limits.get(n["country"]), logic.COUNTRIES.get(n["country"], "its country"))
            n["since"] = (self.nodes.get(k) or {}).get("since")      # until remember() has compared; without it readers see the status flicker
        self.graph, self.nodes = graph, current
        self.remember(current, now)

    def judge(self, n, now, around, blind):
        """-> (code, headline, reason, blind). A sign of life counts from any server; silence counts only while the relay's own server listens."""
        if n["role"] == "companion":
            return *logic.companion_status(self.companion_seen(n), now, self.feed), bool(self.feed)
        alive = any(now - (logic.last_sign(x) or 0) < 6 * logic.HOUR for x in around) if around else None
        found = logic.repeater_status(n, now, None, alive)
        why = blind.get(n["src"])
        if why and found[0] != "up":
            return *logic.repeater_status(n, now, why, alive), True
        return *found, False

    def companion_seen(self, n):
        said = self.store.rows("SELECT MAX(t) t FROM message WHERE sender=? COLLATE NOCASE", n["name"])
        return logic.latest(logic.last_sign(n), said[0]["t"] if said else None)

    def remember(self, current, now):
        s, day = self.store, dt.datetime.now(HELSINKI).date().isoformat()
        with s.lock, s.db:
            before = {r["key"]: r for r in s.rows("SELECT key,name,status,since,json FROM node")}
            first_run = not before
            self.flipped = []
            fresh = {src for src in self.others if not s.meta(f"seeded_{src}")}      # a server read for the first time brings old news only
            for k, n in current.items():
                old = before.get(k)
                relay = n["role"] in ("repeater", "room")
                status, since = n["status"], int(now)
                if old:
                    was = json.loads(old["json"])
                    if n["blind"]:                                      # our blindness is not the relay's history
                        status, since = old["status"], old["since"]
                    elif old["status"] == status:
                        since = old["since"]
                    elif relay:
                        s.event(now, k, "status-" + status, f"{was.get('headline') or 'Unknown'} → {n['headline']}. {n['reason']}")
                        self.flipped.append((was.get("status"), n))
                    if not n.get("gone"):
                        self.changes(s, now, k, was, n, relay)
                elif not first_run and not fresh & set(n["servers"]):
                    s.event(now, k, "new", "First time we saw it in CoreScope.")
                n["since"] = since
                station = self.stations.get(k)
                n["uptime_secs"] = station.get("uptime_secs") if station else None
                n["fw"] = station.get("firmware") if station else None
                n["mv"] = station.get("battery_mv") if station else None
                if not n.get("gone"):
                    s.db.execute("INSERT OR REPLACE INTO node VALUES(?,?,?,?,?,?,?)",
                                 (k, n["name"], n["role"], status, since, int(now), json.dumps(n)))
                else:
                    s.db.execute("UPDATE node SET status=?, since=? WHERE key=?", (status, since, k))
                if relay and not n["blind"]:
                    passed, skew, mv = n.get("relay_count_24h") or 0, (self.clock.get(k) or {}).get("recentMedianSkewSec"), n["mv"]
                    unmarked = round(100 * (n.get("unscoped_relay_count_24h") or 0) / passed, 1) if passed else None
                    s.db.execute("""INSERT INTO node_day(key,day,polls,good,bad,relayed,links,noise,battery,battery_low,clock,unmarked) VALUES(?,?,1,?,?,?,?,?,?,?,?,?) ON CONFLICT(key,day) DO UPDATE SET polls=polls+1,
                        good=good+excluded.good, bad=bad+excluded.bad, relayed=MAX(relayed,excluded.relayed), links=excluded.links,
                        noise=excluded.noise, battery=excluded.battery, battery_low=MIN(COALESCE(battery_low,excluded.battery_low),COALESCE(excluded.battery_low,battery_low)),
                        clock=COALESCE(excluded.clock,clock), unmarked=excluded.unmarked""",
                                 (k, day, status == "up", status == "down", passed, n["links"], station.get("noise_floor") if station else None, mv, mv, skew, unmarked))
            self.remember_edges(s, now, fresh)
            for src in fresh:
                s.set_meta(f"seeded_{src}", now)
            s.db.execute("DELETE FROM message WHERE t<?", (now - MESSAGE_DAYS * logic.DAY,))
            s.set_meta("last_ok", now)
            if not s.meta("started"):
                s.set_meta("started", now)

    async def alert(self):
        """Mail only for watched relays that went down or came back from down; 'not sure' is not worth a mail."""
        mine = notify.watched()
        news = [(old, n) for old, n in self.flipped if "down" in (old, n["status"])]
        if not mine or not news:
            return
        if notify.storm(sum(n["status"] == "down" and n["country"] == "FI" for _, n in news), sum(n["role"] == "repeater" and n["country"] == "FI" for n in self.nodes.values())):
            log.warning("%d relays went down in one reading: treated as a listening problem, no mail sent", len(news))
            return
        for _, n in news:
            if n["key"] in mine:
                try:
                    await asyncio.to_thread(notify.send, n, n["reason"], os.environ.get("BASE_URL", ""))
                except Exception:
                    log.exception("alert mail for %s failed", n["name"])

    def changes(self, s, now, k, was, n, relay):
        if was.get("name") != n.get("name") and not any(own.CODE.match(x.get("name") or "") for x in (was, n)):        # a code sent to register it is not a new name
            s.event(now, k, "renamed" if relay and was.get("role") in ("repeater", "room") else "renamed-radio", f"Renamed from “{was.get('name')}” to “{n.get('name')}”.")
        if not relay:
            return
        if (was.get("configured_scope") or "") != (n.get("configured_scope") or "") and n.get("configured_scope"):
            s.event(now, k, "scope", f"Region settings changed: {was.get('configured_scope') or 'unknown'} → {n['configured_scope']}.")
        if logic.has_position(was) and logic.has_position(n) and max(abs(was["lat"] - n["lat"]), abs(was["lon"] - n["lon"])) > 0.005:
            s.event(now, k, "moved", "Its announced position changed by more than about 300 m.")
        station = self.stations.get(k) or {}
        up, fw = station.get("uptime_secs"), station.get("firmware")
        if up and was.get("uptime_secs") and up < was["uptime_secs"] - 600:
            s.event(now - up, k, "restarted", f"Restarted (it reports being on for only {logic.span(up)}).")
        mv = station.get("battery_mv")
        if mv and was.get("mv") and mv < logic.LOW_MV <= was["mv"]:
            s.event(now, k, "power", f"Supply voltage fell to {mv / 1000:.2f} V. Under {logic.LOW_MV / 1000:.1f} V is low.")
        if fw and was.get("fw") and fw != was["fw"]:
            s.event(now, k, "firmware", f"Firmware changed: {was['fw']} → {fw}.")

    def remember_edges(self, s, now, fresh):
        known = {(r["a"], r["b"]): r for r in s.rows("SELECT * FROM edge")}
        started = s.meta("edges_started")
        live = {tuple(sorted((a, b))) for a, others in self.graph.items() for b in others}
        if self.feed or not live:
            return
        for a, b in live:
            if (a, b) not in known and started and not fresh & {*self.nodes[a]["servers"], *self.nodes[b]["servers"]}:
                for me, other in ((a, b), (b, a)):
                    s.event(now, me, "gained", f"New neighbour confirmed: {self.nodes[other]['name']}.")
            s.db.execute("INSERT INTO edge VALUES(?,?,?,?) ON CONFLICT(a,b) DO UPDATE SET last=excluded.last", (a, b, int(now), int(now)))
        unread = {src for src in SOURCES if src != MAIN and "edges" not in self.others.get(src, {})}
        for (a, b) in set(known) - live:
            if any(unread & set(self.nodes[k]["servers"]) for k in (a, b) if k in self.nodes):
                continue                                        # the server that knows this link has not been read since our start
            for me, other in ((a, b), (b, a)):
                far = self.nodes.get(other) or {}
                name = far["name"] if far.get("role") in ("repeater", "room") else other[:8]      # it may be somebody's own radio by now: no names of people in a relay's history
                s.event(now, me, "lost", f"Link with {name} not confirmed for 7 days.")
            s.db.execute("DELETE FROM edge WHERE a=? AND b=?", (a, b))
        if not started:
            s.set_meta("edges_started", now)

    async def read_messages(self, channels, now):
        week = now - MESSAGE_DAYS * logic.DAY
        live = [c for c in channels if (logic.ts(c.get("lastActivity")) or 0) > week and c["name"] not in MACHINE_CHANNELS]
        empty = not self.store.rows("SELECT 1 FROM message LIMIT 1")

        async def one(c):
            newest = self.store.rows("SELECT MAX(t) t FROM message WHERE channel=?", c["name"])[0]["t"]
            if newest and (logic.ts(c["lastActivity"]) or 0) < newest - 60:
                return
            data = await self.get(f"/channels/{quote(c.get('hash') or c['name'], safe='')}/messages?limit={1000 if empty else 100}")
            self.save_messages(c["name"], data.get("messages") or [], week)
        done = await asyncio.gather(*(one(c) for c in live), return_exceptions=True)
        for c, r in zip(live, done):
            if isinstance(r, Exception):
                log.warning("channel %s not read: %s", c["name"], r)

    def save_messages(self, channel, messages, oldest):
        with self.store.lock, self.store.db:
            for m in messages:
                t = logic.ts(m.get("first_seen") or m.get("timestamp"))
                if not t or t < oldest or not m.get("sender") or not m.get("text"):
                    continue
                self.store.db.execute("INSERT OR REPLACE INTO message VALUES(?,?,?,?,?,?,?,?,?,?)",
                                      (m["packetHash"], channel, int(t), m["sender"], m["text"], m.get("hops"),
                                       json.dumps(m.get("observers") or []), m.get("repeats") or 0, m.get("scope_name"), m.get("path_hash_size")))
