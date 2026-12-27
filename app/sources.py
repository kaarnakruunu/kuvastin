"""The CoreScope servers we read. Each belongs to volunteers, so the pace follows what a server can take (measured 2026-12-24)."""
from dataclasses import dataclass


@dataclass(frozen=True)
class Source:
    id: str
    name: str
    url: str
    home: tuple            # countries whose relays this server knows best
    every: int             # seconds between two readings of its relay list
    pause: int | None      # seconds between two readings of one relay's links; None: only when somebody opens that relay's page


MAIN = "fi"
SOURCES = {s.id: s for s in (
    Source("fi", "Finland", "https://corescope.meshcore.fi", ("FI",), 300, 4),
    Source("ee", "Estonia", "https://corescope.es5nhc.ee", ("EE", "LV"), 600, 10),
    Source("lt", "Lithuania", "https://meshcore.atvirastinklas.lt", ("LT",), 1800, 15),
    Source("is", "Iceland", "https://mc.flatuslifir.is", ("IS",), 1800, 60),
    # These three need 5 to 12 seconds for some answers, so their link counts are not read in bulk.
    Source("dk", "Denmark", "https://meshview.dk", ("DK",), 1800, None),
    Source("se", "Sweden", "https://meshcore.meshat.se", ("SE",), 1800, None),
    Source("se-rbit", "Sweden and Norway", "https://rf.rbit.se", ("NO",), 3600, None),
)}
SLOW_EVERY = 3 * 3600      # clocks, stations and the link graph of the servers other than ours
