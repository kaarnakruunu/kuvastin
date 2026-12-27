"""Conclusions and drives: every reading names its reference, and nothing is claimed from too little."""
import asyncio
import json
import time

import pytest

from app import drive, insight

NOW = 1798146000


def week(today, before):
    """Hourly counts: `today` packets in the last 24 h, `before` in each of the six days before."""
    return [{"t": NOW - h * 3600 - 1800, "n": (today if h < 24 else before) / 24} for h in range(168)]


def peers(*changes):
    return [{"key": str(i), "change": c, "hops": {}} for i, c in enumerate(changes)]


def test_normal_day_gives_value_reference_and_percent():
    got = insight.load(week(240, 240), NOW, peers(0, 0, 0, 5, -5))
    assert got["state"] == "ok" and got["measure"]["percent"] == 0 and got["measure"]["ref"] == 240


def test_quiet_relay_is_blamed_only_when_the_others_are_not_quiet():
    alone, together = (insight.load(week(60, 240), NOW, peers(*p)) for p in ((0, 0, 5, -5, 0), (-50, -60, -45, -50, -70)))
    assert alone["state"] == "warn" and alone["measure"]["percent"] == -75
    assert together["state"] == "ok" and "whole mesh" in together["title"]


def test_too_few_packets_give_no_conclusion():
    assert insight.load(week(2, 2), NOW, []) is None
    assert insight.signal([{"name": "a", "count": 3, "now": 5, "snr": 5, "before": 5}]) is None


def test_hop_limit_needs_a_sharp_end_and_others_that_go_further():
    far = [{"hops": {h: 100 for h in range(15)}}] * 6
    assert insight.hop_limit({h: 100 for h in range(8)}, far)["title"] == "It stops messages after 8 hops"
    assert insight.hop_limit({**{h: 100 for h in range(7)}, 7: 3}, far) is None              # fades out: the edge of the mesh
    assert insight.hop_limit({h: 100 for h in range(8)}, [{"hops": {h: 100 for h in range(8)}}] * 6) is None


def test_shared_id():
    r = [{"key": "aa11", "name": "one"}, {"key": "aa22", "name": "two"}, {"key": "bb11", "name": "three"}]
    assert insight.identity("aa11", 1, r)["state"] == "warn" and insight.identity("aa11", 2, r)["state"] == "ok"
    assert insight.identity("aa11", None, r) is None


def packet(sender, t, paths, late=1):
    return {"hash": f"{sender}{t}", "first_seen": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t)), "decoded_json": json.dumps({"sender": sender, "sender_timestamp": t - late, "text": "MM:x"}),
            "observations": [{"observer_id": "FF" * 32, "observer_name": "Station", "snr": 4, "path_json": json.dumps([p[:2] for p in path]), "resolved_path": path} for path in paths]}


def test_ping_reads_the_first_relay_and_prefers_the_radios_clock_only_when_it_is_right():
    a, b = "aa" * 32, "bb" * 32
    got = drive.ping(packet("me", NOW, [[a, b], [b], []]), [a, b])
    assert got["first"] == [a, b] and got["direct"] == {"ff" * 32: 4} and got["t"] == NOW - 1
    assert drive.ping(packet("me", NOW, [[a]], late=9000), [a])["t"] == NOW
    assert drive.ping({"first_seen": None, "decoded_json": "{"}, []) is None


def test_latest_drives_split_on_a_pause():
    a, t = "aa" * 32, int(time.time()) - 7200

    class Fake:
        nodes = {a: {"role": "repeater"}}

        async def get(self, _path):
            return {"packets": [packet("Somebody", t + s, [[a]]) for s in (0, 30, 60, 4000)]}
    got = asyncio.run(drive.Drives(Fake()).latest(24))
    assert got["pings"] == 4 and got["people"] == 1 and [d["n"] for d in got["drives"]] == [1, 3] and got["relays"][a]["n"] == 4
    assert {d["name"] for d in got["drives"]} == {"Somebody"}


def test_one_radio_is_answered_only_for_the_time_of_a_drive():
    a, t = "aa" * 32, int(time.time()) - 7200

    class Fake:
        nodes = {a: {"role": "repeater"}}

        async def get(self, _path):
            return {"packets": [packet("Me", t + s, [[a]]) for s in (0, 30, 4000)] + [packet("Other", t, [[a]])]}
    assert len(asyncio.run(drive.Drives(Fake()).of(" me", "#wardriving", t - 60, t + 60))) == 2


def test_position_in_a_test_message():
    assert drive.told("Me: MM:abc-_12:60.26518,24.53240", "Me") == (60.26518, 24.5324) and drive.told("MM:a:-60.5,-24.5", "Me") == (-60.5, -24.5)
    for no in ("Me: MM:XLuvzBqxWg", "Me: meet at 60.2,24.9", "Me: MM:a:0.0,0.0", "Me: MM:a:99.5,24.5", "", None):
        assert drive.told(no, "Me") is None


def row(t, at=None, first=()):
    return {"t": t, "at": at, "first": list(first), "direct": {}}


def test_route_from_sent_positions_leaves_out_jumps_and_stops_at_holes():
    got = drive.way([row(0, (60.0, 25.0)), row(30, (60.002, 25.0)), row(40), row(60, (61.0, 25.0)), row(90, (60.004, 25.0)), row(2000, (60.1, 25.0))], {})
    assert got["exact"] and got["told"] == 5 and [[p[0] for p in x] for x in got["parts"]] == [[0, 30, 90], [2000]]


def test_rough_route_follows_the_relays_and_does_not_pretend_to_be_exact():
    nodes = {"a": {"lat": 60.0, "lon": 25.0}, "b": {"lat": 60.1, "lon": 25.0}, "nowhere": {}}
    got = drive.way([row(0, first=["a"]), row(30, first=["a", "nowhere"]), row(900, first=["b"])], nodes)
    assert not got["exact"] and [p[1:3] for x in got["parts"] for p in x] == [[60.0, 25.0], [60.1, 25.0]]
    assert drive.way([row(0, first=["nowhere"]), row(5)], nodes)["parts"] == []
    assert not drive.way([row(0, (60.0, 25.0), ["a"]), row(9, first=["a"])], nodes)["exact"]        # one position is not a route


def test_nothing_is_kept_before_the_relays_are_known():
    class Fake:
        nodes = {}
    with pytest.raises(RuntimeError):
        asyncio.run(drive.Drives(Fake()).latest(24))
