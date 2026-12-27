"""Runs in Ridgehop's own environment: one JSON job per line in, one JSON answer per line out. See ground.py."""
import functools
import json
import math
import sys
import urllib.error

import numpy as np
import rasterio
from rasterio.warp import transform
from ridgehop import link, radio, terrain

terrain._load = functools.lru_cache(maxsize=4)(terrain._load.__wrapped__)      # 52 MB per height map in memory; Ridgehop keeps 8


def profile(job):
    """A height map whose download was cut off stays on disk and can never be read: throw such maps away and fetch them once more."""
    try:
        return terrain.profile(job["a"], job["b"])
    except rasterio.errors.RasterioIOError:
        for f in terrain.cache_dir().glob("*.tif"):
            try:
                with rasterio.open(f) as ds:
                    ds.read(1, window=((ds.height - 1, ds.height), (0, ds.width)))
            except rasterio.errors.RasterioIOError:
                f.unlink(missing_ok=True)
        return terrain.profile(job["a"], job["b"])


BARE = "/vsicurl/https://www.nic.funet.fi/index/geodata/mml/dem10m/dem10m_direct.vrt"      # CSC's docs show Paituli files read this way
NET = {"GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR", "GDAL_HTTP_USERAGENT": "kuvastin", "GDAL_HTTP_CONNECTTIMEOUT": "5", "GDAL_HTTP_TIMEOUT": "20", "VSI_CACHE": True}
bare_map, bare_down = None, False


def bare(job, r, prof):
    """The same path over Finland's bare ground (National Land Survey, laser): only read when the usual map, with its trees and roofs, blocks the path.
    None: the model does not cover the path. {"failed": ...}: could not be read now, and is then not tried again for the rest of this portion."""
    global bare_map, bare_down
    if bare_down:
        return {"failed": "the bare-ground model could not be read"}
    try:
        with rasterio.Env(**NET):
            bare_map = bare_map or rasterio.open(BARE)
            xs, ys = transform("EPSG:4326", bare_map.crs, prof["lons"], prof["lats"])
            z = np.array([v[0] for v in bare_map.sample(list(zip(xs, ys)))], float)
    except (rasterio.errors.RasterioError, rasterio.errors.CPLE_BaseError, OSError) as e:
        bare_down = True
        return {"failed": f"{type(e).__name__}: {e}"}
    top = np.asarray(prof["elevation_m"], float)
    hole = ~np.isfinite(z) | (z < -50) | (z > 2000)
    if (hole & (top > 5)).any():           # no value on land: across the border. No value at sea level is the sea.
        return None
    z = np.where(hole, 0, z)
    got = link.evaluate({**prof, "elevation_m": z}, r, job["ha"], job["hb"])
    worst = got["main_obstruction"]
    return {"sight": bool(got["line_of_sight"]), "margin": got["margin_db"], "above": worst["above_line_m"], "km": worst["distance_km"], "z": [float(x) for x in z] if job.get("full") else None}


