#!/usr/bin/env python3
"""Build static replay site coordinates offline from replay-resources.sources.json.

Use --output DIR for review. Hashes cover decompressed inputs. These are site
locations, not observations of who held, built or operated them at any time.
"""
import argparse
from collections import Counter
from datetime import datetime
import gzip
from hashlib import sha256
import json
from math import floor
from pathlib import Path
import re
import xml.etree.ElementTree as ET

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
REPLAY = ROOT / 'public/replay'
OUTPUT = REPLAY / 'resources'
PINS = HERE / 'replay-resources.sources.json'
LABELS = {'grid': 'Archived FoxholeStats map', 'states': 'Archived FoxholeStats map',
          'snapshot': 'Archived FoxholeStats map', 'official': 'Archived War API map',
          'svg': 'Foxhole Wiki opening markers'}
# Fixed world locations, including depots whether rebuilt or not. Exclude
# player structures and runways (the icon itself would imply a specific tier).
WORLD_SITES = {11, 27, 28, 33, 35, 52, 53, 84, 88, 97}
SVG_ICONS = {
    'Salvage': 20, 'Components': 21, 'Sulfur': 23, 'SulfurMine': 32, 'SalvageMine': 38,
    'ComponentMine': 40, 'Coal': 61, 'OilWell': 62, 'FacilityMineOilRig': 75,
    'Vehicle': 12, 'Manufacturing': 17, 'Shipyard': 18, 'TechCenter': 19, 'Factory': 34,
    'ConstructionYard': 39, 'MassProductionFactory': 51, 'AircraftFactory': 89,
    'Medical': 11, 'Keep': 27, 'ObservationTower': 28, 'StorageFacility': 33, 'Safehouse': 35,
    'Seaport': 52, 'CoastalGun': 53, 'MortarHouse': 84, 'AircraftDepot': 88,
}
SVG = '{http://www.w3.org/2000/svg}'


def read_source(pin):
    path = ROOT / pin['file']
    data = path.read_bytes()
    if data.startswith(b'\x1f\x8b'):
        data = gzip.decompress(data)
    if sha256(data).hexdigest() != pin['sha256']:
        raise ValueError(f'not the pinned capture: {path}')
    return data


def svg_items(data):
    # Same Mapmaker frame as replay-openings.py, but keep the markers themselves;
    # do not snap to named sites or positions from another war.
    if b'<!' in data:
        raise ValueError('unexpected SVG declaration')
    root = ET.fromstring(data)
    images = {el.get('id'): el for el in root.iter(SVG + 'image')}
    uses = Counter(el.get('href') for el in root.iter(SVG + 'use'))
    for group in root.iter(SVG + 'g'):
        name = group.get('id', '')
        if not name.startswith('composed-hex-'):
            continue
        region = name.removeprefix('composed-hex-')
        terrain = images['terrain-' + region]
        if (uses['#' + name] != 1 or group.get('transform') != 'scale(2)' or
                (terrain.get('width'), terrain.get('height')) != ('341', '296')):
            raise ValueError(f'unexpected mapmaker frame: {region}')
        items = []
        for use in group.findall(SVG + 'use'):
            match = re.fullmatch(r'#icon-(\w+)-(?:wd|cl|nt)', use.get('href', ''))
            if not match or match[1] not in SVG_ICONS:
                continue
            image = images[f'icon-{match[1]}-base']
            # Half the marker size plus half a pixel for truncated top-left bins.
            x = (int(use.get('x')) + int(image.get('width')) / 2 + .5) / 341
            y = (int(use.get('y')) + int(image.get('height')) / 2 + .5) / 296
            items.append({'x': round(x, 6), 'y': round(y, 6), 'iconType': SVG_ICONS[match[1]]})
        yield region, items


def timestamp(pin):
    return datetime.fromisoformat(pin['capturedAt'].replace('Z', '+00:00')).timestamp()


