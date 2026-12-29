"""The public, read-only interface for other programs: /api/v1. Its shape stays: new fields may appear, existing ones keep their name and meaning.
The other /api/... addresses belong to our own pages and change with them.

People are left out: no companion radios, no chat messages. Each JSON answer carries an ETag, so asking again before the next reading costs almost nothing."""
import hashlib
import os
import time
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse
from pydantic import BaseModel, Field

from . import detail, ground, logic

Status = Literal["up", "unsure", "down", "unknown"]
Network = Literal["meshcore"]          # Meshtastic joins here once a source for it is read; readers who do not ask for it keep getting MeshCore only
OBSTACLE = {"cover": "trees_or_buildings", "ground": "ground"}
HINT = {"maybe": "hill_in_the_way", "low": "low_ground", "end": "one_end", "past": "not_a_problem", "far": "too_far", "clear": "not_the_cause", "ok": "clear", "unread": "not_judged"}


class Server(BaseModel):
    name: str = Field(description="Area the server covers")
    url: str
    read: str | None = Field(description="When it last answered us (UTC)")
    every_s: int = Field(description="Seconds between two readings")
    problem: str | None = Field(description="Why its data cannot be trusted right now, or null")


class State(BaseModel):
    stale: bool = Field(description="True: the main server has not been read for 20 minutes or we are partly blind, so do not raise alarms from this answer")
    version: str = Field(description="Version of this site")
    read: str | None = Field(description="When the main server was last read (UTC). Older than 20 minutes: treat the data as stale")
    problem: str | None = Field(description="Set when we are partly blind. A relay's silence then says nothing about the relay")


class Health(State):
    networks: list[str] = Field(description="Mesh networks this site covers. MeshCore today; Meshtastic is planned for, not read yet")
    ok: bool = Field(description="True when the main server is read as planned")
    servers: list[Server]
    history_since: str | None = Field(description="Start of the event history (UTC)")
    links_worked_out: int = Field(description="Links with a finished terrain calculation")
    links_known: int = Field(description="Links the terrain calculation covers in all")


class Trouble(BaseModel):
    kind: str = Field(description="What sort of trouble, for example down, hearing or clock")
    state: str = Field(description="bad or warn")
    text: str = Field(description="Plain English explanation")


class Relay(BaseModel):
    network: str = Field(description="Mesh network it belongs to; meshcore today")
    key: str = Field(description="Identity within its network; names change. Treat it as plain text: in MeshCore it is the public key, other networks number their radios differently")
    name: str
    role: str = Field(description="The network's own word: in MeshCore repeater or room")
    country: str = Field(description="Two-letter code, or other")
    lat: float | None = Field(description="As announced by the relay; null when it gives no position")
    lon: float | None
    status: str = Field(description="up, unsure (silent for longer than usual), down, or unknown (cannot be judged)")
    headline: str
    reason: str
    last_seen: str | None = Field(description="Last sign of life: its own announcement or a packet it passed on (UTC)")
    status_since: str | None = Field(description="When the status last changed (UTC)")
    packets_relayed_24h: int | None = Field(description="null: not known")
    neighbours: int | None = Field(description="Confirmed neighbours; null: not known")
    importance: str | None = Field(description="critical, important, helpful, backup or unknown")
    battery_mv: int | None = Field(description="Millivolts, only for the few relays that report it")
    antenna_m: int = Field(description="Antenna height above ground used in the terrain calculation")
    antenna_given: bool = Field(description="False: nobody has given the height, antenna_m is an assumption")
    troubles: list[Trouble]
    page: str = Field(description="Its page on this site")


class Way(BaseModel):
    packets: int | None = Field(description="null: this server does not tell. Packets the receiving relay was seen getting straight from the other one, 7 days")
    strength: str = Field(description="often, sometimes, rarely, never or unknown")


