#!/usr/bin/env python3
"""Recover short intra-hex connections between existing dry terrain components."""

import argparse
from base64 import b64decode
from collections import defaultdict, deque
from heapq import heappop, heappush
from itertools import pairwise
import json
from math import ceil, dist, sqrt
from pathlib import Path
from runpy import run_path

import numpy as np
from scipy.ndimage import label
from scipy.spatial import cKDTree

approaches = run_path(str(Path(__file__).with_name('map-terrain-approaches.py')))
ROOT, W, H, PIXEL, in_hex, terrain_nodes, touched_cells = (
    approaches[k] for k in ('ROOT', 'W', 'H', 'PIXEL', 'in_hex', 'terrain_nodes', 'touched_cells'))
DIMS = H//PIXEL+1, W//PIXEL+1
MAX_GAP = 120  # metres between existing endpoints
MAX_LENGTH = 180  # metres along a nearby route
MAX_CORRIDOR = 300  # transit edge limit in metres, including all bends
MAX_STRETCH = 2.5  # maximum route length relative to straight distance
CANDIDATES = 8  # nearest endpoint pairs to try for each pair of original graph components


class Components:
    def __init__(self, names):
        self.parent = {k: k for k in names}
        self.size = dict.fromkeys(self.parent, 1)

    def root(self, a):
        while self.parent[a] != a:
            self.parent[a] = a = self.parent[self.parent[a]]
        return a

    def join(self, a, b):
        a, b = self.root(a), self.root(b)
        if a == b:
            return False
        if self.size[a] < self.size[b]:
            a, b = b, a
        self.parent[b] = a
        self.size[a] += self.size[b]
        del self.size[b]
        return True


def decode(bits, shape=DIMS):
    n = shape[0]*shape[1]
    data = b64decode(bits, validate=True)
    if len(data) != ceil(n/8) or (n % 8 and data[-1] >> (n % 8)):
        raise ValueError('invalid terrain mask size or padding')
    return np.unpackbits(np.frombuffer(data, np.uint8), bitorder='little', count=n).reshape(shape).astype(bool)


def cell(point):
    return round((point[0]+W/2)/PIXEL), round((point[1]+H/2)/PIXEL)


def point(cell):
    x, y = cell
    return x*PIXEL-W/2, y*PIXEL-H/2


def is_dry(mask, a, b):
    rows, cols = mask.shape
    return in_hex(*a) and in_hex(*b) and all(0 <= x < cols and 0 <= y < rows and mask[y, x]
                                            for x, y in touched_cells(a, b))


def pixel_path(mask, start, end, limit):
    """Find a bounded 8-connected path, allowing no diagonals through wet corners."""
    def heuristic(x, y):
        dx, dy = abs(x-end[0]), abs(y-end[1])
        return PIXEL*(max(dx, dy) + (sqrt(2)-1)*min(dx, dy))

    rows, cols = mask.shape
    frontier = [(heuristic(*start), 0., start)]
    costs = {start: 0.}
    came_from = {}
    while frontier:
        estimate, cost, here = heappop(frontier)
        if estimate > limit+1e-8:
            break
        if cost != costs[here]:
            continue
        if here == end:
            trail = [here]
            while here != start:
                here = came_from[here]
                trail.append(here)
            return list(reversed(trail))
        x, y = here
        for dx, dy in ((1, 0), (0, 1), (-1, 0), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)):
            a, b = nxt = (x+dx, y+dy)
            if not (0 <= a < cols and 0 <= b < rows and mask[b, a]):
                continue
            if dx and dy and not (mask[y, a] and mask[b, x]):
                continue
            new_cost = cost + (PIXEL*sqrt(2) if dx and dy else PIXEL)
            bound = new_cost + heuristic(a, b)
            if bound <= limit+1e-8 and new_cost < costs.get(nxt, float('inf')):
                costs[nxt] = new_cost
                came_from[nxt] = here
                heappush(frontier, (bound, new_cost, nxt))
    return None


