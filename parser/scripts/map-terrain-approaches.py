#!/usr/bin/env python3
"""Bake storage stops and surveyed road exits from dry shards and native map extraction.

Depot proof segments are not graph edges. Seaport frontage spurs route only
between dry nodes, never across the reported gap to the dock projection.
This does not inspect structure collision or establish loading access.
"""

import argparse
from base64 import b64decode
from collections import defaultdict
from heapq import heappop, heappush
from itertools import pairwise, product
import json
from math import ceil, cos, dist, floor, hypot, isfinite, pi, radians, sin
from pathlib import Path
from runpy import run_path

import numpy as np
from scipy.ndimage import map_coordinates

pilot = run_path(str(Path(__file__).with_name('map-travel-generate.py')))
ROOT, W, H, PIXEL, Surface, in_hex = (pilot[k] for k in ('ROOT', 'W', 'H', 'PIXEL', 'Surface', 'in_hex'))
STORAGE_ICONS = {33, 52, 88}
MAX_HORIZONTAL = 35  # metres to the native use-box footprint
MAX_GRADE = 3  # metres from the actor's native origin grade
MATCH_TOLERANCE = .00001  # normalized War API coordinates (~2 cm)


def load(path):
    with path.open() as f:
        return json.load(f)


def nearest_box_point(point, use):
    """Return the closest point of the rotated native use-box footprint, in metres."""
    x, y = (v / 100 for v in use['center'][:2])
    ex, ey = (v / 100 for v in use['extent'][:2])
    c, s = cos(use['angle']), sin(use['angle'])
    dx, dy = point[0] - x, point[1] - y
    u, v = c*dx + s*dy, -s*dx + c*dy
    if abs(u) <= ex and abs(v) <= ey:
        return point
    u, v = max(-ex, min(ex, u)), max(-ey, min(ey, v))
    return (x + c*u - s*v, y + s*u + c*v)


def touched_cells(start, end):
    """Supercover of nearest raster-sample cells, including corner/edge contacts."""
    a, b = [((p[0] + W/2)/PIXEL, (p[1] + H/2)/PIXEL) for p in (start, end)]
    delta = (b[0] - a[0], b[1] - a[1])
    cuts = {0, 1}
    for first, last, d in zip(a, b, delta):
        if d:
            lo, hi = sorted((first, last))
            cuts.update((k + .5 - first)/d for k in range(ceil(lo - .5), floor(hi - .5) + 1))
    cuts = sorted(cuts)
    cells = set()
    for t in cuts + [(left + right) / 2 for left, right in pairwise(cuts)]:
        indices = []
        for origin, d in zip(a, delta):
            p = origin + d*t
            indices.append(range(ceil(p - .5 - 1e-9), floor(p + .5 + 1e-9) + 1))
        cells.update(product(*indices))
    return cells


def dry_at_grade(start, end, dry, heights, grade):
    if not in_hex(*start) or not in_hex(*end):
        return False
    rows, cols = dry.shape
    return all(0 <= i < cols and 0 <= j < rows and dry[j, i] and abs(heights[j, i] - grade) <= MAX_GRADE
               for i, j in touched_cells(start, end))


def terrain_nodes(shard, geo, region):
    # Native coordinates are encoded exactly in surface IDs; check the displayed
    # coordinates and a real surface edge, excluding the existing road joins.
    prefix = f'{region["id"]}:surface:'
    connected = {e[k] for e in shard['edges'] for k in ('from', 'to')
                 if e['kind'] == 'terrain' and e['from'].startswith(prefix) and e['to'].startswith(prefix)}
    points = {}
    for node in shard['nodes']:
        ident = node['id']
        if ident not in connected:
            continue
        x, y = map(int, ident.removeprefix(prefix).split(','))
        if (node['x'], node['y']) != (round(region['cx']+x*geo['hexWidth']/W, 5), round(region['cy']+y*geo['hexHeight']/H, 5)):
            raise ValueError(f'{ident}: node does not match the atlas projection')
        points[ident] = (x, y)
    if points.keys() != connected:
        raise ValueError(f'{region["id"]}: missing terrain nodes')
    return points


