"""Registering a relay: whoever can make it announce a code we gave them can administer it.

A relay cannot send messages, but it can announce itself, and it signs every announcement with its own key. The code goes out as the start of
its name for a minute. We check the signature ourselves, so neither a stranger nor a wrong server can stand in for the relay.
The code is on the air for everybody to read; the secret that later allows changes stays in the owner's browser, and here only its hash."""
import hashlib
import hmac
import re
import secrets
import time

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from . import logic

LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"        # without I, O, 0 and 1
CODE = re.compile(rf"^MS-[{LETTERS}]{{5}}(?:\s|$)")
OPEN = 7 * logic.DAY                                # s a code can be used: CoreScope keeps announcements that long, so nobody has to be online while the relay sends it
FULL = 32                                           # bytes of an announcement's own part: kind, position, name (MAX_ADVERT_DATA_SIZE)
BAD = str.maketrans("", "", "[]\\:,?*")             # the firmware refuses these in a name


def signed_name(raw, key):
    """The name in a raw announcement packet if it was signed by this key, else None."""
    try:
        data, pub = bytes.fromhex(raw or ""), bytes.fromhex(key)
        if len(pub) != 32 or (data[0] >> 2) & 15 != 4:                           # payload type 4: announcement
            return None
        at = data.index(pub, 2)                                                  # behind the header, the region codes if any, and the path
        body = data[at:]
        stamp, sign, own = body[32:36], body[36:100], body[100:]
        Ed25519PublicKey.from_public_bytes(pub).verify(sign, pub + stamp + own)
        flags, i = own[0], 1
        i += 8 * bool(flags & 0x10) + 2 * bool(flags & 0x20) + 2 * bool(flags & 0x40)
        return own[i:].split(b"\0")[0].decode("utf-8", "replace") if flags & 0x80 else ""
    except (ValueError, IndexError, InvalidSignature):
        return None


def with_code(code, name, placed):
    """The code first, then as much of the old name as an announcement has room for, so that people still recognise the relay."""
    room = FULL - 1 - 8 * bool(placed) - len(code) - 1
    return f"{code} {name.translate(BAD).strip().encode()[:room].decode('utf-8', 'ignore')}".strip()


def digest(secret):
    return hashlib.sha256(secret.encode()).hexdigest()


class Owners:
    def __init__(self, store):
        self.store = store
        self.known = {r["key"]: r["secret"] for r in store.rows("SELECT key,secret FROM owner")}

    def start(self, key, m):
        """No limit for each relay: a stranger could use it up and keep the owner out. The limit is on how many codes one visitor gets (main.py)."""
        now, secret = int(time.time()), secrets.token_urlsafe(24)
        with self.store.lock, self.store.db:
            self.store.db.execute("DELETE FROM claim WHERE t<?", (now - OPEN,))
            taken = {r["code"] for r in self.store.rows("SELECT code FROM claim WHERE key=?", key)}
            while (code := "MS-" + "".join(secrets.choice(LETTERS) for _ in range(5))) in taken:
                pass
            self.store.db.execute("INSERT INTO claim(secret,key,code,m,t) VALUES(?,?,?,?,?)", (digest(secret), key, code, m, now))
        return {"code": code, "secret": secret, "until": now + OPEN}

    def waiting(self, key, secret):
        rows = self.store.rows("SELECT code,m,t FROM claim WHERE secret=? AND key=? AND t>=?", digest(secret), key, int(time.time()) - OPEN)
        return rows[0] if rows else None

    def open(self):
        """Relays somebody waits for, with the time of the oldest code still valid."""
        return {r["key"]: r["t"] for r in self.store.rows("SELECT key,MIN(t) t FROM claim WHERE t>=? GROUP BY key", int(time.time()) - OPEN)}

    def settle(self, key, adverts):
        """Looks for open codes in what the relay announced. The newest announcement counts: a relay that changed hands belongs to who can administer it now.
        Gives back the claim that was confirmed, or None."""
        codes = {r["code"]: r for r in self.store.rows("SELECT secret,code,m,t FROM claim WHERE key=? AND t>=?", key, int(time.time()) - OPEN)}
        before = (self.store.rows("SELECT t FROM owner WHERE key=?", key) or [{"t": 0}])[0]["t"]
        for heard, a in sorted(((logic.ts(a.get("first_seen")) or 0, a) for a in adverts), key=lambda x: -x[0]):
            if heard <= before:
                return None
            row = codes.get((signed_name(a.get("raw_hex"), key) or "").split(" ")[0])
            if row:
                with self.store.lock, self.store.db:
                    self.store.db.execute("INSERT OR REPLACE INTO owner(key,secret,t) VALUES(?,?,?)", (key, row["secret"], int(heard)))
                    self.store.db.execute("DELETE FROM claim WHERE secret=?", (row["secret"],))
                self.known[key] = row["secret"]
                return row
        return None

    def drop(self, key):
        with self.store.lock, self.store.db:
            self.store.db.execute("DELETE FROM owner WHERE key=?", (key,))
            self.store.db.execute("DELETE FROM claim WHERE key=?", (key,))        # an older code must not take its place now
        self.known.pop(key, None)

    def owned(self, key):
        return key in self.known

    def is_owner(self, key, secret):
        return bool(secret) and hmac.compare_digest(self.known.get(key, ""), digest(secret))

