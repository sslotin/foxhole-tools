#!/usr/bin/env python3
"""Compile an assumed-built rail network, independent of truck roads and their bridges."""
import argparse
import json
from pathlib import Path
from runpy import run_path

transit = run_path(str(Path(__file__).with_name('map-terrain-transit.py')))
load, pair, ROOT = (transit[k] for k in ('load', 'pair', 'TERRAIN'))


def build(root):
    manifest = load(root / 'manifest.json')
    ground = load(root / 'rail-ground.json')
    allowed = run_path(str(Path(__file__).with_name('map-rail-ground.py')))['ground_filter'](ground)
    bridges = load(root / 'rail-bridges.json')
    stops = [load(root / name) for name in ('approaches.json', 'rail-frontages.json')]
    borders = load(root / 'borders.json')
    local = [*stops, load(root / 'links.json')]
    if any((d['schemaVersion'], d['atlasBuild']) != (1, manifest['atlasBuild']) for d in [ground, bridges, borders, *local]):
        raise ValueError('incompatible rail inputs')
    nodes = {n['id']: n for data in [*stops, bridges] for n in data['nodes']}
    access = [row for data in stops for row in data['access']]
    edges = [e for data in local for e in data['edges'] if allowed(*pair(e))]
    central, additional = transit['border_tiers'](borders)
    edges.extend(e for e in central if allowed(*pair(e)))
    for e in bridges['edges']:
        if e['kind'] != 'rail' or e['vehicles'] != ['big-train-forward'] or not any(':rail-deck:' in p for p in pair(e)):
            raise ValueError('unexpected railway bridge edge')
        edges.append(e)
    primary_linked = {p for e in edges for p in pair(e)}
    edges.extend(e for e in additional if allowed(*pair(e)))
    final_linked = {p for e in edges for p in pair(e)}
    stop_nodes = {a['node'] for a in access}
    primary = {p: p for p in primary_linked | stop_nodes}
    final = {p: p for p in final_linked | stop_nodes}
    for region, name in manifest['regions'].items():
        shard = load(root / name)
        if shard['region'] != region or shard['atlasBuild'] != manifest['atlasBuild']:
            raise ValueError(f'{region}: incompatible terrain shard')
        nodes.update((n['id'], n) for n in shard['nodes'])
        grid = [e for e in shard['edges'] if e['kind'] == 'terrain' and
                all(':surface:' in p for p in pair(e)) and allowed(*pair(e))]
        edges.extend(transit['tiered_corridors'](grid, primary, final, primary_linked, final_linked))
    used = {p for e in edges for p in pair(e)}
    if len(set(map(pair, edges))) != len(edges):
        raise ValueError('duplicate rail edge')
    # The local pick mask only admits checked regular grid pairs. All irregular
    # connectors and gauge-specific spans are explicit edges in this asset.
    return dict(schemaVersion=1, atlasBuild=manifest['atlasBuild'], regions=ground['regions'],
                nodes=[nodes[p] for p in sorted(used)], edges=edges,
                access=[a for a in access if a['node'] in used])


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--terrain', type=Path, default=ROOT)
    cli.add_argument('--output', type=Path, required=True)
    args = cli.parse_args()
    result = build(args.terrain)
    args.output.write_text(json.dumps(result, separators=(',', ':'), allow_nan=False) + '\n')
    print(len(result['nodes']), 'nodes;', len(result['edges']), 'edges;', len(result['access']), 'stops')