def best_stop(points, actor, dry, heights):
    grade = actor['point'][2] / 100
    use = actor['use']
    cx, cy = (v / 100 for v in use['center'][:2])
    pad = hypot(*use['extent'][:2]) / 100 + MAX_HORIZONTAL
    candidates = []
    for ident, point in points.items():
        if abs(point[0]-cx) > pad or abs(point[1]-cy) > pad:
            continue
        target = nearest_box_point(point, use)
        gap = dist(point, target)
        if gap <= MAX_HORIZONTAL:
            candidates.append((gap, ident, point, target))
    return next((row for row in sorted(candidates) if dry_at_grade(*row[2:], dry, heights, grade)), None)


# Steam 27156687: BPSeaport.ProxyLoadingDockComponent is LoadingDock03 at
# (0,3946,0) cm, yaw +90. Its central two BodySetup convexes span X
# [-1333.30,1330.42], Y ±2864.01 cm; deck crest Z=239.257 cm. No placed
# proxy overrides in the 59 Master actors. Use only this inset central apron,
# not the side flares. Projection is a proximity reference, never a dry mask.
APRON_BACK, APRON_FRONT, APRON_HALF_WIDTH = 26.13, 52.76, 28.64
DECK_HEIGHT = 2.39257
MAX_GAP = 2 * MAX_HORIZONTAL  # unmodeled, not a connector
MAX_PATH = 250  # bound local 2 m searches; do not span a region
STEPS = [(di, dj, PIXEL * hypot(di, dj)) for di, dj in product((-1, 0, 1), repeat=2) if di or dj]


def godcrofts_ports():
    # The general extraction rejects nonzero pitch/roll. These two placed
    # StructureArrow roots have |roll| < 0.00001° (<0.02 mm at this scale).
    # Pin their measured transforms rather than relaxing that check globally.
    for name, point, yaw in [('BPLoadingDock2', (14596.974, -40803.902, -129.86066), -178.09259),
                             ('BPLoadingDock_4', (-51719.99, 31819.398, -129.92627), -154.32301)]:
        angle = radians(yaw)
        x, y, z = point
        use = dict(center=(x-2003*sin(angle), y+2003*cos(angle), z+296), extent=(2000, 900, 385.28586), angle=angle)
        actor = dict(name=name, icon=52, point=point, use=use)
        if name == 'BPLoadingDock2':
            # Isawa's surveyed quay patch is isolated. Its west end is a
            # dry sample, not the nearest coarse node across the channel.
            actor['localQuay'] = {'GodcroftsHex:frontage:82,-459': (82, -459)}
        yield actor


