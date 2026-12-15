#!/usr/bin/env python3
"""Join published native roads only across corroborated intact map-authored bridge decks."""

import argparse
from collections import Counter, defaultdict
import json
from math import cos, radians, sin
from runpy import run_path
from pathlib import Path

import numpy as np

_road = run_path(str(Path(__file__).with_name("map-roads.py")))
HEIGHT_CM, WIDTH_CM, inside, simplify = (_road[k] for k in ("HEIGHT_CM", "WIDTH_CM", "inside", "simplify"))

ROOT = Path(__file__).resolve().parents[2]
ROAD_MAP = ROOT / 'public/map'
BUILD = '27156687'
LATERAL = 100  # sampled half-width of the central lane
VERTICAL = 100  # max road center vs rendered top mismatch, cm
GRADE = .34
WIDE_LANES = np.arange(-200, 201, 50)
MAX_APRON = 500  # max off-mesh bank join, cm (full horizontal length, not just axial gap)
MAX_HEIGHT_DELTA = 200  # outside the strict pass; requires a grade-checked deck transition
DAM_MODULES = {'DamBridge01', 'DamBridge01a', 'DamBridgeT01'}
INTACT_DECKS = {
    'BPConcreteBridge_C': ['Bridge'],
    'BPConcreteBridgeNoBlocker_C': ['Bridge'],
    'BPDrawbridgeA_C': ['SK_DrawbridgeA01Normal']*2 + ['SM_DrawbridgeA']*2,
    'BPDrawbridgeB_C': ['SK_DrawbridgeBNormal']*2,
    'BPDrawbridgeC_C': ['SK_DrawbridgeCNormal']*2 + ['SM_DrawbridgeC']*2,
}


def load(path):
    return json.loads(path.read_text())


def matrix(transform):
    pitch, yaw, roll = map(radians, transform['r'])
    cp, cy, cr = map(cos, (pitch, yaw, roll))
    sp, sy, sr = map(sin, (pitch, yaw, roll))
    # Unreal's positive pitch raises forward, and positive roll lowers right.
    return np.array([[cp*cy, sr*sp*cy-cr*sy, -(cr*sp*cy+sr*sy)],
                     [cp*sy, sr*sp*sy+cr*cy, cy*sr-cr*sp*sy],
                     [sp, -sr*cp, cr*cp]]) * transform['s']


def deck_triangles(parts, meshes, swap):
    """Return transformed low-grade LOD0 triangles, excluding steep walls and supports."""
    faces = []
    for part in parts:
        m = meshes[part['mesh']]
        if m is None:
            return None
        v = np.array(m['vertices']) @ matrix(part['transform']).T + part['transform']['t']
        if swap:
            v = v[:, [1, 0, 2]]
        faces.append(v[np.array(m['indices']).reshape(-1, 3)])
    if not faces:
        return None
    t = np.concatenate(faces)
    d1, d2 = t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]
    cross = np.cross(d1, d2)
    keep = (abs(cross[:, 2]) > 1) & (np.linalg.norm(cross[:, :2], axis=1) < GRADE*abs(cross[:, 2]))
    return tuple(a[keep] for a in (t, d1, d2, cross)) if keep.any() else None


def ray_samples(triangles, x, lanes):
    t, d1, d2, cross = triangles
    samples = []
    for y in lanes:
        mask = (y >= t[:, :, 1].min(axis=1)) & (y <= t[:, :, 1].max(axis=1))
        v, a, b, den = t[mask, 0], d1[mask], d2[mask], cross[mask, 2, None]
        dx, dy = x[None, :] - v[:, 0, None], y - v[:, 1, None]
        u = (b[:, 1, None]*dx - b[:, 0, None]*dy)/den
        w = (-a[:, 1, None]*dx + a[:, 0, None]*dy)/den
        valid = (u >= -1e-5) & (w >= -1e-5) & (u+w <= 1.00001)
        z = v[:, 2, None] + a[:, 2, None]*u + b[:, 2, None]*w
        samples.append(np.max(np.where(valid, z, -np.inf), axis=0, initial=-np.inf))
    return np.array(samples)


