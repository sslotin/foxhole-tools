#!/usr/bin/env python3
"""Measure local storage coverage against the native dry raster, ignoring ownership."""

import argparse
from collections import defaultdict
import json
from math import dist
from pathlib import Path
from runpy import run_path

import numpy as np
from scipy.ndimage import label

links = run_path(str(Path(__file__).with_name('map-terrain-links.py')))
ROOT, W, H, PIXEL, Components, cell, decode, load, local = (
    links[k] for k in ('ROOT', 'W', 'H', 'PIXEL', 'Components', 'cell', 'decode', 'load', 'local'))
MAP = ROOT/'public/map'
RADIUS = 40  # m; dry-ground picking target, not a connector


def coverage(labels, mass, points):
    """Count raster centres within 40 m of reachable vertices on the same patch."""
    near = np.zeros_like(labels, dtype=bool)
    y, x = np.ogrid[-H/2:H/2+1:PIXEL, -W/2:W/2+1:PIXEL]
    pad = RADIUS//PIXEL+1
    for px, py in points:
        i, j = cell((px, py))
        rows = slice(max(0, j-pad), j+pad+1)
        cols = slice(max(0, i-pad), i+pad+1)
        near[rows, cols] |= (x[:, cols]-px)**2 + (y[rows, :]-py)**2 <= RADIUS**2
    return int(np.count_nonzero(near & (labels == mass)))


def audit(snapshot, routing):
    atlas = load(MAP/'atlas.json')
    geo = atlas['geometry']
    manifest = load(routing/'manifest.json')
    excluded = {frozenset((e['from'], e['to'])) for e in manifest['roadExclusions']}
    stops, nodes, edges = defaultdict(list), defaultdict(dict), defaultdict(list)
    for path in (MAP/'road-world/graph.json', MAP/'bridges/manifest.json', routing/'links.json',
                 routing/'decks.json', routing/'approaches.json'):
        data = load(path)
        for n in data.get('nodes', []):
            nodes[n['id'].partition(':')[0]][n['id']] = (n['x'], n['y'])
        for e in data['edges']:
            a, b = e['from'], e['to']
            region = a.partition(':')[0]
            if b.startswith(region+':') and frozenset((a, b)) not in excluded:
                edges[region].append(e)
        for a in data.get('access', []):
            stops[a['region'], a['iconType'], a['x'], a['y']].append(a)
    for region in atlas['regions']:
        r = region['id']
        shard = load(routing/manifest['regions'][r])
        nodes[r].update((n['id'], (n['x'], n['y'])) for n in shard['nodes'])
        graph = Components(nodes[r])
        for e in edges[r]+shard['edges']:
            if e.get('oneWay'):
                raise ValueError('expected undirected land graph')
            graph.join(e['from'], e['to'])
        dry = decode(shard['dryMask'])
        if shard.get('blockedMask'):
            dry &= ~decode(shard['blockedMask'])
        labels, _ = label(dry)
        sizes = np.bincount(labels.ravel())
        surface, patches = {}, defaultdict(dict)
        for name in nodes[r]:
            if ':surface:' in name or ':frontage:' in name:
                p = tuple(map(int, name.split(':')[-1].split(',')))
                i, j = cell(p)
                patches[labels[j, i]][name] = p
                if ':surface:' in name:
                    surface[name] = p
        # Include actual dry road nodes and fine-path turns for the proximity
        # estimate. They do not determine the denominator or join components.
        points = defaultdict(list)
        for name, xy in nodes[r].items():
            if ':surface:' in name or ':frontage:' in name:
                continue
            p = local(region, geo, xy)
            i, j = cell(p)
            if 0 <= j < labels.shape[0] and 0 <= i < labels.shape[1] and labels[j, i]:
                points[graph.root(name), labels[j, i]].append(p)
        for e in edges[r]:
            if e['kind'] == 'terrain':
                for xy in e.get('via', []):
                    p = local(region, geo, xy)
                    i, j = cell(p)
                    if labels[j, i]:
                        points[graph.root(e['from']), labels[j, i]].append(p)
        seen = {}

        def report(mass, root):
            if (mass, root) not in seen:
                patch = patches[mass]
                reached = {n: q for n, q in patch.items() if graph.root(n) == root}
                vertices = [*reached.values(), *points[root, mass]]
                seen[mass, root] = dict(landmass=int(mass), grid=len(patch.keys() & surface.keys()),
                                        reachedGrid=len(reached.keys() & surface.keys()),
                                        dryPixels=int(sizes[mass]), nearPixels=coverage(labels, mass, vertices))
            return seen[mass, root]

        for marker in snapshot['regions'][r].get('mapItems', []):
            icon, x, y = marker['iconType'], marker['x'], marker['y']
            if icon not in links['approaches']['STORAGE_ICONS']:
                continue
            # Match storage waypoint selection: verified, then closest to the marker.
            xy = region['cx']+(x-.5)*geo['hexWidth'], region['cy']+(y-.5)*geo['hexHeight']
            access = stops[r, icon, x, y]
            name = min(access, key=lambda a: (bool(a.get('approach')), dist(xy, nodes[r][a['node']])))['node']
            p = local(region, geo, nodes[r][name])
            if ':surface:' in name or ':frontage:' in name:
                p = tuple(map(int, name.split(':')[-1].split(',')))
            i, j = cell(p)
            mass = labels[j, i]
            row = dict(region=r, site=marker.get('name'), icon=icon, start=name)
            if not mass:
                # Off-mask road stops have no defined dry component. Compare
                # against the closest grid independently of reachability; never
                # add this distance or jump to the route.
                q = min(surface.values(), key=lambda q: dist(p, q))
                i, j = cell(q)
                mass = labels[j, i]
                row['referenceGridMetres'] = round(dist(p, q), 2)
            root = graph.root(name)
            others = [report(other, root) for other in sorted(patches) if other and other != mass
                      and any(graph.root(n) == root for n in patches[other])]
            yield dict(row, **report(mass, root), otherLandmasses=others)


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('snapshot', type=Path)
    cli.add_argument('--routing', type=Path, default=MAP/'terrain-routing')
    args = cli.parse_args()
    print(json.dumps(list(audit(load(args.snapshot), args.routing)), indent=2))