def frontage_path(points, actor, dry, heights):
    """Search 2 m dry samples from real surface nodes; never route the gap."""
    x, y, z = (v / 100 for v in actor['point'])
    angle = actor['use']['angle']
    c, s = cos(angle), sin(angle)
    grade = z + DECK_HEIGHT
    # Reject unexpected scale or box overrides rather than inferring a dock.
    if (tuple(actor['use']['extent'][:2]) != (2000, 900) or
            dist(actor['use']['center'], (100*x-2003*s, 100*y+2003*c, 100*z+296)) > .1):
        return None
    radius = MAX_GAP + hypot(APRON_FRONT, APRON_HALF_WIDTH)
    rows, cols = dry.shape

    def local(i, j):
        return i*PIXEL-W//2, j*PIXEL-H//2

    points = actor.get('localQuay', points)
    costs, previous, terminals, queue = {}, {}, {}, []
    for ident, (px, py) in points.items():
        if hypot(px-x, py-y) > radius + MAX_PATH:
            continue
        # 40 m nodes lie midway between sample rows. Both touched cells
        # must be usable; start from either side with its actual 1 m leg.
        cells = touched_cells((px, py), (px, py))
        if not all(dry[j, i] for i, j in cells):
            continue
        level = float(heights[round((py+H/2)/PIXEL), round((px+W/2)/PIXEL)])
        for i, j in cells:
            step = dist((px, py), local(i, j))
            dz = float(heights[j, i]) - level
            if abs(dz) <= pilot['GRADE'] * step:
                costs[i, j] = hypot(step, dz)
                terminals[i, j] = ident
                heappush(queue, (costs[i, j], i, j))
    # Multi-source Dijkstra. Prefer the least remaining gap, breaking
    # ties by shortest slope-inclusive route back to the existing grid.
    best = None
    while queue:
        length, i, j = heappop(queue)
        if length > costs[i, j]:
            continue
        if best and best[0] == 0 and length > best[1]:
            break
        px, py = local(i, j)
        dx, dy = px-x, py-y
        u, v = c*dx+s*dy, -s*dx+c*dy
        level = float(heights[j, i])
        gap = hypot(max(0, abs(u)-APRON_HALF_WIDTH), max(0, APRON_BACK-v, v-APRON_FRONT))
        if length > 0 and v >= APRON_BACK and gap <= MAX_GAP and abs(level-grade) <= MAX_GRADE:
            candidate = (gap, length, i, j)
            if not best or candidate < best:
                best = candidate
        for di, dj, step in STEPS:
            a, b = i+di, j+dj
            if length + step >= costs.get((a, b), MAX_PATH) or not (0 <= a < cols and 0 <= b < rows):
                continue
            if not (dry[b, a] and dry[j, a] and dry[b, i]):  # no diagonal corner cuts
                continue
            dz = float(heights[b, a]) - level
            new = length + hypot(step, dz)
            if abs(dz) <= pilot['GRADE'] * step and new < costs.get((a, b), MAX_PATH):
                costs[a, b], previous[a, b] = new, (i, j)
                heappush(queue, (new, a, b))
    if not best:
        return None
    gap, length, i, j = best
    path = [local(i, j)]
    while (i, j) in previous:
        i, j = previous[i, j]
        path.append(local(i, j))
    ident = terminals[i, j]
    terminal = points[ident]
    if path[-1] != terminal:
        path.append(terminal)
    # Remove collinear intermediate samples, retaining the sampled 3D cost.
    line = [path[0]]
    for a, b, d in zip(path, path[1:], path[2:]):
        if (b[0]-a[0])*(d[1]-b[1]) != (b[1]-a[1])*(d[0]-b[0]):
            line.append(b)
    line.append(path[-1])
    for start, end in pairwise(line):
        if not all(dry[j, i] for i, j in touched_cells(start, end)):
            raise ValueError(f'{ident}: frontage leaves dry raster')
    return gap, length, line, ident


def add_frontage(output, entry, region, geo, stop):
    gap, length, path, ident = stop

    def world(point):
        return [round(region['cx']+point[0]*geo['hexWidth']/W, 5), round(region['cy']+point[1]*geo['hexHeight']/H, 5)]

    node = f'{region["id"]}:frontage:{path[0][0]},{path[0][1]}'
    x, y = world(path[0])
    output['nodes'].append(dict(id=node, x=x, y=y))
    if ':frontage:' in ident:
        x, y = world(path[-1])
        output['nodes'].append(dict(id=ident, x=x, y=y))
    edge = {'from': node, 'to': ident, 'kind': 'terrain', 'metres': round(length, 2)}
    if len(path) > 2:
        edge['via'] = list(map(world, path[1:-1]))
    output['edges'].append(edge)
    output['access'].append(dict(entry, node=node, approach='groundside', gapMetres=round(gap, 1)))
    return node


def match_markers(raw, observations):
    """Deduplicate identical observed positions across captures, not different sites."""
    for (icon, x, y), markers in sorted(observations.items()):
        native = [m for m in raw['storage'] if m['icon'] == icon and m.get('use') and
                  dist((.5 + m['point'][0] / (W * 100), .5 + m['point'][1] / (H * 100)), (x, y)) < MATCH_TOLERANCE]
        yield (icon, x, y), markers, native[0] if len(native) == 1 else None


# Landscape spline centres are deformation origins, not always the road top.
# Only use a measured, continuous flat carriageway at both ends of a mesh.
def road_crown(section):
    vertices = np.asarray(section['vertices'], dtype=float)
    indices = np.asarray(section['indices'])
    if (not np.isfinite(vertices).all() or indices.min() < 0 or indices.max() >= len(vertices) or
            np.ptp(vertices[:, 1]) <= .2):
        raise ValueError('invalid road section')
    triangles = vertices[indices.reshape(-1, 3)]
    levels = []
    for y in (vertices[:, 1].min(), vertices[:, 1].max()):
        spans = []
        for tri in triangles:
            for a, b in ((tri[0], tri[1]), (tri[1], tri[2]), (tri[2], tri[0])):
                if max(abs(a[1]-y), abs(b[1]-y)) > .1:
                    continue
                lo, hi = sorted((a[0], b[0]))
                if lo < 300 and hi > -300 and hi > lo:  # uninterrupted central 6 m
                    spans.append((lo, hi))
                    levels.extend((a[2], b[2]))
        cursor = -300
        for lo, hi in sorted(spans):
            if lo <= cursor:
                cursor = max(cursor, hi)
        if cursor < 300:
            return None
    if max(levels) - min(levels) <= .1:
        return float(min(levels)) / 100


