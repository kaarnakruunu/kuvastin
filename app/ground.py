"""Does the ground block a radio path? Runs Ridgehop (https://github.com/Joaquincuevas/ridgehop, MIT) and keeps the answers.

Two uses: `check` answers at once for the pair somebody looks at, with the whole height profile; `Survey` works through every
known link in the background and keeps only the worst point of each. Ridgehop runs in ground_worker.py, in its own environment.

Ridgehop's only MeshCore setting is 915 MHz, so its Meshtastic one with the same spreading factor and bandwidth is used,
moved to the Finnish MeshCore frequency.
"""
import asyncio
import contextlib
import json
import logging
import math
import os
import pathlib
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
PROGRAM = ("nice", "-n", "15", str(ROOT / ".venv-ridgehop" / "bin" / "python"), str(ROOT / "app" / "ground_worker.py"))
TILES = ROOT / "data" / "terrain"
VERSION = next(x.split("==")[1].strip() for x in (ROOT / "requirements-ridgehop.txt").read_text().splitlines() if x.startswith("ridgehop=="))
RADIO = {"preset": "meshtastic/EU_868/NARROW_SLOW", "mhz": 869.618}
BARE = "dem10m"              # part of what an answer was made with: Finnish links are also worked out over bare ground
BARE_SOURCE = "National Land Survey of Finland, Elevation model 10 m, read %m/%Y from CSC Paituli, CC BY 4.0"      # the licence asks for the date
HEIGHT = 15                 # metres, assumed for every antenna until somebody gives the real one
NEAR, FAR, WAITING, PATIENCE, KEEP, CHUNK, TILE_BYTES = 0.1, 200, 20, 120, 5000, 100, 2_000_000_000
EARTH, BEND, CLEAR = 6371008.8, 4 / 3, 0.6       # radio bends a little with the Earth (4/3); 60 % of the first Fresnel zone should be free
one_at_a_time, waiting = asyncio.Semaphore(1), 0
log = logging.getLogger("status-site.ground")


class Problem(Exception):
    def __init__(self, status, text):
        super().__init__(text)
        self.status = status


def between(a, b, part):
    """The point `part` (0-1) of the way from a to b along the Earth's surface, as (lat, lon)."""
    la, oa, lb, ob = (math.radians(x) for x in (*a, *b))
    p, q = ((math.cos(la) * math.cos(oa), math.cos(la) * math.sin(oa), math.sin(la)), (math.cos(lb) * math.cos(ob), math.cos(lb) * math.sin(ob), math.sin(lb)))
    angle = 2 * math.asin(min(1, math.dist(p, q) / 2))
    if angle < 1e-9:
        return a
    u, v = math.sin((1 - part) * angle) / math.sin(angle), math.sin(part * angle) / math.sin(angle)
    x, y, z = (u * i + v * j for i, j in zip(p, q))
    return math.degrees(math.atan2(z, math.hypot(x, y))), math.degrees(math.atan2(y, x))


def stretches(z, step, ha, hb, mhz):
    """Where the ground is in the way: [(kind, first, last)], kind "blocked" (above the straight line) or "close" (just under it).

    The same rule as Ridgehop's link.geometry(), which gives only the worst point of each stretch and not where it starts and ends."""
    total, out = (len(z) - 1) * step, []
    for i in range(1, len(z) - 1):
        d = i * step
        room = z[0] + ha + (z[-1] + hb - z[0] - ha) * d / total - z[i] - d * (total - d) / (2 * BEND * EARTH)
        zone = math.sqrt(299.792458 / mhz * d * (total - d) / total)
        kind = "blocked" if room <= 0 else "close" if room < CLEAR * zone else None
        if kind and out and out[-1][0] == kind and out[-1][2] == i - 1:
            out[-1][2] = i
        elif kind:
            out.append([kind, i, i])
    return out


def apart(a, b):
    """Kilometres between two (lat, lon)."""
    la, oa, lb, ob = (math.radians(x) for x in (*a, *b))
    return 2 * EARTH / 1000 * math.asin(math.sqrt(math.sin((lb - la) / 2) ** 2 + math.cos(la) * math.cos(lb) * math.sin((ob - oa) / 2) ** 2))