class Top(BaseModel):
    lat: float
    lon: float
    km_from_a: float
    ground_m: int = Field(description="Height above the sea, trees and roofs included")
    above_line_m: float = Field(description="Metres above the straight line between the antennas; negative: below it")


class Terrain(BaseModel):
    hint: str = Field(description="hill_in_the_way: weak link with a hill above the straight line, which may play a part (links this long are often weak without one too). "
                                  "low_ground: weak, ground only just above the line. one_end: one direction works well, so look at the weaker end and not at the hill. not_a_problem: ground is in the way but the link works. "
                                  "not_the_cause: weak although the ground is clear. too_far: clear, but too long. clear: works and is clear. not_judged: too few packets to say how well the link works")
    obstacle: str | None = Field(None, description="What stands above the straight line. trees_or_buildings: the bare ground alone leaves it free. ground: the ground itself rises above it. "
                                                   "null: the line is free, or not known, because we have a bare-ground height map for Finland only. Look at it next to hint: hill_in_the_way may be a forest")
    bare_ground_above_line_m: float | None = Field(None, description="Highest bare ground, without trees and roofs, in metres above the straight line; negative: below it. null as above")
    margin_db: float = Field(description="Calculated signal to spare, in dB; below 0 it should not arrive, 10 or more is comfortable")
    top: Top = Field(description="Highest ground compared with the straight line")
    antenna_a_m: int
    antenna_b_m: int
    antennas_given: bool = Field(description="True only when both antenna heights were given by a reader; otherwise at least one is assumed")


class Link(BaseModel):
    network: str = Field(description="Mesh network it belongs to; meshcore today")
    a: str = Field(description="Public key")
    b: str = Field(description="Public key")
    a_name: str
    b_name: str
    a_to_b: Way
    b_to_a: Way
    one_way: Literal["a_to_b", "b_to_a"] | None = Field(description="The only direction that works, or null")
    km: float
    terrain: Terrain | None = Field(description="null: not worked out, or the positions are too rough for it")


class Event(BaseModel):
    id: int
    network: str = Field(description="Mesh network it belongs to; meshcore today")
    time: str = Field(description="When it happened (UTC). Can be earlier than that of an event with a lower id")
    relay: str = Field(description="Public key")
    name: str
    kind: str = Field(description="For example status-down, status-up, new, moved, renamed, restarted, power (low voltage), firmware, scope, gained or lost (a neighbour)")
    text: str


class Relays(State):
    count: int
    relays: list[Relay]


class OneRelay(State):
    relay: Relay
    links: list[Link]


class Links(State):
    count: int
    links: list[Link]


class Events(State):
    history: str = Field(description="Name of this event history. When it changes, the ids have started over: forget your `next`")
    next: int = Field(description="Send this as `after` next time to get only what is new")
    more: bool = Field(description="True: ask again at once, there is more to fetch")
    events: list[Event]


class Problem(BaseModel):
    detail: str = Field(description="What went wrong, in plain English")


ERRORS = {404: {"model": Problem, "description": "No such relay"}, 422: {"model": Problem, "description": "A filter has a value it cannot have"},
          503: {"model": Problem, "description": "Just started: nothing is read yet. Try again after the seconds in Retry-After"}, 304: {"description": "Nothing changed since the ETag you sent"}}
BIG = 2 ** 53 - 1          # larger numbers do not survive JSON in every language


