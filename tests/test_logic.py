import ast
import asyncio
import datetime as dt
import json
import pathlib
import random
import sys
import time

import pytest
from fastapi.testclient import TestClient

from app import detail, ground, logic, notify
from app.collector import Collector
from app.store import Store

NOW = 1_800_000_000


def iso(t):
    return dt.datetime.fromtimestamp(t, dt.timezone.utc).isoformat().replace("+00:00", "Z")


def relay(age, relayed=0, count=100, days=30, **more):
    return {"last_heard": iso(NOW - age), "last_seen": iso(NOW - age), "first_seen": iso(NOW - age - days * logic.DAY),
            "advert_count": count, "relay_count_24h": relayed, **more}


@pytest.mark.parametrize("node,feed,alive,want", [
    (relay(600, 50), None, True, "up"),
    (relay(600, 0), None, True, "up"),
    (relay(12 * 3600, 0, count=24), None, True, "up"),            # announces every 30 h: 12 h of silence is normal
    (relay(35 * 3600, 0, count=24), None, True, "up"),
    (relay(37 * 3600, 0, count=24), None, True, "unsure"),        # 36 h is the most we wait
    (relay(5 * 3600, 0, count=360), None, True, "unsure"),        # announces every 2 h
    (relay(5 * 3600, 0, count=2), None, True, "unsure"),          # rhythm unknown: 3 h
    (relay(5 * logic.DAY, 0), None, True, "down"),
    (relay(5 * logic.DAY, 0), None, False, "unknown"),            # neighbours silent too: do not blame this one
    (relay(5 * logic.DAY, 0), None, None, "unknown"),
    (relay(5 * logic.DAY, 0, count=2), None, True, "unknown"),    # hardly ever heard
    (relay(20 * logic.DAY, 0), None, None, "down"),                # used to be heard, now silent for weeks
    (relay(20 * logic.DAY, 0, count=2), None, None, "unknown"),
    (relay(5 * logic.DAY, 0), "CoreScope is down", True, "unknown"),
])
def test_relay_verdict(node, feed, alive, want):
    assert logic.repeater_status(node, NOW, feed, alive)[0] == want


def test_relaying_counts_as_alive_without_announcements():
    n = relay(5 * logic.DAY, 40) | {"last_relayed": iso(NOW - 60)}
    assert logic.repeater_status(n, NOW)[0] == "up"


def test_silent_companion_is_never_down():
    assert {logic.companion_status(NOW - d * logic.DAY, NOW)[0] for d in (0, 3, 6, 30)} == {"up", "quiet", "unknown"}


def test_cut_off_and_importance():
    edges = [{"source": a, "target": b} for a, b in ("ab", "bc", "cd", "da", "de", "ef", "eg", "ah", "hb")]
    g = logic.build_graph(edges, set("abcdefgh"))
    assert sorted(logic.cut_off(g, "d")) == ["e", "f", "g"]
    assert logic.cut_off(g, "a") == []
    chain = logic.build_graph([{"source": a, "target": b} for a, b in ("xy", "yz")], set("xyz"))
    assert logic.cut_off(chain, "y") == ["x"]        # a tie gives one stable answer
    assert logic.importance(3, ["e", "f", "g"], 5, None)[0] == "critical"
    assert logic.importance(0, [], 5, None)[0] == "unknown"


def test_threads_follow_mentions_and_pauses():
    def m(i, t, who, text):
        return {"id": i, "t": t, "sender": who, "text": text}
    out = logic.threads([m(1, 0, "Ann", "hello"), m(2, 5000, "Bob", "other topic"), m(3, 5100, "Cid", "@[Ann] hi"), m(4, 5200, "Dan", "same?")])
    assert [[x["id"] for x in t["messages"]] for t in out] in ([[1, 3, 4], [2]], [[2], [1, 3, 4]])


def test_prefix_needs_two_bytes_and_one_match():
    keys = ["15ff1b", "15ff99", "15aa00"]
    assert logic.resolve_prefix("15", keys) is None
    assert logic.resolve_prefix("15ff", keys) is None
    assert logic.resolve_prefix("15aa", keys) == "15aa00"


def test_storm_is_not_blamed_on_relays():
    assert notify.storm(40, 270) and not notify.storm(1, 270) and not notify.storm(4, 8)