def dry_path(mask, a, b, limit):
    if is_dry(mask, a, b):
        return [a, b]
    start, end = cell(a), cell(b)
    # The snapped endpoints are nominally on pixel edges. Require both sides
    # to be safe, not merely whichever ON-edge sample the original grid chose.
    if not (is_dry(mask, a, point(start)) and is_dry(mask, point(end), b)):
        return None
    grid_path = pixel_path(mask, start, end, limit)
    if grid_path is None:
        return None
    trail = [a, *map(point, grid_path), b]
    # Remove raster staircase turns only when the exact replacement stays dry.
    out = [a]
    i = 0
    while i < len(trail)-1:
        j = next((j for j in range(len(trail)-1, i, -1) if is_dry(mask, trail[i], trail[j])), None)
        if j is None:
            return None
        out.append(trail[j])
        i = j
    return out


def local(region, geo, xy):
    return ((xy[0]-region['cx'])*W/geo['hexWidth'], (xy[1]-region['cy'])*H/geo['hexHeight'])


def projected(region, geo, xy):
    return (round(region['cx']+xy[0]*geo['hexWidth']/W, 8), round(region['cy']+xy[1]*geo['hexHeight']/H, 8))


def flood_path(mask, starts, targets):
    """Shortest cardinal-step witness from any start to any other component."""
    # Pad the raster with impassable cells so flat neighbours cannot wrap rows.
    cols = mask.shape[1]+2
    flat = np.pad(mask, 1).ravel()

    def index(p):
        return (p[1]+1)*cols+p[0]+1

    queue = deque(map(index, starts))
    previous = dict.fromkeys(queue)
    goals = set(map(index, targets))
    # A straight diagonal may take sqrt(2) times as many cardinal steps. Check
    # the actual serialized length separately, after removing staircase turns.
    for _ in range(ceil(MAX_CORRIDOR*sqrt(2)/PIXEL)+1):
        if not queue:
            break
        for _ in range(len(queue)):
            here = queue.popleft()
            if here in goals:
                trail = []
                while here is not None:
                    trail.append((here % cols-1, here // cols-1))
                    here = previous[here]
                return trail[::-1]
            for nxt in (here-1, here+1, here-cols, here+cols):
                if flat[nxt] and nxt not in previous:
                    previous[nxt] = here
                    queue.append(nxt)
    return None


def corridor(region, geo, dry, endpoint, nominal, starts, targets):
    cells = flood_path(dry, starts, targets)
    if not cells:
        return None
    a, b = starts[cells[0]], targets[cells[-1]]
    raw = [nominal[a], *map(point, cells), nominal[b]]
    atlas = [endpoint[a], *(projected(region, geo, p) for p in raw[1:-1]), endpoint[b]]
    actual = [local(region, geo, p) for p in atlas]

    def simplify(i, j):
        # Never cut a corner through a wet pixel, even after projection.
        if is_dry(dry, raw[i], raw[j]) and is_dry(dry, actual[i], actual[j]):
            return [j]
        if j == i+1:
            raise ValueError(f'{a} to {b}: dry flood path failed serialization')
        mid = (i+j)//2
        return simplify(i, mid) + simplify(mid, j)

    keep = [0, *simplify(0, len(raw)-1)]
    metres = sum(dist(actual[i], actual[j]) for i, j in pairwise(keep))
    if metres <= MAX_CORRIDOR:
        edge = {'from': a, 'to': b, 'metres': round(metres, 2), 'kind': 'terrain'}
        if len(keep) > 2:
            edge['via'] = [atlas[k] for k in keep[1:-1]]
        return edge
    return None


def residual_links(region, geo, dry, endpoint, nominal, anchors, cells, components):
    # Nearby pairs can miss a winding route, or a gap longer than the local
    # search radius. Only look within one 4-connected dry landmass at a time.
    masses = defaultdict(list)
    for name, landmass in zip(anchors, cells):
        masses[landmass].append(name)
    for names in masses.values():
        groups = defaultdict(dict)
        for name in names:
            groups[components.root(name)][cell(nominal[name])] = name
        while len(groups) > 1:
            small = min(groups, key=lambda g: len(groups[g]))
            starts = groups.pop(small)
            targets = {p: n for group in groups.values() for p, n in group.items()}
            edge = corridor(region, geo, dry, endpoint, nominal, starts, targets)
            if edge:
                other = components.root(edge['to'])
                components.join(edge['from'], edge['to'])
                starts.update(groups.pop(other))
                groups[components.root(edge['from'])] = starts
                yield edge


def region_links(region, geo, shard):
    nominal = terrain_nodes(shard, geo, region)
    names = sorted(nominal)
    components = Components(names)
    for e in shard['edges']:
        if e['kind'] == 'terrain' and e['from'] in nominal and e['to'] in nominal:
            components.join(e['from'], e['to'])
    before = len(components.size)
    if before < 2:
        return [], before, before
    dry = decode(shard['dryMask'])
    if shard.get('blockedMask'):
        dry &= ~decode(shard['blockedMask'])
    # A pixel cell outside the atlas hex cannot be used as an intermediate
    # waypoint, even in a malformed mask. The hex itself is convex.
    y, x = np.ogrid[-H/2:H/2+1:PIXEL, -W/2:W/2+1:PIXEL]
    dry &= in_hex(x, y)
    labels, _ = label(dry)
    endpoint = {n['id']: (n['x'], n['y']) for n in shard['nodes']}
    anchors, cells, roots, coords = [], [], [], []
    for name in names:
        p = nominal[name]
        loc = local(region, geo, endpoint[name])
        ix, iy = cell(p)
        if labels[iy, ix] and is_dry(dry, p, point((ix, iy))) and is_dry(dry, loc, point((ix, iy))):
            anchors.append(name)
            cells.append(labels[iy, ix])
            roots.append(components.root(name))
            coords.append(p)
    if len(anchors) < 2:
        return [], before, before
    candidates = defaultdict(list)
    for a, b in cKDTree(coords).query_pairs(MAX_GAP, output_type='ndarray'):
        if roots[a] != roots[b] and cells[a] == cells[b]:
            key = tuple(sorted((roots[a], roots[b])))
            candidates[key].append((dist(coords[a], coords[b]), a, b))
    routes = []
    for choices in candidates.values():
        best = None
        for direct, a, b in sorted(choices)[:CANDIDATES]:
            if best is not None and direct > best[0]+.001:
                break
            trail = dry_path(dry, coords[a], coords[b], min(MAX_LENGTH, direct*MAX_STRETCH))
            if not trail:
                continue
            frm, to = anchors[a], anchors[b]
            via = [projected(region, geo, p) for p in trail[1:-1]]
            actual = [local(region, geo, p) for p in (endpoint[frm], *via, endpoint[to])]
            metres = sum(dist(p, q) for p, q in pairwise(actual))
            if metres > min(MAX_LENGTH, direct*MAX_STRETCH) or not all(is_dry(dry, p, q) for p, q in pairwise(actual)):
                continue
            item = (metres, frm, to, via)
            if best is None or item < best:
                best = item
        if best is not None:
            routes.append(best)
    output = []
    for metres, frm, to, via in sorted(routes):
        if components.join(frm, to):
            edge = {'from': frm, 'to': to, 'metres': round(metres, 2), 'kind': 'terrain'}
            if via:
                edge['via'] = via
            output.append(edge)
    output.extend(residual_links(region, geo, dry, endpoint, nominal, anchors, cells, components))
    return output, before, len(components.size)


def load(path):
    return json.loads(path.read_text())


def build(atlas, routing):
    manifest = load(routing/'manifest.json')
    version, atlas_build = 1, atlas['source']['buildId']
    regions = {r['id']: r for r in atlas['regions']}
    if (manifest['schemaVersion'], manifest['atlasBuild']) != (version, atlas_build) or regions.keys() != manifest['regions'].keys():
        raise ValueError('terrain manifest does not match the atlas')
    stats = {}
    edges = []
    for name, file in sorted(manifest['regions'].items()):
        shard = load(routing/file)
        if (shard['schemaVersion'], shard['atlasBuild'], shard['region']) != (version, atlas_build, name):
            raise ValueError(f'{name}: mismatched terrain shard')
        added, before, after = region_links(regions[name], atlas['geometry'], shard)
        stats[name] = {'before': before, 'after': after, 'added': len(added)}
        edges.extend(added)
    return {'schemaVersion': version, 'atlasBuild': atlas_build, 'edges': edges}, stats


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--atlas', type=Path, default=ROOT/'public/map/atlas.json')
    parser.add_argument('--routing', type=Path, default=ROOT/'public/map/terrain-routing')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    payload, stats = build(load(args.atlas), args.routing)
    args.output.write_text(json.dumps(payload, separators=(',', ':'), allow_nan=False)+'\n')
    print(json.dumps(stats, separators=(',', ':')))


if __name__ == '__main__':
    main()
