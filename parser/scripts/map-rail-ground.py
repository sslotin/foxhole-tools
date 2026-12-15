#!/usr/bin/env python3
"""Allow-list existing dry terrain edges for the assumed-track estimate."""

import argparse
from base64 import b64decode, b64encode
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from itertools import pairwise
import json
from math import ceil, radians, tan
from pathlib import Path
from runpy import run_path
from types import SimpleNamespace

import numpy as np
from scipy.ndimage import map_coordinates

borders = run_path(str(Path(__file__).with_name('map-terrain-borders.py')))
ROOT, BUILD, Region, load, touched_cells, in_hex, PIXEL, ORIGIN = (
    borders[k] for k in ('ROOT', 'BUILD', 'Region', 'load', 'touched_cells', 'in_hex', 'PIXEL', 'ORIGIN'))
ROUTING = ROOT / 'public/map/terrain-routing'
DIRECTIONS = ((0, 40), (40, -40), (40, 0), (40, 40))
BIT_COUNT = 55 * 47 * len(DIRECTIONS)
# BP{,Small}RailTrackSpline: ConnectorMinLength (cm), SplineConnector.MaxSlopeAngle (degrees).
WINDOW = 500 / 100
GRADE = tan(radians(10))


def slot(a, b):
    (x, y), (u, v) = sorted((a, b))
    if any(px % 40 or py % 40 or abs(px) > 1080 or abs(py) > 920 for px, py in (a, b)):
        return None
    delta = (u-x, v-y)
    if delta in DIRECTIONS:
        return ((x//40+27)*47+y//40+23)*4 + DIRECTIONS.index(delta)


def ground_filter(data):
    """Return an undirected ID-pair predicate to apply to *existing* terrain edges."""
    if data['schemaVersion'] != 1 or data['atlasBuild'] != BUILD:
        raise ValueError('incompatible rail ground data')
    masks = {r: b64decode(s, validate=True) for r, s in data['regions'].items()}
    if any(len(m) != ceil(BIT_COUNT/8) or m[-1] >> (BIT_COUNT % 8) for m in masks.values()):
        raise ValueError('invalid rail mask size or padding')
    extra = {tuple(sorted(pair)) for pair in data['extra']}

    def allowed(a, b):
        if tuple(sorted((a, b))) in extra:
            return True
        region = a.partition(':')[0]
        prefix = region + ':surface:'
        if region not in masks or not a.startswith(prefix) or not b.startswith(prefix):
            return False
        try:
            x, y = map(int, a[len(prefix):].split(','))
            u, v = map(int, b[len(prefix):].split(','))
        except ValueError:
            return False
        if a != f'{prefix}{x},{y}' or b != f'{prefix}{u},{v}':
            return False
        i = slot((x, y), (u, v))
        return i is not None and bool(masks[region][i//8] & (1 << (i % 8)))

    return allowed


def windows(length):
    # Slide the shortest native connector at <=1 m intervals, including both ends.
    # A shorter terminal spur is a partial traversal, not a separate piece of track.
    span = min(WINDOW, length)
    starts = np.linspace(0, length-span, ceil(length-span)+1)
    return np.stack((starts, starts+span)), span


def heights(region, points):
    x, y = np.moveaxis((points + ORIGIN)/PIXEL, -1, 0)
    # Sub-mm noise at rounded atlas seams; never extrapolate a missing profile.
    if y.min() < -1e-4 or y.max() > region.height.shape[0]-1+1e-4:
        raise ValueError('profile outside native raster')
    return map_coordinates(region.height, [np.clip(y, 0, region.height.shape[0]-1), x],
                           order=1, output=np.float64, cval=np.nan, prefilter=False)


def grade_ok(z, span):
    return np.all(np.abs(z[1]-z[0]) <= GRADE*span, axis=-1)


def grid_edges(region, edges):
    # Lattice translations are exact multiples of PIXEL. Compute the supercover
    # and the positions of all slope windows just once per direction.
    groups = defaultdict(list)
    points = dict(zip(region.ids, region.tree.data.astype(int).tolist()))
    for edge in edges:
        if edge['kind'] != 'terrain' or ':surface:' not in edge['from'] or ':surface:' not in edge['to']:
            continue
        a, b = sorted((points[edge['from']], points[edge['to']]))
        i = slot(a, b)
        if i is None or edge.get('via') or edge.get('borderCrossings'):
            raise ValueError(f'unexpected grid edge: {edge}')
        groups[DIRECTIONS[i % 4]].append((i, a))
    bits = np.zeros(BIT_COUNT, bool)
    total = dry = 0
    for delta, rows in groups.items():
        indices, points = map(np.array, zip(*rows))
        x, y = (points//PIXEL).T[:, :, None]
        dx, dy = np.array(list(touched_cells((0, 0), delta))).T
        ok = region.dry[y+dy, x+dx].all(axis=1)
        total += len(rows)
        dry += int(ok.sum())
        length = np.linalg.norm(delta)
        s, span = windows(length)
        samples = points[:, None, :] + (s[:, None, :, None]/length)*delta
        bits[indices] = ok & grade_ok(heights(region, samples), span)
    return b64encode(np.packbits(bits, bitorder='little')).decode(), (total, dry, int(bits.sum()))


def bake_region(args):
    region, geo, file = args
    shard = load(ROUTING / file)
    r = Region(region, geo, shard, ROOT/'tmp/terrain-routing/native', ROOT/'tmp/map-section/raw-tiles')
    encoded, counts = grid_edges(r, shard['edges'])
    # Pass only the rasters and endpoint positions needed by the supplemental paths.
    raster = SimpleNamespace(dry=r.dry, height=r.height)
    return region['id'], raster, dict(zip(r.ids, r.tree.data)), encoded, counts


def rail_candidates(edges):
    # The shared land approach asset also carries truck-only road joins. They
    # have no rail endpoint, even if the other end is on the dry grid.
    for edge in edges:
        kinds = {edge[key].split(':')[1] for key in ('from', 'to')}
        if kinds & {'road', 'road-storage'}:
            continue
        if not kinds <= {'surface', 'frontage'}:
            raise ValueError(f'unexpected supplemental endpoints: {edge}')
        yield edge


def extra_status(edge, frame, regions, nodes):
    """Follow the actual routed polyline, switching native rasters at the seam."""
    a, b = edge['from'], edge['to']
    ra, rb = (name.split(':')[0] for name in (a, b))
    if edge['kind'] != 'terrain' or (ra != rb) != bool(edge.get('borderCrossings')):
        raise ValueError(f'unexpected supplemental edge: {edge}')
    via = edge.get('via', [])
    if ra == rb:
        # Undo the same projection rounding as the source 2 m raster paths.
        local = np.array([frame.local(ra, p) for p in via])
        if np.any(np.abs(local-np.rint(local)) > .0001):
            raise ValueError('off-raster via')
        paths = [(ra, np.array([nodes[a], *np.rint(local), nodes[b]]))]
    else:
        near, seam, far = via
        paths = [(ra, np.array([nodes[a], frame.local(ra, near), frame.local(ra, seam)])),
                 (rb, np.array([frame.local(rb, seam), frame.local(rb, far), nodes[b]]))]
    sections = []
    start = 0.
    for name, line in paths:
        r = regions[name]
        for p, q in pairwise(line):
            for i, j in touched_cells(p, q):
                # As in map-terrain-borders, out-of-hex centres adjacent to a
                # seam are not evidence about the other independently dry half.
                if ra != rb and not in_hex(i*PIXEL-ORIGIN[0], j*PIXEL-ORIGIN[1]):
                    continue
                if not r.dry[j, i]:
                    return 'wet'
        lengths = np.linalg.norm(np.diff(line, axis=0), axis=1)
        if np.any(lengths <= 0):
            raise ValueError('zero length section')
        stations = start + np.r_[0, np.cumsum(lengths)]
        sections.append((r, line, stations))
        start = stations[-1]
    s, span = windows(start)
    z = np.full_like(s, np.nan)
    for r, line, stations in sections:
        pick = (s >= stations[0]) & (s <= stations[-1]+1e-8)
        samples = np.stack([np.interp(s[pick], stations, axis) for axis in line.T], axis=-1)
        z[pick] = heights(r, samples)
    return 'allowed' if grade_ok(z, span) else 'grade'


def compile_ground(atlas, manifest, frontages, jobs):
    if (atlas['source']['buildId'], manifest['atlasBuild'], manifest['schemaVersion']) != (BUILD, BUILD, 1):
        raise ValueError('expected pinned terrain and atlas builds')
    files = manifest['regions']
    if len(files) != 53 or set(files) != {r['id'] for r in atlas['regions']}:
        raise ValueError('expected all public regions')
    frame = borders['pilot']['Shard'](atlas, files, 'terrain')
    inputs = [(r, atlas['geometry'], files[r['id']]) for r in atlas['regions']]
    regions, masks, nodes = {}, {}, {}
    totals = np.zeros(3, dtype=int)
    with ProcessPoolExecutor(max_workers=jobs) as pool:
        for name, r, points, encoded, counts in pool.map(bake_region, inputs):
            regions[name], masks[name] = r, encoded
            nodes.update(points)
            totals += counts
            print(name, *counts, flush=True)
    stats = {'grid': dict(zip(('total', 'dry', 'allowed'), map(int, totals)))}
    extra = []
    sources = {key: ROUTING / f'{key}.json' for key in ('links', 'borders', 'approaches')}
    sources['rail-frontages'] = frontages
    for key, path in sources.items():
        source = load(path)
        if (source['schemaVersion'], source['atlasBuild']) != (1, BUILD):
            raise ValueError(f'{path}: wrong build')
        for node in source.get('nodes', []):
            name, kind, coords = node['id'].split(':')
            p = tuple(map(int, coords.split(',')))
            if kind != 'frontage' or tuple(round(v, 5) for v in frame.world(name, p)) != (node['x'], node['y']):
                raise ValueError(f'invalid frontage node: {node}')
            nodes[node['id']] = p
        counts = stats[key] = {'total': 0, 'dry': 0, 'allowed': 0}
        for edge in rail_candidates(source['edges']):
            counts['total'] += 1
            status = extra_status(edge, frame, regions, nodes)
            counts['dry'] += status != 'wet'
            if status == 'allowed':
                counts['allowed'] += 1
                extra.append([edge['from'], edge['to']])
    if len({tuple(sorted(pair)) for pair in extra}) != len(extra):
        raise ValueError('duplicate supplemental pair')
    return dict(schemaVersion=1, atlasBuild=BUILD, regions=masks, extra=extra, counts=stats)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--frontages', type=Path, default=ROUTING/'rail-frontages.json')
    parser.add_argument('--jobs', type=int, default=3)
    parser.add_argument('--output', type=Path, default=ROUTING/'rail-ground.json')
    args = parser.parse_args()
    result = compile_ground(load(ROUTING.parent/'atlas.json'), load(ROUTING/'manifest.json'), args.frontages, args.jobs)
    ground_filter(result)
    print(result['counts'])
    args.output.write_text(json.dumps(result, separators=(',', ':'))+'\n')


if __name__ == '__main__':
    main()