def test_history_events(tmp_path):
    c = Collector(Store(str(tmp_path / "t.db")))
    now = time.time()

    def node(age):
        return {"public_key": "AB" * 32, "name": "R", "role": "repeater", "lat": 60.2, "lon": 24.9, "advert_count": 500, "relay_count_24h": 9 if age < 100 else 0,
                "first_seen": iso(now - 40 * logic.DAY), "last_seen": iso(now - age), "last_heard": iso(now - age)}
    c.last_ok = now
    c.raw = {"observers": {}, "metrics": {}, "clock": [], "graph": {"edges": [{"source": "ab" * 32, "target": "cd" * 32}]}}
    friend = node(1) | {"public_key": "CD" * 32, "name": "F"}
    for age in (1, 5 * logic.DAY, 1):
        c.main_nodes = [node(age), friend]
        c.build(now)
    kinds = [e["kind"] for e in c.store.rows("SELECT kind FROM event WHERE key=? ORDER BY id", "ab" * 32)]
    assert kinds == ["status-down", "status-up"]
    c.main_nodes = [friend]
    c.build(now)                                        # CoreScope forgets it, we do not
    assert c.nodes["ab" * 32]["gone"]
    assert json.loads(json.dumps(c.nodes["ab" * 32]))["name"] == "R"


def test_other_servers_give_a_second_opinion(tmp_path):
    c = Collector(Store(str(tmp_path / "t.db")))
    now = time.time()

    def node(key, age, lat=60.2, lon=24.9):
        return {"public_key": key * 32, "name": key, "role": "repeater", "lat": lat, "lon": lon, "advert_count": 500, "relay_count_24h": 9 if age < 100 else 0,
                "first_seen": iso(now - 40 * logic.DAY), "last_seen": iso(now - age), "last_heard": iso(now - age)}

    def other(*nodes, t=now):
        return {"nodes": list(nodes), "mqtt": {}, "t": t, "slow_t": t, "clock": [], "stations": [], "edges": []}
    c.last_ok = now
    c.raw = {"observers": {}, "metrics": {}, "clock": [], "graph": {"edges": [{"source": "aa" * 32, "target": "bb" * 32}]}}
    c.main_nodes = [node("aa", 5 * logic.DAY), node("bb", 1)]
    c.build(now)
    assert c.nodes["aa" * 32]["status"] == "down"
    c.others["ee"] = other(node("aa", 1), node("cc", 1, 58.38, 26.72))
    c.build(now)
    assert c.nodes["aa" * 32]["status"] == "up" and c.nodes["aa" * 32]["src"] == "fi"      # Estonia hears it, so it is alive
    assert c.nodes["cc" * 32]["country"] == "EE" and c.nodes["cc" * 32]["src"] == "ee"
    assert not c.store.rows("SELECT 1 FROM event WHERE kind='new'")                        # a new server is not a new relay
    c.others["ee"] = other(node("aa", 5 * logic.DAY), node("cc", 5 * logic.DAY, 58.38, 26.72), t=now - logic.DAY)
    c.build(now)
    n = c.nodes["cc" * 32]
    assert n["status"] == "unknown" and n["blind"] and "Estonia" in n["reason"] and c.troubles(n) == []
    del c.others["ee"]                                                                     # as after a restart: not read yet
    c.build(now)
    assert not c.nodes["cc" * 32]["gone"]


@pytest.mark.parametrize("lat,lon,want", [(60.17, 24.94, "FI"), (59.99, 24.95, "FI"), (60.1, 19.94, "FI"), (59.44, 24.75, "EE"), (58.25, 22.48, "EE"), (56.95, 24.1, "LV"), (57.54, 25.42, "LV"),
                                          (54.69, 25.28, "LT"), (59.33, 18.07, "SE"), (65.82, 24.14, "SE"), (65.85, 24.17, "FI"), (59.91, 10.75, "NO"), (55.68, 12.57, "DK"),
                                          (55.6, 13.0, "SE"), (64.15, -21.94, "IS"), (59.94, 30.31, "other"), (52.52, 13.4, "other"), (48.86, 2.35, "other")])
def test_country(lat, lon, want):
    assert logic.country({"lat": lat, "lon": lon}) == want


def test_cut_points_match_the_slow_way():
    rnd = random.Random(7)
    for _ in range(300):
        nodes = range(rnd.randint(2, 12))
        g = logic.build_graph([{"source": str(rnd.choice(nodes)), "target": str(rnd.choice(nodes))} for _ in range(rnd.randint(1, 16))], {str(x) for x in nodes})
        assert logic.cut_points(g) == {k for k in list(g) if logic.cut_off(g, k)}


