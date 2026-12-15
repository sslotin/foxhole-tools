#!/usr/bin/env python3
"""Compile lazy land-grid overlays on the pinned road-world graph."""

import argparse
from base64 import b64decode, b64encode
from collections import defaultdict
from gzip import compress
from itertools import pairwise
import json
from math import dist
from pathlib import Path
from runpy import run_path
import sys

import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt
from scipy.spatial import cKDTree

pilot = run_path(str(Path(__file__).with_name('map-travel-generate.py')))
Surface, Shard, load = (pilot[k] for k in ('Surface', 'Shard', 'load'))
ROOT, W, H, PIXEL = (pilot[k] for k in ('ROOT', 'W', 'H', 'PIXEL'))
SOURCE_BUILD = '27156687'
mountains = run_path(str(Path(__file__).with_name('map-mountain-routing.py')))
RoadSpans, native_road_spans, blocked_footprints = (mountains[k] for k in ('RoadSpans', 'native_road_spans', 'blocked_footprints'))
touched_cells = run_path(str(Path(__file__).with_name('map-terrain-approaches.py')))['touched_cells']
LAND_PILOT_FILES = ('land.json', 'westgate.json', 'deadlands.json', 'callahans-passage.json')


def road_joins(shard, region, surface, world_roads, raw):
    if raw['region'].casefold() != region.casefold():
        raise ValueError(f'{region}: source roads are from {raw["region"]}')
    native = defaultdict(list)
    roads = raw['roads']
    for r in roads:
        native[str(r['from'])].append(r['points'][0])
        native[str(r['to'])].append(r['points'][-1])
    joins = set()
    for key, node in world_roads:
        p = shard.local(region, (node['x'], node['y']))
        if ':' in key:
            segment, index = map(int, key.split(':'))
            coords = [roads[segment]['points'][index]]
        else:
            coords = native[key]
        points = [tuple(v / 100 for v in q) for q in coords]
        if not points or any(dist(p, q[:2]) > .02 for q in points):
            raise ValueError(f'{region}: world road node {key} does not match the pinned spline')
        if not surface.hit(p, 'terrain') or any(abs(q[2] - surface.z(p)) > 1 for q in points):
            continue
        for gap, end, node_id in shard.candidates(region, p, 36):
            if gap >= .3 and surface.segment(p, end, 'terrain'):
                shard.points[node['id']] = p
                shard.edge(node['id'], node_id, 'terrain', dist((*p, points[0][2]), (*end, surface.z(end))))
                joins.add(node_id)
                break
    return joins


def compilation_inputs(atlas, world, dir_roads):
    frame = Shard(atlas, [r['id'] for r in atlas['regions']], 'terrain')
    crossing = load(ROOT / 'public/map/road-world/crossings.json')
    nodes = {n['id']: (n['x'], n['y']) for n in world['nodes']}
    crossing_sources = {node: source for pair in crossing['pairs'] for link in pair['links']
                        for node, source in zip(link['nodes'], link['segments'])}
    sections, crossings = defaultdict(list), []
    for e in world['edges']:
        if e.get('borderCrossings'):
            crossings.append((e['from'], e['to']))
        else:
            region = e['from'].split(':', 1)[0]
            sections[region].append(e)
    roads, portal_z = {}, {}
    for region in frame.regions:
        if sections[region]:
            roads[region], portals = native_road_spans(frame, region, load(dir_roads / f'{region}.json'), sections[region], nodes, crossing_sources)
            portal_z.update({key: points[-1, 2] for key, points in portals.items()})
        else:
            roads[region] = RoadSpans()
    for pair in crossings:
        for region in {key.split(':', 1)[0] for key in pair}:
            roads[region].add(pair, np.array([(*frame.local(region, nodes[key]), portal_z[key]) for key in pair]))
    for road in roads.values():
        road.prepare()
    return roads