def road_level(end, point, crowns):
    if not end or not dist(end['position'], point) <= 2:
        return None
    crown = crowns[end['mesh']]
    # Only the audited Y-forward, effectively unit-scaled cross-section.
    # A small pitch or bank shortens the vertical component of the local Z.
    t, roll = end['tangent'], end['roll']
    offset = end['offset'] or {}
    if (crown is None or not t or roll is None or end['scale'] is not None or not abs(roll + pi/2) <= .1 or
            not all(abs(s-1) <= .0001 for s in end['basis']) or not hypot(*offset.values()) <= .1):
        return None
    run = hypot(t['X'], t['Y'])
    if not isfinite(run) or not run or not abs(t['Z']) <= pilot['GRADE'] * run:
        return None
    return point[2]/100 + crown * end['basis'][2] * cos(roll+pi/2) * run/hypot(run, t['Z'])


def surveyed_levels(raw, survey, region):
    if any(data['region'].casefold() != region.casefold() for data in (raw, survey)):
        raise ValueError(f'{region}: mismatched road inputs')
    crowns = {mesh: road_crown(section) for mesh, section in survey['sections'].items()}
    # Export indexes can change between builds. Match every XYZ sample of
    # each oriented segment, not a component name or a nearby control point.
    matches = defaultdict(list)
    for road in survey['roads']:
        matches[tuple(map(tuple, road['points']))].append(road['ends'])
    anchors = defaultdict(list)
    for road in raw['roads']:
        ends = matches.get(tuple(map(tuple, road['points'])), ())
        for key, i in (('from', 0), ('to', -1)):
            point = road['points'][i]
            level = road_level(ends[0][i], point, crowns) if len(ends) == 1 else None
            anchors[f'{region}:road:{road[key]}'].append((point, level))
    for ident, samples in anchors.items():
        point = samples[0][0]
        if any(level is None or dist(point, p) > 2 for p, level in samples):
            continue
        levels = [level for _, level in samples]
        if max(levels) - min(levels) <= .02:
            yield ident, tuple(v/100 for v in point), max(levels)


def spur_length(start, end, level, dry, heights):
    gap = dist(start, end)
    if not .3 <= gap <= 36 or not in_hex(*start) or not in_hex(*end):
        return None
    rows, cols = dry.shape
    for i, j in touched_cells(start, end):
        if not (0 <= i < cols and 0 <= j < rows and dry[j, i] and np.isfinite(heights[j, i])):
            return None
    # Test the actual terrain profile as well as the road-top to grid grade.
    # No interpolation across unsupported cells or extrapolation off the raster.
    xy = np.linspace(start, end, ceil(gap/PIXEL)+1)
    x, y = ((xy + (W/2, H/2)) / PIXEL).T
    if not np.all(map_coordinates(dry, (y, x), order=1, output=float, prefilter=False) >= 1-1e-10):
        return None
    z = map_coordinates(heights, (y, x), order=1, output=float, cval=np.nan, prefilter=False)
    step = gap / (len(z)-1)
    if not (abs(level - z[0]) <= 1 and abs(level - z[-1]) <= pilot['GRADE']*gap and
            np.all(np.abs(np.diff(z)) <= pilot['GRADE']*step)):
        return None
    z[0] = level
    if np.all(np.abs(np.diff(z)) <= pilot['GRADE']*step):
        return float(np.hypot(step, np.diff(z)).sum())


