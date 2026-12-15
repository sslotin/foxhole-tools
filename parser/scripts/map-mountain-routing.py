"""Rasterize authored cliff/mountain collision and find conflicting road spans."""

from collections import defaultdict
from itertools import pairwise

import numpy as np
from scipy.spatial import ConvexHull


def hull_columns(equations, x, y):
    """Vertical interval of a 3D convex, not its rectangular or 2D convex bounds."""
    bottom = np.full(np.broadcast_shapes(x.shape, y.shape), -np.inf)
    top = np.full(bottom.shape, np.inf)
    for a, b, c, d in equations:
        t = -d - a*x - b*y
        if c > 1e-8:
            np.minimum(top, t/c, out=top)
        elif c < -1e-8:
            np.maximum(bottom, t/c, out=bottom)
        else:
            top[t < -1e-7] = -np.inf
    return bottom, top


def road_hit(equations, a, b):
    """Intersection with the interior of a native convex, inset 20 cm per face.

    Compare at 0.85 m above the authored grade; shallow/tangent intersections
    and obstacles entirely under a deck do not establish an impassable road.
    """
    start = a + [0, 0, .85]
    delta = b-a
    rate = equations[:, :3] @ delta
    remaining = -(.20 + equations[:, :3] @ start + equations[:, 3])
    if np.any((abs(rate) < 1e-10) & (remaining < 0)):
        return None
    lo = max(0, np.max(remaining[rate < -1e-10]/rate[rate < -1e-10], initial=-np.inf))
    hi = min(1, np.min(remaining[rate > 1e-10]/rate[rate > 1e-10], initial=np.inf))
    if (hi-lo) * np.linalg.norm(delta) > .40:
        return (a + (lo+hi)/2*delta).round(3).tolist()
    return None


class RoadSpans:
    def __init__(self):
        self.edges, self.spans = [], []

    def add(self, edge, points):
        for a, b in pairwise(points):
            self.edges.append(edge)
            self.spans.append([a, b])

    def prepare(self):
        self.spans = np.asarray(self.spans).reshape(-1, 2, 3)
        self.lo, self.hi = self.spans.min(axis=1), self.spans.max(axis=1)
        self.lo[:, 2] += .85
        self.hi[:, 2] += .85
        self.hits = {}
        self.buckets = defaultdict(list)
        for i, (lo, hi) in enumerate(zip(self.lo // 32, self.hi // 32)):
            for x in range(int(lo[0]), int(hi[0])+1):
                for y in range(int(lo[1]), int(hi[1])+1):
                    self.buckets[x, y].append(i)

    def check(self, equations, lo, hi, actor):
        ix, iy = (lo[:2] // 32).astype(int)
        jx, jy = (hi[:2] // 32).astype(int)
        nearby = list({i for x in range(ix, jx+1) for y in range(iy, jy+1) for i in self.buckets.get((x,y), [])})
        if not nearby:
            return
        candidates = np.asarray(nearby)[np.all((self.lo[nearby] < hi) & (self.hi[nearby] > lo), axis=1)]
        for i in candidates:
            key = self.edges[i]
            if key not in self.hits:
                point = road_hit(equations, *self.spans[i])
                if point is not None:
                    self.hits[key] = dict(actor=actor, localMetres=point)


def native_road_spans(frame, region, raw, edges, nodes, crossings):
    raw = raw['roads']
    pairs = defaultdict(list)
    for i, row in enumerate(raw):
        pairs[(str(row['from']), str(row['to']))].append(i)
    portals = {}
    for key, source in crossings.items():
        i, end = source
        if not key.startswith(region+':'):
            continue
        points = np.asarray(raw[i]['points'][::1 if end == -1 else -1])/100
        local = np.asarray(frame.local(region, nodes[key]))
        j = next((j for j, (a, b) in enumerate(pairwise(points)) if
                  np.dot(local-a[:2], b[:2]-a[:2]) >= -.001 and
                  np.dot(local-b[:2], b[:2]-a[:2]) <= .001 and
                  abs(np.cross(np.r_[local-a[:2], 0], np.r_[b[:2]-a[:2], 0])[2]) < .02), None)
        if ':road-boundary:' in key:
            if j is None:
                raise ValueError(f'no native span for {key}')
            a, b = points[j:j+2]
            t = np.dot(local-a[:2], b[:2]-a[:2]) / np.sum((b[:2]-a[:2])**2)
            portals[key] = np.concatenate((points[:j+1], [np.r_[local, a[2]+t*(b[2]-a[2])]]))
        else:
            portals[key] = points
    result = RoadSpans()
    for edge in edges:
        frm, to = key = (edge['from'], edge['to'])
        if to in portals and ':road-boundary:' in to:
            result.add(key, portals[to])
            continue
        def source_id(key):
            _, kind, ref = key.split(':', 2)
            if kind == 'road-storage':
                i, sample, frac = map(int, ref.split(':'))
                return i, (sample, frac/1e9)
            if ':' in ref:
                i, sample = map(int, ref.split(':'))
                return i, (sample, 0.)
            return None, ref
        ia, a = source_id(frm)
        ib, b = source_id(to)
        candidates = sorted({i for i in (ia, ib) if i is not None}) or pairs[a, b]
        spans = []
        for i in candidates:
            row = raw[i]
            points = np.asarray(row['points']) / 100
            if (ia != i and a != str(row['from'])) or (ib != i and b != str(row['to'])):
                continue
            first, f = a if ia is not None else (0, 0.)
            last, l = b if ib is not None else (len(points)-1, 0.)
            p = points[first] if not f else points[first]*(1-f)+points[first+1]*f
            q = points[last] if not l else points[last]*(1-l)+points[last+1]*l
            span = np.concatenate(([p], points[first+1:last+bool(l)], [q]))
            if (abs(np.linalg.norm(np.diff(span, axis=0), axis=1).sum() - edge['metres']) <= .021 and
                all(np.linalg.norm(v[:2]-frame.local(region, nodes[k])) < .02 for k, v in zip(key, (p, q)))):
                spans.append(span)
        if not spans:
            raise ValueError(f'cannot identify native road for {key}: {len(spans)} matches')
        for span in spans:
            result.add(key, span)
    return result, portals


def blocked_footprints(source, height, W, H, pixel, road):
    blocked = np.zeros(height.shape, dtype=bool)
    shape = np.array(height.shape[::-1])
    origin = np.array([W/2, H/2])
    for placement in source['placements']:
        for vertices in placement['hulls']:
            vertices = np.asarray(vertices) / 100
            lo, hi = vertices.min(axis=0), vertices.max(axis=0)
            low = np.maximum(0, np.ceil((lo[:2]+origin)/pixel).astype(int))
            high = np.minimum(shape, np.floor((hi[:2]+origin)/pixel).astype(int)+1)
            equations = ConvexHull(vertices).equations
            if road is not None:
                road.check(equations, lo, hi, placement['actor'])
            if np.any(high <= low):
                continue
            x, y = [np.arange(a, b)*pixel-o for a, b, o in zip(low, high, origin)]
            bottom, top = hull_columns(equations, x[None, :], y[:, None])
            sl = np.s_[low[1]:high[1], low[0]:high[0]]
            blocked[sl] |= (bottom <= top) & (top > height[sl] + .60)
    return blocked
