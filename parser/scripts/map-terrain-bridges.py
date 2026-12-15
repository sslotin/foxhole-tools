#!/usr/bin/env python3
"""Join surveyed intact bridge ramps to native dry terrain, without inventing road splines."""

import argparse
from collections import defaultdict
from itertools import combinations, pairwise
import json
import os
from math import dist
from pathlib import Path
from runpy import run_path
from tempfile import TemporaryDirectory

import numpy as np
from PIL import Image
from scipy.spatial import ConvexHull
from scipy.ndimage import binary_dilation, binary_erosion, distance_transform_edt, map_coordinates

bridge = run_path(str(Path(__file__).with_name('map-bridges.py')))
grid = run_path(str(Path(__file__).with_name('map-terrain-links.py')))
ROOT, load, W, H, PIXEL, is_dry = (grid[k] for k in ('ROOT', 'load', 'W', 'H', 'PIXEL', 'is_dry'))
MAP = ROOT/'public/map'
PENDING = {'no-published-roads', 'no-opposing-approaches', 'uncertain-or-unsupported-pair'}


def ground(native, texture, shard, actors):
    # The published dry raster has a generic 70 m exclusion around every bridge.
    # Re-run native classification without the selected point exclusions.
    # Rail and road compilers supply distinct sets.
    raw = load(native.with_suffix('.json'))
    for name, origin in actors.items():
        matches = [a for a in raw['obstacles'] if a['name'] == name]
        if len(matches) != 1 or not np.allclose(matches[0]['origin'], origin, atol=.01, rtol=0):
            raise ValueError(f'{native.name}: unverified obstacle {name}')
        raw['obstacles'].remove(matches[0])
    with TemporaryDirectory(dir=os.environ.get('TMPDIR', ROOT/'tmp')) as tmp:
        source = Path(tmp)/native.name
        source.with_suffix('.json').write_text(json.dumps(raw))
        source.with_suffix('.u16').symlink_to(native.with_suffix('.u16').resolve())
        surface = grid['approaches']['Surface'](source, texture)
    dry = surface.safe['terrain']
    with Image.open(texture) as im:
        alpha = np.asarray(im.convert('RGBA').getchannel('A').resize(dry.shape[::-1], Image.Resampling.NEAREST))
    ocean = [m['origin'][2]/100 for m in raw['waterMeshes'] if 'War/Content/Materials/Water2.0' in m['materials']]
    known = (alpha >= 240) & (surface.height > max(ocean, default=-np.inf)+.7)
    dry &= distance_transform_edt(known)*PIXEL >= 4
    if shard.get('blockedMask'):
        dry &= distance_transform_edt(~grid['decode'](shard['blockedMask']))*PIXEL >= 4
    return dry, surface.height