# ---------- one-way links and troubles ----------

def test_one_way_needs_a_listener_that_is_heard_and_a_sender_that_hears():
    r = logic.link_report({"a": {"b": 5000, "c": 150, "quiet": 400}, "b": {"c": 300, "a": 3}, "c": {"a": 200, "b": 250}, "deaf": {"b": 700}, "quiet": {"c": 4}})
    assert r["one"] == {("a", "b"): (5000, 3)}         # not a -> quiet: it hardly sends. Not deaf -> b: nobody knows what "deaf" hears
    assert r["two"] == {"a": 1, "b": 1, "c": 2}
    assert logic.link_way(r, "a", "b", 3, 5000) == "out" and logic.link_way(r, "b", "a", 5000, 3) == "in"
    assert logic.link_way(r, "b", "c", 250, 300) == "both" and logic.link_way(r, "deaf", "b", 0, 700) == "thin"
    assert logic.link_report({"a": {"b": 13000, "c": 9000}, "b": {"a": 96, "c": 900}, "c": {"a": 800, "b": 700}})["one"] == {("a", "b"): (13000, 96)}      # 96 is under 2 %


def trouble(report=None, skew=None, station=None, **n):
    base = {"key": "x", "status": "up", "headline": "Working", "reason": "why", "country": "FI", "relay_count_24h": 5}
    return [t["kind"] for t in logic.troubles(base | n, report or {"heard": {}, "hears": {}}, skew and {"recentMedianSkewSec": skew}, station, -110)]


def test_troubles():
    deaf, mute = {"heard": {"x": 500}, "hears": {"x": 2}}, {"heard": {"x": 2}, "hears": {"x": 500}}
    assert trouble() == [] and trouble(status="unsure") == [] and trouble(skew=1800) == []
    assert trouble(status="down", report=deaf) == ["down"]
    assert trouble(report=deaf, relay_count_24h=0) == ["hearing"] and trouble(report=deaf) == []       # passing packets on proves that it hears
    assert trouble(report=mute) == ["hearing"]
    assert trouble(skew=100800) == ["clock"] and trouble(skew=-8e7) == ["clock"]
    assert trouble(configured_scope="#ee") == ["other"] and trouble(configured_scope="#ee", country="EE") == [] and trouble(configured_scope="#ee,#fi") == []
    assert trouble(station={"battery_mv": 3100, "noise_floor": -80}) == ["other", "other"]
    assert trouble(status="unknown", skew=1e6) == [] and trouble(headline="Long silent", status="down") == [] and trouble(gone=True, status="down") == []



def test_region_warning_needs_a_recent_marked_announcement():
    n = {"country": "FI", "configured_scope": "*,#fi,#ee", "default_scope": "#ee"}
    adv = lambda t, route, scope=None: {"first_seen": iso(NOW - t), "route_type": route, "scope_name": scope}
    old_ee, plain, zero_hop = adv(900, 0, "#ee"), adv(60, 1), adv(5, 2)
    assert detail.scope_check(n)["state"] == "ok"                              # CoreScope's stored value alone proves nothing
    assert detail.scope_check(n, [old_ee, plain, zero_hop])["state"] == "ok"
    assert "no region" in detail.scope_check(n, [old_ee, plain])["text"]
    assert detail.scope_check(n, [old_ee, zero_hop])["state"] == "warn"


def test_known_clock_jump_is_recognised():
    assert [logic.clock_jumps(s) for s in (100636, 201205, 301812)] == [1, 2, 3]
    assert [logic.clock_jumps(s) for s in (None, 0, 90, -100663, 108000, 5_000_000)] == [0] * 6


# ---------- routes ----------

def mesh():
    """a -> b -> d is proven; a -> d direct is only a rare catch; nothing is known from d back to b."""
    return logic.directed({"a": [("b", 500, 2000), ("d", 0, 4)], "b": [("a", 1900, 450), ("d", 0, 900)], "c": [("a", 300, 0)]})


def test_link_counts_keep_their_direction():
    out = mesh()
    assert out["a"] == {"b": 2000, "d": 4, "c": 300}          # both ends reported a -> b: the larger count wins
    assert out["b"] == {"a": 500, "d": 900}
    assert "d" not in out


