#!/usr/bin/env python3
"""Join closed native rail spans and socket-matched ramps to assumed dry track."""

import argparse
from collections import Counter
from itertools import combinations, pairwise
import json
from math import ceil, dist
from pathlib import Path
from runpy import run_path
from types import SimpleNamespace

import numpy as np

terrain = run_path(str(Path(__file__).with_name('map-terrain-bridges.py')))
rail = run_path(str(Path(__file__).with_name('map-rail-ground.py')))
bridge, grid, load, MAP = (terrain[k] for k in ('bridge', 'grid', 'load', 'MAP'))
ROUTING = MAP/'terrain-routing'
SPAN = 'BPNoVisRailTrackSpline_C'
RAMP = 'BPPreplacedRailTrackSplineBiarc_C'
BASE = ['SK_TrainBridgeLifting']*2 + ['TrainBridgeEnd']*2
INTACT = {'BPTrainBridgeA_C': BASE, 'BPTrainBridgeC_C': BASE + ['TrainBridgeSection']*2}


def rail_heads(actor, meshes):
    """Measure the ends of the paired rail heads, not the pillars or bed."""
    parts = actor['parts']
    names = [p['mesh'].rsplit('/', 1)[-1].split('.')[0] for p in parts]
    if names != INTACT.get(actor['kind']):
        raise ValueError(f'not an intact rail deck: {actor["name"]}')
    triangles = bridge['deck_triangles'](parts, meshes, True)
    x = np.arange(-4600, 4601, 5)
    z = bridge['ray_samples'](triangles, x, (-110, 110))
    hit = ((z > 80) & (z < 81)).all(axis=0)
    # The moving halves each have a small joint in both rail heads. The native
    # NoVis spline, not interpolation over a mesh hole, establishes continuity.
    if hit.sum() < 1000 or hit.sum() < .98*(np.ptp(x[hit])/5+1):
        raise ValueError('incomplete rail-head survey')
    return np.array([[0, x[hit].min(), z[:, hit].mean()], [0, x[hit].max(), z[:, hit].mean()]])


def world(transform, points):
    return (np.asarray(points) @ bridge['matrix'](transform).T + transform['t']) / 100


def sockets(spline):
    return world(spline['transform'], [spline['back']['t'], spline['front']['t']])


def match_span(tips, spans):
    matches = []
    for span in spans:
        for oriented in (span, span[::-1]):
            delta = tips - oriented
            if np.all(np.linalg.norm(delta[:, :2], axis=1) <= .15) and np.all((delta[:, 2] > .4) & (delta[:, 2] < .5)):
                matches.append(oriented)
    if len(matches) == 1:
        return matches[0]


def ramps_from(side, ramps):
    """Follow only unique socket-to-socket continuations, never proximity to land."""
    tip, other = side
    direction = (tip-other)[:2]
    path, length = [tip], 0.
    remaining = list(ramps)
    while True:
        candidates = [(j, s[1-i]) for j, s in enumerate(remaining) for i, p in enumerate(s)
                      if dist(path[-1], p) <= .04]
        if len(candidates) != 1:
            return
        (j, landing), = candidates
        remaining.pop(j)
        outward = (landing-path[-1])[:2]
        gap = np.linalg.norm(outward)
        length += dist(path[-1], landing)
        if not 5 <= gap <= 90 or length > 150 or any(dist(landing, p) <= .04 for p in path):
            return
        if len(path) == 1 and direction @ outward < .8*np.linalg.norm(direction)*gap:
            return
        path.append(landing)
        yield landing


def road_boxes(actors, meshes):
    """Buffer the whole intact neighboring road mesh, not a 70 m origin disk."""
    for actor in actors:
        parts = actor['parts']
        names = [p['mesh'].rsplit('/', 1)[-1].split('.')[0] for p in parts]
        if names != bridge['INTACT_DECKS'].get(actor['kind']):
            continue
        vertices = np.vstack([world(part['transform'], meshes[part['mesh']]['vertices']) for part in parts])
        transform = actor['transform']
        points = world(transform, vertices*100)[:, :2]
        axis = bridge['matrix'](transform)[:2, 0]
        axis /= np.linalg.norm(axis)
        basis = np.array([axis, [-axis[1], axis[0]]])
        coords = points @ basis.T
        yield actor, basis, coords.min(axis=0)-4, coords.max(axis=0)+4