def road_spurs(region, geo, roads, shard, points, dry, heights, raw, survey, excluded):
    if not shard.get('blockedMask'):
        raise ValueError(f'{region["id"]}: missing mountain evidence')
    linked = {e[k] for e in shard['edges'] for k in ('from', 'to') if ':road:' in e[k]}
    nodes = {n['id']: n for n in roads['nodes'] if n['id'].startswith(region['id'] + ':road:')}
    candidates = []
    for ident, (x, y, z), level in surveyed_levels(raw, survey, region['id']):
        if ident not in nodes or ident in linked or ident in excluded:
            continue
        n = nodes[ident]
        start = ((n['x']-region['cx'])*W/geo['hexWidth'], (n['y']-region['cy'])*H/geo['hexHeight'])
        if dist(start, (x, y)) > .02:
            raise ValueError(f'{ident}: displaced native road')
        for target, end in points.items():
            if dist(start, end) > 36:
                continue
            length = spur_length(start, end, level, dry, heights)
            if length is not None:
                candidates.append((length, ident, target, z, level))
    # Prefer the shortest verified spur. Suppress further exits within one
    # grid interval *along the connected road*, not across nearby roads.
    neighbors = defaultdict(list)
    for edge in roads['edges']:
        a, b = edge['from'], edge['to']
        if a in nodes and b in nodes and not ({a, b} & excluded):
            neighbors[a].append((b, edge['metres']))
            neighbors[b].append((a, edge['metres']))
    for length, ident, target, z, level in sorted(candidates):
        queue, seen = [(0, ident)], set()
        while queue:
            cost, node = heappop(queue)
            if node in linked:
                break
            if node not in seen:
                seen.add(node)
                for neighbor, metres in neighbors[node]:
                    if cost + metres <= pilot['STEP']:
                        heappush(queue, (cost+metres, neighbor))
        else:
            linked.add(ident)
            edge = {'from': ident, 'to': target, 'kind': 'terrain', 'metres': round(length, 2)}
            yield edge, dict(edge, splineMetres=z, crownMetres=level)


