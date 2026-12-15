import unittest
from pathlib import Path
from runpy import run_path

from scipy.cluster.hierarchy import DisjointSet

compiler = run_path(str(Path(__file__).with_name('map-rail-transit.py')))
load, root, pair = (compiler[k] for k in ('load', 'ROOT', 'pair'))


class RailTransitTest(unittest.TestCase):
    def test_primary_stop_keeps_its_spur_when_a_border_is_added(self):
        grid = [{'kind': 'terrain', 'from': 'stop', 'to': p, 'metres': 20} for p in ('bank', 'border')]
        primary = {'stop': 'stop'}
        final = {**primary, 'border': 'border'}
        keep = compiler['transit']['tiered_corridors'](grid, primary, final, set(), {'border'})
        self.assertEqual(keep, grid)

    def test_compression_preserves_both_gauges(self):
        data = load(root / 'rail-transit.json')
        self.assertEqual(compiler['build'](root), data)
        terminals = {n['id'] for n in data['nodes']}
        allowed = run_path(str(Path(__file__).with_name('map-rail-ground.py')))['ground_filter'](load(root / 'rail-ground.json'))
        grid = []
        for file in load(root / 'manifest.json')['regions'].values():
            for e in load(root / file)['edges']:
                if allowed(*pair(e)):
                    grid.append(pair(e))
        for large in (False, True):
            def components(edges):
                graph = DisjointSet(terminals)
                for a, b in edges:
                    graph.add(a)
                    graph.add(b)
                    graph.merge(a, b)
                return {frozenset(group & terminals) for group in graph.subsets() if not group.isdisjoint(terminals)}

            common = [pair(e) for e in data['edges'] if e['kind'] == 'terrain' or large]
            self.assertEqual(components(common), components(common + grid))
        self.assertTrue(all(':road' not in node and ':deck:' not in node for node in terminals))
        self.assertTrue(all(a['node'] in terminals for a in data['access']))
        self.assertEqual([e for e in data['edges'] if e['kind'] == 'rail'], load(root / 'rail-bridges.json')['edges'])


if __name__ == '__main__':
    unittest.main()
