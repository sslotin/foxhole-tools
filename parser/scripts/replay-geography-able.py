#!/usr/bin/env python3
"""Build the independently sourced Able replay footprint sidecar (offline)."""

import argparse
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import urlparse
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
SOURCES = Path(__file__).with_suffix('.sources.json')
ATLAS = ROOT / 'public/map/atlas.json'
OUTPUT = ROOT / 'public/replay/geography/able.json'
ANCHOR = 'DeadLandsHex'


def digest(path):
    with path.open('rb') as handle:
        return hashlib.file_digest(handle, 'sha256').hexdigest()


def normalize(value):
    return re.sub(r'[\W_]+', '', value, flags=re.UNICODE).casefold()


def require(condition, error):
    if not condition:
        raise ValueError(error)


def check_svg(path, steps, ids_and_centers, anchor, hex_steps):
    prefix = '#composed-hex-'
    world = {}
    for element in ET.parse(path).iter('{http://www.w3.org/2000/svg}use'):
        href = element.get('href', '')
        if href.startswith(prefix):
            id_ = href.removeprefix(prefix)
            require(id_ not in world, f'{path.name}: duplicate hex {id_}')
            world[id_] = (float(element.get('x')), float(element.get('y')))
    require(world.keys() == ids_and_centers.keys(), f'{path.name}: footprint mismatch')
    for id_, xy in world.items():
        observed = [(value - zero) / step for value, zero, step in zip(xy, world[ANCHOR], steps)]
        projected = [(value - zero) / step for value, zero, step in zip(ids_and_centers[id_], anchor, hex_steps)]
        require(max(abs(a - b) for a, b in zip(observed, projected)) < .01,
                f'{path.name}: misplaced region {id_}')


def build(evidence, atlas, verify_local=False):
    native = {r['id']: r for r in atlas['regions']}
    geometry = atlas['geometry']
    radius = geometry['hexRadius']
    require(radius == 100 and geometry['orientation'] == 'flat-top', 'unexpected atlas projection')
    hex_steps = (radius * 1.5, geometry['hexHeight'] / 2)
    anchor = (native[ANCHOR]['cx'], native[ANCHOR]['cy'])
    native_slots = {}
    for r in native.values():
        xy = (r['cx'], r['cy'])
        offset = tuple(round((value - zero) / step) for value, zero, step in zip(xy, anchor, hex_steps))
        native_slots[offset] = xy
    aliases = evidence['aliases']
    require(set(aliases) <= native.keys(), 'aliases for unknown hexes')
    active = set()
    overrides = {}
    next_war = 1
    result = []
    for era in evidence['eras']:
        require(era['firstWar'] == next_war <= era['lastWar'], 'eras must be continuous and ordered')
        next_war = era['lastWar'] + 1
        row = {k: era[k] for k in ('firstWar', 'lastWar', 'label', 'shape', 'note') if k in era}
        regions = []
        centers = {}
        if era.get('shape') == 'square':
            rows = era.get('squareRows', [])
            for i, square_row in enumerate(rows):
                require(len(square_row) == len(rows), 'invalid square grid')
                for j, (id_, name) in enumerate(square_row):
                    require(id_ not in native and id_ not in centers, f'non-unique square ID: {id_}')
                    cx = round(anchor[0] + (j - (len(rows) - 1) / 2) * radius * 2, 8)
                    cy = round(anchor[1] + (i - (len(rows) - 1) / 2) * radius * 2, 8)
                    regions.append(dict(id=id_, name=name, cx=cx, cy=cy))
                    centers[id_] = (cx, cy)
        else:
            require('shape' not in era, 'unknown footprint shape')
            removed, added = set(era.get('remove', [])), set(era.get('add', []))
            require(removed <= active and added <= native.keys() - active, 'invalid roster change')
            for id_ in removed:
                overrides.pop(id_, None)
            active = (active - removed) | added
            for id_, offset in era.get('move', {}).items():
                require(id_ in active, f'position set for absent region {id_}')
                if offset is None:
                    overrides.pop(id_, None)
                else:
                    q, r2 = offset
                    require(isinstance(q, int) and isinstance(r2, int) and (q-r2) % 2 == 0,
                            f'invalid relative hex center: {id_}')
                    projected = tuple(round(zero + step * jump, 8)
                                      for zero, step, jump in zip(anchor, hex_steps, offset))
                    overrides[id_] = native_slots.get((q, r2), projected)
            for id_ in sorted(active):
                region = native[id_]
                row_region = {k: region[k] for k in ('id', 'name')}
                default = (region['cx'], region['cy'])
                centers[id_] = overrides.get(id_, default)
                if centers[id_] != default:
                    row_region['cx'], row_region['cy'] = centers[id_]
                if id_ in aliases:
                    row_region['aliases'] = aliases[id_]
                regions.append(row_region)
        positions = [(round(x, 6), round(y, 6)) for x, y in centers.values()]
        require(len(positions) == len(set(positions)), f'overlapping regions in WC{era["firstWar"]}')
        names = {}
        for r in regions:
            for value in (r['id'], r['name'], *r.get('aliases', [])):
                key = normalize(value)
                require(key and names.setdefault(key, r['id']) == r['id'], f'ambiguous region alias: {value}')
        row['regions'] = regions
        row['sources'] = []
        for source in era['sources']:
            url = source.get('publication', source['url'])
            require(urlparse(url).scheme == 'https' and source['label'], 'invalid evidence citation')
            row['sources'].append(dict(label=source['label'], url=url))
            if verify_local and 'file' in source:
                path = ROOT / source['file']
                require(digest(path) == source['sha256'], f'evidence hash mismatch: {path}')
                if 'svgHexSteps' in source:
                    check_svg(path, source['svgHexSteps'], centers, anchor, hex_steps)
        require(row['sources'], 'uncited era')
        result.append(row)
    return {'schemaVersion': 1, 'eras': result}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=OUTPUT)
    parser.add_argument('--check', action='store_true', help='check the generated file without writing it')
    parser.add_argument('--verify-local', action='store_true', help='check pinned evidence files under tmp/')
    args = parser.parse_args()
    evidence = json.loads(SOURCES.read_text())
    require(digest(ATLAS) == evidence['nativeAtlasSha256'], 'native atlas changed; re-audit historical positions')
    payload = build(evidence, json.loads(ATLAS.read_text()), args.verify_local)
    text = json.dumps(payload, ensure_ascii=False, indent=2) + '\n'
    if args.check:
        require(args.output.read_text() == text, f'derived file differs: {args.output}')
    else:
        args.output.parent.mkdir(exist_ok=True, parents=True)
        args.output.write_text(text)


if __name__ == '__main__':
    main()
