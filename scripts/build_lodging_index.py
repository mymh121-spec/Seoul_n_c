"""Build the lodging search index from Seoul's OA-16044 and OA-16043 CSVs.

python scripts/build_lodging_index.py RAW_DIRECTORY --output dist/lodging-index.js

The source specifies EPSG:5174. Convert to WGS84 longitude/latitude for use with
the bus stop coordinates. Keep the license ID so distinct businesses occupying
one building remain distinct. The registry reports permits, not room availability.
"""

import argparse
import csv
import json
import re
import unicodedata
from collections import defaultdict
from pathlib import Path

from pyproj import Transformer


SOURCE_NAME = "seoul_lodging_16044_20261201.csv"
TOURISM_SOURCE = "seoul_tour_lodging_16043_20261201.csv"
INCLUDED_TYPES = {"일반호텔", "관광호텔", "여관업", "여인숙업"}
GUEST_NAME = re.compile(r"게스트\s*하우스|게스트\s*하우쓰|호스텔|유스\s*호스텔|guest[\s-]*house|hostel", re.I)
HOTEL_NAME = re.compile(r"호텔|모텔|hotel|motel", re.I)


def read_permits(path, transformer, tourism=False):
    with path.open(encoding="cp949", newline="") as file:
        for row in csv.DictReader(file):
            if row["영업상태명"] != "영업/정상" or row["상세영업상태명"] != ("영업중" if tourism else "영업"):
                continue
            name = row["사업장명"].strip()
            category = row["관광숙박업상세명" if tourism else "위생업태명"].strip()
            if tourism and category != "호스텔업":
                continue
            if not tourism and category not in INCLUDED_TYPES and not GUEST_NAME.search(name):
                continue
            x, y = row["좌표정보(X)"].strip(), row["좌표정보(Y)"].strip()
            if not x or not y:
                continue
            key = row["관리번호"].strip()
            if tourism:
                key = row["개방자치단체코드"].strip() + ":" + key
            address = row["도로명주소"].strip() or row["지번주소"].strip()
            lon, lat = transformer.transform(float(x), float(y), errcheck=True)
            # A wrong source CRS or swapped axes would move every candidate.
            if not key or not name or not address or not (126.7 < lon < 127.3 and 37.4 < lat < 37.75):
                raise ValueError(f"Invalid Seoul permit or coordinates: {key}")
            if tourism:
                kind, evidence = "guest", "관광숙박업 등록 · 호스텔업"
            elif GUEST_NAME.search(name):
                kind, evidence = "guest", "등록 상호에 게스트하우스·호스텔 표기"
            elif category in {"일반호텔", "관광호텔"}:
                kind, evidence = "private", "숙박업 등록 · " + category
            elif HOTEL_NAME.search(name):
                kind, evidence = "private", "등록 상호에 호텔·모텔 표기"
            else:
                kind, evidence = "unknown", "등록 업태만으로 유형 확인 어려움"
            yield {"id": key, "name": name, "addr": address, "type": category,
                   "coord": [round(lon, 8), round(lat, 8)], "stayKind": kind, "stayEvidence": evidence}, row


def aliases(name):
    def norm(text):
        return re.sub(r"[^\w]", "", unicodedata.normalize("NFKC", text).lower())
    return {norm(name), norm(re.sub(r"[(（][^()（）]*[)）]", "", name))} - {""}


def address_keys(row):
    # Compare registered building addresses (never merge by coordinates alone).
    keys = set()
    for field in ("도로명주소", "지번주소"):
        match = re.match(r"서울특별시\s+(\S+구)\s+(.+?)\s+(\d+(?:-\d+)?)\b", row[field].strip())
        if match:
            keys.add((field, *match.groups()))
    return keys


def load_lodgings(raw_directory):
    transformer = Transformer.from_crs(5174, 4326, always_xy=True)
    lodgings = {}
    by_building_and_name = defaultdict(set)
    permit_aliases = {}
    for tourism, file in [(False, SOURCE_NAME), (True, TOURISM_SOURCE)]:
        for entry, raw in read_permits(raw_directory / file, transformer, tourism):
            permit = entry["id"]
            keys = {(address, name) for address in address_keys(raw) for name in aliases(entry["name"])}
            matches = set().union(*(by_building_and_name[key] for key in keys))
            if tourism and len(matches) == 1:
                existing = next(iter(matches))
                lodgings[existing].update(stayKind="guest", stayEvidence=entry["stayEvidence"])
                permit_aliases[permit] = existing
                continue
            if permit in lodgings and entry != lodgings[permit]:
                raise ValueError(f"Conflicting records for permit {permit}")
            lodgings[permit] = entry
            for key in keys:
                by_building_and_name[key].add(permit)
    amenities_path = Path(__file__).resolve().parents[1] / "data" / "lodging-amenities.json"
    for info in json.loads(amenities_path.read_text(encoding="utf-8")):
        permit = permit_aliases.get(info["permitId"], info["permitId"])
        entry = lodgings[permit]
        if not aliases(info["name"]) & aliases(entry["name"]):
            raise ValueError(f"Recheck operator information for renamed lodging {permit}")
        for field in ("rooms", "facilities", "facilityUrl"):
            if field in info:
                entry[field] = info[field]
        if info.get("verifiedKind"):
            entry.update(stayKind=info["verifiedKind"], stayEvidence="숙소 공식 홈페이지")
    if not lodgings:
        raise ValueError("No active, geocoded lodging permits in source")
    return [lodgings[key] for key in sorted(lodgings)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("raw_directory", type=Path)
    parser.add_argument("--output", type=Path,
                        default=Path(__file__).resolve().parents[1] / "dist" / "lodging-index.js")
    args = parser.parse_args()
    lodgings = load_lodgings(args.raw_directory)
    # One business per line keeps the generated file compact and diffable.
    rows = [json.dumps(item, ensure_ascii=False, separators=(",", ":")) for item in lodgings]
    payload = "globalThis.NIGHT_LODGINGS=[\n" + ",\n".join(rows) + "\n];\n"
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(payload, encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