def compile_region(atlas, region, native, art, roads, world_roads, mountain_path, road_spans):
    surface = Surface(native, art)
    # Transparent texture pixels offer no independent dry evidence. Ocean-plane height
    # also vetoes low samples if brush coverage is incomplete at the coast.
    raw = load(native.with_suffix('.json'))
    ocean = [m['origin'][2] / 100 for m in raw['waterMeshes'] if 'War/Content/Materials/Water2.0' in m['materials']]
    with Image.open(art) as im:
        alpha = np.asarray(im.convert('RGBA').getchannel('A').resize(surface.height.shape[::-1], Image.Resampling.NEAREST))
    known_dry = alpha >= 240
    if ocean:
        known_dry &= surface.height > max(ocean) + .7
    dry = surface.safe['terrain']
    dry &= distance_transform_edt(known_dry) * PIXEL >= 4
    mountains = load(mountain_path)
    if mountains['region'].casefold() != region.casefold() or mountains['omitted']:
        raise ValueError(f'{region}: mismatched or incomplete mountain source: {mountains["omitted"]}')
    blocked = blocked_footprints(mountains, surface.height, W, H, PIXEL, road_spans)
    y, x = np.ogrid[-H/2:H/2+1:PIXEL, -W/2:W/2+1:PIXEL]
    blocked &= pilot['in_hex'](x, y)
    if blocked.any():
        dry &= distance_transform_edt(~blocked) * PIXEL >= 4
    shard = Shard(atlas, [region], 'terrain')
    shard.grid(region, surface)
    if not shard.nodes:
        raise ValueError('no neighboring dry 40 m samples with a checked connection')
    joins = road_joins(shard, region, surface, world_roads, load(roads)) if world_roads else set()
    overlay = dict(schemaVersion=1, atlasBuild=shard.atlas_build, region=region, nodes=shard.nodes, edges=shard.edges,
                   dryMask=b64encode(np.packbits(dry, bitorder='little')).decode('ascii'))
    if blocked.any():
        overlay['blockedMask'] = b64encode(np.packbits(blocked, bitorder='little')).decode('ascii')
    land = np.argwhere(dry)[::8]  # systematic reachability diagnostic, not shipped
    xy = np.column_stack((land[:, 1] * PIXEL - W / 2, land[:, 0] * PIXEL - H / 2))
    grid = shard.grids[region]
    nearest, _ = cKDTree(list(grid)).query(xy)
    witness = max(grid, key=lambda p: sum(v*v for v in p))
    if world_roads and joins:
        candidates = [p for p in grid if p != witness]
        road_pos = [shard.local(region, (node['x'], node['y'])) for _, node in world_roads]
        distances, _ = cKDTree(road_pos).query(candidates)
        witness = candidates[int(np.argmax(distances))]
    stats = {'nodes': len(grid), 'edges': len(shard.edges), 'roadJoins': len(shard.points)-len(grid),
             'drySamples': int(dry.sum()), 'pilotDrySamples': surface.stats['terrain'],
             'blockedSamples': int(blocked.sum()), 'cliffMountainPlacements': len(mountains['placements']),
             'roadExclusions': [{'from': a, 'to': b, **v} for (a, b), v in sorted(road_spans.hits.items())],
             'drySamplesWithin40mOfGridNodePercent': round(100 * np.mean(nearest <= 40), 2),
             'witnessAtlas': [round(p, 5) for p in shard.world(region, witness)], 'witnessLocalMeters': witness}
    return overlay, stats