def deck_profile(parts, meshes, swap):
    """Ray-hit the highest low-grade surface in three lanes across a continuous deck."""
    triangles = deck_triangles(parts, meshes, swap)
    if triangles is None:
        return None
    t = triangles[0]
    x = np.arange(np.ceil(t[:, :, 0].min()/10)*10, t[:, :, 0].max(), 10)
    z = ray_samples(triangles, x, (0, LATERAL, -LATERAL))
    good = np.isfinite(z).all(axis=0)
    z = np.where(np.isfinite(z), z, -1e6)
    good &= np.ptp(z, axis=0) <= 35
    # A sudden edge from a roof, pier, or deck of another level is not a continuous road surface.
    good[1:] &= abs(np.diff(z[0])) <= 20
    change = np.diff(np.r_[False, good, False].astype(int))
    runs = list(zip(np.flatnonzero(change == 1), np.flatnonzero(change == -1)))
    if not runs:
        return None
    start, stop = max(runs, key=lambda a: a[1] - a[0])
    if stop-start < 50:
        return None
    samples = z[0, start:stop]
    # Average minor rendered plank or component seams over a one-metre support window.
    surface = np.convolve(np.pad(samples, (5, 5), mode="edge"), np.ones(11)/11, mode="valid")
    if np.max(abs(surface-samples)) > 20:
        return None
    return x[start:stop], surface


def sample_line(points, step=50):
    if len(points) < 2:
        return points
    return np.concatenate([np.linspace(a, b, max(1, int(np.ceil(np.linalg.norm(b-a)/step))), endpoint=False)
                           for a, b in zip(points, points[1:])] + [points[-1:]])


def existing_crossing(roads, local, profile):
    """Find a connected spline trace inside the middle 70% of the deck corridor."""
    x, z = profile
    left, right = np.interp([.15, .85], [0, 1], x[[0, -1]])
    starts, finishes = 'deck-left', 'deck-right'
    adj = defaultdict(list)
    for i, road, points in roads:
        p = local(points)
        if p[:, 0].max() < left or p[:, 0].min() > right or p[:, 1].min() > 200 or p[:, 1].max() < -200:
            continue
        # Insert precise station intersections before checking the inside slice.
        t = sample_line(p)
        refined = []
        for a, b in zip(t, t[1:]):
            refined.append(a)
            refined.extend(a+f*(b-a) for f in sorted((q-a[0])/(b[0]-a[0]) for q in (left, right)
                           if min(a[0], b[0]) < q < max(a[0], b[0])))
        t = np.array([*refined, t[-1]])
        good = ((t[:, 0] >= left-1e-5) & (t[:, 0] <= right+1e-5) & (abs(t[:, 1]) <= 200) &
                (abs(t[:, 2]-np.interp(t[:, 0], x, z)) <= VERTICAL))
        changes = np.diff(np.r_[False, good, False].astype(int))
        for a, end in zip(np.flatnonzero(changes == 1), np.flatnonzero(changes == -1)):
            b = end-1
            if a == b:
                continue
            def key(k):
                if abs(t[k, 0]-left) < 1e-5:
                    return starts
                if abs(t[k, 0]-right) < 1e-5:
                    return finishes
                if k == 0:
                    return road['from']
                if k == len(t)-1:
                    return road['to']
                return (i, int(k))
            ka, kb = key(a), key(b)
            adj[ka].append((kb, i))
            adj[kb].append((ka, i))
    pending, visited = [(starts, [])], {starts}
    for node, used in pending:
        if node == finishes:
            return list(dict.fromkeys(used))
        for nxt, i in adj[node]:
            if nxt not in visited:
                visited.add(nxt)
                pending.append((nxt, [*used, i]))
    return []


def candidates(ends, local, profile):
    x, z = profile
    middle = (x[0]+x[-1])/2
    extent = (x[-1]-x[0])/2
    sides = [[], []]
    for node, i, points in ends:
        p = local(points)
        end = p[0]
        # Terminal roads may already overlap the approach ramp, but must stop before the deck center.
        u, y, h = end
        dx = u-middle
        if not .25*extent <= abs(dx) <= extent or abs(y) > LATERAL:
            continue
        dz = h-np.interp(u, x, z)
        if abs(dz) > VERTICAL:
            continue
        distance = np.linalg.norm(p[:, :2]-end[:2], axis=1)
        aim = end[:2]-p[np.flatnonzero(distance >= 180)[0] if np.any(distance >= 180) else -1, :2]
        if not np.linalg.norm(aim):
            continue
        alignment = -np.sign(dx)*aim[0]/np.linalg.norm(aim)
        if alignment >= .94:
            sides[int(dx > 0)].append((node, i, end, alignment))
    return sides


