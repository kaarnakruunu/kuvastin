"""Collects the Lucide icons the site uses into one sprite: python3 tools_icons.py <path to lucide-static/icons>"""
import pathlib
import re
import sys

NAMES = """radio-tower smartphone search star house map messages-square cpu lightbulb settings sun moon monitor check circle-check circle-help
circle-x circle-dot info triangle-alert repeat arrow-left-right arrow-left arrow-right ear-off satellite-dish clock globe fingerprint power
audio-lines battery-medium send door-open megaphone map-pin map-pin-off locate bell bell-off rss x external-link history route network
bug wrench sparkles eye shield-alert users hash server chevron-right copy trash-2 refresh-cw activity thermometer circle-minus door-closed plug antenna scale waypoints undo-2 flag plus mountain trees ellipsis share-2 square-check gauge car badge-check""".split()
src, out = pathlib.Path(sys.argv[1]), []
for name in NAMES:
    f = src / f"{name}.svg"
    if not f.exists():
        sys.exit(f"no such icon: {name}")
    body = re.search(r"<svg[^>]*>(.*)</svg>", f.read_text(), re.S)[1]
    out.append(f'<symbol id="{name}" viewBox="0 0 24 24">{" ".join(body.split())}</symbol>')
pathlib.Path(__file__).with_name("web").joinpath("icons.svg").write_text(
    '<svg xmlns="http://www.w3.org/2000/svg"><!-- Lucide, ISC licence, see vendor/lucide-LICENSE.txt -->' + "".join(out) + "</svg>")
print(len(out), "icons")