def layout_id(regions):
    """FNV-1a over the ordered marker indices, shared with the replay client."""
    records = []
    for region, points in sorted(regions.items()):
        rows = ';'.join(f'{floor(x * 1e8 + .5)},{floor(y * 1e8 + .5)},{icon}' for x, y, icon in points)
        records.append(f'{region}:{rows}')
    value = 2166136261
    for byte in '|'.join(records).encode('ascii'):
        value = ((value ^ byte) * 16777619) & 0xffffffff
    return value


def html_items(page, war, pin, start, *, include_time=False):
    shard, number = war.split('-')
    # S2W24 and WC26 use the archive selectors, not developer post numbering.
    prefix = 'S2W' if shard == 'baker' and 3 < int(number) < 26 else 'WC'
    host, label = {'able': ('', 'ABLE'), 'baker': ('shard2.', '(?:SHARD 2|BAKER)'),
                   'charlie': ('shard3.', 'CHARLIE')}[shard]
    archive = r'(?:https://web\.archive\.org/web/\d{14}/)?'
    link = rf"""<a class=['"](?:orange|active)['"] href="{archive}https://{re.escape(host)}foxholestats\.com/">{label}</a>"""
    option = rf"""value=['"]999['"]>{prefix}{number}\**</option>"""
    heading = 'Shard 2 War' if shard == 'baker' and int(number) < 26 else 'World Conquest'
    if not re.search(link, page) or not re.search(option, page) or not re.search(rf'{heading} {number}\b', page):
        raise ValueError(f'wrong shard or war: {war}')
    if pin['format'] == 'states':
        states, = re.findall(r'\bvar jsStates\s*=\s*(\[.*?\]);\s*\n', page)
        world, *regions = json.loads(states)
    else:
        # Decode the embedded objects, without executing archived JavaScript.
        page = page.replace(r"\'", "'")

        def objects(function):
            pattern = rf"{function}\(JSON\.parse\('"
            return [json.JSONDecoder().raw_decode(page, m.end())[0] for m in re.finditer(pattern, page)]
        world, = objects('formatTotals')
        regions = objects('formatMapGrid')
    # The earliest two Baker pages report a zero world clock. Their timestamps
    # are the pinned Wayback capture times, not inferred game timestamps.
    at = 0 if pin.get('archiveTime') else timestamp(pin)
    if world['mapName'] != 'Conquest_Total' or int(world['time']) != at or int(world['day']) != pin['day']:
        raise ValueError(f'wrong map or capture time: {war}')
    for region in regions:
        # Per-hex cache timestamps can predate the aggregate. Reject stale
        # state from a previous campaign, even on the right war's page.
        if not start <= int(region['time']) <= timestamp(pin):
            raise ValueError(f'out-of-war regional map: {war}')
        items = region['mapItems']
        if pin['format'] == 'states':
            at_ms = items['lastUpdated'] if include_time else None
            items = items['mapItems']
        else:
            at_ms = int(region['time']) * 1000
        if include_time:
            yield region['mapName'], at_ms, items
        else:
            yield region['mapName'], items


def snapshot_items(data, war, pin, *, include_time=False):
    snapshot = json.loads(data)
    if snapshot['capturedAt'] != pin['capturedAt'] or f"{snapshot['shard'].lower()}-{snapshot['warNumber']}" != war:
        raise ValueError(f'wrong snapshot: {war}')
    if pin['format'] == 'official':
        frozen, = [w for w in json.loads((REPLAY / 'frozen/manifest.json').read_text())['wars'] if w['id'] == war]
        if (snapshot['phase'] != 'Conquest' or snapshot['warId'] != pin['warId'] or
                pin['warId'] != frozen['warId'] or not frozen['startAt'] <= timestamp(pin) <= frozen['endAt']):
            raise ValueError(f'not a verified conquest capture: {war}')
    elif (not snapshot['historical'] or snapshot['warStatus'] != 'active' or
          snapshot['source']['sha256'] != pin['archiveSha256']):
        raise ValueError(f'not the active historical archive: {war}')
    for region, entry in snapshot['regions'].items():
        if include_time:
            yield region, entry['lastUpdated'], entry['mapItems']
        else:
            yield region, entry['mapItems']