def pilot_exclusions(atlas, index, staged_dir):
    frame = Shard(atlas, index['regions'], 'terrain')
    excluded = {}
    for name in LAND_PILOT_FILES:
        graph = load(ROOT / 'public/map/travel' / name)
        if graph['atlasBuild'] != index['atlasBuild']:
            raise ValueError(f'{name}: mismatched legacy pilot')
        pts, by_region = {}, defaultdict(list)
        for n in graph['nodes']:
            r, kind, key = n['id'].split(':', 2)
            if r in frame.regions:
                pts[n['id']] = tuple(map(int, key.split(','))) if kind == 'surface' else frame.local(r, (n['x'], n['y']))
        for e in graph['edges']:
            if e['kind'] == 'terrain':
                frm, to = e['from'].split(':', 1)[0], e['to'].split(':', 1)[0]
                if frm != to:
                    raise ValueError(f'{name}: unexpected cross-region terrain edge')
                if frm in frame.regions:
                    by_region[frm].append(e)
        pairs = []
        for region, edges in by_region.items():
            raw = load(staged_dir / index['regions'][region]).get('blockedMask')
            if not raw:
                continue
            dims = (H//PIXEL+1, W//PIXEL+1)
            blocked = np.unpackbits(np.frombuffer(b64decode(raw), np.uint8), bitorder='little', count=dims[0]*dims[1]).reshape(dims)
            halo = distance_transform_edt(~blocked.astype(bool)) * PIXEL < 4
            rows, cols = halo.shape
            for e in edges:
                a, b = e['from'], e['to']
                shape = [pts[a], *(frame.local(region,p) for p in e.get('via', [])), pts[b]]
                if any(0 <= i < cols and 0 <= j < rows and halo[j,i]
                       for p, q in pairwise(shape) for i, j in touched_cells(p, q)):
                    pairs.append((a,b))
        excluded[name] = [dict(zip(('from', 'to'), key)) for key in sorted(set(pairs))]
    return excluded


def encode(data):
    return (json.dumps(data, separators=(',', ':'), allow_nan=False) + '\n').encode()


def write(path, data):
    staged = path.with_suffix(path.suffix + '.new')
    staged.write_bytes(data)
    staged.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('native', type=Path)
    parser.add_argument('textures', type=Path)
    parser.add_argument('raw_roads', type=Path)
    parser.add_argument('mountains', type=Path)
    parser.add_argument('--output-dir', type=Path, required=True)
    parser.add_argument('--audit', type=Path, required=True)
    parser.add_argument('--regions', nargs='+', help='Restrict this run; use a scratch output directory')
    args = parser.parse_args()
    atlas = load(ROOT / 'public/map/atlas.json')
    world = load(ROOT / 'public/map/road-world/graph.json')
    build = atlas['source']['buildId']
    if build != world['atlasBuild'] or SOURCE_BUILD not in world['source']['reference']:
        raise ValueError('published road and atlas builds do not match the pinned extraction')
    selected = args.regions or [r['id'] for r in atlas['regions']]
    if not set(selected) <= {r['id'] for r in atlas['regions']} or len(selected) != len(set(selected)):
        parser.error('unknown or duplicate region')
    spans = compilation_inputs(atlas, world, args.raw_roads)
    index = dict(schemaVersion=1, atlasBuild=build, regions={})
    audit = dict(sourceBuild=SOURCE_BUILD, regions={}, omitted={})
    world_roads = defaultdict(list)
    for node in world['nodes']:
        region, kind, key = node['id'].split(':', 2)
        if kind == 'road':
            world_roads[region].append((key, node))
    args.output_dir.mkdir(parents=True, exist_ok=True)
    for region in selected:
        name = f'{region}.json'
        try:
            overlay, stats = compile_region(atlas, region, args.native / region, args.textures / f'{region}.png',
                                            args.raw_roads / name, world_roads[region], args.mountains / name, spans[region])
            data = encode(overlay)
            stats['gzipBytes'] = len(compress(data, mtime=0))
            if stats['edges'] > 11_000 or stats['gzipBytes'] > 120 * 1024:
                raise ValueError(f'oversized shard: {stats}')
            write(args.output_dir / name, data)
            index['regions'][region] = name
            audit['regions'][region] = stats
            print(region, {k: len(v) if k == 'roadExclusions' else v for k, v in stats.items()}, flush=True)
        except (ValueError, OSError, ArithmeticError, IndexError) as exc:
            audit['omitted'][region] = str(exc)
            print(f'{region}: {exc}', file=sys.stderr, flush=True)
    index['roadExclusions'] = [dict(zip(('from', 'to'), key)) for key in sorted({key for region in index['regions'] for key in spans[region].hits})]
    index['pilotExclusions'] = pilot_exclusions(atlas, index, args.output_dir)
    write(args.output_dir / 'manifest.json', encode(index))
    write(args.audit, encode(audit))
    return bool(audit['omitted'])


if __name__ == '__main__':
    sys.exit(main())
