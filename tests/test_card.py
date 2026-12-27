import io
import json
import pathlib
import re

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from PIL import Image

from app import card, main

WEB = pathlib.Path(main.ROOT) / "web"


@pytest.fixture
def client(monkeypatch):
    rows = {"aa": {"key": "aa", "name": "Relay \"1\" <b>", "role": "repeater", "status": "down", "headline": "Probably down", "reason": "Silent."}}
    rows["cc"] = {**rows["aa"], "key": "cc", "role": "companion"}
    monkeypatch.setattr(main, "find", lambda k: rows[k] if k in rows else (_ for _ in ()).throw(HTTPException(404, "No such radio.")))
    return TestClient(main.app, base_url="http://localhost:8768")


def tags(html):
    return dict(re.findall(r'<meta (?:property|name)="([^"]+)" content="([^"]*)">', html))


@pytest.mark.parametrize("path", ["/", "/index.html", "/r/aa"])
def test_preview_tags_use_whole_public_addresses(client, monkeypatch, path):
    monkeypatch.setenv("BASE_URL", "https://mesh.example.org/")
    got = tags(client.get(path).text)
    assert {"og:title", "og:type", "og:description", "og:image:alt"} <= got.keys() and got["twitter:card"] == "summary_large_image"
    assert got["og:url"].startswith("https://mesh.example.org/") and got["og:image"].startswith("https://mesh.example.org/")
    picture = client.get(got["og:image"].removeprefix("https://mesh.example.org"))
    assert picture.headers["content-type"] == "image/png" and Image.open(io.BytesIO(picture.content)).size == (card.WIDE, card.HIGH)
    assert client.head(path).status_code == 200


def test_only_relays_have_a_picture(client):
    assert client.get("/r/cc.png").status_code == 404 and client.get("/r/zz.png").status_code == 404


def test_names_that_are_hard_to_draw():
    assert card.clean("🛻 Käpylä\u200d \ufe0f村") == "Käpylä"
    for name in ("", "🛻🛻", "W" * 200, "a b " * 60):
        assert Image.open(io.BytesIO(card.draw("up", name, "Working", "word " * 200, "foot"))).size == (card.WIDE, card.HIGH)
    f = card.font(36)
    assert all(f.getlength(x) <= 300 for x in card.lines("Wide" * 40 + " and more words here", f, 300, 3))


def test_every_icon_named_in_the_page_and_the_manifest_is_there(client):
    manifest = json.loads((WEB / "manifest.webmanifest").read_text())
    for i in manifest["icons"]:
        assert "x".join(map(str, Image.open(WEB / i["src"].lstrip("/")).size)) == i["sizes"]
    assert Image.open(WEB / "apple-touch-icon.png").size == (180, 180) and {(16, 16), (32, 32), (48, 48)} == Image.open(WEB / "favicon.ico").info["sizes"]
    for path in re.findall(r'<link rel="(?:icon|apple-touch-icon|manifest)" href="([^"]+)"', client.get("/").text):
        assert client.get(path).status_code == 200, path
