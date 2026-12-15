#!/usr/bin/env python3
"""Join corroborating public-client road splines across shared atlas hex edges."""

import argparse
from collections import Counter, defaultdict
from dataclasses import dataclass
from itertools import combinations, pairwise, product
import json
from math import dist, hypot, sqrt
from pathlib import Path
from runpy import run_path

ROOT = Path(__file__).resolve().parents[2]
ROAD_TOOLS = run_path(str(Path(__file__).with_name('map-roads.py')))
STORAGE_TOOLS = run_path(str(Path(__file__).with_name('map-road-world-storage.py')))
CLIENT_BUILD = '27156687'
ADJACENT = {(0, 1), (0, -1), (1, 0), (1, -1), (-1, 0), (-1, 1)}
ENDPOINT_GAP = 3  # metres, across the authored tail samples
PORTAL_GAP = .75  # metres, across the clipped/seam-inset approaches
MAX_Z_GAP = .3
MAX_INSET = .4    # only if the existing road already ends there; never extrapolate a spline
MAX_TAIL = 4
MIN_OUTWARD = .5
MIN_OPPOSITION = .85
CORNER_CLEARANCE = 5


def load(path):
    with path.open() as f:
        return json.load(f)


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def delta(a, b):
    return tuple(x - y for x, y in zip(a, b))


def tangent(a, b):
    dx, dy = delta(b[:2], a[:2])
    length = hypot(dx, dy)
    return (dx / length, dy / length) if length else (0, 0)


def road_id(region, node):
    return f'{region}:road:{node}'


class Frame:
    def __init__(self, atlas):
        geo = atlas['geometry']
        self.radius = geo['hexRadius']
        self.height = geo['hexHeight']
        self.mpu = ROAD_TOOLS['HEIGHT_CM'] / (100 * geo['hexHeight'])
        self.scale = (self.mpu * geo['hexWidth'] / ROAD_TOOLS['WIDTH_CM'],
                      self.mpu * geo['hexHeight'] / ROAD_TOOLS['HEIGHT_CM'])
        self.regions = {r['id']: r for r in atlas['regions']}
        self.centres = {r['id']: (r['cx'] * self.mpu, r['cy'] * self.mpu) for r in atlas['regions']}
        if abs(geo['hexWidth'] - self.radius * 2) > 1e-6 or abs(geo['hexHeight'] - self.radius * sqrt(3)) > 1e-6:
            raise ValueError('expected a regular flat-top atlas')

    def adjacent(self, a, b):
        return tuple(self.regions[b]['grid'][k] - self.regions[a]['grid'][k] for k in ('q', 'r')) in ADJACENT

    def native(self, region, p):
        x, y = self.centres[region]
        return x + self.scale[0] * p[0], y + self.scale[1] * p[1], p[2] / 100

    def atlas_point(self, p):
        return [round(v / self.mpu, 5) for v in p[:2]]

    def span_metres(self, points):
        sx, sy = self.scale
        return round(sum(dist((0, 0, 0), (dx / (100 * sx), dy / (100 * sy), dz))
                         for dx, dy, dz in (delta(a, b) for a, b in pairwise(points))), 2)

    def inside(self, region, p):
        x, y = delta(p[:2], self.centres[region])
        r = self.radius * self.mpu
        return abs(y) <= sqrt(3) * r / 2 + 1e-6 and abs(x) + abs(y) / sqrt(3) <= r + 1e-6


@dataclass(frozen=True)
class Border:
    normal: tuple
    centre: tuple
    half_length: float

    @classmethod
    def from_regions(cls, frame, a, b):
        u, v = frame.centres[a], frame.centres[b]
        if not frame.adjacent(a, b) or abs(dist(u, v) / frame.mpu - frame.radius * sqrt(3)) > 1e-6:
            raise ValueError(f'not a shared atlas edge: {a} / {b}')
        return cls(tangent(u, v), tuple((x + y) / 2 for x, y in zip(u, v)), frame.radius * frame.mpu / 2)

    def signed(self, p):
        return dot(delta(p[:2], self.centre), self.normal)

    def along(self, p):
        x, y = self.normal
        return dot(delta(p[:2], self.centre), (-y, x))


@dataclass(frozen=True)
class Approach:
    start: int
    end: int
    segment: int
    endpoint: int
    tail: tuple
    direction: tuple
    tail_direction: tuple
    span: tuple
    clipped: bool

    @property
    def portal(self):
        return self.span[-1]