def brief(got, a, b):
    """The answer in short. `top` is the point furthest above the straight line between the antennas or, when nothing is, the one closest to it."""
    km = got["distance_km"]

    def point(o):
        lat, lon = between(a, b, o["distance_km"] / km)
        return {"km": round(o["distance_km"], 2), "ground": round(o["terrain_m"]), "above": round(o["above_line_m"], 1), "at": [round(lon, 5), round(lat, 5)]}
    body = {"verdict": got["verdict"], "margin": round(got["margin_db"], 1), "km": round(km, 2), "sight": got["line_of_sight"], "top": point(got["main_obstruction"])}
    if (bare := got.get("bare")) and "failed" not in bare:       # the same path without trees and roofs
        body["bare"] = {"sight": bare["sight"], "margin": round(bare["margin"], 1), "above": round(bare["above"], 1), "km": round(bare["km"], 2)}
    return body, point


def shape(got, a, b, ha, hb):
    """The answer with everything the page draws."""
    z, step = got["elevations_m"], got["step_m"]
    n = len(z) - 1
    body, point = brief(got, a, b)
    z0 = got["bare"]["z"] if "bare" in body else None
    points = [point(o) for o in sorted(got["obstructions"], key=lambda o: o["distance_km"])]
    if z0:
        for p in points:
            p["bare"] = round(z0[min(n, round(p["km"] * 1000 / step))])

    def at(part):
        lat, lon = between(a, b, part)
        return [round(lon, 5), round(lat, 5)]
    marks = []
    for kind, i, j in stretches(z, step, ha, hb, got["radio"]["frequency_mhz"]):
        i, j = i - 0.5, j + 0.5
        parts = max(1, round((j - i) / 20))
        marks.append({"kind": kind, "from": round(i * step / 1000, 3), "to": round(j * step / 1000, 3), "line": [at((i + (j - i) * k / parts) / n) for k in range(parts + 1)]})
    r = got["radio"]
    return {**body, "ha": ha, "hb": hb, "points": points, "marks": marks,
            "z": [round(x, 1) for x in z], "z0": z0 and [round(x, 1) for x in z0], "step": step, "line": [at(k / 32) for k in range(33)], "warnings": r.get("warnings") or [],
            "radio": {"mhz": r["frequency_mhz"], "sf": r["spreading_factor"], "khz": r["bandwidth_khz"], "dbm": r["tx_power_dbm"], "gain": r["antenna_gain_a_dbi"]},
            "version": VERSION, "source": got["attribution"], "bare_source": time.strftime(BARE_SOURCE) if z0 else None}


async def run(jobs, patience=PATIENCE):
    """One answer per job, in order. A job that fails gives {"error": ...}. When the program itself dies or is too slow, the job it was
    working on gets the blame and the ones after it {"again": True}; what was finished is kept."""
    TILES.mkdir(parents=True, exist_ok=True)
    p = await asyncio.create_subprocess_exec(*PROGRAM, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE, limit=1 << 24,        # one answer with a whole height profile is a long line
                                             env={"PATH": "/usr/bin:/bin", "HOME": os.environ.get("HOME", "/"), "RIDGEHOP_CACHE": str(TILES), "OPENBLAS_NUM_THREADS": "1"})
    got, why = [], ""

    async def feed():
        with contextlib.suppress(BrokenPipeError, ConnectionResetError):       # it died: the missing answers tell
            p.stdin.write("".join(json.dumps({**RADIO, **j}) + "\n" for j in jobs).encode())
            await p.stdin.drain()
            p.stdin.close()

    async def read():
        while line := await p.stdout.readline():
            if line.endswith(b"\n"):
                got.append(json.loads(line))
    others = [asyncio.create_task(feed()), asyncio.create_task(p.stderr.read())]
    try:
        await asyncio.wait_for(read(), patience)
        await asyncio.wait_for(p.wait(), 10)
    except TimeoutError:
        why = f"too slow, stopped after {patience} s"
    finally:                                   # also when the reader leaves or the site stops: never leave it running
        if p.returncode is None:
            p.kill()
            await p.wait()
        others[0].cancel()
    if len(got) < len(jobs):
        err = (await others[1]).decode(errors="replace").strip()[-300:]
        got += [{"error": why or f"the program ended with {p.returncode}: {err}"}] + [{"again": True}] * (len(jobs) - len(got) - 1)
    return got


