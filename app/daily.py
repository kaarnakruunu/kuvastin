"""Once a day: how loud each listening station heard each relay on the days that are over. CoreScope forgets this after 7 days, and then nobody
can tell any more whether a moved antenna or a new cable helped."""
import asyncio
import datetime as dt
import logging
import statistics
import time
from zoneinfo import ZoneInfo

from . import logic
from .sources import MAIN

log = logging.getLogger("status-site")
HELSINKI = ZoneInfo("Europe/Helsinki")
MOST = 500             # CoreScope sends only the newest 500 readings
PAUSE = 2              # seconds between relays: the server is run by volunteers


def date(t):
    return dt.datetime.fromtimestamp(t, HELSINKI).date()


def midnight(day):
    return dt.datetime(day.year, day.month, day.day, tzinfo=HELSINKI).timestamp()


def by_day(trend, now):
    """CoreScope's single readings -> {(day, station): (readings, middle dB)} for finished days. A day that is only partly in the answer is left out,
    except yesterday: a busy relay fills the 500 readings within hours, and its newest ones still give a fair middle."""
    got, times = {}, [t for x in trend if (t := logic.ts(x.get("timestamp")))]
    if not times:
        return {}
    first = max(now - 7 * logic.DAY, min(times) if len(trend) >= MOST else 0)
    today = date(now)
    for x in trend:
        t = logic.ts(x.get("timestamp"))
        if not t or x.get("snr") is None or not x.get("observer_id"):
            continue
        day = date(t)
        if day < today and (midnight(day) >= first or day == today - dt.timedelta(days=1)):
            got.setdefault((day.isoformat(), x["observer_id"].lower()), []).append(x["snr"])
    return {k: (len(v), round(statistics.median(v), 2)) for k, v in got.items()}


class Signals:
    def __init__(self, collector):
        self.c = collector

    async def follow(self):
        while True:
            try:
                await self.read(time.time())
            except Exception:
                log.exception("daily signals not read")
            await asyncio.sleep(1800 if self.c.nodes else 60)          # right after a start there is nothing to ask about yet

    async def read(self, now):
        c, yesterday = self.c, (date(now) - dt.timedelta(days=1)).isoformat()
        if c.feed or not c.nodes or c.store.meta("signals_read") == yesterday:
            return
        have = {r["key"] for r in c.store.rows("SELECT DISTINCT key FROM signal_day WHERE day=?", yesterday)}         # so that a restart does not begin again
        failed = 0
        for k in [k for k, n in c.nodes.items() if n["role"] in ("repeater", "room") and n["src"] == MAIN and not n.get("gone") and n["headline"] != "Long silent" and k not in have]:
            try:
                got = by_day((await c.get(f"/nodes/{c.nodes[k]['public_key']}/analytics?days=7")).get("snrTrend") or [], now)
                with c.store.lock, c.store.db:
                    c.store.db.executemany("INSERT OR REPLACE INTO signal_day VALUES(?,?,?,?,?)", [(k, day, station, n, snr) for (day, station), (n, snr) in got.items()])
            except Exception as e:
                failed += 1
                log.warning("signals of %s not read: %s: %s", k[:8], type(e).__name__, e)
            await asyncio.sleep(PAUSE)
        if not failed:                                  # otherwise the next round asks again for those that are missing
            with c.store.lock, c.store.db:
                c.store.set_meta("signals_read", yesterday)


def signals(store, key, name, most=3, days=90):
    """The stations that heard it most, and the middle signal of each day kept."""
    since, out = (date(time.time()) - dt.timedelta(days=days)).isoformat(), {}
    for r in store.rows("SELECT day,station,n,snr FROM signal_day WHERE key=? AND day>=? ORDER BY day", key, since):
        out.setdefault(r["station"], []).append({"day": r["day"], "n": r["n"], "snr": r["snr"]})
    best = sorted(out.items(), key=lambda x: -sum(d["n"] for d in x[1]))[:most]
    return [{"key": k, "name": name(k), "days": d} for k, d in best]
