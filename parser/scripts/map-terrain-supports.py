"""Survey modular road surfaces. Called by map-terrain-bridges, never by rail."""
from heapq import heappop, heappush
from itertools import combinations, pairwise, product
from math import ceil, dist
from pathlib import Path
from runpy import run_path

import numpy as np

bank = run_path(str(Path(__file__).with_name('map-terrain-bridges.py')))
bridge, grid, load = (bank[k] for k in ('bridge', 'grid', 'load'))
matrix = bridge['matrix']
# Intact deck modules only. DamWallBroken and the destroyed bridge models have
# no bearing on the intact route; wall caps themselves must pass the lane test.
DAM = bridge['DAM_MODULES'] | {'DamWall01', 'DamWall01a', 'DamWall02', 'DamWall03', 'DamWall04'}
BOX = np.array(list(product((-1, 1), repeat=3)))
# Both faces of each box; placed platform end caps are rolled around local X.
FACES = np.array([[a, a ^ b, a ^ u ^ v] for u,v in combinations((1,2,4),2)
                  for a in (0, 7 ^ u ^ v) for b in (u,v)])


def surfaces(actor, meshes):
    for p in actor['parts']:
        if 'box' in p:
            vertices, faces = BOX * p['box'], FACES
        else:
            mesh = meshes[p['mesh']]
            vertices, faces = np.array(mesh['vertices']), np.array(mesh['indices']).reshape(-1, 3)
        for transform in (p['transform'], actor['transform']):
            vertices = vertices @ matrix(transform).T + transform['t']
        yield vertices[faces] / 100


def heights(triangles, a, b, lanes):
    # Rotate into the proposed lane. Keep *all* nonvertical faces, including
    # steep curbs / parapets, so we cannot silently drive under a barrier.
    delta = b[:2] - a[:2]
    length = np.linalg.norm(delta)
    x, y = delta / length
    t = triangles
    for d in (0, 1):
        t = t[(t[:,:,d].min(axis=1) <= max(a[d],b[d])+1) & (t[:,:,d].max(axis=1) >= min(a[d],b[d])-1)]
    t = (t-a) @ np.array([[x,-y,0], [y,x,0], [0,0,1]])
    t = t[(t[:,:,0].min(axis=1) <= length) & (t[:,:,0].max(axis=1) >= 0) &
          (t[:,:,1].min(axis=1) <= max(lanes)) & (t[:,:,1].max(axis=1) >= min(lanes))]
    u, v = t[:,1]-t[:,0], t[:,2]-t[:,0]
    cross = np.cross(u,v)
    keep = abs(cross[:,2]) > 1e-7
    samples = np.linspace(0, length, ceil(length*10)+1)
    return bridge['ray_samples'](tuple(p[keep] for p in (t,u,v,cross)), samples, lanes) + a[2]


def supported(triangles, a, b):
    # A 3D grade-limited chord must track the actual top throughout the lane.
    # Allow local relief (stone joints, platform end caps), not missing support.
    run = dist(a[:2], b[:2])
    if run < .5 or abs(b[2]-a[2]) > bridge['GRADE']*run:
        return False
    z = heights(triangles, a, b, (-1,-.5,0,.5,1))
    return (np.isfinite(z).all() and np.max(np.ptp(z, axis=0)) < .35 and
            np.max(abs(np.diff(z, axis=1))) < .25 and
            np.max(abs(z-np.linspace(a[2], b[2], z.shape[1]))) < .55)


def dam_path(skin, hubs, a, b):
    # Visibility graph of the measured tops, not a straight chord across a bend.
    points = [a, b, *hubs]
    queue, seen = [(0, [0])], set()
    while queue:
        length, path = heappop(queue)
        i = path[-1]
        if i in seen:
            continue
        seen.add(i)
        if i == 1:
            return [points[j] for j in path]
        for j, p in enumerate(points):
            if j in seen:
                continue
            step = dist(points[i], p)
            if step <= 40 and length+step <= 120 and supported(skin, points[i], p):
                heappush(queue, (length+step, [*path,j]))


def hub(triangles, origin):
    # Use area, not vertex count: decorative rails have disproportionately many faces.
    top = triangles[(abs(triangles[:,:,2]-origin[2]) < .12).all(axis=1)]
    weights = abs(np.cross(top[:,1]-top[:,0], top[:,2]-top[:,0])[:,2])
    if weights.sum() > 20:
        return np.average(top.mean(axis=1), weights=weights, axis=0)