def tidy():
    """Height maps are 20-40 MB each: keep the newest 2 GB. Half-finished downloads (tmp...) and "no such map" marks older than a day go too."""
    for f in (*TILES.glob("tmp*"), *TILES.glob("*.missing")):
        if f.stat().st_mtime < time.time() - 86400:
            f.unlink(missing_ok=True)
    files, size = sorted(TILES.glob("*.tif"), key=lambda f: -f.stat().st_mtime), 0
    for f in files:
        size += f.stat().st_size
        if size > TILE_BYTES:
            f.unlink(missing_ok=True)


def spot(p):
    return tuple(round(x, 5) for x in p)


@contextlib.asynccontextmanager
async def queue():
    """One calculation for a reader at a time; more than a few waiting means come back later."""
    global waiting
    if waiting >= WAITING:
        raise Problem(503, "Many terrain checks are waiting. Try again in a minute.")
    waiting += 1
    try:
        async with one_at_a_time:
            yield
    finally:
        waiting -= 1


async def check(store, a, b, ha, hb, bare=False):
    """store: None for a planned place, which is nobody's business and so never written down."""
    a, b, far = spot(a), spot(b), apart(a, b)
    if far > FAR:
        raise Problem(400, f"They are {far:.0f} km apart. This check stops at {FAR} km.")
    if far < NEAR:
        raise Problem(400, "They stand in the same place, so there is no ground between them to check.")
    k = json.dumps([VERSION, RADIO, a, b, ha, hb, 3, bare and BARE])

    def kept():
        rows = store.rows("SELECT json FROM ground WHERE k=?", k) if store else None
        return json.loads(rows[0]["json"]) if rows else None
    if old := kept():
        return old
    async with queue():
        if old := kept():                   # someone else asked the same while we waited
            return old
        try:
            [got] = await run([{"a": a, "b": b, "ha": ha, "hb": hb, "full": True, "bare": bare}])
            if "error" in got:
                raise RuntimeError(got["error"])
            body = shape(got, a, b, ha, hb)
        except (TimeoutError, OSError, RuntimeError, ValueError, KeyError) as e:
            log.warning("terrain check failed: %s", type(e).__name__)     # no message: it could name a planned place
            raise Problem(502, "The terrain check did not work just now. The rest of the page is not affected.") from e
        if "failed" in (got.get("bare") or {}):
            log.warning("no bare-ground answer")
            return body                     # good for now, but not kept: the next reader gets another try
        if store:
            with store.lock:
                store.db.execute("INSERT OR REPLACE INTO ground VALUES(?,?,?)", (k, int(time.time()), json.dumps(body)))
                store.db.execute("DELETE FROM ground WHERE k NOT IN (SELECT k FROM ground ORDER BY t DESC LIMIT ?)", (KEEP,))
                store.db.commit()
        tidy()
        return body


