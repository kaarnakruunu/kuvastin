"""Planned relays, antenna heights given by readers, availability, and what happens when several relays fail."""
import asyncio
import json
import types

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app import ground, logic, main, plan
from app.store import Store

NOW = 1_800_000_000


@pytest.mark.parametrize("margin,want", [(55, (8, "likely")), (40, (8, "likely")), (39.9, (5, "possible")), (20, (5, "possible")), (10, (2, "unlikely")), (9.9, (0, "no")), (-30, (0, "no"))])
def test_odds(margin, want):
    assert plan.odds(margin) == want


def test_around_leaves_out_the_far_and_the_same_spot():
    relays = {"far": (62.0, 25.0), "near": (60.21, 25.0), "same": (60.2, 25.0), "mid": (60.4, 25.0)}
    assert [k for _, k, _ in plan.around((60.2, 25.0), relays)] == ["near", "mid"]


def test_plan_never_names_the_place_in_the_log(monkeypatch, caplog):
    async def fails(*_):
        raise RuntimeError("60.1234, 24.5678 is not good")
    monkeypatch.setattr(ground, "run", fails)
    with pytest.raises(ground.Problem):
        asyncio.run(plan.neighbours((60.1234, 24.5678), 15, {"x": (60.2, 24.6)}, lambda k: 15))
    assert "failed" in caplog.text and "60.12" not in caplog.text and "24.56" not in caplog.text


def test_nobody_near_needs_no_calculation(monkeypatch):
    monkeypatch.setattr(ground, "run", None)
    assert asyncio.run(plan.neighbours((60.2, 25.0), 15, {}, None)) == {"ground": None, "tried": 0, "links": []}


@pytest.mark.parametrize("b", [(60.2001, 25.0), (65.0, 25.0)])
def test_between_refuses_too_near_and_too_far(b):
    with pytest.raises(ground.Problem) as e:
        asyncio.run(plan.between((60.2, 25.0), b, 15, 15, 15, False))
    assert e.value.status == 400


@pytest.mark.parametrize("text", ["nan,24", "60", "a,b", "60,24,1", "10,24", "60,60", "inf,24", ""])
def test_point_refuses(text):
    with pytest.raises(HTTPException) as e:
        main.point(text)
    assert e.value.status_code == 400


def test_point_accepts():
    assert main.point("60.17, 24.94") == (60.17, 24.94)


def test_height_log(tmp_path):
    survey = types.SimpleNamespace(store=Store(tmp_path / "s.db"), heights={}, wake=asyncio.Event())
    give, log = (lambda m: ground.Survey.set_height(survey, "k", m)), (lambda: [(x["was"], x["m"]) for x in ground.Survey.changes(survey, "k")])
    assert give(None) is None and log() == []           # nothing given, nothing to write down
    assert give(20) is None and give(20) == 20 and give(35) == 20
    assert log() == [(20, 35), (None, 20)]
    assert give(20) == 35 and give(None) == 20 and "k" not in survey.heights       # undo, and back to the assumed one
    assert log()[0] == (20, None)


def test_changes_per_visitor(monkeypatch):
    monkeypatch.setattr(main, "given_by", {})
    assert all(main.may_change("a", NOW + i) for i in range(main.CHANGES))
    assert not main.may_change("a", NOW + 30) and main.may_change("b", NOW + 30)
    assert main.may_change("a", NOW + logic.HOUR + 1)


def test_timeline_and_availability():
    H = logic.HOUR
    events = [(NOW - 6 * H, "down", "Working → Probably down. Silent."), (NOW - 2 * H, "up", "Probably down → Working. Heard.")]
    spans = logic.timeline(events, "up", NOW - 10 * H, NOW)
    assert spans == [(NOW - 10 * H, NOW - 6 * H, "up"), (NOW - 6 * H, NOW - 2 * H, "down"), (NOW - 2 * H, NOW, "up")]
    assert logic.availability(spans, NOW - 4 * H, NOW) == {"up": 2 * H, "unsure": 0, "down": 2 * H, "unknown": 0}
    assert logic.availability(spans, NOW - 30 * H, NOW - 20 * H) is None
    assert logic.timeline([], "unsure", NOW - H, NOW) == [(NOW - H, NOW, "unsure")]
    assert logic.timeline([(NOW - H, "up", "Something new → Working")], "up", NOW - 2 * H, NOW)[0][2] == "unknown"