def connector(pair, world, profile):
    x, z = profile
    a, b = [v[2] for v in pair]
    if b[0]-a[0] < 700:
        return None
    inside_deck = x[(x > a[0]) & (x < b[0])]
    u = np.r_[a[0], inside_deck, b[0]]
    y = np.interp(u, [a[0], b[0]], [a[1], b[1]])
    height = np.interp(u, x, z)
    # Blend the small road-to-mesh height discrepancy into the existing deck grade.
    blend = min(450, (b[0]-a[0])/2)
    height += (a[2]-height[0])*np.maximum(0, 1-(u-a[0])/blend) + (b[2]-height[-1])*np.maximum(0, 1-(b[0]-u)/blend)
    path = world(np.column_stack([u, y, height]))
    delta = np.diff(path, axis=0)
    if (abs(delta[:, 2]) > GRADE*np.linalg.norm(delta[:, :2], axis=1) + 1e-6).any() or not all(map(inside, path)):
        return None
    return path


def road_tip(points, distance=300):
    """Interpolate a short tangent basis without relying on the raw spline's sample density."""
    progress = np.r_[0, np.cumsum(np.linalg.norm(np.diff(points[:, :2], axis=0), axis=1))]
    if progress[-1] < 150:
        return None
    return np.array([np.interp(distance, progress, col) for col in points.T])


def wide_deck(parts, meshes, swap, profile):
    x, z = profile
    heights = ray_samples(deck_triangles(parts, meshes, swap), x, WIDE_LANES)
    same_level = np.isfinite(heights) & (abs(heights-z) <= 35)
    ctr = len(WIDE_LANES)//2
    widths = []
    for d in (-1, 1):
        same = np.logical_and.accumulate(same_level[ctr::d], axis=0)
        widths.append((same.sum(axis=0)-1)*50)
    return np.array(widths)


def supported_lane(u, y, profile, widths):
    x, _ = profile
    # Use the narrower bounding station; never extrapolate a lane off the sampled surface.
    b = np.searchsorted(x, u).clip(1, len(x)-1)
    side = (y > 0).astype(int)
    return (abs(y) <= np.minimum(widths[side, b-1], widths[side, b])).all()


def approximate_approaches(stubs, local, profile, widths):
    x, z = profile
    middle, extent = (x[0]+x[-1])/2, (x[-1]-x[0])/2
    sides = [[], []]
    for node, segments in stubs.items():
        point = local(segments[0][1][0])
        u, y, h = point
        dx = u-middle
        if not .25*extent <= abs(dx) <= extent + MAX_APRON or abs(y) > WIDE_LANES[-1]:
            continue
        side = int(dx > 0)
        sign = 2*side-1
        station = float(np.clip(u, x[0], x[-1]))
        # Outside the mesh, attach near the road's own projected lane, not across the deck mouth.
        options = []
        inward_road = False
        for i, geometry in segments:
            road = local(geometry)
            tail = road_tip(road)
            if tail is None:
                continue
            aim = point[:2]-tail[:2]
            norm = np.linalg.norm(aim)
            if not norm:
                continue
            alignment = -sign*aim[0]/norm
            if alignment < -.45 and abs(tail[1]) <= WIDE_LANES[-1] and abs(tail[2]-np.interp(tail[0], x, z)) <= MAX_HEIGHT_DELTA:
                inward_road = True
            if alignment < (.90 if len(segments) == 1 else .94):
                continue
            lane = y if u == station else y + (station-u)*aim[1]/aim[0]
            if abs(lane) > WIDE_LANES[-1] or not supported_lane(np.array([station]), np.array([lane]), profile, widths):
                continue
            deck_height = np.interp(station, x, z)
            dz = h-deck_height
            apron = np.hypot(station-u, lane-y)
            if apron > MAX_APRON or (apron and abs(dz) > GRADE*apron) or abs(dz) > MAX_HEIGHT_DELTA:
                continue
            # Near the height limit, require the original central lane and very strong facing evidence.
            if abs(dz) > 180 and (alignment < .97 or abs(y) > LATERAL):
                continue
            # Compare competing nodes by fit, not arbitrary actor or road order.
            penalty = abs(y)*.6 + abs(lane)*.4 + abs(dz)*.7 + apron*.20 + (1-alignment)*500 + (len(segments)>1)*25
            options.append(dict(node=node, segment=i, point=point, station=station, lane=lane, facing=alignment,
                                apron=apron, delta=dz, degree=len(segments), penalty=penalty))
        if options and not inward_road:
            sides[side].append(min(options, key=lambda a: (a['penalty'], a['segment'])))
    return sides