def test_strength_is_relative_to_the_best_listener():
    out = {"x": {"near": 14240, "city": 74, "mid": 900}, "small": {"only": 12}}
    assert [logic.leg(out, "x", k)["strength"] for k in ("near", "city", "mid", "nobody")] == ["often", "rarely", "often", "never"]
    assert logic.leg(out, "small", "only")["strength"] == "sometimes"


def test_route_prefers_proven_links_over_fewer_hops():
    assert logic.find_route(mesh(), "a", "d", {"a", "b", "c"}) == ["a", "b", "d"]
    assert logic.find_route(mesh(), "a", "d", {"a", "c"}) == ["a", "d"]        # b is down: only the rare direct catch is left
    assert logic.find_route(mesh(), "d", "a", {"a", "b", "c"}) is None


def test_route_names_the_weakest_leg_each_way():
    r = logic.judge_route(mesh(), ["a", "b", "d"])
    assert r["weak_there"]["leg"] == 1 and r["weak_there"]["n"] == 900
    assert r["weak_back"] == {"leg": 1, "n": 0, "strength": "never"}


@pytest.mark.parametrize("there,back,down,want", [
    ("often", "sometimes", None, "The links are there"),
    ("often", "rarely", None, "Gets there, the answer may not"),
    ("often", None, None, "Gets there, no known way back"),
    ("rarely", "often", None, "Weak on the way there"),
    ("never", "often", None, "No known way there"),
    (None, "often", None, "No known way there"),
    ("often", "often", "Hill", "Not right now"),
])
def test_route_verdict(there, back, down, want):
    def x(s):
        return s and {"strength": s, "n": 0 if s == "never" else 5, "a": "a", "b": "b"}
    assert logic.route_verdict(x(there), x(back), {"a": "A", "b": "B"}, down)[1] == want


def test_sightings_count_both_directions():
    def p(n, *keys):
        return {"count": n, "hops": [{"pubkey": k.upper()} for k in keys] + [{"prefix": "FF"}]}
    assert logic.sightings([p(3, "a", "x", "b"), p(2, "b", "a"), p(4, "b")], "a", "b") == {"there": 3, "back": 2, "of": 9}


# ---- terrain ----
def test_ground_stretches_and_points():
    z = [10.0] * 101                              # 3 km of flat ground, 30 m apart
    assert ground.stretches(z, 30, 15, 15, 869.618) == []
    z[50] = 40.0
    found = ground.stretches(z, 30, 15, 15, 869.618)
    assert [x for x in found if x[0] == "blocked"] == [["blocked", 50, 50]]
    z[50] = 24.0                                  # one metre under the line: does not block, but too close
    assert ground.stretches(z, 30, 15, 15, 869.618) == [["close", 50, 50]]
    lat, lon = ground.between((60.0, 24.0), (60.0, 26.0), 0.5)
    assert lon == pytest.approx(25) and lat > 60  # the shortest way bends north
    assert ground.apart((60.0, 24.0), (61.0, 24.0)) == pytest.approx(111.2, abs=0.1)


def test_hill_hint_believes_the_packets():
    often, some, never = ({"n": n, "strength": s} for n, s in ((900, "often"), (50, "sometimes"), (0, "never")))
    hidden, clear, far = ({"sight": s, "verdict": v, "km": 10, "top": {"km": 5, "above": 30}, "given": [False, False]} for s, v in ((False, "unreachable"), (True, "reachable"), (True, "unreachable")))
    assert logic.hill(often, some, hidden) == "past"
    assert logic.hill(some, some, hidden) == "maybe" and logic.hill(often, never, hidden) == "end"
    assert logic.hill(some, some, hidden, judged=False) == "unread"
    low = {**hidden, "top": {"km": 1, "above": 12}}
    assert logic.hill(some, some, low) == "low" and logic.hill(some, some, {**low, "given": [True, True]}) == "maybe"
    assert logic.hill(some, never, clear) == "clear" and logic.hill(some, never, far) == "far"
    assert logic.hill(often, often, clear) == "ok" and logic.hill(never, never, hidden) == "unread"
    sea = {"sight": False, "verdict": "unreachable", "km": 165.2, "top": {"km": 77.4, "above": 325}, "given": [False, False]}      # open water: only the curve of the Earth
    assert logic.hill(some, never, sea) == "far"


