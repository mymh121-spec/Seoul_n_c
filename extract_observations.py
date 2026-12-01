"""Build the demo's route and traffic snapshots from Seoul's November 2026 files.

python extract_observations.py RAW_DIRECTORY --output-dir dist
Omit --output-dir to print observations.js only, as in the original extractor.
"""

import argparse
import csv
import io
import json
import sys
import zipfile
from collections import defaultdict
from pathlib import Path

import openpyxl


DATA_DIRECTORY = Path(__file__).resolve().parent / "data"
DAYS = ("20261120", "20261121", "20261122")


def resolve_hotels(scenarios):
    for key, corridor in scenarios.items():
        if "hotels" in corridor and "hotelsFrom" in corridor:
            raise ValueError(f"{key!r} has both hotels and hotelsFrom")
    for key, corridor in scenarios.items():
        current = key
        visited = set()
        while "hotels" not in scenarios[current]:
            if current in visited:
                raise ValueError(f"Circular hotelsFrom for {key!r} at {current!r}")
            visited.add(current)
            target = scenarios[current].get("hotelsFrom")
            if target not in scenarios:
                raise ValueError(f"{current!r} has missing hotel source {target!r}")
            current = target
        corridor["hotels"] = scenarios[current]["hotels"]
        corridor.pop("hotelsFrom", None)


def load_scenarios():
    base = json.loads((DATA_DIRECTORY / "base.json").read_text(encoding="utf-8"))
    scenarios = base["scenarios"]
    for path in sorted(DATA_DIRECTORY.glob("corridors-*.json")):
        corridors = json.loads(path.read_text(encoding="utf-8-sig"))
        if isinstance(corridors, dict):
            corridors = [dict(entry, id=key) for key, entry in corridors.items()]
        for entry in corridors:
            key = entry.pop("id")
            if key in scenarios:
                raise ValueError(f"Duplicate corridor ID {key!r} in {path.name}")
            scenarios[key] = entry
    resolve_hotels(scenarios)
    return scenarios, base["routeInfo"]


def required_ranges(scenarios):
    sequences = defaultdict(set)
    edges = defaultdict(set)
    for key, corridor in scenarios.items():
        route = corridor["route"]
        intervals = [(corridor["start"], max(corridor[field] for field in ("mid", "near", "finish")))]
        if "returnFrom" in corridor:
            intervals.append((corridor["returnFrom"], corridor.get("returnTo", corridor["finish"])))
        for first, last in intervals:
            if first > last:
                raise ValueError(f"Check {key!r}: {route} stop order {first} to {last}")
            sequences[route].update(range(first, last + 1))
            edges[route].update((seq, seq + 1) for seq in range(first, last))
    return sequences, edges


def read_stops(source, scenarios, route_info):
    sequences, edges = required_ranges(scenarios)
    routes = {name: {"stops": [], **route_info.get(name, {})} for name in sequences}
    route_ids = {}
    nodes = {}
    # The workbook includes both directions under one route ID. Sequence and node
    # together distinguish repeated visits to the same stop. Preserve virtual stops.
    workbook = openpyxl.load_workbook(source / "seoul_night_bus_20261102_src61.xlsx", read_only=True)
    try:
        for route_id, name, seq, node, ars, stop_name, lon, lat in workbook.active.values:
            if name not in sequences or seq not in sequences[name]:
                continue
            route_id = str(route_id)
            if route_ids.setdefault(name, route_id) != route_id or (route_id, seq) in nodes:
                raise ValueError(f"Ambiguous route/sequence: {name} {seq}")
            nodes[route_id, seq] = str(node)
            routes[name]["stops"].append({
                "seq": seq, "name": stop_name, "id": str(ars).zfill(5),
                "lon": lon, "lat": lat,
            })
    finally:
        workbook.close()
    for name, meta in routes.items():
        meta["stops"].sort(key=lambda stop: stop["seq"])
        missing = sequences[name].difference(stop["seq"] for stop in meta["stops"])
        if missing:
            raise ValueError(f"{name}: stop sequences missing in source workbook: {sorted(missing)}")
    return routes, nodes, {value: key for key, value in route_ids.items()}, edges


def csv_rows(source, catalog):
    with zipfile.ZipFile(source / f"night-{catalog}-261130.zip") as archive:
        files = [name for name in archive.namelist() if name.lower().endswith(".csv")]
        if len(files) != 1:
            raise ValueError(f"Expected one CSV for {catalog}, found {files}")
        with io.TextIOWrapper(archive.open(files[0]), encoding="cp949", newline="") as stream:
            records = csv.reader(stream)
            next(records)
            yield from records


def read_observations(source, nodes, names, edges):
    data = {day: {name: {"counts": {}, "segments": {}} for name in sorted(names.values())} for day in DAYS}
    # Read each weekly archive once, even when corridors overlap.
    for row in csv_rows(source, "OA-21220"):
        day, route_id, node = row[:3]
        if day not in data or route_id not in names:
            continue
        seq = int(row[-1])
        if nodes.get((route_id, seq)) == node:
            totals = {h: int(value) for h, value in enumerate(row[4:28]) if value.strip() and int(value) > 0}
            data[day][names[route_id]]["counts"][seq] = totals

    for row in csv_rows(source, "OA-21217"):
        day, route_id, start_node, end_node = row[:4]
        if day not in data or route_id not in names:
            continue
        name = names[route_id]
        first, last = map(int, row[-2:])
        if (first, last) not in edges[name]:
            continue
        if nodes.get((route_id, first)) != start_node or nodes.get((route_id, last)) != end_node:
            continue
        seconds = {h: round(float(value), 2) for h, value in enumerate(row[5:29]) if value.strip() and float(value) > 0}
        segments = data[day][name]["segments"]
        segments.setdefault(first, {})[last] = [round(float(row[4]), 2), seconds]
    return data


def javascript(name, value):
    return f"globalThis.{name} = " + json.dumps(value, ensure_ascii=False, separators=(",", ":")) + ";\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="directory containing the original workbook and two weekly ZIPs")
    parser.add_argument("--output-dir", type=Path, help="write both data.js and observations.js here")
    args = parser.parse_args()
    scenarios, route_info = load_scenarios()
    routes, nodes, names, edges = read_stops(args.source, scenarios, route_info)
    observations = javascript("NIGHT_OBSERVATIONS", read_observations(args.source, nodes, names, edges))
    if args.output_dir is None:
        sys.stdout.write(observations)
        return
    args.output_dir.mkdir(parents=True, exist_ok=True)
    for filename, content in [
        ("data.js", javascript("NIGHT_DATA", {"routes": routes, "scenarios": scenarios})),
        ("observations.js", observations),
    ]:
        with (args.output_dir / filename).open("w", encoding="utf-8", newline="\n") as output:
            output.write(content)


if __name__ == "__main__":
    main()