def landing(side, mask, heights):
    # The mesh often extends several metres UNDER a bank. Follow the centerline
    # to its intersection with the native heightfield, not the buried mesh tip.
    ramp = side[:min(270, len(side)//3)]
    x, y, z = ramp.T
    dz = map_coordinates(heights, [(y+H/2)/PIXEL, (x+W/2)/PIXEL], order=1, cval=np.nan)-z
    for i in np.argsort(abs(dz)):
        if abs(dz[i]) <= .4 and np.all(dz[:i+1] >= -.4) and is_dry(mask, side[0,:2], side[i,:2]):
            return int(i)
    return None


def approach(side, index, mask, anchors):
    tip, inward = side[0,:2], side[100,:2]-side[0,:2]
    choices = sorted((dist(tip, p), key) for key, p in anchors.items()
                     if dist(tip, p) <= 120 and (p-tip) @ inward < 0)
    for gap, key in choices[:12]:
        path = grid['dry_path'](mask, tip, anchors[key], min(145, gap*2.5))
        if path:
            return key, ([tip] if index else []) + path[1:-1]
    return None


def clear_deck(deck, source):
    # The ground raster may be blocked by cliffs BELOW the deck. Check convex
    # interiors at the modeled grade instead, throughout the 10 cm survey.
    samples = deck + [0, 0, .85]
    low, high = samples.min(axis=0), samples.max(axis=0)
    for placement in source['placements']:
        for hull in placement['hulls']:
            vertices = np.asarray(hull)/100
            if np.any(vertices.min(axis=0) > high) or np.any(vertices.max(axis=0) < low):
                continue
            eq = ConvexHull(vertices).equations
            if np.any(np.all(samples @ eq[:, :3].T + eq[:, 3] <= .05, axis=1)):
                return False
    return True


def spur(region, geo, mask, start, end, trail):
    via = [grid['projected'](region, geo, pt) for pt in trail]
    path = [grid['local'](region, geo, pt) for pt in ((start['x'], start['y']), *via, (end['x'], end['y']))]
    if not all(is_dry(mask, a, b) for a, b in pairwise(path)):
        return None
    metres = sum(dist(a, b) for a, b in pairwise(path))
    edge = {'from': start['id'], 'to': end['id'], 'kind': 'terrain', 'metres': round(metres, 2)}
    if via:
        edge['via'] = via
    return edge


def bank(side, dry, heights, anchors):
    # Search ON the surveyed deck. A buried tip need not be driveable if a
    # higher inboard station has a continuous, supported exit to the bank.
    ramp = side[:min(450, len(side)//3)]
    x, y, z = ramp.T
    dz = map_coordinates(heights, [(y+H/2)/PIXEL, (x+W/2)/PIXEL], order=1, cval=np.nan)-z
    tried = set()
    loose = None
    for i in np.argsort(abs(dz), kind='stable'):
        if not abs(dz[i]) <= 2.2:
            break
        p = ramp[i, :2]
        if not is_dry(dry, p, p) or grid['cell'](p) in tried:
            continue
        tried.add(grid['cell'](p))
        if loose is None:
            loose = int(i), dz[i], None
        direction = side[0,:2]-side[100,:2]
        choices = sorted((dist(p, q), k) for k, q in anchors.items()
                         if .1 < dist(p, q) <= 165 and (q-p) @ direction > 0)
        for gap, key in choices[:12]:
            path = grid['dry_path'](dry, p, anchors[key], min(210, gap*2.5))
            if path:
                return int(i), dz[i], (key, path[1:-1])
        if len(tried) >= 3:
            break
    return loose


def road_tips(name, source, region, geo):
    published = MAP/'roads'/f'{name}.json'
    if not published.exists():
        return {}
    nodes = {n['id']: n for n in load(published)['nodes']}
    stubs = defaultdict(list)
    for r in load(source/f'{name}.json')['roads']:
        for k, samples in ((r['from'], r['points']), (r['to'], r['points'][::-1])):
            if k in nodes:
                stubs[k].append(np.asarray(samples)/100)
    ends = {}
    for k, paths in stubs.items():
        if len(paths) != 1:
            continue
        p = paths[0][0]
        node = nodes[k]
        if dist(grid['local'](region, geo, (node['x'], node['y'])), p[:2]) > .02:
            raise ValueError(f'{name}: stale road {k}')
        ends[f'{name}:road:{k}'] = paths[0], dict(id=f'{name}:road:{k}', x=node['x'], y=node['y'])
    return ends


def on_deck(side, stubs, clear, obstacles):
    # A native road can end inside the deck even when no dry terrain
    # exists underneath. Use only a single aligned terminal in the lane.
    candidates = []
    axis = side[100,:2]-side[0,:2]
    axis /= np.linalg.norm(axis)
    for key, (path, _) in stubs.items():
        p = path[0]
        delta = p[:2]-side[0,:2]
        u = delta @ axis
        if not -20 <= u < min(45, len(side)/30) or abs(delta @ (axis[::-1]*[1,-1])) > 1:
            continue
        tail = bridge['road_tip'](path*100)
        if tail is None:
            continue
        aim = p[:2]-tail[:2]/100
        if aim @ axis < .94*np.linalg.norm(aim):
            continue
        if u < -.5:
            # Stone-box abutments sometimes carry the aligned road up to
            # the deck. Require a sequence on the same axis and level,
            # not a nearby platform or a bare gap to the nearest road.
            boxes = [np.array(a['origin'])/100-side[0] for a in obstacles if a['kind'] == 'BridgeStoneBox_C']
            supports = sorted(-d[:2] @ axis for d in boxes if u < d[:2] @ axis < 0
                              and abs(d[:2] @ (axis[::-1]*[1,-1])) <= .5 and -3 <= d[2] <= -2.5)
            if (len(supports) >= 2 and max(np.diff([0, *supports, -u])) <= 8
                    and abs(p[2]-side[0,2]) <= .5):
                candidates.append((0, 0, (key, [])))
            continue
        # Put the terrain-cost transfer one metre further into the deck,
        # avoiding coincident graph nodes and preserving the surveyed axis.
        i = max(0, int(round(10*u)))+10
        dz = p[2]-side[i-10,2]
        if abs(dz) <= 2.6 and is_dry(clear, p[:2], side[i,:2]):
            candidates.append((i, dz, (key, [])))
    if len(candidates) == 1:
        return candidates[0]


def landing_masks(dry, obstacles, clear, spans):
    # The original pass only waived the circle of the deck under survey.
    # Reconstruct that evidence first, retaining its conservative path choices.
    generic = np.ones_like(dry)
    y, x = np.ogrid[-H/2:H/2+1:PIXEL, -W/2:W/2+1:PIXEL]
    for ob in obstacles:
        if ob['name'] in spans or 'Seaport' in ob['kind']:
            continue
        ox, oy = np.array(ob['origin'][:2])/100
        radius = 70 if 'bridge' in ob['kind'].lower() else 20
        col, row = grid['cell']((ox, oy))
        extent = radius//PIXEL+1
        i, j = slice(max(0, row-extent), max(0, row+extent+1)), slice(max(0, col-extent), max(0, col+extent+1))
        generic[i,j] &= (x[:,j]-ox)**2 + (y[i,:]-oy)**2 >= radius**2
    # Every immediate neighbor of a 4 m buffered cell also passed all native
    # evidence tests. Retain the full mountain setback even on the last pixel.
    square = np.ones((3, 3))
    legacy = dry & binary_erosion(generic, square, border_value=1)
    fringe = binary_dilation(dry, square) & grid['in_hex'](x, y) & binary_erosion(clear, square, border_value=1)
    return legacy, fringe


def overlap(side, others):
    # Two opposed concrete ramps can overlap above a pier. Find the seam of
    # equal modeled elevation on both meshes, retaining a 1 m transfer.
    for key, core in others.items():
        for j, other in enumerate((core, core[::-1])):
            if dist(side[0,:2], other[0,:2]) > 12:
                continue
            gap = int(round(10*dist(side[0,:2], other[0,:2])))
            if gap < 20 or dist(side[gap,:2], other[0,:2]) > .1:
                continue
            mid = gap//2
            if np.max(abs(side[mid-5:mid+6,2]-other[mid-5:mid+6,2][::-1])) <= .15:
                return mid+5, (key, j)


def stage(region, geo, p, outward, mask, used):
    # A small isolated bank may contain no grid vertex at all. Give it a
    # selectable, routed landing, never a jump to a different component.
    for length in (30, 20, 10, 6):
        for angle in (0, 30, -30, 60, -60):
            c, s = np.cos(np.radians(angle)), np.sin(np.radians(angle))
            delta = np.array([[c,-s],[s,c]]) @ outward
            cell = grid['cell'](p + length*delta/np.linalg.norm(delta))
            q = grid['point'](cell)
            key = f"{region['id']}:frontage:{int(q[0])},{int(q[1])}"
            if key not in used and is_dry(mask, p, q):
                x, y = grid['projected'](region, geo, q)
                return dict(id=key, x=x, y=y)


def region_decks(job):
    args, region, geo, spans = job
    name = region['id']
    shard = load(MAP/'terrain-routing'/f'{name}.json')
    verified = grid['terrain_nodes'](shard, geo, region)
    targets = {n['id']: n for n in shard['nodes'] if n['id'] in verified}
    frontage = load(MAP/'terrain-routing/approaches.json').get('nodes', [])
    targets.update((n['id'], n) for n in frontage if n['id'].startswith(name+':frontage:'))
    anchors = {k: grid['local'](region, geo, (n['x'], n['y'])) for k, n in targets.items()}
    obstacles = load(args.native/f'{name}.json')['obstacles']
    # Only replace point-radius proxies: other bridge structures and deeply
    # submerged underwater rock origins. Never waive the actual water, terrain
    # grade, visible art or mountain tests on a bank.
    others = {a['name']: a['origin'] for a in obstacles if 'bridge' in a['kind'].lower()
              or (a['kind'].startswith('BPUnderwaterRockShorline') and a['origin'][2] <= -800)}
    dry, height = ground(args.native/name, args.textures/f'{name}.png', shard,
                         {**others, **{k: v[0] for k, v in spans.items()}})
    original = grid['decode'](shard['dryMask'])
    clear = ~grid['decode'](shard['blockedMask']) if shard.get('blockedMask') else np.ones_like(dry)
    legacy, fringe = landing_masks(dry, obstacles, clear, spans)
    y, x = np.ogrid[-H/2:H/2+1:PIXEL, -W/2:W/2+1:PIXEL]
    nodes, edges, loose, overlaps = [], [], [], {}
    mountains = stubs = None

    def at_grade(points):
        nonlocal mountains
        if mountains is None:
            mountains = load(args.mountains/f'{name}.json')
            if mountains['region'].casefold() != name.casefold() or mountains['omitted']:
                raise ValueError(f'{name}: incomplete mountain source')
        return clear_deck(points, mountains)

    for actor, (origin, core) in spans.items():
        ox, oy = np.array(origin[:2])/100
        mask = legacy & (original | ((x-ox)**2+(y-oy)**2 <= 74**2))
        sides = (core, core[::-1])
        ends, accesses = [], []
        for j, side in enumerate(sides):
            i = landing(side, mask, height)
            access = approach(side, i, mask, anchors) if i is not None else None
            dz, proof, banked = 0, mask, False
            joint = overlap(side, {k:v[1] for k,v in spans.items() if k != actor})
            if joint:
                i, partner = joint
                overlaps[actor,j] = partner
                access = None
            elif not access:
                if stubs is None:
                    stubs = road_tips(name, args.roads, region, geo)
                candidate = on_deck(side, stubs, clear, obstacles)
                if candidate:
                    i, dz, access = candidate
                    proof = clear
                    key = access[0]
                    targets[key] = stubs[key][1]
                    if not i:
                        # Elevated stone-box apron: sample at its own grade,
                        # never use ground below an elevated approach.
                        apron = np.linspace(stubs[key][0][0], side[0], 205)
                        if not at_grade(apron):
                            raise ValueError(f'{name}: blocked abutment {actor}')
                        proof = np.ones_like(clear)
                else:
                    for proof in (dry, fringe):
                        candidate = bank(side, proof, height, anchors)
                        if candidate and candidate[2]:
                            break
                    i, dz, access = candidate or (0, 0, None)
                    banked = candidate is not None
            xy = grid['projected'](region, geo, side[i,:2])
            node = dict(id=f'{name}:deck:{actor}:{j}', x=xy[0], y=xy[1])
            ends.append((i, dz, node))
            if access:
                key, trail = access
                edge = spur(region, geo, proof, node, targets[key], trail)
                if not edge:
                    raise ValueError(f'{name}: projection error {actor}')
                accesses.append(edge)
            elif banked:
                loose.append((actor, node, side[i,:2], side[0,:2]-side[100,:2]))
        (start, a, first), (stop, b, last) = ends
        deck = core[start:len(core)-stop].copy()
        for part, dz in ((deck, a), (deck[::-1], b)):
            size = min(len(deck)//2, 181)
            if dz:
                # Spread the blend over available grade headroom rather than
                # steepening the already steepest section of a ramp.
                step = np.diff(part[:size], axis=0)
                room = bridge['GRADE']*np.linalg.norm(step[:,:2], axis=1) + np.sign(dz)*step[:,2]
                part[:size,2] += dz*(1-np.r_[0, np.cumsum(room)]/room.sum())
        delta = np.diff(deck, axis=0)
        if np.any(abs(delta[:,2]) > bridge['GRADE']*np.linalg.norm(delta[:,:2], axis=1)+1e-8):
            raise ValueError(f'{name}: excessive grade {actor}')
        if not is_dry(clear, deck[0,:2], deck[-1,:2]):
            if not at_grade(deck):
                raise ValueError(f'{name}: mountain collision {actor}')
        nodes.extend((first, last))
        edges.extend(accesses)
        edges.append({'from': first['id'], 'to': last['id'], 'kind': 'road', 'bridge': True,
                      'metres': round(np.linalg.norm(delta, axis=1).sum(), 2)})
    by_id = {n['id']: n for n in nodes}
    for key, partner in overlaps.items():
        if overlaps.get(partner) != key:
            raise ValueError(f'{name}: ambiguous overlapping decks')
        if key < partner:
            ends = [by_id[f'{name}:deck:{k}:{j}'] for k, j in (key,partner)]
            edge = spur(region, geo, clear, *ends, [])
            if not edge or not .8 <= edge['metres'] <= 1.2:
                raise ValueError(f'{name}: unsupported overlapping decks')
            edges.append(edge)
    # A small middle island can have native dry paths but no 40 m grid node.
    linked = set()
    for (a, start, p, _), (b, end, q, _) in combinations(loose, 2):
        if a == b or dist(p, q) > 160:
            continue
        path = grid['dry_path'](fringe, p, q, min(210, dist(p, q)*2.5))
        if path:
            link = spur(region, geo, fringe, start, end, path[1:-1])
            if link:
                edges.append(link)
                linked.update((start['id'],end['id']))
    for _, node, p, direction in loose:
        if node['id'] in linked:
            continue
        stop = stage(region, geo, p, direction, fringe, targets)
        if stop:
            edge = spur(region, geo, fringe, node, stop, [])
            if edge:
                edges.append(edge)
                targets[stop['id']] = stop
                nodes.append(stop)
    return nodes, edges


def surveys(directory, audit):
    meshes, profiles, regions = load(directory/'meshes.json'), {}, defaultdict(dict)
    for row in audit['actors']:
        if row['status'] not in PENDING:
            continue
        region, name = row['region'], row['actor']
        actor, = [a for a in load(directory/f'{region}.json') if a['name'] == name]
        parts, kind = actor['parts'], actor['kind']
        names = [p['mesh'].rsplit('/', 1)[-1].split('.')[0] for p in parts]
        if names != bridge['INTACT_DECKS'].get(kind) or row['class'] != kind:
            raise ValueError(f'{region}: unsupported actor {name}')
        swap = 'Drawbridge' in kind
        key = json.dumps(parts), swap
        if key not in profiles:
            profiles[key] = bridge['deck_profile'](parts, meshes, swap)
        x, z = profiles[key]
        matrix = bridge['matrix'](actor['transform'])
        if swap:
            matrix = matrix[:, [1, 0, 2]]
        origin = actor['transform']['t']
        core = (np.column_stack([x, np.zeros_like(x), z]) @ matrix.T + origin)/100
        if abs(np.linalg.norm(np.diff(core, axis=0), axis=1).sum()-row['deckMetres']) > .01:
            raise ValueError(f'{region}: stale deck survey {name}')
        regions[region][name] = origin, core
    return regions


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ('bridges', 'native', 'textures', 'mountains', 'roads'):
        parser.add_argument(key, type=Path)
    parser.add_argument('--supports', type=Path, help='supplementary modular placement survey')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    atlas, audit = load(MAP/'atlas.json'), load(MAP/'bridges/audit.json')
    if atlas['source']['buildId'] != audit['atlasBuild'] or audit['steamBuild'] != bridge['BUILD']:
        raise ValueError('incompatible bridge audit')
    spans = surveys(args.bridges, audit)
    jobs = [(args, r, atlas['geometry'], spans[r['id']]) for r in atlas['regions'] if r['id'] in spans]
    data = dict(schemaVersion=1, atlasBuild=audit['atlasBuild'], nodes=[], edges=[])
    for nodes, edges in map(region_decks, jobs):
        data['nodes'].extend(nodes)
        data['edges'].extend(edges)
    if args.supports:
        run_path(str(Path(__file__).with_name('map-terrain-supports.py')))['survey'](args, atlas, spans, data)
    args.output.write_text(json.dumps(data, separators=(',', ':'), allow_nan=False)+'\n')


if __name__ == '__main__':
    main()
