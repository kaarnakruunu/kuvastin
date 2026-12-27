"""The visitor's address behind a reverse proxy: believed from the proxy named in .env, from nobody else."""
import asyncio

import pytest
import uvicorn

PROXY, VISITOR = "192.0.2.10", "203.0.113.7"


def seen(monkeypatch, trusted, peer, forwarded):
    """Goes through uvicorn's own start-up, set up the way the service starts it."""
    got = {}

    async def app(scope, receive, send):
        got.update(client=scope["client"][0], scheme=scope["scheme"])
    monkeypatch.setenv("FORWARDED_ALLOW_IPS", trusted)
    config = uvicorn.Config(app, interface="asgi3", log_config=None)
    config.load()
    headers = [(b"x-forwarded-for", forwarded.encode()), (b"x-forwarded-proto", b"https")]
    asyncio.run(config.loaded_app({"type": "http", "client": (peer, 1), "scheme": "http", "headers": headers}, None, None))
    return got["client"], got["scheme"]


@pytest.mark.parametrize("trusted, peer, forwarded, want", [
    (PROXY, PROXY, VISITOR, (VISITOR, "https")),
    ("192.0.2.0/24", PROXY, VISITOR, (VISITOR, "https")),
    (PROXY, PROXY, f"198.51.100.1, {VISITOR}", (VISITOR, "https")),        # the visitor put a false address in front
    (PROXY, VISITOR, "198.51.100.1", (VISITOR, "http")),                   # somebody goes past the proxy
    ("", PROXY, VISITOR, (PROXY, "http")),                                 # nothing set: nobody is believed
])
def test_who_is_believed(monkeypatch, trusted, peer, forwarded, want):
    assert seen(monkeypatch, trusted, peer, forwarded) == want
