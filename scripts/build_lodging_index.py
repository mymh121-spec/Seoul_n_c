"""Build the lodging search index from Seoul's OA-16044 CSV (retrieved 2026-12-01).

python scripts/build_lodging_index.py RAW_DIRECTORY --output dist/lodging-index.js

The source specifies EPSG:5174. Convert to WGS84 longitude/latitude for use with
the bus stop coordinates. Keep the license ID so distinct businesses occupying
one building remain distinct. The registry reports permits, not room availability.
"""

import argparse
import csv
import json
from pathlib import Path

from pyproj import Transformer


SOURCE_NAME = "seoul_lodging_16044_20261201.csv"
INCLUDED_TYPES = {"일반호텔", "관광호텔", "여관업", "여인숙업"}


def load_lodgings(source_path):
    transformer = Transformer.from_crs(5174, 4326, always_xy=True)
    lodgings = {}
    with source_path.open(encoding="cp949", newline="") as file:
        for row in csv.DictReader(file):
            if row["영업상태명"] != "영업/정상" or row["상세영업상태명"] != "영업":
                continue
            category = row["위생업태명"]
            if category not in INCLUDED_TYPES:
                continue
            x, y = row["좌표정보(X)"].strip(), row["좌표정보(Y)"].strip()
            if not x or not y:
                continue
            key = row["관리번호"].strip()
            name = row["사업장명"].strip()
            address = row["도로명주소"].strip() or row["지번주소"].strip()
            lon, lat = transformer.transform(float(x), float(y), errcheck=True)
            # A wrong source CRS or swapped axes would move every candidate.
            if not key or not name or not address or not (126.7 < lon < 127.3 and 37.4 < lat < 37.75):
                raise ValueError(f"Invalid Seoul permit or coordinates: {key}")
            entry = {"id": key, "name": name, "addr": address, "type": category,
                     "coord": [round(lon, 8), round(lat, 8)]}
            if key in lodgings and entry != lodgings[key]:
                raise ValueError(f"Conflicting records for permit {key}")
            lodgings[key] = entry
    if not lodgings:
        raise ValueError("No active, geocoded lodging permits in source")
    return [lodgings[key] for key in sorted(lodgings)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("raw_directory", type=Path)
    parser.add_argument("--output", type=Path,
                        default=Path(__file__).resolve().parents[1] / "dist" / "lodging-index.js")
    args = parser.parse_args()
    lodgings = load_lodgings(args.raw_directory / SOURCE_NAME)
    # One business per line keeps the generated file compact and diffable.
    rows = [json.dumps(item, ensure_ascii=False, separators=(",", ":")) for item in lodgings]
    payload = "globalThis.NIGHT_LODGINGS=[\n" + ",\n".join(rows) + "\n];\n"
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(payload, encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