def approach(border, points, *, start, end, segment, endpoint, fully_inside, inside):
    sides = [border.signed(p) for p in points]
    if sides[0] >= 0 or not -MAX_INSET <= sides[-1] <= ENDPOINT_GAP:
        return None
    if abs(border.along(points[-1])) > border.half_length - CORNER_CLEARANCE:
        return None
    tail_direction = tangent(*points[-2:])
    if dot(tail_direction, border.normal) < MIN_OUTWARD:
        return None
    exterior = next((i for i, d in enumerate(sides) if d > 0), None)
    if exterior is None:
        if not fully_inside or not all(map(inside, points)):
            return None
        direction, span = tail_direction, points
    else:
        if any(d <= 0 for d in sides[exterior:]) or fully_inside or not all(map(inside, points[:exterior])):
            return None
        a, b = points[exterior - 1:exterior + 1]
        t = -sides[exterior - 1] / (sides[exterior] - sides[exterior - 1])
        cut = tuple(x + t * (y - x) for x, y in zip(a, b))
        if not inside(cut) or abs(border.along(cut)) > border.half_length - CORNER_CLEARANCE:
            return None
        # All exterior samples must really form a short terminal overrun, not a bypass.
        if any(dist(p[:2], cut[:2]) > MAX_TAIL for p in points[exterior:]):
            return None
        direction = tangent(a, b)
        if dot(direction, border.normal) < MIN_OUTWARD:
            return None
        span = points[:exterior] + ((cut,) if cut != a else ())
        if len(span) < 2 or dist(span[0][:2], span[-1][:2]) <= .02:
            return None
    return Approach(start, end, segment, endpoint, points[-1], direction, tail_direction, span, exterior is not None)


def agrees(a, b):
    return (a.clipped or b.clipped) and all((
        dist(a.tail[:2], b.tail[:2]) <= ENDPOINT_GAP,
        dist(a.portal[:2], b.portal[:2]) <= PORTAL_GAP,
        abs(a.tail[2] - b.tail[2]) <= MAX_Z_GAP,
        abs(a.portal[2] - b.portal[2]) <= MAX_Z_GAP,
        dot(a.direction, b.direction) <= -MIN_OPPOSITION,
        dot(a.tail_direction, b.tail_direction) <= -MIN_OPPOSITION,
    ))


def candidates(frame, region, other, raw, graph):
    border = Border.from_regions(frame, region, other)
    inside = lambda p: frame.inside(region, p)
    nodes = {n['id']: [n['x'], n['y']] for n in graph['nodes']}
    uses = Counter(r[k] for r in raw['roads'] for k in ('from', 'to'))
    for i, r in enumerate(raw['roads']):
        # The existing generator only kept fully in-hex splines. A matched clipped segment
        # may be newly added only via its actual shared control point, not a nearest node.
        kept = all(map(ROAD_TOOLS['inside'], r['points']))
        points = tuple(frame.native(region, p) for p in r['points'])
        for start, end, endpoint, span in ((r['from'], r['to'], -1, points), (r['to'], r['from'], 0, points[::-1])):
            if start not in nodes or uses[end] != 1 or (end in nodes) != kept:
                continue
            if dist(frame.atlas_point(span[0]), nodes[start]) * frame.mpu > .02:
                raise ValueError(f'{region}: mismatched native control point {start}')
            result = approach(border, span, start=start, end=end, segment=i, endpoint=endpoint,
                              fully_inside=kept, inside=inside)
            if result:
                yield result


def unique_pairs(left, right):
    matches = [(a, b) for a, b in product(left, right) if agrees(a, b)]
    n = Counter(a for a, _ in matches)
    m = Counter(b for _, b in matches)
    return [(a, b) for a, b in matches if n[a] == m[b] == 1], sum(n[a] != 1 or m[b] != 1 for a, b in matches)