def build(collector, survey, version, known_links, hill, servers):
    api = FastAPI(title="Kuvastin", version="1", responses=ERRORS, generate_unique_id_function=lambda r: r.name, docs_url=None, redoc_url=None,
                  description="Read-only data about MeshCore relays in the Nordics and Baltics, worked out from public CoreScope servers. New fields and new words (in status, role, kind, hint and the like) may appear at any time: ignore what you do not know.")
    # Reading only, and nothing here depends on who asks, so any web page may read it too.
    api.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET"], allow_headers=["If-None-Match"], expose_headers=["ETag"])

    @api.exception_handler(RequestValidationError)
    def wrong(_, e):
        return JSONResponse({"detail": "; ".join(f"{x['loc'][-1]}: {x['msg']}" for x in e.errors())}, 422)

    def ready():
        """Right after a start the relays are not known yet. Saying "no such relay" then, or moving a reader past unread events, would be wrong."""
        if not collector.last_ok or not collector.nodes:
            raise HTTPException(503, "Just started, nothing is read yet. Try again in half a minute.", {"Retry-After": "30"})

    def site(request):
        return (os.environ.get("BASE_URL") or f"{request.url.scheme}://{request.url.netloc}").rstrip("/") + "/"

    def utc(t):
        return detail.iso(t) if t else None

    def state():
        problem = collector.feed or collector.error
        return {"version": version, "read": utc(collector.last_ok and int(collector.last_ok)), "problem": problem,
                "stale": bool(problem) or not collector.last_ok or time.time() - collector.last_ok > 1200}

    def send(request, model, body):
        raw = model.model_validate({**state(), **body}).model_dump_json().encode()
        tag = f'W/"{hashlib.sha256(raw).hexdigest()[:24]}"'
        head = {"ETag": tag, "Cache-Control": "no-cache"}
        if tag in [x.strip() for x in request.headers.get("if-none-match", "").split(",")]:
            return Response(status_code=304, headers=head)
        return Response(raw, media_type="application/json", headers=head)

    def is_relay(n):
        return bool(n) and n["role"] in ("repeater", "room")

    def find(key):
        n = collector.nodes.get(key.lower())
        if not is_relay(n):
            raise HTTPException(404, "No relay with this public key is known. Give the full key of 64 characters.")
        return n

    def relay(n, base):
        placed = logic.has_position(n)
        return {"network": "meshcore", "key": n["key"], "name": n["name"], "role": n["role"], "country": n["country"], "lat": n["lat"] if placed else None, "lon": n["lon"] if placed else None,
                "status": n["status"], "headline": n["headline"], "reason": n["reason"], "last_seen": utc(logic.last_sign(n)), "status_since": utc(n.get("since")),
                "packets_relayed_24h": n.get("relay_count_24h"), "neighbours": n["links"], "importance": (n.get("importance") or [None])[0], "battery_mv": n.get("battery_mv"),
                "antenna_m": survey.height(n["key"]), "antenna_given": n["key"] in survey.heights, "troubles": collector.troubles(n), "page": f"{base}#/node/{n['key']}"}

    def pick(request, country, status, trouble=False, long_silent=False):
        got = [n for n in list(collector.nodes.values()) if is_relay(n) and (long_silent or not n.get("gone") and n["headline"] != "Long silent")
               and (not country or n["country"].lower() == country.lower()) and (not status or n["status"] == status)]
        return [r for n in sorted(got, key=lambda n: n["key"]) if (r := relay(n, site(request))) and (r["troubles"] or not trouble)]

    def link(a, b, places, one):
        g, out, (p, q) = hill(a, b), collector.directed(), places[a, b]
        ways = [{"packets": x["n"], "strength": x["strength"]} for x in (logic.leg(out, a, b), logic.leg(out, b, a))]
        if not ways[0]["packets"] and not ways[1]["packets"]:         # known only as a line between two relays: nobody counted per direction
            ways = [{"packets": None, "strength": "unknown"}] * 2
        return {"network": "meshcore", "a": a, "b": b, "a_name": collector.nodes[a]["name"], "b_name": collector.nodes[b]["name"], "a_to_b": ways[0], "b_to_a": ways[1],
                "one_way": "a_to_b" if (a, b) in one else "b_to_a" if (b, a) in one else None, "km": round(ground.apart(p, q), 2),
                "terrain": g and {"hint": HINT[g["kind"]], "obstacle": OBSTACLE.get(g["what"]), "bare_ground_above_line_m": g["bare"]["above"] if g["what"] else None, "margin_db": g["margin"], "antenna_a_m": g["ha"], "antenna_b_m": g["hb"], "antennas_given": all(g["given"]),
                                  "top": {"lat": g["top"]["at"][1], "lon": g["top"]["at"][0], "km_from_a": g["top"]["km"], "ground_m": g["top"]["ground"], "above_line_m": g["top"]["above"]}}}

    def all_links(key=None):
        places, one = known_links(), collector.report()["one"]
        return [link(a, b, places, one) for a, b in sorted(places) if key is None or key in (a, b)]

    @api.get("/status", response_model=Health, summary="Can the data be trusted right now?")
    def status(request: Request):
        return send(request, Health, {"networks": ["meshcore"], "ok": not state()["stale"], "history_since": utc(collector.store.meta("started")), "links_worked_out": survey.done,
                                      "links_known": survey.total,
                                      "servers": [{"name": x["name"], "url": x["url"], "read": utc(x["read"] and int(x["read"])), "every_s": x["every"], "problem": x["problem"]} for x in servers()]})

    @api.get("/relays", dependencies=[Depends(ready)], response_model=Relays, summary="All relays with their status")
    def relays(request: Request, network: Network = Query("meshcore", description="Which mesh network. Only MeshCore for now"), country: str | None = Query(None, description="Two-letter code, for example FI"),
               status: Status | None = Query(None, description="Only relays in this state"),
               trouble: bool = Query(False, description="true: only relays with something wrong"),
               long_silent: bool = Query(False, description="true: also relays that have been silent for so long that they are probably gone"),
               updated_since: int | None = Query(None, ge=0, le=BIG, description="Unix time in seconds: only relays that gave a sign of life or changed their status since then")):
        rows = pick(request, country, status, trouble, long_silent)
        if updated_since is not None:
            rows = [r for r in rows if max(logic.last_sign(n := collector.nodes[r["key"]]) or 0, n.get("since") or 0) >= updated_since]
        return send(request, Relays, {"count": len(rows), "relays": rows})

    @api.get("/relays.geojson", dependencies=[Depends(ready)], summary="The same relays as GeoJSON, for map programs. Only those with a position", response_class=JSONResponse)
    def relays_geojson(request: Request, country: str | None = Query(None, description="Two-letter code, for example FI"),
                       status: Status | None = Query(None, description="Only relays in this state")):
        keep = ("network", "key", "name", "role", "country", "status", "headline", "last_seen", "packets_relayed_24h", "page")
        return JSONResponse({"type": "FeatureCollection", "features": [{"type": "Feature", "id": r["key"], "geometry": {"type": "Point", "coordinates": [r["lon"], r["lat"]]},
                                                                        "properties": {k: r[k] for k in keep}} for r in pick(request, country, status) if r["lat"] is not None]}, media_type="application/geo+json")

    @api.get("/metrics", dependencies=[Depends(ready)], summary="Numbers for Prometheus and Grafana", response_class=PlainTextResponse)
    def metrics(country: str | None = Query(None, description="Two-letter code. Give it, or you get a few thousand relays"), key: str | None = Query(None, description="Public key: only this relay")):
        nodes = [find(key)] if key else [n for n in list(collector.nodes.values()) if is_relay(n) and not n.get("gone") and (not country or n["country"].lower() == country.lower())]
        out = ["# HELP mesh_data_read_seconds When the main server was last read (Unix time)", "# TYPE mesh_data_read_seconds gauge", f"mesh_data_read_seconds {int(collector.last_ok)}",
               "# HELP mesh_data_stale 1 when the data cannot be trusted right now", "# TYPE mesh_data_stale gauge", f"mesh_data_stale {int(state()['stale'])}"]
        # Names are left out: they change, and every change would start a new series.
        for name, text, value in (("mesh_relay_status", "3 up, 2 unsure, 1 down, 0 unknown", lambda n: {"up": 3, "unsure": 2, "down": 1}.get(n["status"], 0)),
                                  ("mesh_relay_last_seen_seconds", "Last sign of life (Unix time)", logic.last_sign), ("mesh_relay_packets_relayed_24h", "Packets passed on in 24 hours", lambda n: n.get("relay_count_24h"))):
            out += [f"# HELP {name} {text}", f"# TYPE {name} gauge"]
            out += [f'{name}{{network="meshcore",country="{n["country"]}",key="{n["key"]}"}} {int(v)}' for n in nodes if (v := value(n)) is not None]
        return PlainTextResponse("\n".join(out) + "\n", media_type="text/plain; version=0.0.4")

    @api.get("/relays/{key}", dependencies=[Depends(ready)], response_model=OneRelay, summary="One relay and its links")
    def one_relay(request: Request, key: str, network: Network = Query("meshcore", description="Which mesh network. Only MeshCore for now")):
        n = find(key)
        return send(request, OneRelay, {"relay": relay(n, site(request)), "links": all_links(n["key"])})

    @api.get("/links", dependencies=[Depends(ready)], response_model=Links, description="Left out: relays that do not announce a position, and pairs closer than 100 m or further apart than 200 km.", summary="Links between relays, with how well each direction works and what the ground may have to do with it")
    def links(request: Request, network: Network = Query("meshcore", description="Which mesh network. Only MeshCore for now"), relay: str | None = Query(None, description="Public key: only this relay's links"),
              problem: Literal["one_way", "terrain"] | None = Query(None, description="one_way: works in one direction only. terrain: weak, and a hill in the way may play a part"),
              country: str | None = Query(None, description="Two-letter code: at least one end is there")):
        rows = all_links(find(relay)["key"] if relay else None)
        if problem:
            rows = [x for x in rows if (x["one_way"] if problem == "one_way" else x["terrain"] and x["terrain"]["hint"] == "hill_in_the_way")]
        if country:
            rows = [x for x in rows if country.lower() in {collector.nodes[x[k]]["country"].lower() for k in "ab"}]
        return send(request, Links, {"count": len(rows), "links": rows})

    @api.get("/events", dependencies=[Depends(ready)], response_model=Events, summary="What changed, in order of id. Keep `next` and send it as `after`")
    def events(request: Request, network: Network = Query("meshcore", description="Which mesh network. Only MeshCore for now"), after: int | None = Query(None, ge=0, le=BIG, description="Only events after this id. Left out: the newest ones"),
               relay: str | None = Query(None, description="Public key: only this relay"), kind: str | None = Query(None, description="Only this kind, for example status-down"),
               country: str | None = Query(None, description="Two-letter code"), limit: int = Query(200, ge=1, le=1000)):
        where, args = ["1"], []
        for column, value in (("key", find(relay)["key"] if relay else None), ("kind", kind)):
            if value:
                where.append(f"{column}=?")
                args.append(value)
        where = " AND ".join(where)
        def seen(e):
            n = collector.nodes.get(e["key"])
            return is_relay(n) and e["kind"] != "renamed-radio" and (not country or n["country"].lower() == country.lower())
        if after is None:           # the newest that fit the filters, searched among the last 5,000
            rows = collector.store.rows(f"SELECT id,t,key,kind,text FROM event WHERE {where} ORDER BY id DESC LIMIT 5000", *args)[::-1]
        else:
            rows = collector.store.rows(f"SELECT id,t,key,kind,text FROM event WHERE id>? AND {where} ORDER BY id LIMIT ?", after, *args, limit)
        # `next` counts every event looked at, also those left out below, or a reader would get stuck behind them.
        last = rows[-1]["id"] if rows else after or 0
        out = [{"id": e["id"], "network": "meshcore", "time": utc(e["t"]), "relay": e["key"], "name": collector.nodes[e["key"]]["name"], "kind": e["kind"], "text": e["text"]}
               for e in rows if seen(e)][-limit:]
        return send(request, Events, {"history": str(collector.store.meta("started")), "next": last, "more": after is not None and len(rows) == limit, "events": out})

    return api