def test_survey_recalculates_only_what_a_new_height_touches(tmp_path, monkeypatch):
    asked = []

    async def fake(jobs, patience=0):
        asked.append(jobs)
        return [{"verdict": "marginal", "margin_db": 3, "line_of_sight": False, "distance_km": 10, "main_obstruction": {"distance_km": 2, "terrain_m": 50, "above_line_m": 9}} for _ in jobs]
    monkeypatch.setattr(ground, "run", fake)
    monkeypatch.setattr(ground, "tidy", lambda: None)
    s = ground.Survey(Store(str(tmp_path / "x.db")))
    places = {("a", "b"): ((60.0, 24.0), (60.1, 24.0)), ("b", "c"): ((60.1, 24.0), (60.2, 24.0))}
    assert asyncio.run(s.step(places)) == 0 and len(asked[0]) == 2
    asyncio.run(s.step(places))
    assert len(asked) == 1                        # nothing new: nothing asked
    s.set_height("a", 30)
    assert s.of("a", "b")["ha"] == 15 and s.of("a", "b")["given"] == [False, False]      # not recalculated yet: still the old answer
    asyncio.run(s.step(places))
    assert [(j["ha"], j["hb"]) for j in asked[1]] == [(30, 15)]
    assert s.of("a", "b")["top"]["km"] == 2 and s.of("b", "a")["top"]["km"] == 8
    assert s.of("b", "a")["given"] == [False, True]
    again = ground.Survey(s.store)                # after a restart both the heights and the answers are still there
    assert again.height("a") == 30 and again.due(places) == []


def test_real_ridgehop_agrees_with_our_stretches(tmp_path):
    if not pathlib.Path(ground.PROGRAM[3]).exists() or not (ground.TILES / "Copernicus_DSM_COG_10_N60_00_E024_00_DEM.tif").exists():
        pytest.skip("Ridgehop or the height map is not installed here")
    a, b = (60.16, 24.74), (60.19, 24.93)
    [got, bad] = asyncio.run(ground.run([{"a": a, "b": b, "ha": 3, "hb": 3, "full": True}, {"a": a, "b": a, "ha": 3, "hb": 3}]))
    assert "same point" in bad["error"]
    marks = ground.shape(got, a, b, 3, 3)["marks"]
    assert any(m["kind"] == "blocked" for m in marks) is not got["line_of_sight"]
    for o in got["obstructions"]:                 # each of its points lies in one of our stretches, of the same kind
        assert any(m["from"] <= o["distance_km"] <= m["to"] and (m["kind"] == "blocked") == (o["above_line_m"] >= 0) for m in marks)


def test_trees_are_told_from_hills(tmp_path, monkeypatch):
    blocked = {"verdict": "marginal", "margin_db": 3, "line_of_sight": False, "distance_km": 10, "main_obstruction": {"distance_km": 2, "terrain_m": 50, "above_line_m": 9}}
    answer, asked = {}, []

    async def fake(jobs, patience=0):
        asked.append(jobs)
        return [{**blocked, **answer} for _ in jobs]
    monkeypatch.setattr(ground, "run", fake)
    monkeypatch.setattr(ground, "tidy", lambda: None)
    places = {("a", "b"): ((60.0, 24.0), (60.1, 24.0))}
    s = ground.Survey(Store(str(tmp_path / "x.db")))
    asyncio.run(s.step(places))
    assert asked[0][0]["bare"] is False and logic.standing(s.of("a", "b")) is None        # outside Finland: not known
    s.finnish = lambda a, b: True
    answer["bare"] = {"failed": "no network"}                                             # known to be in Finland now, but the model cannot be read
    asyncio.run(s.step(places))
    assert asked[1][0]["bare"] is True and logic.standing(s.of("a", "b")) is None and s.due(places) == []
    now = time.time()
    monkeypatch.setattr(ground.time, "time", lambda: now + 7 * 3600)
    answer["bare"] = {"sight": True, "margin": 20.0, "above": -1.3, "km": 3.0, "z": None}
    asyncio.run(s.step(places))                                                           # tried again later
    assert logic.standing(s.of("a", "b")) == "cover" and s.of("b", "a")["bare"]["km"] == 7 and s.of("a", "b")["bare"]["km"] == 3
    asyncio.run(s.step(places))
    assert len(asked) == 3
    assert logic.standing({"sight": False, "bare": {"sight": False}}) == "ground" and logic.standing({"sight": True, "bare": {"sight": True}}) is None
    s.finnish = lambda a, b: False                                                        # the model does not cover the path
    answer["bare"] = None
    assert len(s.due(places)) == 1 and asyncio.run(s.step(places)) == 0 and s.due(places) == []


