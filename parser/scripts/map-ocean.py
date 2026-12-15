#!/usr/bin/env python3
"""Join existing water graphs at the ordered ocean exits in BPMapList."""

import argparse
from collections import defaultdict
from itertools import product
from math import dist
from pathlib import Path
from runpy import run_path

water = run_path(str(Path(__file__).with_name('map-water-routing.py')))
ROOT, load, W, H = (water[k] for k in ('ROOT', 'load', 'W', 'H'))


def exits(file):
    defaults, = (obj['Properties'] for obj in load(file) if obj.get('Name') == 'Default__BPMapList_C')
    sides = {}
    for entry in defaults['MapDatabase']:
        row = entry['Value']
        for side in row['OceanBoarderConnectionsMap']:  # native spelling
            key = row['WorldConquestMapId'].split('::')[1], side['Key'].split('::')[1]
            sides[key] = [(c['MapId'].split('::')[1], c['Direction'].split('::')[1])
                          for c in side['Value']['Connections']]
    # Each destination has its own ordered reverse list. Never infer a pair
    # just because two hexes appear to sit opposite each other on the atlas.
    groups = sorted({(tuple(sides[v[0]]), tuple(v)) for k, v in sides.items() if k[1].endswith('West')})
    for west, east in groups:
        if any(sides[a] != list(east) or sides[b] != list(west) for a,b in product(west,east)):
            raise ValueError('asymmetric ocean exit priorities')
    if set(sides) != {key for group in groups for coast in group for key in coast}:
        raise ValueError('unrecognized ocean exit')
    return groups


def sample(shard, surface, name, side):
    # Match the fraction along the two native sides from north to south.
    # This is an estimate of exit/arrival, not a server spawn coordinate.
    sx = -1 if side.endswith('West') else 1
    sy = -1 if side.startswith('North') else 1
    result = {}
    for i, offset in enumerate(range(-500, 501, water['SEAM_SAMPLE'])):
        t = .5 + sy * offset / (H / 3**.5)
        cut = sx * W * (2-t) / 4, sy * H * t / 2
        for length, p, node in shard.candidates(name, cut, 65):
            if length < 10 or not surface.segment(p, cut, 'seam'):
                continue
            result[i] = node, [round(v, 5) for v in shard.world(name, cut)], length
            break
    return result


def build(native, textures, directory):
    atlas = load(ROOT / 'public/map/atlas.json')
    manifest = load(directory / 'manifest.json')
    groups = exits(textures / 'BPMapList.json')
    if not groups or manifest['atlasBuild'] != atlas['source']['buildId']:
        raise ValueError('missing or mismatched ocean inputs')
    bridges = water['bridge_paths'](atlas)
    cells = {row['id']: row for row in atlas['regions']}
    faces = {k for pair in groups for coast in pair for k in coast}
    samples, coords, graphs = {}, {}, {}
    for name in sorted({k[0] for k in faces}):
        if name not in cells:
            raise ValueError(f'unknown ocean region {name}')
        if name not in manifest['regions']:
            continue
        s = water['WaterSurface'](native / name, textures / f'{name}.png', bridges[name])
        if s.reason:
            continue
        graph = load(directory / manifest['regions'][name])
        adj = graphs[name] = defaultdict(list)
        for e in graph['edges']:
            a,b,w = e['from'],e['to'],round(e['metres']*100)
            adj[a].append((b,w)); adj[b].append((a,w))
        frame = water['Shard'](atlas, [name], 'water')
        grid = frame.grids[name] = {}
        for node in graph['nodes']:
            key = node['id']
            if ':surface:' not in key or not adj[key]:
                continue
            p = tuple(map(round, frame.local(name, (node['x'], node['y']))))
            if s.hit(p, 'water'):
                grid[p] = key
                coords[key] = node | {'region': name}
        for region, side in sorted(faces):
            if region == name:
                samples[region,side] = sample(frame, s, name, side)
                print(region, side, len(samples[region,side]), 'wet samples', flush=True)

    index = dict(schemaVersion=1, atlasBuild=manifest['atlasBuild'], groups=[], portals=[], links=[])
    nodes = set()
    for west, east in groups:
        lanes = []
        for a,b in product(west, east):
            left, right = samples.get(a, {}), samples.get(b, {})
            candidates = [(i, i, left[i], right[i]) for i in sorted(left.keys() & right.keys())]
            for _,_,(u,depart,d),(v,arrive,e) in water['select_portals'](candidates):
                nodes.update([u,v])
                lanes.append(dict(fromNode=u, toNode=v, depart=depart, arrive=arrive, metres=round(d+e,2)))
        if not any(row['fromNode'].startswith(west[0][0]+':') and row['toNode'].startswith(east[0][0]+':') for row in lanes):
            raise ValueError('no wet crossing on the full map')
        index['groups'].append(dict(west=west, east=east, lanes=lanes))
    index['portals'] = [coords[node] for node in sorted(nodes)]
    for name, adj in graphs.items():
        old = [p['id'] for p in manifest['portals'] if p['region'] == name]
        added = sorted(nodes.intersection(adj))
        for i, start in enumerate(added):
            for end, cm in sorted(water['shortest'](adj, start, old + added[i+1:]).items()):
                index['links'].append({'from':start, 'to':end, 'metres':cm/100})
    return index


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('native', type=Path)
    parser.add_argument('textures', type=Path)
    parser.add_argument('--routing', type=Path, default=ROOT/'public/map/water-routing')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    data = build(args.native, args.textures, args.routing)
    args.output.write_bytes(water['encode'](data))
    print(len(data['portals']), 'portals;', len(data['links']), 'local costs;',
          sum(len(g['lanes']) for g in data['groups']), 'ocean crossings including fallback layouts')
