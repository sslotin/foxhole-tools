#!/usr/bin/env python3
"""Select offline waterside stops beside native seaports, without adding graph geometry."""

import argparse
from collections import defaultdict
import json
from math import cos, dist, sin, sqrt
from pathlib import Path
from runpy import run_path

import numpy as np

water = run_path(str(Path(__file__).with_name('map-water-routing.py')))
ground = run_path(str(Path(__file__).with_name('map-terrain-approaches.py')))
ROOT, W, H = (water[k] for k in ('ROOT', 'W', 'H'))
load, touched_cells = water['load'], ground['touched_cells']
MATCH_TOLERANCE = ground['MATCH_TOLERANCE']  # ~2 cm in the War API frame
SEAPORT = 52
NEAR_STANDOFF = 24  # metres past the outward end of the box; do not check or route to berth
MAX_OFFSET = 145  # metres from the actor, not a generic shoreline snap
MAX_LATERAL = 42  # metres from the dock axis, within a 30-degree outward cone
MIN_SPAN = 160  # metres of network, rejecting small isolated blobs


def observations(snapshots):
    seen = defaultdict(lambda: defaultdict(set))
    for snapshot in snapshots:
        for region, row in snapshot['regions'].items():
            for marker in row.get('mapItems', []):
                if marker['iconType'] == SEAPORT:
                    seen[region][(marker['x'], marker['y'])].add(marker.get('name') or '(unnamed)')
    return seen


def matching_actor(location, ports):
    hits = [actor for actor in ports if 'point' in actor and
            dist(location, (.5 + actor['point'][0]/(100*W), .5 + actor['point'][1]/(100*H))) < MATCH_TOLERANCE]
    return hits[0] if len(hits) == 1 else None


def connected_points(atlas, shard, region, portals):
    frame = water['Shard'](atlas, [region], 'water')
    points = {}
    prefix = f'{region}:surface:'
    for node in shard['nodes']:
        key = node['id']
        if key.startswith(prefix):
            p = tuple(map(int, key.removeprefix(prefix).split(',')))
            if tuple(round(v, 5) for v in frame.world(region, p)) != (node['x'], node['y']):
                raise ValueError(f'{key}: node does not match the atlas frame')
            points[key] = p
    adj = defaultdict(list)
    for edge in shard['edges']:
        if edge['kind'] != 'water' or set(edge['vehicles']) != {'freighter', 'barge'} or edge.get('borderCrossings'):
            raise ValueError(f'{region}: unexpected routing edge')
        a, b = edge['from'], edge['to']
        adj[a].append(b)
        adj[b].append(a)
    found = {}
    seen = set()
    for start in adj:
        if start in seen:
            continue
        component = [start]
        seen.add(start)
        for node in component:
            for neighbour in adj[node]:
                if neighbour not in seen:
                    component.append(neighbour)
                    seen.add(neighbour)
        lattice = [n for n in component if n in points]
        if not lattice:
            continue
        span = max(np.ptp([points[n] for n in lattice], axis=0))
        cross = len(set(component) & portals)
        if span >= MIN_SPAN:
            info = {'componentNodes': len(lattice), 'componentSpanM': int(span), 'localPortalCount': cross}
            found.update((node, (points[node], info)) for node in lattice)
    return found


def local_geometry(actor, surface_height):
    use = np.asarray(actor['use']['center'])[:2]/100
    for dock in actor['docks']:
        center = np.asarray(dock['center'])/100
        extent = np.asarray(dock['extent'])/100
        # A Dockyard whose box does not intersect the surface cannot establish its local side.
        if extent[0] <= extent[1] or abs(center[2] - surface_height) >= extent[2]:
            continue
        ray = np.array([cos(dock['angle']), sin(dock['angle'])])
        along = (center[:2]-use) @ ray
        if abs(along) < 3:  # no unambiguous end farther from the independently placed land use box
            continue
        ray *= np.sign(along)
        tip = center[:2]+ray*extent[0]
        yield tip, ray


def masked_segment(mask, start, end):
    rows, cols = mask.shape
    return all(0 <= i < cols and 0 <= j < rows and mask[j, i] for i, j in touched_cells(start, end))


