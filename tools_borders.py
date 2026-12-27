"""Cuts the Nordic and Baltic countries out of Natural Earth (public domain) into content/borders.json:
python3 -I tools_borders.py ne_50m_admin_0_countries.geojson
https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_50m_admin_0_countries.geojson"""
import json
import pathlib
import sys

WANT = {"FIN": "FI", "ALD": "FI", "EST": "EE", "LVA": "LV", "LTU": "LT", "SWE": "SE", "NOR": "NO", "DNK": "DK", "FRO": "DK", "ISL": "IS",
        "RUS": "-", "BLR": "-", "POL": "-", "DEU": "-", "GBR": "-", "NLD": "-", "UKR": "-"}      # neighbours only keep a border point from being guessed wrong
out = {}
for f in json.load(open(sys.argv[1]))["features"]:
    code = WANT.get(f["properties"]["ADM0_A3"])
    if not code:
        continue
    g = f["geometry"]
    for poly in [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]:
        ring = [[round(x, 3), round(y, 3)] for x, y in poly[0]]
        if max(x for x, _ in ring) > -26 and min(x for x, _ in ring) < 45 and max(y for _, y in ring) > 50:
            out.setdefault(code, []).append(ring)
missing = set(WANT.values()) - set(out)
if missing:
    sys.exit(f"not in the file: {missing}")
path = pathlib.Path(__file__).with_name("content") / "borders.json"
path.write_text(json.dumps(out, separators=(",", ":")))
print(path.stat().st_size, {k: len(v) for k, v in out.items()})
