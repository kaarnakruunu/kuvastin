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


def test_restarts_and_voltage():
    day = lambda mv: [{"day": "2026-12-24", "battery": 4000, "battery_low": mv}]
    others = [0] * 10
    assert insight.power(day(4000), 2, others, NOW) is None and insight.power(day(4000), 9, others[:3], NOW) is None
    both, often, low = insight.power(day(2720), 16, others, NOW), insight.power(day(4100), 5, others, NOW), insight.power(day(2720), 0, others, NOW)
    assert "voltage was low" in both["title"] and "2.72 V on 24 Dec" in both["text"] and often["sure"] == "A hint" and low["measure"]["percent"] == 82


def test_packets_without_a_region():
    fleet = [{"unmarked": x} for x in range(40, 61)]
    got = lambda a, b: insight.regions({"relay_count_24h": b, "unscoped_relay_count_24h": a}, fleet)
    assert got(5, 10) is None and got(90, 100)["state"] == "info" and got(50, 100)["state"] == "ok" and got(0, 100)["measure"]["percent"] == 0


def test_daily_signal_keeps_only_finished_days():
    from app import daily
    noon = daily.midnight(daily.date(NOW)) + 43200
    x = lambda t, snr: {"timestamp": __import__("datetime").datetime.fromtimestamp(t, daily.dt.timezone.utc).isoformat(), "snr": snr, "observer_id": "AB"}
    trend = [x(noon - 3 * 86400, 1), x(noon - 86400, 4), x(noon - 86400 + 60, 6), x(noon - 86400 + 90, 5), x(noon, 9), x(noon - 8 * 86400, 9)]
    got = daily.by_day(trend, noon + 60)
    assert sorted(v for v in got.values()) == [(1, 1), (3, 5)] and {k[1] for k in got} == {"ab"}
    capped = [x(noon - 2 * 86400 + i, 2) for i in range(100)] + [x(noon - 86400 + i, 3) for i in range(400)]
    assert list(daily.by_day(capped, noon + 60).values()) == [(400, 3)] and daily.by_day([], NOW) == {}


def test_the_longest_silence_is_told_and_the_others_counted():
    g = lambda a, h: {"from": NOW - a * 3600, "to": NOW - (a - h) * 3600, "hours": h, "usual": 1, "share": 99}
    got = insight.silence([g(140, 60), g(20, 5)], NOW)
    assert got["title"] == "It was silent for 60 hours" and "apart from 1 shorter silence." in got["text"]
    assert "apart" not in insight.silence([g(20, 5)], NOW)["text"] and insight.silence([], NOW) is None


def test_comparison_relays_survive_a_restart(tmp_path):
    import time
    from types import SimpleNamespace
    from app.store import Store
    c = SimpleNamespace(store=Store(tmp_path / "a.db"))
    assert insight.Peers(c).crowd("x") == (0, [])
    c.store.set_meta("peers", {"t": time.time(), "rows": [{"key": "a", "hours": [{"t": 7200, "n": 1}], "hops": {3: 4}}]})
    again = insight.Peers(c)
    assert again.crowd("x")[1] == [{2}] and again.rows[0]["hops"] == {3: 4}
    c.store.set_meta("peers", {"t": time.time() - 90000, "rows": again.rows})
    assert insight.Peers(c).rows == []