def test_cut_by_needs_both():
    ring = {"a": "bd", "b": "ac", "c": "bdx", "d": "ac", "x": "cy", "y": "x"}
    graph = {k: set(v) for k, v in ring.items()}
    assert logic.cut_by(graph, []) == [] and logic.cut_by(graph, ["b"]) == [] and logic.cut_by(graph, ["not there"]) == []
    assert logic.cut_by(graph, ["c"]) == ["x", "y"]
    assert len(logic.cut_by({k: set(v) for k, v in {"a": "bd", "b": "ac", "c": "bd", "d": "ac"}.items()}, ["b", "d"])) == 1


def test_better_than_ground():
    hub = [("hub", x, -12) for x in "abc"] + [("hub", "d", 30), ("a", "e", -12)]
    assert logic.better_than_ground(hub) == [("hub", ["a", "b", "c"], 4)]
    assert logic.better_than_ground(hub[:2]) == [] and logic.better_than_ground([]) == []


@pytest.fixture
def client(monkeypatch):
    rows = {k: {"key": k, "public_key": k, "name": f"<b>{k}</b>", "role": "repeater", "status": "up", "headline": "Working", "reason": "Heard \"now\"."} for k in ("aa", "bb")}
    rows["cc"] = {**rows["aa"], "key": "cc", "role": "companion"}
    monkeypatch.setattr(main, "find", lambda k: rows[k] if k in rows else (_ for _ in ()).throw(HTTPException(404, "No such radio.")))
    return TestClient(main.app, base_url="http://localhost:8768")          # not entered: the collector does not start


def test_share_page_escapes_and_leads_to_the_relay(client):
    r = client.get("/r/aa")
    assert r.status_code == 200 and "<b>" not in r.text and "&lt;b&gt;aa" in r.text and 'content="0;url=/#/node/aa"' in r.text and "&quot;now&quot;" in r.text
    assert client.get("/r/cc").status_code == 404 and client.get("/r/zz").status_code == 404


@pytest.mark.parametrize("url", ["/api/plan?at=10,10", "/api/plan?at=nan,nan"])
def test_plan_refuses(client, url):
    assert client.get(url).status_code == 400


@pytest.mark.parametrize("h", ["0", "301", "x"])
def test_heights_out_of_range(client, h):
    assert client.get(f"/api/plan?at=60.2,25&h={h}").status_code == 422


def test_each_end_has_its_own_height(client, monkeypatch):
    """ha and hb once shared one Query object, and then hb silently took the value of ha."""
    seen = []

    async def check(store, a, b, ha, hb, bare):
        seen.append((store, ha, hb))
        raise ground.Problem(418, "enough")
    monkeypatch.setattr(ground, "check", check)
    for u in ("ha=20", "hb=7", "ha=3&hb=4", ""):
        assert client.get(f"/api/ground?a=60.25,24.85&b=60.3,24.9&{u}").status_code == 418
    assert seen == [(None, 20, 15), (None, 15, 7), (None, 3, 4), (None, 15, 15)]


def test_joining_relay_with_one_weak_direction_is_marked():
    out = {"x": {"good": 5000, "weak": 40}, "y": {"good": 900, "weak": 900}, "good": {"x": 800, "y": 700}, "weak": {"x": 900, "y": 800, "z": 1000}, "few": {"x": 5}}
    got = logic.joins(out, "x", "y", ["x", "y", "weak", "good", "few"])
    assert [(g["key"], g["weak"]) for g in got] == [("good", None), ("weak", ("x", "weak", 40))]