def test_real_bare_ground_model():
    if not pathlib.Path(ground.PROGRAM[3]).exists() or not (ground.TILES / "Copernicus_DSM_COG_10_N60_00_E024_00_DEM.tif").exists():
        pytest.skip("Ridgehop or the height map is not installed here")
    a, b = (60.16, 24.74), (60.19, 24.93)
    [got] = asyncio.run(ground.run([{"a": a, "b": b, "ha": 3, "hb": 3, "full": True, "bare": True}]))
    if "failed" in got["bare"]:
        pytest.skip("the National Land Survey's model cannot be read now")
    body = ground.shape(got, a, b, 3, 3)
    assert len(body["z0"]) == len(body["z"]) and sum(body["z0"]) < sum(body["z"])        # bare ground lies lower than treetops
    assert body["bare"]["sight"] is (body["bare"]["above"] <= 0) and "National Land Survey" in body["bare_source"]


# ---- the interface for other programs ----
def test_public_api(tmp_path, monkeypatch):
    monkeypatch.setenv("STATUS_DB", str(tmp_path / "api.db"))
    from app import main
    c, now = main.collector, int(time.time())
    a, b, p = "aa" * 32, "bb" * 32, "cc" * 32

    def node(key, name, role, lat, status="up"):
        return {"key": key, "public_key": key, "name": name, "role": role, "country": "FI", "lat": lat, "lon": 24.9, "status": status, "headline": "Working", "reason": "Heard.", "links": 1,
                "last_heard": "2026-12-24T10:00:00Z", "src": "fi", "servers": {"fi": now}, "since": now}
    monkeypatch.setattr(c, "nodes", {a: node(a, "A", "repeater", 60.2), b: node(b, "B", "repeater", 60.3, "down"), p: node(p, "Person", "companion", 60.25)})
    monkeypatch.setattr(c, "directed_cache", logic.directed({a: [(b, 20, 50), (p, 500, 500)], b: [(p, 500, 500)]}))
    monkeypatch.setattr(c, "report_cache", {**logic.link_report(c.directed_cache), "one": {(a, b): (50, 20)}})
    monkeypatch.setattr(c, "last_ok", now)
    main.survey.found[a, b] = ("[15, 15]", {"verdict": "marginal", "margin": 2.0, "km": 11.1, "sight": False, "top": {"km": 4.0, "ground": 60, "above": 32.0, "at": [24.9, 60.24]}})
    with c.store.lock, c.store.db:
        for k, text in ((a, "one"), (p, "private"), (p, "private"), (b, "two")):
            c.store.db.execute("INSERT INTO event(t,key,kind,text) VALUES(?,?,?,?)", (now, k, "new", text))
    web = TestClient(main.app, base_url="http://localhost:8768")                       # without "with": the background readers stay off
    first = web.get("/api/v1/relays")
    assert [r["name"] for r in first.json()["relays"]] == ["A", "B"]
    assert "Person" not in first.text
    assert len(web.get(f"/api/v1/relays?updated_since={now}").json()["relays"]) == 2 and web.get(f"/api/v1/relays?updated_since={now + 99999999}").json()["relays"] == []
    assert web.get("/api/v1/relays", headers={"If-None-Match": first.headers["etag"]}).status_code == 304
    assert [r["name"] for r in web.get("/api/v1/relays?status=down").json()["relays"]] == ["B"]
    assert first.json()["relays"][0]["network"] == "meshcore" and web.get("/api/v1/relays?network=meshtastic").status_code == 422
    assert web.get("/api/v1/relays?status=dwn").status_code == 422
    [link] = web.get("/api/v1/links?problem=terrain").json()["links"]
    assert link["terrain"]["obstacle"] is None
    assert link["one_way"] == "a_to_b" and link["a_to_b"]["packets"] == 50 and link["terrain"]["hint"] == "hill_in_the_way" and link["terrain"]["antennas_given"] is False
    assert web.get(f"/api/v1/relays/{p}").status_code == 404 and web.get(f"/api/v1/links?relay={p}").status_code == 404
    # A reader that follows `next` gets each event once and is not stuck behind the hidden ones.
    got, after, more = [], 0, True
    while more:
        r = web.get(f"/api/v1/events?after={after}&limit=1").json()
        got, after, more = got + [e["text"] for e in r["events"]], r["next"], r["more"]
    assert got == ["one", "two"] and web.get(f"/api/v1/events?after={after}").json()["next"] == after
    [newest] = web.get("/api/v1/events?limit=1&country=FI").json()["events"]
    assert newest["text"] == "two"
    assert web.get("/api/v1/status").json()["ok"] is (c.feed is None and c.error is None)
    assert web.post("/api/v1/relays").status_code == 405
    assert web.get("/api/v1/status", headers={"Origin": "http://example.org"}).headers["access-control-allow-origin"] == "*"
    # Just started: nobody is told that a relay does not exist, and nobody is moved past events.
    assert web.get(f"/api/v1/events?after={2 ** 70}").status_code == 422 and isinstance(web.get("/api/v1/relays?status=x").json()["detail"], str)
    geo = web.get("/api/v1/relays.geojson").json()["features"]
    assert [f["geometry"]["coordinates"] for f in geo] == [[24.9, 60.2], [24.9, 60.3]]
    text = web.get("/api/v1/metrics?country=FI").text
    assert f'mesh_relay_status{{network="meshcore",country="FI",key="{b}"}} 1\n' in text and p not in text
    monkeypatch.setattr(c, "last_ok", None)
    for path in ("relays", f"relays/{a}", "links", "events?after=0", "metrics", "relays.geojson"):
        r = web.get(f"/api/v1/{path}")
        assert r.status_code == 503 and r.headers["retry-after"] == "30"
    assert web.get("/api/v1/status").json()["stale"] is True


