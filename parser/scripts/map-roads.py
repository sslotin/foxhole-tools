#!/usr/bin/env python3
"""Compile conservative in-region routes from the public client's cooked road splines."""

import argparse
import json
from math import cos, dist, hypot, sin
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
# Validated against the public map positions of authored storage actors, not inferred from artwork.
WIDTH_CM, HEIGHT_CM = 218400, 189000


def normalized(p):
    return .5 + p[0] / WIDTH_CM, .5 + p[1] / HEIGHT_CM


def inside(p):
    x, y = normalized(p)
    return abs(y - .5) <= .5 and 2 * abs(x - .5) + abs(y - .5) <= 1


def simplify(points, tolerance=80):
    if len(points) <= 2:
        return points
    (ax, ay, _), (bx, by, _) = points[0], points[-1]
    dx, dy = bx - ax, by - ay
    squared = dx * dx + dy * dy
    def deviation(p):
        x, y, _ = p
        t = min(1, max(0, ((x - ax) * dx + (y - ay) * dy) / squared)) if squared else 0
        return hypot(x - ax - t * dx, y - ay - t * dy)
    i = max(range(1, len(points) - 1), key=lambda j: deviation(points[j]))
    if deviation(points[i]) <= tolerance:
        return [points[0], points[-1]]
    return simplify(points[:i+1], tolerance)[:-1] + simplify(points[i:], tolerance)


def in_use_area(point, area):
    x, y, z = (p - c for p, c in zip(point, area['center']))
    a, b = cos(area['angle']), sin(area['angle'])
    ex, ey, ez = area['extent']
    return abs(a * x + b * y) <= ex and abs(-b * x + a * y) <= ey and abs(z) <= ez


def compile_region(raw, atlas, references):
    region = next(r for r in atlas['regions'] if r['id'].lower() == raw['region'].lower())
    items = references['regions'].get(region['id'], {}).get('mapItems', [])
    anchors, areas = set(), []
    for marker in raw['markers']:
        x, y = normalized(marker['point'])
        matches = [s for s in items if s['iconType'] == marker['icon'] and hypot(x - s['x'], y - s['y']) < .00001]
        if len(matches) == 1:
            current = matches[0]
            anchors.add((current['x'], current['y']))
            if marker.get('use'):
                areas.append((current, marker['use']))
    if len(anchors) < 2:
        return None
    radius = atlas['geometry']['hexRadius']
    def position(p):
        x, y = normalized(p)
        return [round(region['cx'] + (x - .5) * 2 * radius, 5), round(region['cy'] + (y - .5) * atlas['geometry']['hexHeight'], 5)]
    nodes, edges, access = {}, [], []
    for segment, road in enumerate(raw['roads']):
        points = road['points']
        # Whole supported segments only. Never join/extend a centerline at a border or a geometric crossing.
        if not all(map(inside, points)):
            continue
        breaks = {0: road['from'], len(points) - 1: road['to']}
        near = []
        for marker, area in areas:
            hits = [i for i, p in enumerate(points) if in_use_area(p, area)]
            if hits:
                i = min(hits, key=lambda j: dist(points[j], area['center']))
                near.append((marker, breaks.setdefault(i, f'{segment}:{i}')))
        sections = sorted(breaks)
        for first, last in zip(sections, sections[1:]):
            span = points[first:last+1]
            shape = [position(p) for p in simplify(span)]
            if shape[0] == shape[-1]:
                continue
            start, end = breaks[first], breaks[last]
            for key, p in ((start, shape[0]), (end, shape[-1])):
                if key in nodes and dist(p, nodes[key]) > .001:
                    raise ValueError(f'{region["id"]}: road control point {key} has conflicting positions')
                nodes[key] = p
            metres = round(sum(map(dist, span, span[1:])) / 100, 2)
            edges.append({'from': start, 'to': end, 'metres': metres, 'kind': 'road', **({'via': shape[1:-1]} if len(shape) > 2 else {})})
        for marker, node in near:
            if node in nodes:
                access.append({**{k: marker[k] for k in ('iconType', 'x', 'y')}, 'region': region['id'], 'node': node})
    if not edges:
        return None
    missing = lambda note: {'status': 'missing', 'note': note}
    return {
        'schemaVersion': 1, 'atlasBuild': atlas['source']['buildId'],
        'source': {'label': f'{region["name"]} game roads', 'reference': 'Steam public 27156687 · cooked LandscapeSplineSegment centerlines',
                   'terms': f'Siege Camp game data; position checked against {len(anchors)} public map markers.'},
        'coverage': {'road': {'status': 'partial', 'note': 'in-region authored road splines; only sampled intersections with storage use areas; no border links or live obstructions'},
                     'terrain': missing('no verified off-road passability'), 'rail': missing('no player-built rail history'), 'water': missing('no verified navigation and clearance')},
        'nodes': [{'id': id_, 'x': p[0], 'y': p[1]} for id_, p in nodes.items()], 'edges': edges,
        'access': list({(a['iconType'], a['x'], a['y'], a['node']): a for a in access}.values()),
    }


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('extracted', type=Path)
    p.add_argument('--output-dir', type=Path, required=True)
    args = p.parse_args()
    load = lambda path: json.loads(path.read_text())
    atlas, capture = [load(ROOT / 'public/map' / name) for name in ('atlas.json', 'snapshot.json')]
    args.output_dir.mkdir(parents=True, exist_ok=True)
    def write(name, data):
        (args.output_dir / (name + '.json')).write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n')
    coverage = {}
    for region in atlas['regions']:
        path = args.extracted / (region['id'] + '.json')
        if not path.is_file():
            continue
        graph = compile_region(load(path), atlas, capture)
        if graph:
            coverage[region['id']] = len(graph['edges'])
            write(region['id'], graph)
    write('manifest', coverage)


if __name__ == '__main__':
    main()
