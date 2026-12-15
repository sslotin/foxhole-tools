#!/usr/bin/env python3
"""Pin FoxholeStats' subregion geometry, never its live ownership."""

import argparse
import hashlib
import json
import math
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[2]
PINS = (
    (139, 'tmp/foxholestats/999_full.html', '4b85faacefd395ae88dc18f124f0a5527977a59df2af616ba890635dc9401a23'),
    (143, 'tmp/map-section/foxholestats.html', 'c255947c45977a92c78e56fdc1408ad034ebb25bd74361c74403802e26cc8405'),
)
TOWN = {56, 57, 58}
RELIC = {45, 46, 47}


def within_hex(x, y):
    return 0 <= y <= 1 and abs(x - .5) + abs(y - .5) / 2 <= .5


def geometry(raw, war, regions):
    text = raw.decode('utf-8')
    if f'World Conquest {war} ' not in text:
        raise ValueError(f'not an Able WC{war} live map capture')
    state = re.search(r'^\s*var jsStates\s*=\s*(\[.*\]);\s*$', text, re.M)
    cells = {}
    for entry in json.loads(state[1]):
        region = entry['mapName']
        items = (entry['mapItems'] or {}).get('mapItems', [])
        if region not in regions and any('regionData' in s for s in items):
            raise ValueError(f'unknown atlas region {region}')
        for site in items:
            if 'regionData' not in site:
                continue
            code = site['iconType']
            if code not in TOWN | RELIC:
                raise ValueError(f'unexpected anchor icon {code}')
            suffix = r' Town Base T[123]$' if code in TOWN else r' Relic Base$'
            name, n = re.subn(suffix, '', site['name'])
            kind = 'town' if code in TOWN else 'relic'
            key = (region, kind, name)
            x, y = site['x'], site['y']
            area = site['regionData']
            if not n or not name or key in cells or not within_hex(area['x'], area['y']) or not within_hex(x, y):
                raise ValueError(f'invalid or duplicate subregion {key}')
            cells[key] = [x, y, area['x'], area['y']]
    return cells


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--check', action='store_true')
    p.add_argument('--output', type=Path, default=ROOT / 'src/war-map/subregions.json')
    args = p.parse_args()
    regions = {r['id'] for r in json.loads((ROOT / 'public/map/atlas.json').read_bytes())['regions']}
    evidence = []
    for war, filename, digest in PINS:
        raw = (ROOT / filename).read_bytes()
        if hashlib.sha256(raw).hexdigest() != digest:
            raise ValueError(f'capture changed: {filename}')
        evidence.append(geometry(raw, war, regions))
    prior, cells = evidence
    if (prior.keys() != cells.keys() or len(cells) != 431 or {k[0] for k in cells} != regions
            or any(v[2:] != prior[k][2:] or math.dist(v[:2], prior[k][:2]) >= .0001 for k, v in cells.items())):
        raise ValueError('the two captures do not verify identical atlas-wide subregion geometry')
    data = {'schemaVersion': 1, 'source': 'https://foxholestats.com/', 'witnesses': [p[0] for p in PINS],
            'regions': {r: [[kind, name, *cells[r, kind, name]] for rr, kind, name in sorted(cells) if rr == r]
                        for r in sorted(regions)}}
    expected = (json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n').encode()
    if args.check:
        if args.output.read_bytes() != expected:
            raise ValueError('published subregion geometry differs from pinned captures')
    else:
        args.output.write_bytes(expected)


if __name__ == '__main__':
    main()