def test_terrain_program_dies_or_network_is_down(tmp_path, monkeypatch):
    worker = tmp_path / "w.py"
    worker.write_text("""import sys, json, os
for n, row in enumerate(sys.stdin):
    if n == 2: os._exit(9)
    print(json.dumps({"n": n, "long": "x" * 200000}), flush=True)
""")
    monkeypatch.setattr(ground, "TILES", tmp_path)
    monkeypatch.setattr(ground, "PROGRAM", (sys.executable, str(worker)))
    got = asyncio.run(ground.run([{}] * 5))
    assert [g.get("n") for g in got] == [0, 1, None, None, None]
    assert "ended with 9" in got[2]["error"] and got[3] == got[4] == {"again": True}
    worker.write_text("import time; time.sleep(60)")
    assert "too slow" in asyncio.run(ground.run([{}], 0.5))[0]["error"]

    good = {"verdict": "marginal", "margin_db": 3, "line_of_sight": False, "distance_km": 10, "main_obstruction": {"distance_km": 2, "terrain_m": 50, "above_line_m": 9}}
    s = ground.Survey(Store(str(tmp_path / "x.db")))
    places = {(f"a{k}", "b"): ((60.0 + k / 100, 24.0), (60.5, 24.0)) for k in range(4)}

    async def crash(jobs, patience=0):
        return [good, {"error": "died"}, {"again": True}, {"again": True}][:len(jobs)]
    monkeypatch.setattr(ground, "run", crash)
    asyncio.run(s.step(places))
    assert len(s.found) == s.done == 1 and len(s.due(places)) == 2         # the culprit waits, the ones behind it come next

    async def offline(jobs, patience=0):
        return [{"error": "URLError", "offline": True}] * len(jobs)
    monkeypatch.setattr(ground, "run", offline)
    with pytest.raises(ConnectionError):
        asyncio.run(s.step(places))
    now = time.time()
    monkeypatch.setattr(ground.time, "time", lambda: now + 700)
    assert len(s.due(places)) == 2                                         # tried again after ten minutes, not after six hours


def test_only_our_own_address_is_served():
    from app import main
    assert TestClient(main.app, base_url="http://evil.example").get("/api/v1/status").status_code == 400


def test_every_check_says_why():
    calls = [x for x in ast.walk(ast.parse(pathlib.Path(detail.__file__).read_text())) if isinstance(x, ast.Call) and getattr(x.func, "id", "") == "check"]
    titles = {x.args[2].value for x in calls}
    assert len(calls) > 20 and titles | {"Your clock"} == set(detail.WHY)
    assert "ignore" in logic.clock_check({"recentMedianSkewSec": 100800})[1] and "ignore" in logic.clock_check({"recentMedianSkewSec": -8e7})[1]
    assert logic.clock_check({"recentMedianSkewSec": -1})[0] == "ok"