def joins(actors, meshes, tips, spans, raised):
    groups = {'platform': [], 'ramp': [], 'dam': []}
    for a in actors:
        if a['kind'] == 'BPPlatformBridge_C' and len(a['parts']) == 3:
            groups['platform'].append(a)
        elif a['kind'] == 'BridgeStoneRamp_C' and len(a['parts']) == 1 and a['parts'][0]['mesh'].endswith('/BridgeStoneStepRamp02.2'):
            groups['ramp'].append(a)
        elif a['kind'] == 'StaticMeshActor' and Path(a['parts'][0]['mesh']).stem in DAM:
            groups['dam'].append(a)
    for kind, parts in groups.items():
        if not parts:
            continue
        pieces = [(a, np.concatenate(list(surfaces(a, meshes)))) for a in parts]
        skin = np.concatenate([t for _,t in pieces])
        low, high = skin.min(axis=(0,1))-.55, skin.max(axis=(0,1))+.55
        ends = {k: p for k,p in tips.items() if (low <= p).all() and (p <= high).all()}
        if kind != 'dam':
            for (i,a),(j,b) in combinations(ends.items(),2):
                if 5 <= dist(a,b) <= 80 and supported(skin, a, b):
                    yield kind, i, j, [a,b]
            continue
        hubs = [p for a,t in pieces if (p := hub(t, np.array(a['transform']['t'])/100)) is not None]
        for actor, (_,core) in spans.items():
            # Some drawbridge ramps run down *inside* the dam. Only connect
            # when the dam top overlaps the level central deck on both banks.
            routes = []
            deck = core.copy()
            for side, line in enumerate((core,core[::-1])):
                a = line[0].copy()
                a[2] = core[len(core)//2,2]
                if not ((low <= a).all() and (a <= high).all()):
                    break
                # Stop inside the common surface, not on its last triangle:
                # a mesh seam can cross one shoulder before the centerline.
                middle = len(core)//2
                z = heights(skin, a, line[middle], (-1,0,1))
                station = np.linspace(0, middle, z.shape[1])
                overlap = (abs(z-a[2]) < .25).all(axis=0) & (abs(np.interp(station, np.arange(len(line)), line[:,2])-a[2]) < .25)
                if overlap[0] or not overlap.any():
                    break
                start = np.argmax(overlap)
                stop = start + np.argmin(np.r_[overlap[start:], False])
                last = round(station[(start+stop)//2])
                end = line[last]
                if stop-start < 10 or not supported(skin, a, end):
                    break
                part = deck[::-1] if side else deck
                part[:last+1,2] = np.linspace(a[2], end[2], last+1)
                options = []
                for key, tip in ends.items():
                    if dist(a,tip) > 100 or abs(tip[2]-a[2]) > .55:
                        continue
                    path = dam_path(skin, hubs, a, tip)
                    if path:
                        options.append((sum(dist(p,q) for p,q in pairwise(path)), key, path))
                if not options:
                    break
                _, key, path = min(options)
                routes.append((kind, f'deck:{actor}:{side}', key, path))
            if len(routes) == 2 and routes[0][2] != routes[1][2]:
                raised[actor] = deck
                yield from routes


def survey(args, atlas, spans, data):
    meshes = load(args.supports/'meshes.json')
    if any(meshes.get(k) != v for k,v in load(args.bridges/'meshes.json').items()):
        raise ValueError('bridge meshes changed between surveys')
    geo = atlas['geometry']
    supports, lengths = [], {}
    nodes = {n['id']:(n['x'],n['y']) for n in data['nodes']}
    for region in atlas['regions']:
        name = region['id']
        actors = load(args.supports/f'{name}.json')
        if any(a not in actors for a in load(args.bridges/f'{name}.json')):
            raise ValueError(f'{name}: changed bridge placement')
        raw = load(args.native/f'{name}.json')
        obstacles = {a['name']:a for a in raw['obstacles']}
        for a in actors:
            if a['kind'] in ('BridgeStoneRamp_C','BPPlatformBridge_C'):
                o = obstacles.get(a['name'])
                if not o or o['kind'] != a['kind'] or not np.allclose(o['origin'], a['transform']['t'], atol=.01, rtol=0):
                    raise ValueError(f'{name}: unmatched modular placement')
        tips = {k:v[0][0] for k,v in bank['road_tips'](name, args.roads, region, geo).items()}
        raised = {}
        routes = list(joins(actors, meshes, tips, spans.get(name,{}), raised))
        if not routes:
            continue
        mountains = load(args.mountains/f'{name}.json')
        if mountains['region'].casefold() != name.casefold() or mountains['omitted']:
            raise ValueError(f'{name}: incomplete mountain source')
        for actor, deck in raised.items():
            prefix = f'{name}:deck:{actor}:'
            # Never splice an overlying road onto an already trimmed ramp,
            # or keep a terrain transfer to the lower, now buried mesh tip.
            if any(dist(grid['local'](region, geo, nodes[prefix+str(k)]), p[:2]) > .01
                   for k,p in enumerate((deck[0], deck[-1]))) or not bank['clear_deck'](deck, mountains):
                raise ValueError(f'{prefix}: incompatible deck')
            lengths[prefix] = round(np.linalg.norm(np.diff(deck, axis=0), axis=1).sum(), 2)
        for kind, i, j, path in routes:
            if i.startswith('deck:'):
                i = f'{name}:{i}'
            points = bridge['sample_line'](np.array(path), step=.1)
            if not bank['clear_deck'](points, mountains):
                raise ValueError(f'{i} to {j}: mountain intrusion')
            edge = dict(kind='road', bridge=True, structure=kind, metres=round(sum(dist(p,q) for p,q in pairwise(path)),2))
            edge.update({'from':i, 'to':j})
            if len(path)>2:
                edge['via'] = [grid['projected'](region, geo, p) for p in path[1:-1]]
            supports.append(edge)
    edges = []
    for e in data['edges']:
        length = lengths.get(e['from'][:-1])
        if length and e.get('bridge'):
            e['metres'] = length
        elif length or e['to'][:-1] in lengths:
            continue
        edges.append(e)
    data['edges'], data['supports'] = edges, supports