def places(job, r):
    """Good spots for a relay between a and b: the highest point of each square of the land between them, tried towards both ends.
    Heights include what stands there, so a spot can be a roof or treetops; "bare" tells how high the ground under it is, where that is known (Finland)."""
    (la, oa), (lb, ob) = job["a"], job["b"]
    kx, ky = 111320 * math.cos(math.radians((la + lb) / 2)), 110574
    dx, dy = (ob - oa) * kx, (lb - la) * ky
    far = math.hypot(dx, dy)
    ux, uy = dx / far, dy / far
    fine = max(30, far / 240)                              # metres between the points looked at
    along, across = np.arange(-0.05 * far, 1.05 * far + 1, fine), np.arange(-0.35 * far, 0.35 * far + 1, fine)
    s, t = np.meshgrid(along, across, indexing="ij")
    lat, lon = la + (s * uy + t * ux) / ky, oa + (s * ux - t * uy) / kx
    z = terrain.elevation(lat.ravel(), lon.ravel()).reshape(s.shape)
    near, off = np.hypot(s, t), np.hypot(s - far, t)
    # Water is perfectly flat in this map: no place for a relay. Neither is a spot right next to one of the two.
    flat = np.zeros(z.shape, bool)
    flat[1:-1, 1:-1] = (np.abs(z[1:-1, 1:-1] - z[:-2, 1:-1]) < 0.01) & (np.abs(z[1:-1, 1:-1] - z[2:, 1:-1]) < 0.01) & (np.abs(z[1:-1, 1:-1] - z[1:-1, :-2]) < 0.01)
    fit = ~flat & (z > 0.5) & (near > 0.1 * far) & (off > 0.1 * far) & (near + off < 1.3 * far)
    step, spots = max(1, len(along) // 16), []
    for i in range(0, len(along), step):
        for j in range(0, len(across), step):
            part = np.where(fit[i:i + step, j:j + step], z[i:i + step, j:j + step], -np.inf)
            if np.isfinite(part).any():
                m, n = np.unravel_index(part.argmax(), part.shape)
                spots.append((float(lat[i + m, j + n]), float(lon[i + m, j + n]), float(z[i + m, j + n])))

    def judge(p):
        legs = [link.evaluate(profile({"a": p[:2], "b": end}), r, job["h"], high) for end, high in ((job["a"], job["ha"]), (job["b"], job["hb"]))]
        return {"at": [p[0], p[1]], "z": p[2], "legs": [{"margin": g["margin_db"], "sight": bool(g["line_of_sight"])} for g in legs], "worst": min(g["margin_db"] for g in legs)}
    tried, best = sorted((judge(p) for p in spots), key=lambda x: -x["worst"]), []
    for x in tried:
        if all(math.hypot((x["at"][0] - y["at"][0]) * ky, (x["at"][1] - y["at"][1]) * kx) > 0.12 * far for y in best):
            best.append(x)
        if len(best) == 3:
            break
    if best and job.get("bare"):
        for x in best:
            x["bare"] = ground_at(*x["at"])
    straight = link.evaluate(profile(job), r, job["ha"], job["hb"])
    return {"places": best, "tried": len(tried), "margin": straight["margin_db"], "distance_km": far / 1000}


def ground_at(lat, lon):
    global bare_map
    try:
        with rasterio.Env(**NET):
            bare_map = bare_map or rasterio.open(BARE)
            xs, ys = transform("EPSG:4326", bare_map.crs, [lon], [lat])
            z = float(next(bare_map.sample([(xs[0], ys[0])]))[0])
    except (rasterio.errors.RasterioError, rasterio.errors.CPLE_BaseError, OSError):
        return None
    return z if -50 < z < 2000 else None


for row in sys.stdin:
    job = json.loads(row)
    try:
        r = radio.resolve(job["preset"], freq_mhz=job["mhz"])
        if job.get("places"):
            print(json.dumps(places(job, r)), flush=True)
            continue
        prof = profile(job)
        got = link.evaluate(prof, r, job["ha"], job["hb"])
        out = {k: got[k] for k in ("verdict", "margin_db", "line_of_sight", "main_obstruction", "obstructions")}
        out |= {"distance_km": prof["distance_m"] / 1000, "step_m": prof["step_m"], "radio": r, "attribution": terrain.ATTRIBUTION, "ground_m": float(prof["elevation_m"][0])}
        if job.get("bare") and (job.get("full") or not got["line_of_sight"]):
            out["bare"] = bare(job, r, prof)
        if job.get("full"):
            out["elevations_m"] = [float(x) for x in prof["elevation_m"]]
    except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
        out = {"error": f"{type(e).__name__}: {e}", "offline": True}
    except Exception as e:
        out = {"error": f"{type(e).__name__}: {e}"}
    print(json.dumps(out), flush=True)
