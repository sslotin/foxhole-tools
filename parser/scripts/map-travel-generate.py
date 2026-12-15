#!/usr/bin/env python3
"""Compile the audited public-client travel pilot into bounded routing-v1 shards."""
import argparse
from collections import Counter, defaultdict
import gzip
from itertools import pairwise
import json
from math import ceil, cos, dist, sin
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, map_coordinates
from scipy.spatial import ConvexHull

ROOT = Path(__file__).resolve().parents[2]
# metres in the checked road/War API frame; raster coordinates are 2 m apart.
W, H, PIXEL = 2184, 1890, 2
LAND_PILOT = ('SableportHex', 'AshFieldsHex')
# Indexes into the pinned map-route-extract road arrays. Validated again against geometry.
ROAD_SEAMS = (((4, 0), (160, -1)), ((318, 0), (404, 0)), ((3, 0), (157, -1)))
WATER_PILOT = ('OarbreakerHex', 'FishermansRowHex')
# Audited raw spline endpoints and approach types; never look for a nearby marker or road dynamically.
LAND_ACCESS = {
    'SableportHex': (('Cinderwick Storage Facility', 27, 0, 'use-area'), ('Light\'s End Seaport', 444, 0, 'port-spur')),
    'AshFieldsHex': (('Electi Storage Facility', 64, 0, 'use-area'), ('Ashtown Seaport', 102, -1, 'port-spur'),
                     ('The Ashfort Aircraft Depot', 410, -1, 'air-apron')),
    'WestgateHex': (('Kingstone Storage Facility', 201, 0, 'use-area'),),
    'DeadLandsHex': (('Brine Glen Storage Facility', 95, -1, 'use-area'),
                     ('The Pits Aircraft Depot', 616, 0, 'air-apron'),
                     ('The Salt Farms Storage Facility', 144, 0, 'depot-roadside')),
    'CallahansPassageHex': (('Lochan Berth Seaport', 501, -1, 'port-spur'),),
}
GRADE = .32  # approximate static terrain envelope; not an engine walk/vehicle limit
STEP = 40


def load(path):
    with path.open() as f:
        return json.load(f)


def in_hex(x, y):
    return (abs(y) <= H / 2 + 1e-8) & (2 * abs(x) / W + abs(y) / H <= 1 + 1e-8)


def tilted_tile(sample, x, y, basis, sx, sy, q):
    """Invert the nearly flat native heightfield's projected XY transform."""
    inverse = np.linalg.inv(basis[:2, :2])
    sample = sample.astype(np.float64)
    drift = (inverse @ basis[:2, 2]) / [sx, sy]
    if abs(drift[0])*np.max(np.abs(np.diff(sample, axis=1))) + abs(drift[1])*np.max(np.abs(np.diff(sample, axis=0))) >= 1:
        raise ValueError('tilted heightfield does not project to a single-valued surface')
    z = np.zeros_like(x)
    for _ in range(24):
        u, v = x - basis[0, 2]*z, y - basis[1, 2]*z
        i, j = (inverse[0, 0]*u + inverse[0, 1]*v)/sx, (inverse[1, 0]*u + inverse[1, 1]*v)/sy
        next_z = map_coordinates(sample, [j, i], order=1, mode='nearest', prefilter=False)
        converged = np.abs(next_z-z) < .00001
        if np.all(converged):
            break
        z = next_z
    # Refuse unresolved surface intersections rather than interpolate an unknown height.
    world_z = basis[2, 0]*i*sx + basis[2, 1]*j*sy + basis[2, 2]*next_z
    return np.where(converged & (i >= 0) & (i <= q) & (j >= 0) & (j <= q), world_z, np.nan)