def build(atlas, raw_regions, regions):
    frame = Frame(atlas)
    output = dict(schemaVersion=1, atlasBuild=atlas['source']['buildId'], source={
        'label': 'Native roads · matched region crossings',
        'reference': f'Steam public {CLIENT_BUILD} · cooked LandscapeSplineSegment centerlines',
        'terms': 'Siege Camp game data; candidate crossings checked in the calibrated atlas frame against authored approaches on both sides.'},
        coverage={
            'road': {'status': 'partial', 'note': 'Authored roads and corroborating region crossings. Approximate storage starts are on the road; no driveway, docking, loading access, or live passability is inferred.'},
            'terrain': {'status': 'missing', 'note': 'No verified off-road passability in this graph.'},
            'rail': {'status': 'missing', 'note': 'No player-built rail history.'},
            'water': {'status': 'missing', 'note': 'No water navigation or clearance in this graph.'}},
        nodes=[], edges=[], access=[])
    for region, graph in regions.items():
        output['nodes'].extend(row | {'id': road_id(region, row['id'])} for row in graph['nodes'])
        output['edges'].extend(row | {k: road_id(region, row[k]) for k in ('from', 'to')} for row in graph['edges'])
        output['access'].extend(row | {'node': road_id(region, row['node'])} for row in graph['access'])

    def portal(region, a):
        if not a.clipped:
            return road_id(region, a.end)
        id_ = f'{region}:road-boundary:{a.segment}:{a.endpoint}'
        x, y = frame.atlas_point(a.portal)
        output['nodes'].append(dict(id=id_, x=x, y=y))
        # Keep the authored approach shape; only the outer tail has been clipped away.
        output['edges'].append({'from': road_id(region, a.start), 'to': id_, 'kind': 'road', 'metres': frame.span_metres(a.span),
                                'via': [frame.atlas_point(p) for p in a.span[1:-1]]})
        return id_

    matched = []
    ambiguous = 0
    pair_rows = defaultdict(list)
    for a, b in combinations(regions, 2):
        if not frame.adjacent(a, b):
            continue
        matches, rejected = unique_pairs(candidates(frame, a, b, raw_regions[a], regions[a]),
                                         candidates(frame, b, a, raw_regions[b], regions[b]))
        ambiguous += rejected
        matched.extend((a, b, p, q) for p, q in matches)
    # Also disallow a terminal being claimed by another neighbour (e.g. at a corner).
    claims = Counter((r, p.end) for a, b, p, q in matched for r, p in ((a, p), (b, q)))
    for a, b, p, q in matched:
        if claims[a, p.end] != 1 or claims[b, q.end] != 1:
            ambiguous += 1
            continue
        ends = portal(a, p), portal(b, q)
        gap = dist(p.portal, q.portal)
        output['edges'].append({'from': ends[0], 'to': ends[1], 'kind': 'road',
                                'metres': max(.01, round(gap, 2)), 'borderCrossings': 1})
        pair_rows[a, b].append(dict(segments=[[p.segment, p.endpoint], [q.segment, q.endpoint]], nodes=list(ends),
                                    clipped=[p.clipped, q.clipped], endpointGapMetres=round(dist(p.tail[:2], q.tail[:2]), 3),
                                    endpointDeltaZMetres=round(abs(p.tail[2] - q.tail[2]), 3),
                                    portalGapMetres=round(dist(p.portal[:2], q.portal[:2]), 3),
                                    portalDeltaZMetres=round(abs(p.portal[2] - q.portal[2]), 3),
                                    directionDot=round(dot(p.direction, q.direction), 3)))
    return output, {
        'schemaVersion': 1, 'atlasBuild': output['atlasBuild'], 'clientBuild': CLIENT_BUILD,
        'excludedRegions': {name: {'rawRoadSegments': len(row['roads']), 'status': 'not in the verified regional road manifest'}
                            for name, row in raw_regions.items() if name not in regions},
        'nodeCount': len(output['nodes']), 'edgeCount': len(output['edges']),
        'crossingCount': sum(map(len, pair_rows.values())), 'ambiguousCandidatesOmitted': ambiguous,
        'pairs': [{'regions': [a, b], 'links': links} for (a, b), links in pair_rows.items()],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('raw_dir', type=Path, help='53 region JSONs from the pinned map-route-extract build')
    parser.add_argument('--output-dir', type=Path, required=True)
    args = parser.parse_args()
    atlas, snapshot = [load(ROOT / 'public/map' / f'{name}.json') for name in ('atlas', 'snapshot')]
    raw, regions = {}, {}
    bundled = ROOT / 'public/map/roads'
    manifest = load(bundled / 'manifest.json')
    for r in atlas['regions']:
        region = r['id']
        raw[region] = row = load(args.raw_dir / f'{region}.json')
        if row['region'].casefold() != region.casefold():
            raise ValueError(f'{region}: raw region mismatch')
        rebuilt = ROAD_TOOLS['compile_region'](row, atlas, snapshot)
        if region in manifest:
            published = load(bundled / f'{region}.json')
            if published != rebuilt or manifest[region] != len(published['edges']):
                raise ValueError(f'{region}: cached raw/atlas does not reproduce bundled regional roads')
            regions[region] = published
        elif rebuilt:
            raise ValueError(f'{region}: rebuilt roads absent from regional manifest')
    if set(manifest) != regions.keys():
        raise ValueError('regional road manifest does not match the atlas')
    graph, report = build(atlas, raw, regions)
    storage = STORAGE_TOOLS['add_storage'](graph, regions, raw, snapshot, Frame(atlas), ROAD_TOOLS)
    report.update(nodeCount=len(graph['nodes']), edgeCount=len(graph['edges']))
    index = dict(schemaVersion=1, atlasBuild=graph['atlasBuild'], regions=list(regions))
    args.output_dir.mkdir(parents=True, exist_ok=True)
    for name, data in [('graph', graph), ('manifest', index), ('crossings', report), ('storage', storage)]:
        (args.output_dir / f'{name}.json').write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n')
    print(f"{report['nodeCount']} nodes, {report['edgeCount']} edges, {report['crossingCount']} matched crossings "
          f"across {len(report['pairs'])} borders ({len(regions)} road regions), {len(storage['stops'])} approximate roadside starts")


if __name__ == '__main__':
    main()
