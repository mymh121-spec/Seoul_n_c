"""Build the 1 km catchments from Seoul's November 2026 route, station and BIS files.

python scripts/build_stop_index.py RAW_DIRECTORY --output dist/stop-index.js

OA-1095 (2026-11-02) supplies the November route sequence and WGS84 stop positions.
TAIMS station coordinates (data_id=36, file 10229) define each area's reference
point; the station ID selects the same platform/line as the area research table.
BIS route metadata (data_id=54, file 10247) supplies the turnaround node, not
the stop-only sequence: its sequence includes non-stop nodes and cannot be joined.
"""

import argparse
import csv
import json
import math
import re
from collections import defaultdict
from pathlib import Path

import openpyxl


WORKBOOK = "seoul_night_bus_20261102_src61.xlsx"
STATIONS = "seoul_n_station_master_taims_10229.csv"
ROUTE_DETAILS = "seoul_n_bus_bis_10247.csv"
RADIUS_METERS = 1000
ROUTES = set("N13 N15 N16 N26 N30 N31 N37 N51 N61 N62 N64 N72 N73 N75".split())
STATION_IDS = {
    "건대입구": "0212", "이태원": "2631", "홍대입구": "1264", "강남": "0222",
    "압구정": "0326", "압구정로데오": "1848", "신사": "0327", "구로": "1701",
    "구로디지털단지": "0232", "을지로3가": "0203", "신림": "0230", "잠실새내": "0217",
    "수유": "0414", "종로3가": "0319", "신촌": "0240", "영등포": "1006",
    "동대문역사문화공원": "0205", "역삼": "0221", "영등포시장": "2525", "사당": "0433",
    "보라매": "2744", "가산디지털단지": "2748", "강변": "0214", "명동": "0424", "군자": "2545",
}
NON_PASSENGER = re.compile("가상|미정차|무정차|회차지점|통과지점|승차전용|하차전용")


def distance_meters(lon1, lat1, lon2, lat2):
    delta_lon = math.radians(lon2 - lon1)
    delta_lat = math.radians(lat2 - lat1)
    h = (math.sin(delta_lat / 2) ** 2
         + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2))
         * math.sin(delta_lon / 2) ** 2)
    return 2 * 6371000 * math.asin(math.sqrt(h))


def load_centers(station_path):
    with station_path.open(encoding="utf-8-sig", newline="") as source:
        master = {row["외구간_역_수"]: row for row in csv.DictReader(source)}
    centers = {}
    for key, station_id in STATION_IDS.items():
        row = master[station_id]
        name = row["역한글명칭"]
        if name.split("(")[0] != key:
            raise ValueError(f"Station {station_id}: expected {key}, got {name}")
        centers[key] = {
            "name": key + "역", "line": row["호선명칭"], "stationId": station_id,
            "coord": [float(row["환승역X좌표"]), float(row["환승역Y좌표"])],
        }
    return centers


def load_turn_nodes(path):
    # The BIS export puts a byte order mark at the start of every cell.
    with path.open(encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        reader.fieldnames = [field.lstrip("\ufeff") for field in reader.fieldnames]
        return {int(row["노선ID"].lstrip("\ufeff")): int(row["회차정류장ID"].lstrip("\ufeff"))
                for row in reader}


def first_return_index(route, rows, turn_node):
    """First row on the return leg, with no cross-terminal or wraparound trips."""
    if route == "N75" and turn_node == 120000453:
        # BIS still names the old Sillim garage, missing from November's stop
        # list. TOPIS lists Gwanaksan entrance then Sillim Middle School.
        # Match both November platforms, never infer the cut from list length.
        pair = (120000058, 120000041)  # ARS 21159 -> 21142
        if not any(row[3] == turn_node for row in rows):
            matches = [i for i in range(1, len(rows)) if (rows[i-1][3], rows[i][3]) == pair]
            if len(matches) == 1:
                return matches[0]
    matches = [i for i, row in enumerate(rows) if row[3] == turn_node]
    if len(matches) != 1 or not 0 < matches[0] < len(rows) - 1:
        raise ValueError(f"{route}: cannot locate unique turnaround node {turn_node}")
    index = matches[0]
    # Separate arrival and departure platforms at these three terminals.
    # BIS refers to the departure platform; arrival is the previous stop.
    departure_platforms = {
        "N13": ("24658", "24503"), "N37": ("12470", "12469"), "N73": ("12143", "12148"),
    }
    if route in departure_platforms:
        if (rows[index - 1][4], rows[index][4]) != departure_platforms[route]:
            raise ValueError(f"{route}: review its terminal platforms")
        return index
    return index + 1


def load_route_stops(workbook_path, route_details_path=None):
    workbook_path = Path(workbook_path)
    turns = load_turn_nodes(route_details_path or workbook_path.with_name(ROUTE_DETAILS))
    workbook = openpyxl.load_workbook(workbook_path, read_only=True, data_only=True)
    try:
        values = iter(workbook.active.values)
        expected = ("ROUTE_ID", "노선명", "순번", "NODE_ID", "ARS_ID", "정류소명", "X좌표", "Y좌표")
        if next(values) != expected:
            raise ValueError("Unknown route-stop workbook headers")
        by_route = defaultdict(list)
        for row in values:
            if row[1] in ROUTES:
                by_route[row[1]].append(row)
    finally:
        workbook.close()
    if set(by_route) != ROUTES:
        raise ValueError(f"Missing route(s): {sorted(ROUTES - set(by_route))}")
    stops = []
    for route, rows in sorted(by_route.items()):
        rows.sort(key=lambda r: r[2])
        if [r[2] for r in rows] != list(range(1, len(rows) + 1)):
            raise ValueError(f"{route}: incomplete or duplicate stop sequence")
        first_return = first_return_index(route, rows, turns[rows[0][0]])
        for i, (_, _, seq, _, ars, name, lon, lat) in enumerate(rows):
            if not re.fullmatch(r"[0-9]{5}", str(ars)) or NON_PASSENGER.search(name):
                continue
            if not (125 < lon < 129 and 35 < lat < 39):
                raise ValueError(f"{route} {ars}: invalid longitude/latitude")
            stops.append({"route": route, "seq": seq, "id": ars, "name": name,
                          "lon": lon, "lat": lat, "direction": int(i >= first_return)})
    return stops


def build_index(stops, centers):
    direction_names = {}
    for stop in stops:  # visits are already in route order
        direction_names.setdefault(stop["route"], ["", ""])[stop["direction"]] = stop["name"]
    for center in centers.values():
        nearby = []
        for stop in stops:
            distance = distance_meters(*center["coord"], stop["lon"], stop["lat"])
            if distance <= RADIUS_METERS:
                nearby.append({**stop, "distance": round(distance, 3)})
        center["stops"] = sorted(nearby, key=lambda s: (s["distance"], s["route"], s["seq"]))
    return {"radiusMeters": RADIUS_METERS, "routeDate": "2026-11-02",
            "directionNames": direction_names, "centers": centers}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("raw_directory", type=Path)
    parser.add_argument("--output", type=Path,
                        default=Path(__file__).resolve().parents[1] / "dist" / "stop-index.js")
    args = parser.parse_args()
    stops = load_route_stops(args.raw_directory / WORKBOOK)
    index = build_index(stops, load_centers(args.raw_directory / STATIONS))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(index, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    args.output.write_text(f"globalThis.NIGHT_STOP_INDEX={payload};\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
