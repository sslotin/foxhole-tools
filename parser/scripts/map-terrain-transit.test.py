import unittest
from pathlib import Path
from runpy import run_path
from unittest.mock import patch

from scipy.cluster.hierarchy import DisjointSet

compiler = run_path(str(Path(__file__).with_name('map-terrain-transit.py')))
load, root, pair = (compiler[k] for k in ('load', 'TERRAIN', 'pair'))


class TransitTest(unittest.TestCase):
    def test_keeps_the_witness_not_a_chord(self):
        edges = [dict(kind='terrain', **{'from': a, 'to': b}, metres=cost)
                 for a, b, cost in [('a', 'b', 10), ('b', 'c', 10), ('a', 'c', 30), ('c', 'd', 1)]]
        self.assertEqual(compiler['corridors'](edges, {'a': 'road', 'c': 'stop'}), edges[:2])

    def test_extra_terminal_cannot_erase_the_primary_shortcut(self):
        grid = [{'kind': 'terrain', 'from': a, 'to': b, 'metres': length} for a, b, length in
                [('a', 'm', 2), ('m', 'b', 2), ('c', 'm', .5), ('a', 'c', 2.2), ('b', 'c', 2.2)]]
        primary = {'a': 'a', 'b': 'b'}
        final = {**primary, 'c': 'c'}
        self.assertEqual(compiler['corridors'](grid, primary), grid[:2])
        self.assertEqual(compiler['corridors'](grid, final), grid[3:])
        self.assertEqual(compiler['tiered_corridors'](grid, primary, final), grid[:2] + grid[3:])
        self.assertEqual(compiler['tiered_corridors'](grid, final, final), grid[3:])

    def test_primary_border_prefix(self):
        split = compiler['border_tiers']
        self.assertEqual(split({'edges': ['a', 'b'], 'primaryCount': 1}), (['a'], ['b']))
        for count in (-1, 3, True, 1.5):
            with self.assertRaises(ValueError):
                split({'edges': ['a', 'b'], 'primaryCount': count})

    def test_extra_exits_preserve_primary_road_component_owners(self):
        a, b = 'R:road:1', 'R:road:2'
        deck, grid = 'R:deck:span:1', 'R:surface:40,0'
        join = {'from': a, 'to': grid, 'kind': 'terrain', 'metres': 5}
        support = {'from': deck, 'to': b, 'kind': 'terrain', 'metres': 8}
        data = {
            'manifest.json': {'regions': {'R': 'R.json'}, 'roadExclusions': []},
            'graph.json': {'nodes': [{'id': a}, {'id': b}], 'edges': [{'from': a, 'to': b}]},
            'approaches.json': {'access': [], 'edges': [join]},
            'decks.json': {'nodes': [{'id': deck}], 'supports': [support]},
            'R.json': {'region': 'R', 'nodes': [{'id': grid}]},
        }

        def source(path):
            if path.parent.name == 'bridges':
                return dict(schemaVersion=1, atlasBuild='test', edges=[])
            return dict(schemaVersion=1, atlasBuild='test', edges=[]) | data.get(path.name, {})

        def check(grid_edges, primary, final):
            self.assertEqual(primary[a], primary[b])
            self.assertNotIn(grid, primary)
            self.assertNotIn(deck, primary)
            self.assertEqual(final, {node: node for node in (a, b, deck, grid)})
            return []

        build = compiler['build']
        with patch.dict(build.__globals__, load=source, tiered_corridors=check):
            self.assertEqual(build(Path('terrain'))['edges'], [join, support])

    def test_published_transit_preserves_full_network_components(self):
        transit = load(root / 'transit.json')
        self.assertEqual(compiler['build'](root), transit)
        manifest = load(root / 'manifest.json')
        roads = load(root.parent / 'road-world/graph.json')
        approaches = load(root / 'approaches.json')
        stops = {row['node'] for row in roads['access'] + approaches['access']}
        exclude = set(map(pair, manifest['roadExclusions']))
        base = [pair(e) for e in roads['edges'] + load(root.parent / 'bridges/manifest.json')['edges'] if pair(e) not in exclude]
        # Isolated stops can be local to a lazy shard. They must not acquire a
        # route off their island, and no shared road, stop or crossing can be lost.
        terminals = stops | {n['id'] for n in roads['nodes'] + transit['nodes']}

        def components(files):
            graph = DisjointSet(terminals)
            for a, b in base:
                graph.merge(a, b)
            for name in files:
                source = load(root / name)
                for edge in source['edges'] + source.get('supports', []):
                    a, b = pair(edge)
                    graph.add(a)
                    graph.add(b)
                    graph.merge(a, b)
            return {frozenset(group & terminals) for group in graph.subsets() if not group.isdisjoint(terminals)}

        self.assertEqual(components(['transit.json']), components([
            'approaches.json', 'links.json', 'borders.json', 'decks.json', *manifest['regions'].values()]))


if __name__ == '__main__':
    unittest.main()