def build(atlas, routing, native, textures, snapshots, *, rail_frontage=False, raw_roads=None, road_survey=None):
    manifest = load(routing / 'manifest.json')
    build_id = atlas['source']['buildId']
    if manifest['schemaVersion'] != 1 or manifest['atlasBuild'] != build_id:
        raise ValueError('terrain manifest does not match the atlas')
    observations = defaultdict(lambda: defaultdict(list))
    for n, snapshot in enumerate(snapshots):
        for ident, region in snapshot['regions'].items():
            for marker in region.get('mapItems', []):
                icon = marker['iconType']
                if icon in STORAGE_ICONS:
                    observations[ident][icon, marker['x'], marker['y']].append((n, marker))
    roads = load(ROOT / 'public/map/road-world/graph.json')
    if roads['atlasBuild'] != build_id:
        raise ValueError('road graph does not match the atlas')
    linked = {(a['region'], a['iconType'], a['x'], a['y']) for a in roads['access']}
    # A road entrance is not a rail stop. Survey those ports separately so
    # the truck graph never acquires an alternative pickup across the quay.
    if rail_frontage:
        observations = {region: {key: rows for key, rows in sites.items() if key[0] == 52 and (region, *key) in linked}
                        for region, sites in observations.items()}
    output = dict(schemaVersion=1, atlasBuild=build_id, nodes=[], edges=[], access=[])
    audit = []
    road_regions = {n['id'].partition(':')[0] for n in roads['nodes'] if ':road:' in n['id']}
    excluded = {e[k] for e in manifest['roadExclusions'] for k in ('from', 'to')}
    shape = (H // PIXEL + 1, W // PIXEL + 1)
    total = shape[0] * shape[1]
    for region in sorted(atlas['regions'], key=lambda row: row['id']):
        ident = region['id']
        spurs = road_survey and ident in road_regions
        if spurs and ident not in manifest['regions']:
            raise ValueError(f'{ident}: missing terrain evidence')
        if ident not in manifest['regions'] or (not spurs and ident not in observations):
            continue
        source = native / ident
        raw = load(source.with_suffix('.json'))
        if raw['region'].casefold() != ident.casefold() or raw['skipped']:
            raise ValueError(f'{ident}: mismatched or incomplete native extraction')
        if ident == 'GodcroftsHex' and not any(a['icon'] == 52 for a in raw['storage']):
            raw['storage'].extend(godcrofts_ports())
        matches = list(match_markers(raw, observations[ident]))
        if spurs or any(actor for _, _, actor in matches):
            shard = load(routing / manifest['regions'][ident])
            if (shard['schemaVersion'], shard['atlasBuild'], shard['region']) != (1, build_id, ident):
                raise ValueError(f'{ident}: mismatched terrain shard')
            points = terrain_nodes(shard, atlas['geometry'], region)
            bits = np.frombuffer(b64decode(shard['dryMask'], validate=True), dtype=np.uint8)
            if len(bits) != ceil(total / 8):
                raise ValueError(f'{ident}: invalid dry-mask size')
            dry = np.unpackbits(bits, bitorder='little', count=total).reshape(shape)
            if shard.get('blockedMask'):
                blocked = np.frombuffer(b64decode(shard['blockedMask'], validate=True), dtype=np.uint8)
                if len(blocked) != len(bits) or np.any(blocked & bits):
                    raise ValueError(f'{ident}: inconsistent mountain mask')
            heights = Surface(source, textures / f'{ident}.png').height
        if spurs:
            for edge, proof in road_spurs(region, atlas['geometry'], roads, shard, points, dry, heights,
                                          load(raw_roads / f'{ident}.json'), load(road_survey / f'{ident}.json'), excluded):
                output['edges'].append(edge)
                audit.append(proof)
        for (icon, x, y), markers, actor in matches:
            entry = dict(region=ident, iconType=icon, x=x, y=y)
            observed = [dict(capture=n, name=m.get('name'), teamId=m.get('teamId')) for n, m in markers]
            evidence = dict(entry, observations=observed)
            if icon == 52 and actor:
                if not rail_frontage and (ident, icon, x, y) in linked:
                    evidence['omitted'] = 'existing road access'
                else:
                    stop = frontage_path(points, actor, dry, heights)
                    if stop:
                        node = add_frontage(output, entry, region, atlas['geometry'], stop)
                        evidence.update(node=node, actor=actor['name'], gapMetres=stop[0], pathMetres=stop[1], surface=stop[3])
                    else:
                        evidence['omitted'] = 'no dry frontage'
                audit.append(evidence)
                continue
            stop = best_stop(points, actor, dry, heights) if actor else None
            if stop is not None:
                distance, node, point, target = stop
                output['access'].append(dict(entry, node=node, approach='groundside'))
                grade = actor['point'][2] / 100
                evidence.update(node=node, actor=actor['name'], horizontalMetres=distance, targetMetres=target,
                                maxGradeDeltaMetres=max(abs(float(heights[j, i]) - grade) for i, j in touched_cells(point, target)))
            else:
                evidence['omitted'] = 'no dry approach in tolerance' if actor else 'no unique native use box'
            audit.append(evidence)
    return output, audit


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('native', type=Path)
    parser.add_argument('textures', type=Path)
    parser.add_argument('--routing', type=Path, default=ROOT / 'public/map/terrain-routing')
    parser.add_argument('--snapshot', type=Path, nargs='+', default=[ROOT / 'public/map/snapshot.json'])
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--audit', type=Path)
    parser.add_argument('--rail-frontage', action='store_true', help='survey additional seaports whose land stop is on a road')
    parser.add_argument('--raw-roads', type=Path, help='pinned road-world native centreline cache')
    parser.add_argument('--road-survey', type=Path, help='regional map-route-extract --survey outputs for supplemental exits')
    args = parser.parse_args()
    if bool(args.raw_roads) != bool(args.road_survey) or (args.road_survey and args.rail_frontage):
        parser.error('use --raw-roads and --road-survey together, only for land')
    output, audit = build(load(ROOT / 'public/map/atlas.json'), args.routing, args.native, args.textures, list(map(load, args.snapshot)),
                          rail_frontage=args.rail_frontage, raw_roads=args.raw_roads, road_survey=args.road_survey)
    # Keep one start per line so regeneration can be reviewed as a site-level diff.
    def encode(row):
        return json.dumps(row, separators=(',', ':'), allow_nan=False)
    header = encode({k: v for k, v in output.items() if k != 'access'})[:-1]
    text = header + ',"access":[\n' + ',\n'.join(map(encode, output['access'])) + '\n]}\n'
    staged = args.output.with_suffix(args.output.suffix + '.new')
    staged.write_text(text)
    staged.replace(args.output)
    if args.audit:
        args.audit.write_text(json.dumps(audit, indent=2, allow_nan=False) + '\n')
    exits = sum(':road:' in edge['from'] for edge in output['edges'])
    print(f'{len(output["access"])} groundside starts in {len({a["region"] for a in output["access"]})} regions; {exits} road exits')


if __name__ == '__main__':
    main()