class Surface:
    def __init__(self, path, art):
        raw = load(path.with_suffix('.json'))
        self.obstacles = raw['obstacles']
        self.storage = raw.get('storage', [])
        if raw['region'].casefold() != path.name.casefold() or not raw['tiles'] or raw['skipped']:
            raise ValueError(f'{path.name}: mismatched or incomplete height/water source: {raw["skipped"]}')
        with Image.open(art) as im:
            if im.size != (1024, 888):
                raise ValueError(f'{art}: not a native HexMaps/Processed texture')
            pixels = np.asarray(im.convert('RGBA').resize((W // PIXEL + 1, H // PIXEL + 1), Image.Resampling.NEAREST), dtype=np.int16)
        ys, xs = np.mgrid[-H/2:H/2+1:PIXEL, -W/2:W/2+1:PIXEL]
        height = np.full(xs.shape, np.nan, np.float32)
        data = np.memmap(path.with_suffix('.u16'), dtype='<u2', mode='r')
        for tile in raw['tiles']:
            ox, oy, oz = np.array(tile['origin']) / 100
            sx, sy, sz = np.array(tile['scale']) / 100
            c, s, q = cos(tile['yaw']), sin(tile['yaw']), tile['q']
            at = tile['offset']//2
            z = (data[at:at+(q+1)**2].reshape(q+1,q+1).astype(np.float32)-32768) * (sz/128)
            basis = tile.get('basis')
            if basis is None:
                v = np.array([(ox + c*sx*i - s*sy*j, oy + s*sx*i + c*sy*j) for i in [0,q] for j in [0,q]])
            else:
                basis = np.array(basis).reshape(3, 3)
                if (sx <= 0 or sy <= 0 or sz <= 0 or not np.allclose(basis.T @ basis, np.eye(3), atol=1e-10)
                        or np.linalg.det(basis) < .99999 or basis[2, 2] < cos(.003)):
                    raise ValueError(f'{path.name}: unsupported heightfield basis')
                corners = np.array([(i, j, k) for i in [0,q*sx] for j in [0,q*sy] for k in [float(z.min()),float(z.max())]])
                v = corners @ basis[:2, :].T + [ox, oy]
            low = np.maximum(0, np.floor((v.min(0) + [W/2, H/2])/PIXEL).astype(int))
            hi = np.minimum(xs.shape[::-1], np.ceil((v.max(0) + [W/2,H/2])/PIXEL).astype(int)+1)
            if np.any(hi <= low):
                continue
            sl = np.s_[low[1]:hi[1],low[0]:hi[0]]
            x, y = xs[sl]-ox, ys[sl]-oy
            if basis is None:
                i, j = (c*x+s*y)/sx, (-s*x+c*y)/sy
                sample = map_coordinates(z+oz, np.array([j,i]), order=1, mode='constant', cval=np.nan, prefilter=False)
            else:
                sample = tilted_tile(z, x, y, basis, sx, sy, q) + oz
            # At overlaps keep highest layer: a submerged tile must not hide an island.
            np.fmax(height[sl], sample, out=height[sl])
        self.height = height
        ocean = [m['origin'][2]/100 for m in raw['waterMeshes'] if 'War/Content/Materials/Water2.0' in m['materials']]
        water = np.full(xs.shape, -np.inf, np.float32)
        for brush in raw['waterBrushes']:
            v = np.array(brush['vertices']) / 100
            top = max(v[:,2]); xy = v[np.abs(v[:,2]-top) < .02,:2]
            if len(xy) < 3:
                # Where a submerged convex piece has no flat top, conservatively exclude
                # dry terrain under its maximum elevation across the whole projection.
                if ocean:
                    raise ValueError(f'{path.name}: unsupported sloped ocean brush {brush["name"]}')
                xy = v[:,:2]
            poly = ConvexHull(xy).equations
            low = np.maximum(0, np.floor((xy.min(0)+[W/2,H/2])/PIXEL).astype(int))
            hi = np.minimum(xs.shape[::-1], np.ceil((xy.max(0)+[W/2,H/2])/PIXEL).astype(int)+1)
            if np.any(hi <= low):
                continue
            sl = np.s_[low[1]:hi[1],low[0]:hi[0]]
            inside = np.ones(xs[sl].shape, dtype=bool)
            for a,b,c in poly:
                inside &= (a*xs[sl]+b*ys[sl]+c <= 1e-6)
            np.maximum(water[sl], top, where=inside, out=water[sl])
        art_visible = pixels[:,:,3] >= 240
        # Native rendered water is the neutral-green, blue-rich band. Use an exact narrow palette family,
        # independently of the unlit height/brush layers, to veto unknown coast/structure pixels.
        r,g,b = (pixels[:,:,i] for i in range(3))
        art_water = (np.abs(r-167)<=3) & (np.abs(g-174)<=3) & (b>=167) & (b<=180) & art_visible
        known = np.isfinite(height)
        depth = water-height
        ocean_depth = ((min(ocean) if ocean else -np.inf)-height)
        native_land = known & ((~np.isfinite(water)) | (depth < -.7))
        native_water = np.isfinite(water) & (np.where(known, ocean_depth >= 2.5, True)) & bool(ocean)
        domain = in_hex(xs, ys)
        wet = native_water & art_water
        safe = native_land & ~art_water
        # Block a buffer around the witnessed shoreline rock, port and bridge placements. These
        # approximate point exclusions do not substitute for the placed mesh collision hulls.
        blocked_for_water = np.zeros(xs.shape, dtype=bool)
        for actor in self.obstacles:
            x,y,_ = np.array(actor['origin']) / 100
            kind = actor['kind'].lower()
            radius = 70 if 'bridge' in kind else 35 if 'seaport' in kind else 20
            # For land the elevation and art masks are independent; only currently unaudited bridge and
            # shoreline actors are vetoed here, not the storage approach already present in native roads.
            obstacle = (xs-x)**2+(ys-y)**2 < radius**2
            blocked_for_water |= obstacle
            wet &= ~obstacle
            if 'seaport' not in kind:
                safe &= ~obstacle
        dzdy, dzdx = np.gradient(height, PIXEL)
        grade = np.hypot(dzdx, dzdy)
        self.wet_seam = (distance_transform_edt(native_water & ~blocked_for_water) * PIXEL >= 10)
        self.steep = (grade > GRADE) & safe
        self.safe = {
            'terrain': domain & (distance_transform_edt(safe & (grade <= GRADE)) * PIXEL >= 4),
            'water': domain & (distance_transform_edt(wet) * PIXEL >= 10),
        }
        self.stats = dict(native_land=int((native_land&domain).sum()), art_water=int((art_water&domain).sum()),
                          native_water=int((native_water&domain).sum()), agreement_water=int((native_water&art_water&domain).sum()),
                          steep=int((self.steep&domain).sum()), **{key:int(m.sum()) for key,m in self.safe.items()})

    def hit(self, point, kind):
        x,y = point
        ix, iy = round((x+W/2)/PIXEL), round((y+H/2)/PIXEL)
        return (in_hex(x,y) and 0 <= iy < self.height.shape[0] and 0 <= ix < self.height.shape[1]
                and (self.wet_seam if kind=='water-seam' else self.safe[kind])[iy,ix])

    def z(self, point):
        x,y = point
        return float(self.height[round((y+H/2)/PIXEL), round((x+W/2)/PIXEL)])

    def segment(self, a, b, kind):
        n = max(1, ceil(dist(a,b)/PIXEL))
        (ax,ay),(bx,by) = a,b
        return all(self.hit((ax+(bx-ax)*i/n, ay+(by-ay)*i/n),kind) for i in range(n+1))


class Shard:
    def __init__(self, atlas, ids, kind):
        self.geo = atlas['geometry']; self.regions = {r['id']:r for r in atlas['regions'] if r['id'] in ids}
        self.ids = ids; self.kind = kind; self.nodes = []; self.points = {}; self.edges = []; self.access = []
        self.grids = {}; self.atlas_build = atlas['source']['buildId']; self.borders = []; self.road_joins = Counter()

    def world(self, region, p):
        r = self.regions[region]; g = self.geo
        return (r['cx']+p[0]*g['hexWidth']/W, r['cy']+p[1]*g['hexHeight']/H)

    def local(self, region, p):
        r = self.regions[region]; g = self.geo
        return ((p[0]-r['cx'])*W/g['hexWidth'], (p[1]-r['cy'])*H/g['hexHeight'])

    def node(self, region, ident, p, note='surface'):
        key = f'{region}:{note}:{ident}'
        assert key not in self.points
        self.points[key] = p
        x,y = self.world(region,p)
        self.nodes.append(dict(id=key,x=round(x,5),y=round(y,5)))
        return key

    def edge(self, a, b, kind, metres=None, crossing=0):
        entry = dict(from_=a, to=b, kind=kind, metres=round(dist(self.points[a], self.points[b]) if metres is None else metres,2))
        entry['from'] = entry.pop('from_')
        if kind == 'water':
            entry['vehicles'] = ['freighter','barge']
        if crossing:
            entry['borderCrossings'] = crossing
        self.edges.append(entry)

    def grid(self, region, s):
        coords = [(x,y) for y in range(-920,921,STEP) for x in range(-1080,1081,STEP) if s.hit((x,y), self.kind)]
        candidates = set(coords); pairs = []
        for a in coords:
            for dx,dy in ((STEP,0),(0,STEP),(STEP,STEP),(-STEP,STEP)):
                b = (a[0]+dx,a[1]+dy)
                if b in candidates and s.segment(a,b,self.kind):
                    pairs.append((a,b))
        grid = {p:self.node(region, f'{p[0]},{p[1]}',p) for p in sorted(set(p for pair in pairs for p in pair))}
        for a,b in pairs:
            metres = dist(a,b) if self.kind=='water' else dist((*a,s.z(a)),(*b,s.z(b)))
            self.edge(grid[a],grid[b],self.kind,metres)
        self.grids[region] = grid

    def candidates(self, region, p, radius):
        grid = self.grids[region]
        x0 = round((p[0]+1080)/STEP); y0 = round((p[1]+920)/STEP); off = ceil(radius/STEP)
        hits = ((x*STEP-1080,y*STEP-920) for x in range(x0-off,x0+off+1) for y in range(y0-off,y0+off+1))
        return sorted((dist(p,b), b, grid[b]) for b in hits if b in grid and dist(p,b) <= radius)

    def road(self, region, s, raw):
        graph = load(ROOT / 'public/map/roads' / f'{region}.json'); paths = raw['roads']
        if raw['region'].casefold() != region.casefold() or graph['atlasBuild'] != self.atlas_build:
            raise ValueError(f'{region}: mismatched road inputs')
        z = {}
        for road in paths:
            for k, point in ((road['from'], road['points'][0]),(road['to'], road['points'][-1])):
                z[k] = point[2]/100
        for row in graph['nodes']:
            p = self.local(region, (row['x'], row['y'])); k = row['id']
            self.node(region,k,p,'road')
            if isinstance(k,str):
                a,b = map(int,k.split(':')); z[k] = paths[a]['points'][b][2]/100
        route_id = lambda ident: f'{region}:road:{ident}'
        for row in graph['edges']:
            self.edges.append(row | {'from':route_id(row['from']), 'to':route_id(row['to'])})
        self.access.extend(row | {'node':route_id(row['node'])} for row in graph['access'])
        for row in graph['nodes']:
            k = row['id']; ident = route_id(k); p = self.points[ident]
            if not s.hit(p,'terrain') or abs(z[k]-s.z(p)) > 1:
                continue
            for gap,b,target in self.candidates(region,p,36):
                if gap >= .3 and s.segment(p,b,'terrain'):
                    self.edge(ident,target,'terrain',dist((*p,z[k]),(*b,s.z(b))))
                    self.road_joins[region] += 1
                    break

    def land_access(self, region, surface, raw, snapshot):
        def native_x_y(site):
            x, y = site['point'][:2]
            return (.5 + x/(W*100), .5 + y/(H*100))

        for name, spline, endpoint, approach in LAND_ACCESS[region]:
            try:
                observed, = [row for row in snapshot['regions'][region]['mapItems'] if row['name'] == name]
                native, = [row for row in surface.storage if row['icon'] == observed['iconType'] and
                           dist(native_x_y(row), (observed['x'], observed['y'])) < .00001]
            except ValueError as exc:
                raise ValueError(f'{region}: cannot uniquely match native use area for {name}') from exc
            road = raw['roads'][spline]
            key = f'{region}:road:{road["from" if endpoint == 0 else "to"]}'
            src = np.array(road['points'][endpoint]) / 100
            incident = [e for e in self.edges if key in (e['from'],e['to'])]
            if key not in self.points or dist(src[:2], self.points[key]) > .02 or not any(e['kind']=='road' for e in incident):
                raise ValueError(f'{name}: missing or moved authored road approach')
            p = self.points[key]
            box = native['use']; center = np.array(box['center']) / 100; ex,ey,ez = np.array(box['extent']) / 100
            c,sn = cos(box['angle']),sin(box['angle'])
            rotate = np.array([[c,-sn],[sn,c]])
            u,v = rotate.T @ (src[:2]-center[:2])
            if approach == 'use-area':
                # Step into the front lip, not to the building center. Check the entire ground segment.
                target = tuple(center[:2]+rotate @ (np.clip(u,-ex+2,ex-2), ey-2))
                z = surface.z(target)
                if (ex <= 2 or not (ey-2 < v <= ey+10) or abs(u) > ex or not .1 <= dist(p,target) <= 12 or
                        not abs(center[2]-z) <= ez+1e-8 or abs(src[2]-surface.z(p)) > .3 or
                        not surface.segment(p,target,'terrain')):
                    raise ValueError(f'{name}: front connector is not supported by dry terrain and use box')
                node = self.node(region,str(spline),target,'use-approach')
                self.edge(key,node,'terrain',dist((*p,src[2]),(*target,z)))
            elif approach == 'depot-roadside':
                # Stop on the existing road facing the front lip, not inside the use box.
                lip = tuple(center[:2]+rotate @ (u, ey))
                z = surface.z(lip)
                if (not 0 < v-ey <= 10 or abs(u) >= ex-2 or abs(src[2]-surface.z(p)) > .3 or
                        abs(src[2]-z) > .3 or abs(z-(center[2]-ez)) > .3 or
                        not surface.segment(p,lip,'terrain') or not any(e['kind']=='terrain' for e in incident)):
                    raise ValueError(f'{name}: authored road no longer fronts the depot on checked dry ground')
                node = key
            else:
                if sum(e['kind']=='road' for e in incident) != 1 or not abs(src[2]-surface.z(p)) <= .6:
                    raise ValueError(f'{name}: expected authored land approach terminus')
                prev = np.array(road['points'][1 if endpoint == 0 else -2])/100
                direction = rotate.T @ (src[:2]-prev[:2])
                unit = np.linalg.norm(direction)
                if unit <= .01:
                    raise ValueError(f'{name}: degenerate authored approach direction')
                direction /= unit
                if approach == 'port-spur':
                    # Confirm the road faces the landward use-box edge, but do not extend onto the quay.
                    toward = direction[1]
                    gap = (ey-v)/toward if toward < -.9 else -1
                    if not (0 < gap <= 15 and abs(u+gap*direction[0]) < ex-2 and abs(src[2]-center[2]) < ez):
                        raise ValueError(f'{name}: road no longer points at the landward port use area')
                elif approach == 'air-apron':
                    # Terminus beside the open hangar apron, not through the foundation or onto the runway.
                    if not (0 < u-ex <= 12 and ey-4 <= v <= ey and direction[1] > .9 and
                            surface.hit(p,'terrain') and any(e['kind']=='terrain' for e in incident)):
                        raise ValueError(f'{name}: road no longer reaches the hangar apron approach')
                else:
                    raise ValueError(f'{name}: unknown approach type')
                node = key
            self.access.append({k:observed[k] for k in ('iconType','x','y')} | {'region':region,'node':node})
            print('storage witness', region,name,approach,node)

    def water_border(self, a, b, s, t, fractions):
        ra,rb = self.regions[a], self.regions[b]
        if (rb['grid']['q']-ra['grid']['q'],rb['grid']['r']-ra['grid']['r']) not in {(0,1),(0,-1),(1,0),(1,-1),(-1,0),(-1,1)}:
            raise ValueError('not adjacent')
        ax,ay = ra['cx'],ra['cy']; bx,by = rb['cx'],rb['cy']; dx,dy = bx-ax,by-ay
        # The metric bisector is the true common edge of a regular hex pair.
        for fraction in fractions:
            seam = ((ax+bx)/2-dy*fraction,(ay+by)/2+dx*fraction)
            sides = []
            for region, src, sign in ((a,s,-1),(b,t,1)):
                base = self.local(region,seam)
                inset = (base[0]+sign*dx*.008*W/self.geo['hexWidth'],base[1]+sign*dy*.008*H/self.geo['hexHeight'])
                # Near the seam alpha erases the independent art. Require native brush/depth
                # to the seam and checked water art again immediately on the adjoining half.
                if not src.hit(inset,'water') or not src.segment(base,inset,'water-seam'):
                    break
                match = next(((p,k) for _,p,k in self.candidates(region,inset,49) if src.segment(inset,p,self.kind)), None)
                if match is None:
                    break
                sides.append((region,src,inset,*match))
            if len(sides)!=2:
                continue
            portals = []
            for region,src,inset,pt,node in sides:
                key=self.node(region,f'{fraction}',inset,'boundary')
                self.edge(key,node,self.kind)
                portals.append(key)
            self.edge(*portals,self.kind,metres=dist(self.world(a,sides[0][2]),self.world(b,sides[1][2]))*H/self.geo['hexHeight'],crossing=1)
            self.borders.append([a,b,round(fraction,3),[round(x,5) for x in seam]])

    def road_border(self, a, b, raw_a, raw_b):
        def span(region, other, raw, seg, endpoint):
            record = raw['roads'][seg]
            nodes = [record[k] for k in ('from','to')]
            points = [tuple(v/100 for v in p) for p in record['points']]
            if endpoint == 0:
                nodes.reverse(); points.reverse()
            start = f'{region}:road:{nodes[0]}'
            end = f'{region}:road:{nodes[1]}'
            if start not in self.points or any(not in_hex(*p[:2]) for p in points[:-2]):
                raise ValueError(f'{region}: invalid road approach {seg}')
            r,o = self.regions[region],self.regions[other]
            ax,ay = r['cx'],r['cy']; dx,dy = o['cx']-ax,o['cy']-ay
            def side(p):
                x,y = self.world(region,p)
                return (x-ax)*dx+(y-ay)*dy-(dx*dx+dy*dy)/2
            clipped = points[:1]
            for v,w in pairwise(points):
                if side(w) <= 0:
                    clipped.append(w)
                    continue
                if side(v) >= 0:
                    raise ValueError(f'{region}: sample begins outside its boundary')
                frac = side(v)/(side(v)-side(w))
                clipped.append(tuple(x+(y-x)*frac for x,y in zip(v,w)))
                break
            return points, clipped, start, end
        for pair in ROAD_SEAMS:
            side_a = span(a,b,raw_a,*pair[0]); side_b = span(b,a,raw_b,*pair[1])
            end_a, end_b = side_a[0][-1], side_b[0][-1]
            mpu = H/self.geo['hexHeight']
            separation = dist(self.world(a,end_a),self.world(b,end_b))*mpu
            if separation > 3 or abs(end_a[2]-end_b[2]) > .3:
                raise ValueError('pinned source endpoints do not align')
            da = np.subtract(end_a[:2],side_a[0][-2][:2]); db = np.subtract(end_b[:2],side_b[0][-2][:2])
            if np.dot(da,db) / (np.linalg.norm(da)*np.linalg.norm(db)) > -.85:
                raise ValueError('pinned source approach directions do not align')
            portals = []
            for region, (points, clipped, start, end) in zip((a,b),(side_a,side_b)):
                if points[-1] == clipped[-1] and end in self.points:
                    portals.append(end)
                    continue
                key = self.node(region,str(pair),clipped[-1][:2],'road-boundary')
                self.edge(start,key,'road',sum(dist(p,q) for p,q in pairwise(clipped)))
                self.edges[-1]['via'] = [[round(v,5) for v in self.world(region,p)] for p in clipped[1:-1]]
                portals.append(key)
            a_world = self.world(a,self.points[portals[0]]); b_world = self.world(b,self.points[portals[1]])
            gap = dist(a_world,b_world)*mpu
            # Positive shape distances below centimetre rounding must still validate as positive.
            self.edge(*portals,'road',metres=max(.01,gap),crossing=1)
            self.borders.append([pair,round(separation,3),round(gap,3),[round(x,5) for x in a_world]])

    def output(self):
        partial = lambda note: {'status':'partial','note':note}
        missing = lambda note: {'status':'missing','note':note}
        cov = {'road':missing('not part of this water shard'), 'terrain':missing('not part of this water shard'),
               'water':missing('no vessel coverage in this land shard'), 'rail':missing('no player-built rail evidence')}
        if self.kind=='terrain':
            border_note = ' and three aligned Sableport/Ash Fields crossings' if self.borders else '; no verified border links'
            cov.update(road=partial(f'authored regional roads{border_note}; storage routes may end at a landward approach, not the loading point'),
                       terrain=partial('approximate low-grade dry ground and short checked depot connectors; placed mesh collision, construction and vehicle clearance not modeled'))
        else:
            cov['water']=partial('approximate open ocean within native water brush and rendered water mask; no lock, drawbridge, shoreline or docking clearance')
        graph = dict(schemaVersion=1, atlasBuild=self.atlas_build, source={
            'label': ' / '.join(r['name'] for r in self.regions.values())+' · approximate '+ ('land + roads' if self.kind=='terrain' else 'open water'),
            'reference':'Steam public 27156687 · cooked Landscapes, bWaterVolume brush hulls, Water2 actors, and HexMaps/Processed textures',
            'terms':'Siege Camp public-client game data; offline derivation of an approximate travel pilot, not native navigation.'},
            coverage=cov, nodes=self.nodes,edges=self.edges,access=self.access)
        if self.kind=='terrain':
            source = 'Dunne Transport, 100% encumbrance, https://foxhole.wiki.gg/wiki/Dunne_Transport?oldid=138672'
            graph['speeds'] = {'truck-loaded': {kind:dict(mps=mps,quality='estimate',source=source)
                                               for kind,mps in [('road',14.22),('terrain',3.46)]}}
        else:
            source = 'Foxhole Wiki vehicle infobox; nominal water baseline, no acceleration, wind or turns'
            graph['speeds'] = {role:{'water':dict(mps=mps,quality='estimate',source=f'{ship} ({rev}): {source}')} for role,mps,ship,rev in
                               [('freighter',6.2,'BMS - Ironship','135428'),('barge',5.5,'BMS - Aquatipper','135426')]}
        return graph


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('native', type=Path)
    p.add_argument('textures', type=Path)
    p.add_argument('raw_roads', type=Path)
    p.add_argument('--output-dir', type=Path, required=True)
    args = p.parse_args()
    atlas = load(ROOT/'public/map/atlas.json')
    snapshot = load(ROOT/'public/map/snapshot.json')
    args.output_dir.mkdir(parents=True,exist_ok=True)
    output = dict(schemaVersion=1, atlasBuild=atlas['source']['buildId'], regions=defaultdict(dict))
    for kind, ids, filename, mode in [('terrain',LAND_PILOT,'land.json','land'),('water',WATER_PILOT,'coast.json','water'),
                                      ('terrain',('WestgateHex',),'westgate.json','land'),
                                      ('terrain',('DeadLandsHex',),'deadlands.json','land'),
                                      ('terrain',('CallahansPassageHex',),'callahans-passage.json','land')]:
        shard = Shard(atlas,ids,kind)
        surfaces, roads = {}, {}
        for region in ids:
            surface = surfaces[region] = Surface(args.native/region,args.textures/(region+'.png'))
            print(region, surface.stats)
            shard.grid(region,surface)
            if kind=='terrain':
                roads[region] = load(args.raw_roads/(region+'.json'))
                shard.road(region,surface,roads[region])
                shard.land_access(region,surface,roads[region],snapshot)
            output['regions'][region][mode] = filename
        if len(ids) == 2:
            a,b = ids
            # Open water: agreement at both sides and 10 m of coast clearance; do not infer a road crossing.
            if kind == 'water':
                shard.water_border(a,b,surfaces[a],surfaces[b],[-.25,-.125,0,.125,.25])
            else:
                shard.road_border(a,b,roads[a],roads[b])
        graph = shard.output()
        encoded = (json.dumps(graph,separators=(',',':'),ensure_ascii=False,allow_nan=False)+'\n').encode()
        budget = len(gzip.compress(encoded,mtime=0))
        if len(graph['edges']) > 13_000 or budget > 120*1024:
            raise ValueError(f'{filename} exceeds its pilot budget: {len(graph["edges"])} edges; {budget} gzip bytes')
        (args.output_dir/filename).write_bytes(encoded)
        print(filename, len(graph['nodes']), Counter(e['kind'] for e in graph['edges']), f'{len(encoded)} bytes, {budget} gzip',
              'borders', shard.borders, 'road joins', dict(shard.road_joins), 'access', graph['access'])
    (args.output_dir/'manifest.json').write_text(json.dumps(output,separators=(',',':'))+'\n')


if __name__ == '__main__':
    main()