def approximate_connector(a, b, profile, widths, world):
    x, z = profile
    left, right = a['station'], b['station']
    if right-left < 700:
        return None
    u = np.r_[left, x[(x > left) & (x < right)], right]
    blend = min(1200, (right-left)/2)
    weights = np.maximum(0, 1-np.array([u-left, right-u])/blend)
    y = np.array([a['lane'], b['lane']]) @ weights
    if not supported_lane(u, y, profile, widths):
        return None
    h = np.interp(u, x, z) + np.array([0 if p['apron'] else p['delta'] for p in (a, b)]) @ weights
    route = np.column_stack([u, y, h])
    if a['apron']:
        route = np.vstack([a['point'], route])
    if b['apron']:
        route = np.vstack([route, b['point']])
    path = world(route)
    delta = np.diff(path, axis=0)
    if (abs(delta[:, 2]) > GRADE*np.linalg.norm(delta[:, :2], axis=1) + 1e-6).any() or not all(map(inside, path)):
        return None
    return path


def choose_approximate(sides, profile, widths, world):
    pairs = []
    for a in sides[0]:
        for b in sides[1]:
            route = approximate_connector(a, b, profile, widths, world)
            if route is not None:
                pairs.append((a['penalty']+b['penalty'], (a, b), route))
    pairs.sort(key=lambda t: t[0])
    if not pairs or (len(pairs) > 1 and pairs[1][0]-pairs[0][0] < 65):
        return None
    return pairs[0][1:]


