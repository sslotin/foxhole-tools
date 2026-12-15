#!/usr/bin/env python3
"""Keep terrain connections through unloaded hexes without shipping the whole grid on hover."""
import argparse
import heapq
import json
from collections import defaultdict
from pathlib import Path

from scipy.cluster.hierarchy import DisjointSet

MAP = Path(__file__).resolve().parents[2] / 'public/map'
TERRAIN = MAP / 'terrain-routing'


def load(path):
    return json.loads(path.read_bytes())


def pair(e):
    return tuple(sorted((e['from'], e['to'])))


def corridors(edges, terminals, linked=None):
    # Multi-source Dijkstra assigns every reachable grid vertex to its nearest
    # road component, storage stop or border end. Retain the shortest witnessed
    # corridor across each touching pair of territories, not a straight chord.
    graph = defaultdict(list)
    for i, edge in enumerate(edges):
        a, b = pair(edge)
        assert edge['kind'] == 'terrain' and not edge.get('oneWay') and not edge.get('borderCrossings')
        for u, v in ((a, b), (b, a)):
            graph[u].append((v, round(edge['metres'] * 100), i))
    owner = {node: terminals[node] for node in graph if node in terminals}
    cost = dict.fromkeys(owner, 0)
    queue = [(0, node) for node in owner]
    heapq.heapify(queue)
    previous = {}
    while queue:
        d, node = heapq.heappop(queue)
        if d != cost[node]:
            continue
        for other, length, i in graph[node]:
            if other not in cost or d + length < cost[other]:
                owner[other] = owner[node]
                cost[other] = d + length
                previous[other] = node, i
                heapq.heappush(queue, (d + length, other))
    best = {}
    for i, edge in enumerate(edges):
        a, b = pair(edge)
        if owner.get(a) == owner.get(b):
            continue
        key = tuple(sorted((owner[a], owner[b])))
        candidate = (cost[a] + round(edge['metres'] * 100) + cost[b], i)
        if key not in best or candidate < best[key]:
            best[key] = candidate
    keep = set()
    for _, i in best.values():
        keep.add(i)
        for node in pair(edges[i]):
            while node in previous:
                node, edge_index = previous[node]
                keep.add(edge_index)
    result = [edges[i] for i in sorted(keep)]
    if linked is not None:
        # A rail stop may be the only terminal on an island. Preserve one
        # incident edge even if the other tier also finds a way to the stop.
        used = linked | {node for edge in result for node in pair(edge)}
        for edge in edges:
            if any(p in terminals and p not in used for p in pair(edge)):
                result.append(edge)
                used.update(pair(edge))
    return result


def border_tiers(borders):
    edges = borders['edges']
    count = borders.get('primaryCount', len(edges))
    if type(count) is not int or not 0 <= count <= len(edges):
        raise ValueError('invalid primary border count')
    return edges[:count], edges[count:]


def tiered_corridors(grid, primary, final, primary_linked=None, final_linked=None):
    # Extra terminals split existing Dijkstra territories. Recomputing only the
    # finer partition preserves connectivity but can discard faster corridors.
    keep = corridors(grid, primary, primary_linked)
    seen = {pair(e) for e in keep}
    for edge in corridors(grid, final, final_linked):
        if pair(edge) not in seen:
            keep.append(edge)
            seen.add(pair(edge))
    return keep


def build(root):
    manifest = load(root / 'manifest.json')
    world = load(MAP / 'road-world/graph.json')
    bridges = load(MAP / 'bridges/manifest.json')
    approaches = load(root / 'approaches.json')
    borders = load(root / 'borders.json')
    links = load(root / 'links.json')
    decks = load(root / 'decks.json')
    for data in (world, bridges, approaches, borders, links, decks):
        assert data['schemaVersion'] == 1 and data['atlasBuild'] == manifest['atlasBuild']
    roads = DisjointSet(n['id'] for n in world['nodes'])
    excluded = set(map(pair, manifest['roadExclusions']))
    for edge in world['edges'] + bridges['edges']:
        if pair(edge) not in excluded:
            roads.merge(*pair(edge))
    primary = {node: roads[node] for node in roads}
    for row in approaches['access']:
        primary[row['node']] = row['node']
    central, additional = border_tiers(borders)
    local = defaultdict(list)
    primary_edges = [*central, *links['edges'], *decks['edges']]
    extra_edges = [*additional, *decks.get('supports', [])]
    for edge in approaches.get('edges', []):
        road_join = any(':road:' in p or ':road-storage:' in p for p in pair(edge))
        (extra_edges if road_join else primary_edges).append(edge)
    for edge in primary_edges:
        for node in pair(edge):
            primary[node] = node
    final = primary.copy()
    for edge in extra_edges:
        for node in pair(edge):
            final[node] = node
    for edge in links['edges'] + approaches.get('edges', []) + decks['edges'] + decks.get('supports', []):
        region = edge['from'].split(':')[0]
        assert edge['to'].startswith(region + ':')
        local[region].append(edge)
    edges = list(borders['edges'])
    for edge in edges:
        assert edge['kind'] == 'terrain' and edge['borderCrossings'] == 1
    nodes = {n['id']: n for n in approaches.get('nodes', []) + decks['nodes']}
    for region, name in manifest['regions'].items():
        shard = load(root / name)
        assert shard['region'] == region and shard['atlasBuild'] == manifest['atlasBuild']
        nodes.update((n['id'], n) for n in shard['nodes'])
        edges.extend(local[region])
        edges.extend(tiered_corridors(shard['edges'], primary, final))
    used = {node for edge in edges for node in pair(edge) if node not in roads}
    assert len(edges) == len(set(map(pair, edges)))
    return dict(schemaVersion=1, atlasBuild=manifest['atlasBuild'],
                nodes=[nodes[node] for node in sorted(used)], edges=edges)


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--terrain', type=Path, default=TERRAIN)
    cli.add_argument('--output', type=Path, default=TERRAIN / 'transit.json')
    args = cli.parse_args()
    result = build(args.terrain)
    args.output.write_text(json.dumps(result, separators=(',', ':')) + '\n')
    print(len(result['nodes']), 'terrain transit nodes;', len(result['edges']), 'edges')