def best_stop(points, actor, surface):
    origin = np.asarray(actor['point'][:2])/100
    candidates = []
    for node, (p, component) in points.items():
        offset = dist(origin, p)
        if not (35 <= offset <= MAX_OFFSET) or not surface.hit(p, 'water'):
            continue
        # For unsupported root transforms the boxes were deliberately not exported.
        # Never invent its heading. Require a short, radially continuous known-bed
        # strip instead, starting just outside this exact native actor's exclusion.
        if 'docks' not in actor:
            start = origin + (np.array(p)-origin)*(32/offset)
            if offset <= 70:
                candidates.append((not component['localPortalCount'], 2, offset, 0, node, tuple(start), p, component))
            continue
        for tip, ray in local_geometry(actor, surface.stats['elevation']):
            start = tip + ray*NEAR_STANDOFF
            delta = p-start
            along = delta @ ray
            lateral = abs(delta @ [-ray[1], ray[0]])
            if along <= 0 or lateral > min(MAX_LATERAL, along/sqrt(3)):
                continue
            # Retain conservative open-water stops when they still reach a
            # crossing. Otherwise use a finer channel point in the same cone.
            tier = 0 if all(v % 40 == 0 for v in p) and surface.hit(p, 'strict') else 1
            candidates.append((not component['localPortalCount'], tier, offset, lateral, node, tuple(start), p, component))
    for _, tier, offset, lateral, node, start, p, component in sorted(candidates):
        if masked_segment(surface.proof, start, p):
            return node, dict(offsetM=round(offset, 2), lateralM=round(lateral, 2),
                              witness=['open-grid', 'channel', 'radial'][tier],
                              proofStartM=[round(v, 2) for v in start], pointM=p, **component)
    return None


def build(atlas, routing, native, textures, ports, snapshots):
    manifest = load(routing / 'manifest.json')
    build_id = atlas['source']['buildId']
    if (manifest['schemaVersion'], manifest['atlasBuild'], ports['atlasBuild'], ports['sourceBuild']) != (1, build_id, build_id, water['SOURCE_BUILD']):
        raise ValueError('incompatible atlas, water graph or native seaport cache')
    bridge_paths = water['bridge_paths'](atlas)
    output = dict(schemaVersion=1, atlasBuild=build_id, access=[])
    audit = []
    for region, markers in sorted(observations(snapshots).items()):
        filename = manifest['regions'].get(region)
        source, art = native / region, textures / f'{region}.png'
        peers = [a for a in load(source.with_suffix('.json'))['obstacles'] if a['kind'] == 'BPSeaport_C']
        actors = []
        for actor in ports['regions'][region]:
            if actor.get('omitted') == 'unsupported root transform':
                origins = [a['origin'] for a in peers if a['name'] == actor['name']]
                if len(origins) == 1:
                    actor = actor | {'point': origins[0]}
            actors.append(actor)
        matches = [(location, sorted(names), matching_actor(location, actors)) for location,names in sorted(markers.items())]
        if filename and any(actor for _, _, actor in matches):
            shard = load(routing / filename)
            if (shard['schemaVersion'], shard['atlasBuild'], shard['region']) != (1, build_id, region):
                raise ValueError(f'{region}: mismatched water shard')
            points = connected_points(atlas, shard, region, {p['id'] for p in manifest['portals'] if p['region'] == region})
            surface = water['WaterSurface'](source, art, bridge_paths[region])
            if surface.reason:
                raise ValueError(f'{region}: manifest includes unsurveyed water')
        for (x,y), names, actor in matches:
            row = dict(region=region, names=names, x=x, y=y)
            audit.append(row)
            if not filename or not actor:
                row['omitted'] = 'no water routing shard' if not filename else 'no unique supported native dockyard'
                continue
            port = [a for a in peers if a['name'] == actor['name'] and a['origin'] == actor['point']]
            if len(port) != 1:
                raise ValueError(f'{region}: seaport misses exact companion obstacle')
            stop = best_stop(points, actor, surface)
            if not stop:
                row['omitted'] = 'no bounded seaward stop with buffered known depth and connected water'
                continue
            node, proof = stop
            row.update(node=node, actor=actor['name'], **proof)
            output['access'].append(dict(region=region, iconType=SEAPORT, x=x, y=y, node=node, approach='waterside'))
    return output, audit


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('routing', type=Path, help='Directory holding the water manifest and existing region shards')
    parser.add_argument('native', type=Path, help='Native terrain/water caches')
    parser.add_argument('textures', type=Path, help='Native processed minimap PNGs')
    parser.add_argument('ports', type=Path, help='Output from MapSeaportExtract')
    parser.add_argument('snapshots', nargs='+', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--audit', type=Path, required=True)
    args = parser.parse_args()
    output, audit = build(load(ROOT/'public/map/atlas.json'), args.routing, args.native, args.textures,
                          load(args.ports), list(map(load, args.snapshots)))
    for path, data in ((args.output, output), (args.audit, audit)):
        path.write_text(json.dumps(data, separators=(',', ':'), allow_nan=False) + '\n')
    print(f'{len(output["access"])} of {len(audit)} observed seaports have an approximate waterside stop')


if __name__ == '__main__':
    main()
