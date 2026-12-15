#!/usr/bin/env python3
"""Build the lightweight public war map's static atlas and dated offline snapshot."""

import argparse
from datetime import datetime, timezone
from hashlib import sha256
from html import unescape
import json
from math import isfinite, sqrt
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[2]
MAP_LIST = Path('War/Content/Blueprints/Data/BPMapList.json')
WAR_API = 'https://github.com/clapfoot/warapi'
CAPTURE_URL = 'https://foxholestats.com/index.php?map=Conquest_Total&days=999'
CAPTURE_SHA256 = '9fe98e4875dcd2249e78f825c4fd8879ec8dd44920b2cafa8ebc790011ab7361'
CAPTURE_WAR = 142
CAPTURE_START_MS = 1793120403238  # WC142 conquestStartTime from the archived war clock
CAPTURE_TIME = 1794763922  # UTC seconds in the archived public Conquest_Total state
REGION_ID = re.compile(r'[A-Za-z][A-Za-z0-9]{0,49}')
CHANGE_LIMIT = 20
CONTROL_BASES = {45: 'Relic Base', 46: 'Relic Base', 47: 'Relic Base',
                 56: 'Town Base T1', 57: 'Town Base T2', 58: 'Town Base T3'}
EVENT_ROW = re.compile(
    r"<li data-iconType='(\d+)' class='[^']*' title='\[(\d+)\]'>"
    r"<span class='(\w+)'><img src='images/MapIcons/cache/[^']+\.png'\s*/>([^<]*)</span>"
    r"<span class='(\w+)'>\s*Game Day (\d+),\s*<span[^>]*class='time'>(\d+)</span>"
)
CONTROL_ACTION = re.compile(r'(.+) was (Taken|Lost) by (Wardens|Colonials)')

# Developer War API IDs, current public building names, and the archived public
# marker names (notably code 97, also corroborated by the game's BPAAGunAI).
ICON_GROUPS = {
    'base': {8: 'Forward Base', 27: 'Keep', 35: 'Safehouse',
             45: 'Relic Base', 46: 'Relic Base', 47: 'Relic Base',
             56: 'Town Base T1', 57: 'Town Base T2', 58: 'Town Base T3'},
    'stockpile': {33: 'Storage Depot', 52: 'Seaport', 88: 'Aircraft Depot'},
    'industry': {12: 'Vehicle Factory', 17: 'Refinery', 18: 'Shipyard',
                 19: 'Engineering Center', 34: 'Factory', 39: 'Construction Yard',
                 51: 'Mass Production Factory', 89: 'Aircraft Factory'},
    'resource': {20: 'Salvage Field', 21: 'Component Field', 23: 'Sulfur Field',
                 32: 'Sulfur Mine', 38: 'Salvage Mine', 40: 'Component Mine',
                 61: 'Coal Field', 62: 'Oil Field', 75: 'Oil Rig'},
    'other': {11: 'Hospital', 28: 'Observation Tower', 53: 'Coastal Gun',
              59: 'Storm Cannon', 60: 'Intel Center', 83: 'Weather Station', 84: 'Mortar House',
              90: 'Aircraft Radar', 91: 'Aircraft Runway T1', 92: 'Aircraft Runway T2',
              97: 'Anti-Air Gun'},
}
ICON_TYPES = dict(sorted((code, {'name': name, 'category': category})
                         for category, names in ICON_GROUPS.items() for code, name in names.items()))


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def world_from_exports(exports):
    defaults, = (obj['Properties'] for obj in read_json(exports / MAP_LIST)
                 if obj.get('Name') == 'Default__BPMapList_C')
    maps = []
    for row in defaults['MapDatabase']:
        value = row['Value']
        if value.get('bIsInHexGrid') is True:
            maps.append({'codeName': row['Key'], 'worldConquestMapId': value['WorldConquestMapId'],
                         'gridCoord': {'x': value['GridCoord']['X'], 'y': value['GridCoord']['Y']},
                         'displayName': value['DisplayName']['SourceString'], 'isInHexGrid': True})
    return {'gameBuild': read_json(exports / 'game-build.json'), 'maps': maps}


