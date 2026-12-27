"""Makes the site's icons and the backgrounds of its preview pictures: .venv/bin/python tools_brand.py  (needs rsvg-convert)
Run it again after a change of web/favicon.svg, web/icons.svg or the colours."""
import io
import pathlib
import re
import subprocess

from PIL import Image, ImageDraw

from app import card

WEB, OUT = pathlib.Path("web"), card.HERE
SIGNS = {"up": "circle-check", "unsure": "circle-help", "down": "circle-x", "unknown": "circle-dot"}
PAGE, BLUE = "#0f0f0f", "#6aabf1"
LOGO = re.search(r"</style>(.*)</svg>", (WEB / "favicon.svg").read_text(), re.S)[1]


def picture(body, colour, size, stroke=2):
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{colour}" stroke-width="{stroke}" stroke-linecap="round" stroke-linejoin="round">{body}</svg>'
    return Image.open(io.BytesIO(subprocess.run(["rsvg-convert", "-w", str(size), "-h", str(size)], input=svg.encode(), capture_output=True, check=True).stdout)).convert("RGBA")


def tile(size, inner):
    im, logo = Image.new("RGBA", (size, size), PAGE), picture(LOGO, BLUE, inner)
    im.alpha_composite(logo, ((size - inner) // 2,) * 2)
    return im.convert("RGB")


# Apple and Android put the picture on their own shape, so it needs a filled ground; the maskable one keeps the sign inside the middle 409 px circle.
tile(180, 128).save(WEB / "apple-touch-icon.png", optimize=True)
tile(192, 144).save(WEB / "icon-192.png", optimize=True)
tile(512, 384).save(WEB / "icon-512.png", optimize=True)
tile(512, 280).save(WEB / "icon-mask.png", optimize=True)
picture(LOGO, "#338ced", 48).save(WEB / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])

sprite = (WEB / "icons.svg").read_text()
for name in [*SIGNS, "site"]:
    im = Image.new("RGBA", (card.WIDE, card.HIGH), PAGE)
    d = ImageDraw.Draw(im)
    d.rectangle((0, 0, card.WIDE, 11), fill=card.TONE.get(name, BLUE))
    if name == "site":
        im.alpha_composite(picture(LOGO, BLUE, 152), (card.EDGE, 168))
    else:
        im.alpha_composite(picture(LOGO, BLUE, 48), (card.EDGE, 56))
        d.text((card.EDGE + 64, 56), "Kuvastin", fill=card.INK, font=card.font(34, True))
        im.alpha_composite(picture(re.search(rf'<symbol id="{SIGNS[name]}"[^>]*>(.*?)</symbol>', sprite, re.S)[1], card.TONE[name], 152, 2), (card.EDGE, 176))
    im.convert("RGB").save(OUT / f"card-{name}.png", optimize=True)
(WEB / "card.png").write_bytes(card.draw(None, "Kuvastin", "Is my MeshCore radio working?", "Plain answers for relay owners and companion users: status, map, routes, and what to do.", "Finland, the Nordics and the Baltics. Data from CoreScope."))