def ground(args, name, shard, actors, boxes):
    origins = {a['name']: a['transform']['t'] for a in actors}
    obstacles = {a['name']: a for a in load(args.native/f'{name}.json')['obstacles']}
    # Only surveyed intact actors get a measured exclusion. All other obstacles,
    # including platform bridges and ruins, keep the full native terrain veto.
    for actor, *_ in boxes:
        key = actor['name']
        if obstacles[key]['kind'] != actor['kind']:
            raise ValueError(f'{name}: incompatible bridge obstacle {key}')
        origins[key] = actor['transform']['t']
    dry, height = terrain['ground'](args.native/name, args.textures/f'{name}.png', shard, origins)
    y, x = np.ogrid[-grid['H']/2:grid['H']/2+1:grid['PIXEL'], -grid['W']/2:grid['W']/2+1:grid['PIXEL']]
    for _, basis, low, high in boxes:
        blocked = np.ones_like(dry)
        for (u, v), a, b in zip(basis, low, high):
            coord = x*u+y*v
            blocked &= (a <= coord) & (coord <= b)
        dry &= ~blocked
    # Each railway may restore its own exclusion only, never another railway's.
    disks = {}
    for actor in actors:
        ox, oy, _ = np.array(origins[actor['name']])/100
        disks[actor['name']] = (x-ox)**2+(y-oy)**2 <= 74**2
    count = np.sum(list(disks.values()), axis=0)
    return dry, height, count, disks


def clear_chord(clear, mountains, a, b):
    # The 2D ground mask also contains rocks BELOW authored elevated track.
    if grid['is_dry'](clear, a[:2], b[:2]):
        return True
    if not all(grid['in_hex'](*p[:2]) for p in (a, b)):
        return False
    samples = np.linspace(a, b, ceil(10*dist(a, b))+1)
    return terrain['clear_deck'](samples, mountains())


def edge(a, b, length, **fields):
    return dict({'from': a, 'to': b, 'kind': 'rail', 'vehicles': ['big-train-forward'],
                 'metres': round(length, 2)}, **fields)


def checked_path(region, geo, surface, start, end):
    # Re-check all cells after atlas rounding. Grade windows run across turns,
    # not just between successive points or between the ends of the spur.
    gap = dist(start, end)
    if not .1 < gap <= 120:
        return None
    limit = min(145, gap*2.5)
    path = grid['dry_path'](surface.dry, start, end, limit)
    if not path:
        return None
    via = [grid['projected'](region, geo, p) for p in path[:-1]]
    line = np.array([*(grid['local'](region, geo, p) for p in via), end])
    if not all(grid['is_dry'](surface.dry, p, q) for p, q in pairwise(line)):
        return None
    stations = np.r_[0, np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))]
    if stations[-1] > limit + .001:
        return None
    windows, span = rail['windows'](stations[-1])
    samples = np.stack([np.interp(windows, stations, axis) for axis in line.T], axis=-1)
    if rail['grade_ok'](rail['heights'](surface, samples), span):
        return via, stations[-1]


def grounded(surface, landing):
    start = landing[:2]
    return (grid['is_dry'](surface.dry, start, start) and
            abs(rail['heights'](surface, start[None])[0]-landing[2]) <= .4)


def approach(region, geo, surface, anchors, node, tip, landing, length=0., via=()):
    start = landing[:2]
    if not grounded(surface, landing):
        return None
    candidates = sorted((dist(start, p), key) for key, p in anchors.items()
                        if .1 < dist(start, p) <= 120 and (p-start) @ (start-tip[:2]) > 0)
    for _, key in candidates[:12]:
        route = checked_path(region, geo, surface, start, anchors[key])
        if route:
            trail, gap = route
            return edge(node, key, length+dist(tip, landing)+gap, via=[*via, *trail])


def island(region, geo, surface, left, right):
    # Two opposing ramps can land on the same small island with no 40 m grid
    # vertex. Only the gap between the actual sockets is assumed track.
    a, tip, p = left
    b, other, q = right
    if not (grounded(surface, p) and grounded(surface, q)):
        return None
    if (p-tip)[:2] @ (q-p)[:2] <= 0 or (q-other)[:2] @ (p-q)[:2] <= 0:
        return None
    end = grid['projected'](region, geo, q[:2])
    route = checked_path(region, geo, surface, p[:2], grid['local'](region, geo, end))
    if route:
        trail, gap = route
        return edge(a, b, dist(tip, p)+gap+dist(other, q), via=[*trail, end])