class Survey:
    """The worst point on every known link, worked out in the background and again when a relay moves or its antenna height is given."""

    def __init__(self, store, finnish=lambda a, b: False):
        self.finnish = finnish                 # are both ends in Finland, where a bare-ground model exists?
        self.store, self.wake, self.failed = store, asyncio.Event(), {}
        self.heights = {r["key"]: r["m"] for r in store.rows("SELECT key,m FROM height")}
        self.found = {(r["a"], r["b"]): (r["sig"], json.loads(r["json"])) for r in store.rows("SELECT a,b,sig,json FROM ground_link")}
        self.total = self.done = 0

    def height(self, key):
        return self.heights.get(key, HEIGHT)

    def set_height(self, key, m):
        """Gives back what it was before. Every change is written down (what, not who), so that a wrong one can be seen and taken back."""
        was = self.heights.get(key)
        if was == m:
            return was
        with self.store.lock, self.store.db:
            self.store.db.execute("INSERT INTO height_log(t,key,was,m) VALUES(?,?,?,?)", (int(time.time()), key, was, m))
            if m is None:
                self.heights.pop(key, None)
                self.store.db.execute("DELETE FROM height WHERE key=?", (key,))
            else:
                self.heights[key] = m
                self.store.db.execute("INSERT OR REPLACE INTO height VALUES(?,?,?)", (key, m, int(time.time())))
        self.wake.set()
        return was

    def changes(self, key, most=5):
        return self.store.rows("SELECT t,was,m FROM height_log WHERE key=? ORDER BY id DESC LIMIT ?", key, most)

    def of(self, a, b):
        """The answer for a link as seen from a, or None while it is not worked out."""
        x, y = sorted((a, b))
        if (x, y) not in self.found:
            return None
        sig, g = self.found[x, y]
        # The heights this answer was made with: right after somebody gives a new one, the old answer is still the one shown.
        used = dict(zip((x, y), json.loads(sig)[-2:]))
        if a != x:
            g = {**g, "top": {**g["top"], "km": round(g["km"] - g["top"]["km"], 2)}}
            if g.get("bare"):
                g["bare"] = {**g["bare"], "km": round(g["km"] - g["bare"]["km"], 2)}
        return {**g, "ha": used[a], "hb": used[b], "given": [self.heights.get(k) == used[k] for k in (a, b)]}

    def due(self, places):
        """Links without a valid answer. Ones that had an answer come first (a height or a place changed), then region by region, to load each height map once."""
        out = []
        for (x, y), (p, q) in places.items():
            sig = json.dumps([f"{VERSION}+{BARE}" if self.finnish(x, y) else VERSION, RADIO, p, q, self.height(x), self.height(y)])
            old = self.found.get((x, y))
            if (not old or old[0] != sig) and self.failed.get((x, y, sig), 0) < time.time():
                out.append((old is None, math.floor(p[0]), math.floor(p[1]), x, y, p, q, sig))
        return sorted(out)

    async def step(self, places):
        """Works out one portion. Returns how many links are still waiting."""
        self.total = len(places)
        due = self.due(places)
        self.done = len(places) - len(due)
        if not due:
            return 0
        part = due[:CHUNK]
        # a portion may have to fetch several height maps first, so it gets more time than a single check
        got = await run([{"a": p, "b": q, "ha": self.height(x), "hb": self.height(y), "bare": self.finnish(x, y)} for _, _, _, x, y, p, q, _ in part], 900)
        offline = False
        with self.store.lock, self.store.db:
            for (_, _, _, x, y, p, q, sig), g in zip(part, got):
                if "again" in g:
                    continue
                if "error" in g:
                    log.warning("no terrain answer for %s-%s: %s", x[:8], y[:8], g["error"])
                    offline = offline or bool(g.get("offline"))
                    self.failed[x, y, sig] = time.time() + (600 if g.get("offline") else 6 * 3600)
                    continue
                self.done += 1
                if "failed" in (g.get("bare") or {}):          # keep the usual answer, ask for the bare ground again later
                    log.warning("no bare-ground answer for %s-%s: %s", x[:8], y[:8], g["bare"]["failed"])
                    self.failed[x, y, sig] = time.time() + 6 * 3600
                    sig = sig.replace(f"+{BARE}", "")
                body = brief(g, p, q)[0]
                self.found[x, y] = (sig, body)
                self.store.db.execute("INSERT OR REPLACE INTO ground_link VALUES(?,?,?,?,?)", (x, y, sig, int(time.time()), json.dumps(body)))
        tidy()
        if offline:                  # the height maps cannot be fetched now: working on would only mark every link as failed
            raise ConnectionError("height maps could not be fetched")
        return len(due) - len(part)

    async def follow(self, places):
        """`places()` gives {(a, b): ((lat, lon), (lat, lon))} with a < b for every link worth knowing."""
        while True:
            pause = 600
            try:
                self.wake.clear()
                known = places()
                if not known:                       # just started: the relays are not read yet
                    pause = 20
                elif await self.step(known):
                    pause = 1
            except Exception as e:
                log.warning("terrain survey stopped for now: %s: %s", type(e).__name__, e)
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(self.wake.wait(), pause)