def region_result(cell, atlas, actors, meshes, raw, graph, profiles, wide_profiles):
    region = cell['id']
    def xy(p):
        return [round(cell['cx']+p[0]*2*atlas['geometry']['hexRadius']/WIDTH_CM, 5),
                round(cell['cy']+p[1]*atlas['geometry']['hexHeight']/HEIGHT_CM, 5)]
    nodes = {int(n['id']): (n['x'], n['y']) for n in graph['nodes'] if str(n['id']).isdigit()}
    degrees = Counter(int(e[k]) for e in graph['edges'] for k in ('from', 'to') if str(e[k]).isdigit())
    native_roads = [(i, s, np.array(s['points'])) for i, s in enumerate(raw['roads']) if all(map(inside, s['points']))]
    roads = [r for r in native_roads if r[1]['from'] in nodes and r[1]['to'] in nodes]
    ends, stubs = [], defaultdict(list)
    for i, s, points in roads:
        for node, p in ((s['from'], points), (s['to'], points[::-1])):
            if np.linalg.norm(np.array(xy(p[0]))-nodes[node]) > .001:
                raise ValueError(f'{region}: raw road position does not match published node {node}')
            stubs[node].append((i, p))
            if degrees[node] == 1:
                ends.append((node, i, p))
    stub_nodes = list(stubs)
    stub_coords = np.array([stubs[node][0][1][0] for node in stub_nodes]).reshape(-1, 3)
    for a in actors:
        kind = a['kind']
        parts = a['parts']
        names = [p['mesh'].rsplit('/', 1)[-1].split('.')[0] for p in parts]
        dam = kind == 'StaticMeshActor' and names and names[0] in DAM_MODULES
        info = {'region': region, 'actor': a['name'], 'class': kind, 'mesh': names,
                'at': xy(a['transform']['t'])}
        if kind == 'StaticMeshActor' and not dam:
            yield dict(info, status='excluded-static-asset')
            continue
        swap = 'Drawbridge' in kind
        if not dam and names != INTACT_DECKS.get(kind):
            yield dict(info, status='unsupported-transform-or-parts')
            continue
        key = json.dumps(parts), swap
        if key not in profiles:
            profiles[key] = deck_profile(parts, meshes, swap)
        profile = profiles[key]
        if profile is None or (not dam and not profile[0][0] < 0 < profile[0][-1]):
            yield dict(info, status='unsupported-deck')
            continue
        transform = matrix(a['transform'])
        if swap:
            transform = transform[:, [1, 0, 2]]
        t = np.array(a['transform']['t'])
        inv = np.linalg.inv(transform)
        def local(p):
            return (p-t) @ inv.T
        def world(p):
            return p @ transform.T + t
        core = world(np.column_stack([profile[0], np.zeros_like(profile[0]), profile[1]]))
        info['deckMetres'] = round(np.linalg.norm(np.diff(core, axis=0), axis=1).sum()/100, 2)
        native = existing_crossing(roads, local, profile)
        if native:
            yield dict(info, status='existing-spline', segments=native)
            continue
        if len(native_roads) != len(roads):
            native = existing_crossing(native_roads, local, profile)
            if native:
                yield dict(info, status='existing-unpublished-spline', segments=native)
                continue
        if not nodes:
            yield dict(info, status='no-published-roads')
            continue
        if dam:
            # Placed DamBridge sections are often one piece of a longer deck, not bank-to-bank geometry.
            yield dict(info, status='dam-module-only')
            continue
        x, z = profile
        sides = candidates(ends, local, profile)
        strict_pair = [s[0] for s in sides] if all(len(s) == 1 for s in sides) else None
        route = connector(strict_pair, world, profile) if strict_pair else None
        def measure(node, segment, point, alignment):
            inboard = min(point[0]-x[0], x[-1]-point[0])
            return {'node': str(node), 'segment': segment, 'xyzCm': np.round(point, 2).tolist(), 'facing': round(alignment, 4),
                    'inboardMetres': round(inboard/100, 3), 'deckDeltaMetres': round((point[2]-np.interp(point[0], x, z))/100, 3)}
        status = 'connector'
        if route is not None:
            approaches = [measure(*a) for a in strict_pair]
        else:
            if key not in wide_profiles:
                wide_profiles[key] = wide_deck(parts, meshes, swap, profile)
            widths = wide_profiles[key]
            nearby = abs(stub_coords[:, :2]-t[:2]).max(axis=1) < max(abs(x)) + 1300
            nearby_stubs = {stub_nodes[i]: stubs[stub_nodes[i]] for i in np.flatnonzero(nearby)}
            options = approximate_approaches(nearby_stubs, local, profile, widths)
            selected = choose_approximate(options, profile, widths, world)
            if selected is None:
                status = 'uncertain-or-unsupported-pair' if all(options) else 'no-opposing-approaches'
                yield dict(info, status=status, strictCandidates=list(map(len, sides)), candidates=list(map(len, options)))
                continue
            pair, route = selected
            approaches = [dict(measure(a['node'], a['segment'], a['point'], a['facing']),
                               roadDegree=a['degree'], apronMetres=round(a['apron']/100, 3),
                               meshEntry=xy(world(np.array([a['station'], a['lane'], np.interp(a['station'], x, z)])))) for a in pair]
            status = 'approximate-connector'
            info.update(surveyedEnds=[xy(core[0]), xy(core[-1])], strictCandidates=list(map(len, sides)), candidates=list(map(len, options)))
        ids = [f"{region}:road:{a['node']}" for a in approaches]
        length = round(np.linalg.norm(np.diff(route, axis=0), axis=1).sum()/100, 2)
        via = [xy(p) for p in simplify(route.tolist(), tolerance=12)[1:-1]]
        edge = {'from': ids[0], 'to': ids[1], 'kind': 'road', 'metres': length, **({'via': via} if via else {})}
        delta = np.diff(route, axis=0)
        grade = round(max(abs(delta[:, 2])/np.linalg.norm(delta[:, :2], axis=1)), 4)
        yield dict(info, status=status, approaches=approaches, maxGrade=grade, edge=edge)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('native', type=Path)
    cli.add_argument('raw_roads', type=Path)
    cli.add_argument('--output-dir', type=Path, required=True)
    args = cli.parse_args()
    atlas, meshes = load(ROAD_MAP/'atlas.json'), load(args.native/'meshes.json')
    profiles, wide_profiles, audit = {}, {}, []
    for cell in atlas['regions']:
        filename = cell['id'] + '.json'
        graph = ROAD_MAP/'roads'/filename
        audit.extend(region_result(cell, atlas, load(args.native/filename), meshes, load(args.raw_roads/filename),
                                   load(graph) if graph.exists() else {'edges': [], 'nodes': []}, profiles, wide_profiles))
    strict = [a['edge'] for a in audit if a['status'] == 'connector']
    used = Counter(e[k] for e in strict for k in ('from', 'to'))
    if max(used.values(), default=0) > 1:
        raise ValueError('Strict bridge approaches cannot be shared or duplicated')
    approx = [a for a in audit if a['status'] == 'approximate-connector']
    claimed = Counter(a['edge'][k] for a in approx for k in ('from', 'to'))
    edges = [*strict]
    for a in approx:
        e = a['edge']
        if any(used[e[k]] or claimed[e[k]] > 1 for k in ('from', 'to')):
            a['status'] = 'shared-approach'
            del a['edge']
        else:
            edges.append(e)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    meta = {'schemaVersion': 1, 'atlasBuild': atlas['source']['buildId'], 'steamBuild': BUILD}
    manifest = dict(meta, edges=edges)
    evidence = dict(meta, inventory=load(args.native/'inventory.json'), statuses=dict(sorted(Counter(a['status'] for a in audit).items())), actors=audit)
    for file, payload in [('manifest.json', manifest), ('audit.json', evidence)]:
        (args.output_dir/file).write_text(json.dumps(payload, ensure_ascii=False, separators=(',', ':'))+'\n')
    print(evidence['statuses'])


if __name__ == '__main__':
    main()