def compile_region(job):
    args, region, geo, actors, profiles, boxes = job
    name = region['id']
    shard = load(ROUTING/f'{name}.json')
    if (shard['region'], shard['atlasBuild'], shard['schemaVersion']) != (name, rail['BUILD'], 1):
        raise ValueError(f'{name}: stale shard')
    splines = load(args.bridges/f'{name}.sockets.json')
    spans = [sockets(s) for s in splines if s['kind'] == SPAN]
    ramps = [sockets(s) for s in splines if s['kind'] == RAMP]
    allowed = rail['ground_filter'](load(ROUTING/'rail-ground.json'))
    verified = grid['terrain_nodes'](shard, geo, region)
    connected = {e[k] for e in shard['edges'] if allowed(e['from'], e['to']) for k in ('from', 'to')}
    anchors = {n['id']: grid['local'](region, geo, (n['x'], n['y'])) for n in shard['nodes']
               if n['id'] in verified and n['id'] in connected}
    dry, height, count, disks = ground(args, name, shard, actors, boxes)
    clear = ~grid['decode'](shard['blockedMask']) if shard.get('blockedMask') else np.ones_like(dry)
    source = None

    def mountains():
        nonlocal source
        if source is None:
            source = load(args.mountains/f'{name}.json')
            if source['region'].casefold() != name.casefold() or source['omitted']:
                raise ValueError(f'{name}: incomplete mountain source')
        return source

    nodes, edges, partial = [], [], {}
    for actor in actors:
        key = actor['name']
        deck = match_span(world(actor['transform'], profiles[actor['kind']]), spans)
        if deck is None or not clear_chord(clear, mountains, *deck):
            continue
        surface = SimpleNamespace(height=height, dry=dry & (count == disks[key]))
        ends, accesses, loose = [], [], []
        for i, side in enumerate((deck, deck[::-1])):
            node = f'{name}:rail-deck:{key}:{i}'
            px, py = grid['projected'](region, geo, side[0, :2])
            ends.append(dict(id=node, x=px, y=py))
            tip, length, via = side[0], 0., []
            for landing in ramps_from(side, ramps):
                if not clear_chord(clear, mountains, tip, landing):
                    break
                access = approach(region, geo, surface, anchors, node, tip, landing, length, via)
                if access:
                    accesses.append(access)
                    break
                if not via:
                    loose.append((node, tip, landing))
                length += dist(tip, landing)
                via.append(grid['projected'](region, geo, landing[:2]))
                tip = landing
        span = edge(ends[0]['id'], ends[1]['id'], dist(*deck), bridge=True)
        # An intact deck does not require either bank to be connected. Keep
        # surveyed ends selectable even where dry through access is unknown.
        nodes.extend(ends)
        if len(accesses) == 2 and accesses[0]['to'] == accesses[1]['to']:
            accesses = []
        edges.extend([*accesses, span])
        if len(accesses) == 1:
            for ramp in loose:
                if ramp[0] != accesses[0]['from']:
                    partial[key] = (ramp, accesses[0]['to'])

    # Keep only unambiguous through connections with independent outer access.
    links = {}
    for a, b in combinations(partial, 2):
        if partial[a][1] == partial[b][1]:
            continue
        mask = dry & (count == disks[a].astype(int)+disks[b])
        link = island(region, geo, SimpleNamespace(height=height, dry=mask), partial[a][0], partial[b][0])
        if link:
            links[a, b] = link
    degree = Counter(k for pair in links for k in pair)
    for pair, link in links.items():
        if all(degree[k] == 1 for k in pair):
            edges.append(link)
    return nodes, edges


def jobs(args, atlas, audit):
    if (atlas['source']['buildId'], audit['atlasBuild'], audit['steamBuild']) != (rail['BUILD'], rail['BUILD'], bridge['BUILD']):
        raise ValueError('incompatible atlas or bridge audit')
    meshes = load(args.bridges/'meshes.json')
    roads = load(args.roads/'meshes.json')
    for mesh in roads.values():
        if mesh:
            mesh['vertices'] = np.asarray(mesh['vertices'])
    profiles, parts, counts, work = {}, {}, Counter(), []
    for region in atlas['regions']:
        actors = load(args.bridges/f'{region["id"]}.json')
        if not actors:
            continue
        for actor in actors:
            kind = actor['kind']
            if kind not in profiles:
                profiles[kind] = rail_heads(actor, meshes)
                parts[kind] = actor['parts']
            if parts[kind] != actor['parts'] or actor['transform']['s'] != [1, 1, 1]:
                raise ValueError('unexpected railway deck variant')
            counts[kind] += 1
        boxes = list(road_boxes(load(args.roads/f'{region["id"]}.json'), roads))
        work.append((args, region, atlas['geometry'], actors, profiles, boxes))
    if counts != {k: audit['inventory'][k] for k in INTACT} or counts != load(args.bridges/'inventory.json'):
        raise ValueError('railway survey does not match master-map inventory')
    return work


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ('bridges', 'native', 'textures', 'roads', 'mountains'):
        parser.add_argument(key, type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    work = jobs(args, load(MAP/'atlas.json'), load(MAP/'bridges/audit.json'))
    data = dict(schemaVersion=1, atlasBuild=rail['BUILD'], nodes=[], edges=[])
    for nodes, edges in map(compile_region, work):
        data['nodes'].extend(nodes)
        data['edges'].extend(edges)
    args.output.write_text(json.dumps(data, separators=(',', ':'), allow_nan=False)+'\n')


if __name__ == '__main__':
    main()