def build_atlas(world):
    build = world['gameBuild']
    if build['branch'] != 'public' or not (build['steamBuildId'] and build['clientVersion']):
        raise ValueError('atlas needs a build-identified public map export')
    radius = 100
    hex_width, hex_height = 2 * radius, sqrt(3) * radius
    regions, ids, cells = [], set(), set()
    for row in world['maps']:
        if row.get('isInHexGrid') is not True:
            continue
        id_, name = row['codeName'], row['displayName']
        q, r = (row['gridCoord'][key] for key in ('x', 'y'))
        if (not REGION_ID.fullmatch(id_) or row['worldConquestMapId'] != f'EWorldConquestMapId::{id_}'
                or not isinstance(name, str) or not name.strip() or type(q) is not int or type(r) is not int
                or id_ in ids or (q, r) in cells):
            raise ValueError(f'invalid or duplicate conquest region: {id_!r}')
        ids.add(id_)
        cells.add((q, r))
        regions.append({'id': id_, 'name': name, 'grid': {'q': q, 'r': r},
                        'cx': 1.5 * radius * q, 'cy': hex_height * (r + q / 2)})
    if not regions:
        raise ValueError('no public conquest hexes')
    min_x, max_x = min(row['cx'] for row in regions), max(row['cx'] for row in regions)
    min_y, max_y = min(row['cy'] for row in regions), max(row['cy'] for row in regions)
    for row in regions:
        row['cx'] = round(row['cx'] - min_x + radius, 8)
        row['cy'] = round(row['cy'] - min_y + hex_height / 2, 8)
    return {
        'schemaVersion': 1,
        'source': {'gameVersion': build['clientVersion'], 'buildId': build['steamBuildId'],
                   'branch': build['branch'], 'asset': str(MAP_LIST), 'iconReference': WAR_API + '#map-icons'},
        'geometry': {'coordinateSystem': 'north-up-x-right-y-down', 'orientation': 'flat-top',
                     'width': round(max_x - min_x + hex_width, 8), 'height': round(max_y - min_y + hex_height, 8),
                     'hexRadius': radius, 'hexWidth': hex_width, 'hexHeight': round(hex_height, 8)},
        'regions': sorted(regions, key=lambda row: row['id']),
        'iconTypes': {str(code): item for code, item in ICON_TYPES.items()},
    }


def nonnegative_counter(value):
    if type(value) is str and re.fullmatch(r'[0-9]+', value):
        return int(value)
    if type(value) is int and value >= 0:
        return value
    raise ValueError('invalid public casualty counter or timestamp')


def public_marker(item):
    code = item['iconType']
    x, y = item['x'], item['y']
    team, flags = item['teamId'], item['flags']
    if (type(code) is not int or code not in ICON_TYPES
            or not all(type(v) in (float, int) and isfinite(v) and 0 <= v <= 1 for v in (x, y))
            or team not in ('WARDENS', 'COLONIALS', 'NONE') or type(flags) is not int or flags < 0):
        raise ValueError(f'invalid or unverified public marker: iconType={code!r}')
    marker = {'x': x, 'y': y, 'iconType': code, 'teamId': team, 'flags': flags}
    name = item.get('name')
    if isinstance(name, str) and name.strip():
        marker['name'] = name
    return marker


def snapshot_regions(states, region_ids, capture_ms):
    regions = {}
    for state in states:
        id_, section = state['mapName'], state['mapItems']
        if id_ == 'Conquest_Total':
            continue
        if id_ not in region_ids or id_ in regions or not isinstance(section, dict):
            raise ValueError(f'unexpected or duplicate archived region: {id_!r}')
        updated = nonnegative_counter(section['lastUpdated'])
        report_updated = nonnegative_counter(state['time']) * 1000
        if not (0 < updated <= capture_ms and 0 < report_updated <= capture_ms):
            raise ValueError(f'unverified update times for {id_!r}')
        # Only the public mapItems array. Do not copy faction-scoped arrays or other HTML/JS fields.
        markers = [public_marker(item) for item in section['mapItems']]
        markers.sort(key=lambda item: (item['iconType'], item.get('name', ''), item['x'], item['y'],
                                       item['teamId'], item['flags']))
        regions[id_] = {
            'lastUpdated': updated, 'mapItems': markers,
            'casualtiesLastUpdated': report_updated,
            'casualties': {'wardens': nonnegative_counter(state['wardenCasualties']),
                           'colonials': nonnegative_counter(state['colonialCasualties'])},
        }
    if regions.keys() != region_ids:
        raise ValueError('archived public page does not match the atlas coverage')
    return dict(sorted(regions.items()))


