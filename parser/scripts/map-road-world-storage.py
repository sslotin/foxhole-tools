"""Bake approximate storage starts on sampled, in-region native road splines."""

from collections import defaultdict
from itertools import accumulate, pairwise
from math import cos, dist, hypot, sin

STORAGE_ICONS = {33, 52, 88}
MAX_HORIZONTAL_CM = 3500  # from use footprint, or from the marker for aircraft depots
MAX_GRADE_CM = 300  # above/below the native marker origin, which is at building grade
MIN_EDGE_CM = 1  # preserve strictly positive distances at published centimetre precision


def lerp(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def clamp(x, low, high):
    return min(high, max(low, x))


def footprint(marker):
    area = marker.get('use')
    if area is None:
        return marker['point'], (0, 0), 0
    return area['center'], area['extent'][:2], area['angle']


def project(points, marker, max_horizontal=MAX_HORIZONTAL_CM, max_grade=MAX_GRADE_CM):
    """For each span piece, minimize planar distance to the rotated footprint at compatible grade."""
    center, extent, angle = footprint(marker)
    grade = marker['point'][2]
    ca, sa = cos(angle), sin(angle)
    def local(point):
        x, y = point[0] - center[0], point[1] - center[1]
        return ca * x + sa * y, -sa * x + ca * y
    for i, (a, b) in enumerate(pairwise(points)):
        dz = b[2] - a[2]
        if dz:
            lo, hi = sorted((grade + sign * max_grade - a[2]) / dz for sign in (-1, 1))
            lo, hi = max(0, lo), min(1, hi)
        elif abs(a[2] - grade) <= max_grade:
            lo, hi = 0, 1
        else:
            continue
        if lo > hi:
            continue
        uv, end = local(a), local(b)
        direction = tuple(v - u for u, v in zip(uv, end))
        cuts = sorted({lo, hi} | {t for u, d, e in zip(uv, direction, extent) if d
                                  for t in ((e - u) / d, (-e - u) / d) if lo < t < hi})
        # Inside each interval the same rectangle boundaries are closest. Project onto
        # those boundaries; use distance to the footprint center to break flat ties.
        for start, stop in pairwise(cuts if len(cuts) > 1 else cuts * 2):
            mid = (start + stop) / 2
            active = [(u - clamp(u + d * mid, -e, e), d) for u, d, e in zip(uv, direction, extent)
                      if abs(u + d * mid) > e]
            if not any(abs(d) > 1e-9 for _, d in active):
                active = list(zip(uv, direction))
            norm = sum(d * d for _, d in active)
            t = clamp(-sum(u * d for u, d in active) / norm, start, stop) if norm else start
            u, v = lerp(uv, end, t)
            dx, dy = max(0, abs(u) - extent[0]), max(0, abs(v) - extent[1])
            distance = hypot(dx, dy)
            if distance <= max_horizontal:
                point = lerp(a, b, t)
                yield (round(distance, 9), hypot(u, v), abs(point[2] - grade)), i, t, point


def native_spans(raw, graph, road_tools, position):
    """Map every reproducible published in-region edge to its exact 3D sample span."""
    nodes = {n['id']: [n['x'], n['y']] for n in graph['nodes']}
    breaks = defaultdict(dict)
    for node in nodes:
        if isinstance(node, str):
            segment, i = map(int, node.split(':'))
            breaks[segment][i] = node
    j = 0
    for segment, road in enumerate(raw['roads']):
        points = road['points']
        if not all(map(road_tools['inside'], points)):
            continue
        ids = {0: road['from'], len(points) - 1: road['to']} | breaks[segment]
        for first, last in pairwise(sorted(ids)):
            span = points[first:last+1]
            shape = list(map(position, road_tools['simplify'](span)))
            if shape[0] == shape[-1]:
                continue
            edge = graph['edges'][j]
            a, b = ids[first], ids[last]
            if (edge['from'], edge['to'], edge['metres']) != (a, b, round(sum(dist(x, y) for x, y in pairwise(span)) / 100, 2)) or shape != [nodes[a], *edge.get('via', []), nodes[b]]:
                raise ValueError(f"{raw['region']}: native span does not reproduce road edge {j}")
            yield j, segment, first, span
            j += 1
    if j != len(graph['edges']):
        raise ValueError(f"{raw['region']}: native spans did not account for all road edges")


def split_edge(edge, span, cuts, position, simplify):
    """Insert distinct grade-checked native positions, conserving original edge weight."""
    lengths = [0, *accumulate(dist(a, b) for a, b in pairwise(span))]
    last_index = len(span) - 1
    def length(i, t):
        return lengths[i] + (lengths[i + 1] - lengths[i]) * t if t else lengths[i]
    ordered = [(0, 0, span[0], edge['from']), *sorted(cuts), (last_index, 0, span[-1], edge['to'])]
    weights = [round(edge['metres'] * length(i, t) / lengths[-1] * 100) for i, t, _, _ in ordered]
    children = []
    for ((i, _, a, start), (j, t, b, end)), (left, right) in zip(pairwise(ordered), pairwise(weights)):
        points = [a, *span[i+1:j+(t > 0)], b]
        shape = list(map(position, simplify(points)))
        if left >= right or shape[0] == shape[-1]:
            raise ValueError(f'zero-length roadside split {start} / {end}')
        child = {k: v for k, v in edge.items() if k != 'via'} | {'from': start, 'to': end, 'metres': (right - left) / 100}
        if len(shape) > 2:
            child['via'] = shape[1:-1]
        children.append(child)
    return children


def add_storage(output, regions, raw_regions, snapshot, frame, road_tools):
    def key(row):
        return tuple(row[k] for k in ('region', 'iconType', 'x', 'y'))
    original = {key(a) for a in output['access']}
    replacements, audit, rejected = {}, [], []
    offset = 0
    for region, graph in regions.items():
        raw = raw_regions[region]
        geo = frame.regions[region]
        def position(p):
            x, y = road_tools['normalized'](p)
            return [round(geo['cx'] + (x - .5) * 2 * frame.radius, 5),
                    round(geo['cy'] + (y - .5) * frame.height, 5)]
        spans = list(native_spans(raw, graph, road_tools, position))
        # Index each span by bounding box to avoid rescanning its points for every marker.
        boxes = [tuple((min(p[j] for p in span), max(p[j] for p in span)) for j in (0, 1)) for _, _, _, span in spans]
        candidates = defaultdict(list)
        refs = snapshot['regions'].get(region, {}).get('mapItems', [])
        for m in raw['markers']:
            if m['icon'] not in STORAGE_ICONS:
                continue
            x, y = road_tools['normalized'](m['point'])
            matches = [s for s in refs if s['iconType'] == m['icon'] and hypot(x - s['x'], y - s['y']) < .00001]
            if len(matches) != 1:
                continue
            marker = {k: matches[0][k] for k in ('iconType', 'x', 'y')} | {'region': region}
            if key(marker) in original:
                continue
            center, extent, _ = footprint(m)
            pad = hypot(*extent) + MAX_HORIZONTAL_CM
            best = None
            for (edge_index, segment, first, span), box in zip(spans, boxes):
                if any(hi < c - pad or lo > c + pad for (lo, hi), c in zip(box, center)):
                    continue
                for score, i, t, point in project(span, m):
                    choice = (score, edge_index, segment, first, i, t, point)
                    if best is None or choice < best:
                        best = choice
            if best is None:
                rejected.append(marker)
                continue
            _, edge_index, segment, first, i, t, point = best
            if t == 1:
                i, t = i + 1, 0
            candidates[edge_index].append((i, t, point, marker, m, segment, first))
        for edge_index, rows in candidates.items():
            base_edge = output['edges'][offset + edge_index]
            span = spans[edge_index][-1]
            used = [(0, 0, span[0], base_edge['from']), (len(span) - 1, 0, span[-1], base_edge['to'])]
            cuts = []
            for i, t, point, marker, m, segment, first in sorted(rows, key=lambda row: (row[0], row[1], key(row[3]))):
                # Avoid stockpile-only duplicate vertices within published resolution on
                # this edge. Never deduplicate nodes belonging to different roads.
                match = next((entry for entry in used if abs((entry[0] + entry[1]) - (i + t)) <= 1
                              and (dist(point, entry[2]) <= MIN_EDGE_CM or position(point) == position(entry[2]))), None)
                if match is None:
                    node = f'{region}:road-storage:{segment}:{first+i}:{round(t * 1_000_000_000)}'
                    x, y = position(point)
                    output['nodes'].append(dict(id=node, x=x, y=y))
                    entry = (i, t, point, node)
                    cuts.append(entry)
                    used.append(entry)
                else:
                    i, t, point, node = match
                center, extent, angle = footprint(m)
                px, py = point[0] - center[0], point[1] - center[1]
                distance = hypot(max(0, abs(cos(angle) * px + sin(angle) * py) - extent[0]),
                                 max(0, abs(-sin(angle) * px + cos(angle) * py) - extent[1]))
                dz = abs(point[2] - m['point'][2])
                if distance > MAX_HORIZONTAL_CM + 1e-6 or dz > MAX_GRADE_CM + 1e-6:
                    raise ValueError(f'{region}: roadside node outside tolerance after precision reuse')
                output['access'].append(marker | {'node': node, 'approach': 'roadside'})
                audit.append(marker | {'node': node, 'nativeSegment': segment, 'nativeSample': first + i, 'fraction': round(t, 12),
                                       'nativePointCm': [round(p, 5) for p in point], 'edge': [base_edge['from'], base_edge['to']],
                                       'horizontalMetres': round(distance / 100, 3), 'gradeDeltaMetres': round(dz / 100, 3),
                                       'reference': 'use-footprint' if m.get('use') else 'marker'})
            if cuts:
                replacements[offset + edge_index] = split_edge(base_edge, span, cuts, position, road_tools['simplify'])
        offset += len(graph['edges'])
    output['edges'] = [child for j, edge in enumerate(output['edges']) for child in replacements.get(j, [edge])]
    return dict(schemaVersion=1, atlasBuild=output['atlasBuild'], referenceWar=snapshot['warNumber'],
                maxHorizontalMetres=MAX_HORIZONTAL_CM / 100, maxGradeDeltaMetres=MAX_GRADE_CM / 100,
                originalAccessCount=len(original), splitEdgeCount=len(replacements), stops=audit, outOfTolerance=rejected)
