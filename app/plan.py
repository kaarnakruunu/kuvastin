"""Planning a relay that does not exist yet: who would probably hear it, and where one could stand between two relays.

A planned place is the reader's own business: it is never written to disk, neither in the database nor in the log.

The chances are counted (docs/how-it-decides.md): 1,390 pairs of working Finnish relays at most 60 km apart, whether or not they were ever heard together."""
import collections
import json
import logging

from . import ground

REACH, MOST, KEEP = 60, 150, 200           # km looked at, relays tried (nearest first), answers remembered until the next restart
# dB to spare in the calculation -> how many of 10 such pairs were really heard together (10 packets or more in 7 days), and the word for it
ODDS = [(40, 8, "likely"), (20, 5, "possible"), (10, 2, "unlikely")]
remembered = collections.OrderedDict()
log = logging.getLogger("status-site.plan")


def odds(margin):
    """(heard pairs out of 10, word), or (0, "no") when too little is left."""
    return next(((n, word) for least, n, word in ODDS if margin >= least), (0, "no"))


async def work(jobs, patience):
    k = json.dumps([ground.VERSION, jobs], sort_keys=True)
    if k in remembered:
        remembered.move_to_end(k)
        return remembered[k]
    async with ground.queue():
        try:
            got = await ground.run(jobs, patience)
            bad = [g for g in got if "error" in g or "again" in g]
            if bad and len(bad) == len(got):
                raise RuntimeError(bad[0].get("error"))
        except (TimeoutError, OSError, RuntimeError, ValueError) as e:
            log.warning("planning failed: %s", type(e).__name__)           # no message: it could name the place
            raise ground.Problem(502, "The calculation did not work just now. Try again in a minute.") from e
        ground.tidy()
    if not bad:
        remembered[k] = got
        while len(remembered) > KEEP:
            remembered.popitem(last=False)
    return got


def around(at, relays):
    """The relays worth trying: [(km, key, (lat, lon))], nearest first. One in the very same place cannot be calculated and is left out."""
    near = sorted((ground.apart(at, spot), k, spot) for k, spot in relays.items())
    return [x for x in near if ground.NEAR <= x[0] <= REACH][:MOST]


async def neighbours(at, h, relays, height):
    """relays: {key: (lat, lon)}, height(key) -> metres. Every relay the calculation leaves a chance, best first."""
    at = ground.spot(at)
    tried = around(at, relays)
    if not tried:
        return {"ground": None, "tried": 0, "links": []}
    got = await work([{"a": at, "b": ground.spot(spot), "ha": h, "hb": height(k)} for _, k, spot in tried], 60)
    out = []
    for (far, k, spot), g in zip(tried, got):
        if "margin_db" not in g:
            continue
        of10, word = odds(g["margin_db"])
        if of10:
            out.append({**ground.brief(g, at, ground.spot(spot))[0], "key": k, "of10": of10, "chance": word})
    floor = next((g["ground_m"] for g in got if "ground_m" in g), None)
    return {"ground": floor, "tried": len(tried), "failed": sum("margin_db" not in g for g in got), "links": sorted(out, key=lambda x: -x["margin"])}


async def between(a, b, ha, hb, h, bare):
    a, b = ground.spot(a), ground.spot(b)
    far = ground.apart(a, b)
    if far < 1:
        raise ground.Problem(400, "They are less than 1 km apart. A relay in between would change little.")
    if far > 2 * REACH:
        raise ground.Problem(400, f"They are {far:.0f} km apart, too far for one relay in between. Try two that are closer, up to {2 * REACH} km.")
    [got] = await work([{"places": True, "a": a, "b": b, "ha": ha, "hb": hb, "h": h, "bare": bare}], 90)
    places = [{"at": [round(x["at"][1], 5), round(x["at"][0], 5)], "ground": round(x["z"]), "bare": None if x.get("bare") is None else round(x["bare"]),
               "legs": [{"margin": round(g["margin"], 1), "sight": g["sight"], "of10": odds(g["margin"])[0], "chance": odds(g["margin"])[1]} for g in x["legs"]]} for x in got["places"]]
    n, word = odds(got["margin"])
    return {"km": round(far, 2), "tried": got["tried"], "straight": {"margin": round(got["margin"], 1), "of10": n, "chance": word}, "places": places}