def test_a_short_id_seen_abroad_is_no_sign_of_life():
    homes = {"fi": ["FI"], "ee": ["EE"]}
    home = relay(20 * logic.HOUR, 40) | {"lat": 60.2, "lon": 24.9, "last_relayed": iso(NOW - 20 * logic.HOUR)}
    abroad = relay(20 * logic.HOUR, 9) | {"lat": 60.2, "lon": 24.9, "last_relayed": iso(NOW - 60)}
    def status(**more):
        return logic.repeater_status(logic.merge({"fi": home, "ee": {**abroad, **more}}, homes), NOW)[0]
    assert status() == status(last_certain_relay=iso(NOW - 2 * logic.DAY)) == "unsure"
    assert status(last_certain_relay=iso(NOW - 60)) == "up"
    assert logic.merge({"fi": home | {"relay_count_24h": 0}, "ee": abroad}, homes)["relay_count_24h"] == 0


def quiet(gap, other=(), last=0):
    """A week of hourly counts with one gap in the middle and single empty hours."""
    base = NOW // 3600 - 167
    return [{"t": (base + i) * 3600, "n": 3} for i in range(168 - last) if not 100 <= i < 100 + gap and i not in other]


def test_long_silence_needs_a_steady_relay_and_a_working_listener():
    everybody = (NOW, [{x["t"] // 3600 for x in quiet(0)}] * 5)
    got = logic.silences(quiet(10, (20, 50, 51)), NOW, everybody)
    assert [(g["hours"], g["usual"], g["share"]) for g in got] == [(10, 2, 98)] and got[0]["to"] - got[0]["from"] == 36000
    assert logic.silences(quiet(3), NOW, everybody) == []
    assert logic.silences(quiet(10), NOW, (NOW, [{x["t"] // 3600 for x in quiet(10)}] * 5)) == []        # nobody was heard: the listening failed
    assert logic.silences(quiet(10), NOW, (NOW - 100 * 3600, everybody[1])) == []                          # the others not read since
    assert logic.silences(quiet(10, range(0, 90, 2)), NOW, everybody) == []                               # often quiet anyway
    assert logic.silences(quiet(0, last=10), NOW, everybody) == [] == logic.silences([], NOW, everybody)   # not over yet
    spans = logic.overlay([(0, got[0]["to"] + 50, "up")], got)
    assert [x[2] for x in spans] == ["up", "down", "up"] and logic.availability(spans, 0, NOW)["down"] == 36000


def test_counts_come_from_the_relays_own_server():
    v = {"fi": relay(60, 10, unscoped_relay_count_24h=9, public_key="aa", lat=60.2, lon=24.9), "ee": relay(60, 100, unscoped_relay_count_24h=20, public_key="aa", lat=60.2, lon=24.9, last_certain_relay=iso(NOW - 60))}
    n = logic.merge(v, {"fi": ("FI",), "ee": ("EE",)})
    assert (n["relay_count_24h"], n["unscoped_relay_count_24h"]) == (10, 9)
    v["fi"]["relay_count_24h"] = v["fi"]["unscoped_relay_count_24h"] = 0
    assert logic.merge(v, {"fi": ("FI",), "ee": ("EE",)})["relay_count_24h"] == 1             # certain abroad: at least one


def test_an_older_database_gets_the_new_columns(tmp_path):
    import sqlite3
    db = sqlite3.connect(tmp_path / "old.db")
    db.execute("CREATE TABLE node_day(key TEXT, day TEXT, polls INTEGER, good INTEGER, bad INTEGER, relayed INTEGER, links INTEGER, noise REAL, battery INTEGER, PRIMARY KEY(key, day))")
    db.execute("INSERT INTO node_day VALUES('a','2026-12-01',1,1,0,5,2,NULL,4000)")
    db.commit(); db.close()
    for _ in range(2):
        s = Store(tmp_path / "old.db")
    assert s.rows("SELECT relayed,battery,battery_low,clock,unmarked FROM node_day") == [{"relayed": 5, "battery": 4000, "battery_low": None, "clock": None, "unmarked": None}]
