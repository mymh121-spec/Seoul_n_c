import csv
import io
import json
import sys
import zipfile
from pathlib import Path

import openpyxl

source = Path(sys.argv[1])
stops = {}
workbook = openpyxl.load_workbook(source / 'seoul_night_bus_20261102_src61.xlsx', read_only=True)
for route_id, route, seq, node, *_ in workbook.active.values:
    if route == 'N61' and 132 <= seq <= 181 or route == 'N72' and (19 <= seq <= 21 or 134 <= seq <= 152):
        stops[(str(route_id), seq)] = (route, str(node))

def rows(catalog):
    with zipfile.ZipFile(source / f'night-{catalog}-261130.zip') as archive:
        with io.TextIOWrapper(archive.open(archive.namelist()[0]), encoding='cp949') as stream:
            records = csv.reader(stream)
            next(records)
            yield from records

days = ('20261120', '20261121', '20261122')
data = {date: {route: {'counts': {}, 'segments': {}} for route in ('N61', 'N72')} for date in days}
for row in rows('OA-21220'):
    date, route_id, node = row[:3]
    if date not in data:
        continue
    seq = int(row[-1])
    match = stops.get((route_id, seq))
    if match and node == match[1]:
        data[date][match[0]]['counts'][seq] = {i: int(value) for i, value in enumerate(row[4:28]) if value.strip() and int(value) > 0}

for row in rows('OA-21217'):
    date, route_id, departure, arrival = row[:4]
    if date not in data:
        continue
    first, last = map(int, row[-2:])
    start, end = (stops.get((route_id, seq)) for seq in (first, last))
    if start and end and arrival == end[1] and departure == start[1]:
        duration = {i: round(float(value), 2) for i, value in enumerate(row[5:29]) if value.strip() and float(value) > 0}
        data[date][start[0]]['segments'].setdefault(first, {})[last] = [round(float(row[4]), 2), duration]

print('globalThis.NIGHT_OBSERVATIONS = ' + json.dumps(data, separators=(',', ':')) + ';')