def archived_changes(page, states, region_ids, capture_ms):
    # Join the feed's human labels to the same page's validated map IDs, not to
    # a fuzzy spelling match against the game (e.g. "Kings Cage" in this feed).
    by_label = {}
    for state in states:
        id_ = state['mapName']
        if id_ not in region_ids:
            continue
        label = ' '.join(state['displayName'].split())
        if not label or label in by_label:
            raise ValueError(f'ambiguous archived region label: {label!r}')
        by_label[label] = id_
    events, seen = [], set()
    for code, event_id, team, text, clock_team, hour, stamp in EVENT_ROW.findall(page):
        code, event_id, hour, stamp = map(int, (code, event_id, hour, stamp))
        at = stamp * 1000
        if (code not in CONTROL_BASES or event_id in seen or hour < 1
                or not CAPTURE_START_MS <= at <= capture_ms
                or abs((hour - 1) * 3600000 - (at - CAPTURE_START_MS)) >= 3600000):
            continue
        label, sep, desc = ' '.join(unescape(text).split()).partition(' - ')
        match = CONTROL_ACTION.fullmatch(desc)
        if not (sep and label in by_label and match and team == clock_team == match[3].upper()):
            continue
        suffix = ' ' + CONTROL_BASES[code]
        if match[1].endswith(suffix) and len(match[1]) > len(suffix):
            seen.add(event_id)
            events.append((at, event_id, by_label[label], match[1][:-len(suffix)], code, team, match[2]))
    captures, previous, dropped = [], {}, set()
    for at, event_id, region, name, code, team, action in sorted(events):
        site = (region, name, code)
        prior = previous.get(site)
        if (action == 'Lost' and prior and prior[3] == 'Taken' and prior[2] == team
                and at - prior[0] <= 120000):
            # This rapid Taken/Lost pattern can be a region-flip echo. The
            # later loss only excludes the suspect capture; it is not shown.
            dropped.add(prior[1])
        if action == 'Taken':
            captures.append((event_id, {'region': region, 'name': name, 'teamId': team,
                                        'at': at, 'kind': 'capture'}))
        previous[site] = (at, event_id, team, action)
    return [change for event_id, change in reversed(captures) if event_id not in dropped][:CHANGE_LIMIT]


def iso(ms):
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).isoformat(timespec='milliseconds').replace('.000+00:00', 'Z').replace('+00:00', 'Z')


def build_snapshot(capture, atlas):
    if sha256(capture).hexdigest() != CAPTURE_SHA256:
        raise ValueError('not the pinned Able WC142 archive; see map-data.md')
    page = capture.decode('utf-8')
    match = re.search(r'\bvar jsStates\s*=\s*(\[.*?\]);\s*\n', page)
    if not match or set(re.findall(r'World Conquest\s+(\d+)\b', page)) != {str(CAPTURE_WAR)}:
        raise ValueError('archive no longer verifies the war and its map state')
    states = json.loads(match[1])
    aggregate, = (state for state in states if state['mapName'] == 'Conquest_Total')
    seconds = nonnegative_counter(aggregate['time'])
    if seconds != CAPTURE_TIME:
        raise ValueError('archive capture date mismatch')
    regions = snapshot_regions(states, {row['id'] for row in atlas['regions']}, seconds * 1000)
    return {
        'schemaVersion': 1, 'shard': 'Able', 'warNumber': CAPTURE_WAR, 'historical': True,
        'warStatus': 'active', 'capturedAt': iso(seconds * 1000),
        'label': 'Historical · Able WC142 · 15 November 2026, 17:32 UTC',
        'source': {'name': 'Archived FoxholeStats public map', 'url': CAPTURE_URL, 'sha256': CAPTURE_SHA256},
        'changes': archived_changes(page, states, regions.keys(), seconds * 1000),
        'regions': regions,
    }


def write_json(path, value, *, compact_regions=False):
    if compact_regions:
        regions = value['regions']
        header = json.dumps({key: data for key, data in value.items() if key != 'regions'},
                            ensure_ascii=False, indent=2)
        rows = [f'    {json.dumps(key)}: {json.dumps(row, ensure_ascii=False, separators=(",", ":"))}'
                for key, row in regions.items()]
        text = header[:-2] + ',\n  "regions": {\n' + ',\n'.join(rows) + '\n  }\n}'
    else:
        text = json.dumps(value, ensure_ascii=False, indent=2)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text + '\n', encoding='utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group()
    source.add_argument('--world', type=Path, default=ROOT / 'parser/data/world.json')
    source.add_argument('--exports', type=Path, help='build-identified game exports root')
    parser.add_argument('--capture', type=Path, help='pinned Able WC142 archived HTML; otherwise only build atlas')
    parser.add_argument('--output-dir', type=Path, default=ROOT / 'public/map')
    args = parser.parse_args()
    atlas = build_atlas(world_from_exports(args.exports) if args.exports else read_json(args.world))
    snapshot = build_snapshot(args.capture.read_bytes(), atlas) if args.capture else None
    write_json(args.output_dir / 'atlas.json', atlas)
    if snapshot:
        write_json(args.output_dir / 'snapshot.json', snapshot, compact_regions=True)


if __name__ == '__main__':
    main()
