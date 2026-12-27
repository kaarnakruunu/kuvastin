import time

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app import main, own
from app.store import Store

ME, OTHER = Ed25519PrivateKey.generate(), Ed25519PrivateKey.generate()
KEY = ME.public_key().public_bytes_raw().hex()


def advert(name, signer=ME, key=KEY, flags=0x92, route=b"\x11", stamp=1, ago=0):
    own_part = bytes([flags]) + (b"\0" * 8 if flags & 0x10 else b"") + name.encode()
    pub = bytes.fromhex(key)
    head = pub + stamp.to_bytes(4, "little")
    return {"raw_hex": (route + b"\x00" + head + signer.sign(head + own_part) + own_part).hex().upper(), "first_seen": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - ago))}


def test_only_the_relays_own_signature_counts():
    assert own.signed_name(advert("MS-ABCDE Käpylä")["raw_hex"], KEY) == "MS-ABCDE Käpylä"
    assert own.signed_name(advert("Plain", flags=0x82)["raw_hex"], KEY) == "Plain"
    assert own.signed_name(advert("Scoped", route=b"\x10\1\2\3\4")["raw_hex"], KEY) == "Scoped"
    assert own.signed_name(advert("MS-ABCDE", signer=OTHER)["raw_hex"], KEY) is None
    good = advert("MS-ABCDE")["raw_hex"]
    assert own.signed_name(good[:-2] + "46", KEY) is None and own.signed_name(good[:80], KEY) is None
    for junk in ("", None, "zz", "11"):
        assert own.signed_name(junk, KEY) is None


def test_the_new_name_fits_into_an_announcement():
    for name, placed in (("Example.fi Clocktower", True), ("Käpyläääääääääääääääääää", True), ("x" * 40, False), ("a[b]:c", True)):
        said = own.with_code("MS-ABCDE", name, placed)
        assert len(said.encode()) <= (23 if placed else 31) and own.CODE.match(said) and not set(said) & set("[]\\:,?*")
    assert own.with_code("MS-ABCDE", "", True) == "MS-ABCDE" and not own.CODE.match("OH2KTB") and not own.CODE.match("MS-ABCDEF relay")


@pytest.fixture
def site(monkeypatch, tmp_path):
    store, sent = Store(str(tmp_path / "t.db")), []
    node = {"key": KEY, "public_key": KEY, "name": "Relay", "role": "repeater", "src": "fi", "lat": 60.0, "lon": 25.0}
    monkeypatch.setattr(main, "find", lambda k: node if k == KEY else {**node, "key": k, "role": "companion"} if k == "cc" else (_ for _ in ()).throw(HTTPException(404)))
    monkeypatch.setenv("REGISTRATION", "1")
    monkeypatch.setattr(main, "owners", own.Owners(store))
    monkeypatch.setattr(main.survey, "store", store)
    monkeypatch.setattr(main.survey, "heights", {})
    monkeypatch.setattr(main, "given_by", {})

    async def heard(_, since):
        main.asked.clear()
        return sent
    monkeypatch.setattr(main, "own_adverts", heard)
    return TestClient(main.app, base_url="http://localhost:8768"), sent, store


def test_the_whole_way(site):
    web, sent, store = site
    c = web.post("/api/own", json={"key": KEY, "m": 18}).json()
    who = {"key": KEY, "secret": c["secret"]}
    assert web.post("/api/own/check", json=who).json()["state"] == "waiting" and not main.survey.heights
    sent.append(advert(c["say"], signer=OTHER))
    assert web.post("/api/own/check", json=who).json()["state"] == "waiting"
    sent.append(advert(c["say"]))
    assert web.post("/api/own/check", json={**who, "secret": "guess"}).json()["state"] == "gone"       # reading the code off the air is not enough
    assert web.post("/api/own/check", json=who).json() == {"state": "done", "m": 18} and main.survey.heights == {KEY: 18}
    assert web.post("/api/height", json={"key": KEY, "m": 5}).status_code == 403 and web.post("/api/height", json={"key": KEY, "m": 5, "secret": "guess"}).status_code == 403
    assert web.post("/api/height", json={**who, "m": 20}).status_code == 200 and main.survey.heights == {KEY: 20}
    assert own.Owners(store).is_owner(KEY, c["secret"]) and c["secret"] not in str(store.rows("SELECT * FROM owner"))
    later = web.post("/api/own", json={"key": KEY, "m": None}).json()                                 # somebody else can administer it now
    sent.append(advert(later["say"], ago=-5))
    assert web.post("/api/own/check", json={"key": KEY, "secret": later["secret"]}).json()["state"] == "done"
    assert web.post("/api/own/check", json=who).json()["state"] == "gone" and web.post("/api/own/drop", json=who).status_code == 403
    assert web.post("/api/own/drop", json={"key": KEY, "secret": later["secret"]}).status_code == 200 and web.post("/api/height", json={"key": KEY, "m": 5}).status_code == 200


def test_no_codes_until_it_is_switched_on(site, monkeypatch):
    web, _, store = site
    monkeypatch.delenv("REGISTRATION")
    assert web.post("/api/own", json={"key": KEY, "m": 18}).status_code == 503 and not store.rows("SELECT * FROM claim")
    assert main.antenna(KEY)["register"] is False
    assert web.post("/api/height", json={"key": KEY, "m": 5}).status_code == 200           # a height can still be given


def test_limits(site):
    web, sent, store = site
    assert web.post("/api/own", json={"key": "cc", "m": 3}).status_code == 400
    c = web.post("/api/own", json={"key": KEY, "m": 3}).json()
    store.db.execute("UPDATE claim SET t=?", (int(time.time()) - own.OPEN - 5,))
    sent.append(advert(c["say"]))
    assert web.post("/api/own/check", json={"key": KEY, "secret": c["secret"]}).json()["state"] == "gone"
    assert [web.post("/api/own", json={"key": KEY}).status_code for _ in range(20)][-1] == 429


def test_a_stranger_cannot_use_up_the_codes_of_a_relay(site):
    web, sent, _ = site
    assert [web.post("/api/own", json={"key": KEY}).status_code for _ in range(25)][-1] == 429
    owner = TestClient(main.app, base_url="http://localhost:8768", client=("203.0.113.7", 1))
    c = owner.post("/api/own", json={"key": KEY, "m": 7}).json()
    sent.append(advert(c["say"]))
    assert owner.post("/api/own/check", json={"key": KEY, "secret": c["secret"]}).json()["state"] == "done"


def test_one_ipv6_connection_is_one_visitor():
    who = [main.visitor(type("R", (), {"client": type("C", (), {"host": h})})) for h in ("2001:db8::1", "2001:db8::ffff:2", "2001:db8:0:1::1", "192.0.2.1", "::ffff:192.0.2.1", "testclient")]
    assert who[0] == who[1] != who[2] and who[3] == "192.0.2.1" and who[5] == "testclient" and who[4].endswith("192.0.2.1")


def test_the_newest_announcement_counts_and_an_old_one_does_not_come_back(site):
    _, _, store = site
    o = own.Owners(store)
    a, b = o.start(KEY, 3), o.start(KEY, 9)
    sent = [advert(a["code"], ago=6 * 86400), advert("Relay", ago=60), advert(b["code"], ago=3600)]       # a code from days ago is still found
    assert o.settle(KEY, sent)["m"] == 9 and o.is_owner(KEY, b["secret"])
    assert o.settle(KEY, sent) is None and o.is_owner(KEY, b["secret"])
    assert o.settle(KEY, [*sent, advert(a["code"], ago=5)])["m"] == 3 and o.is_owner(KEY, a["secret"])