def locations(entries, expected, categories):
    regions = {}
    counts = Counter()
    for region, items in entries:
        if region in regions or region not in expected:
            raise ValueError(f'duplicate or unverified region: {region}')
        points = []
        for item in items:
            icon = item['iconType']
            if icon not in categories:
                continue
            x, y = item['x'], item['y']
            if type(icon) is not int or not all(type(v) in (float, int) and 0 <= v <= 1 for v in (x, y)):
                raise ValueError(f'invalid marker in {region}')
            points.append((x, y, icon))
            counts[categories[icon]] += 1
        if len(set(points)) != len(points):
            raise ValueError(f'duplicate marker in {region}')
        regions[region] = sorted(points)
    if regions.keys() != expected or not counts['resource'] or not counts['industry']:
        raise ValueError('incomplete map')
    return dict(sorted(regions.items())), counts


def build():
    atlas = json.loads((ROOT / 'public/map/atlas.json').read_text())
    categories = {int(k): v['category'] for k, v in atlas['iconTypes'].items()
                  if v['category'] in ('resource', 'industry')}
    if categories.keys() != set(SVG_ICONS.values()) - WORLD_SITES:
        raise ValueError('review changed map icon categories before regenerating')
    categories.update(dict.fromkeys(WORLD_SITES, 'worldSites'))
    shards = json.loads((REPLAY / 'geography/shards.json').read_text())['wars']
    eras = json.loads((REPLAY / 'geography/able.json').read_text())['eras']
    timeline = {w['id']: w for w in json.loads((REPLAY / 'manifest.json').read_text())['wars']}
    manifest = {}
    files = {}
    for war, pin in json.loads(PINS.read_text()).items():
        if war.startswith('able-'):
            n = int(war.split('-')[1])
            era, = [e for e in eras if e['firstWar'] <= n <= e['lastWar']]
            expected = {r['id'] for r in era['regions']}
        else:
            expected = {r['id'] for r in shards[war]['regions'] if r['status'] == 'active'}
        kind = pin['format']
        if kind not in ('svg', 'official'):
            # Three partial Baker charts end at their last event, minutes before
            # their verified same-day live grids. They do not date the war end.
            bounds = timeline[war]
            if not bounds['startAt'] <= timestamp(pin) <= bounds['endAt']:
                grids = json.loads((HERE / 'replay-geography-shards.sources.json').read_text())
                if not bounds['partial'] or grids.get(war, {}).get('capture', {}).get('sha256') != pin['sha256']:
                    raise ValueError(f'not an in-war map: {war}')
        data = read_source(pin)
        if kind == 'svg':
            entries = svg_items(data)
        elif kind in ('grid', 'states'):
            entries = html_items(data.decode(), war, pin, timeline[war]['startAt'])
        else:
            entries = snapshot_items(data, war, pin)
        regions, counts = locations(entries, expected, categories)
        filename = war + '.json'
        files[filename] = {'schemaVersion': 1, 'war': war, 'regions': regions}
        manifest[war] = {'file': filename, 'resources': counts['resource'], 'industry': counts['industry'],
                         'worldSites': counts['worldSites'],
                         'source': LABELS[kind], **{k: pin[k] for k in ('capturedAt', 'publishedAt') if k in pin}}
    files['manifest.json'] = {'schemaVersion': 1, 'wars': manifest}
    return files


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=OUTPUT)
    output = parser.parse_args().output
    files = build()
    output.mkdir(parents=True, exist_ok=True)
    for name, payload in files.items():
        (output / name).write_text(json.dumps(payload, separators=(',', ':')) + '\n')
