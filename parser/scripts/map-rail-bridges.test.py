from collections import Counter
from math import dist
from pathlib import Path
from runpy import run_path
from types import SimpleNamespace
import unittest

import numpy as np

compiler = run_path(str(Path(__file__).with_name('map-rail-bridges.py')))
grid, rail, load, routing = (compiler[k] for k in ('grid', 'rail', 'load', 'ROUTING'))


class RailwayBridgesTest(unittest.TestCase):
    def test_require_intact_rail_deck_and_unique_matching_spline(self):
        for kind in ('BPTrainBridgeABuildSite_C', 'BPDestroyedTrainBridgeC_C', 'BPDrawbridgeA_C', 'BPTrainBridgeC_C'):
            with self.assertRaises(ValueError):
                compiler['rail_heads'](dict(name='test', kind=kind, parts=[]), {})
        match = compiler['match_span']
        span = np.array([[10., 0, 0], [60., 0, 0]])
        tips = span + [0, .1, .47]
        np.testing.assert_equal(match(tips, [span[::-1]]), span)
        self.assertIsNone(match(tips, [span, span]))
        self.assertIsNone(match(tips, [span + [0, 0, 1]]))
        self.assertIsNone(match(tips, [span + [[0, 0, 0], [1, 0, 0]]]))

    def test_no_proximity_snap_or_ambiguous_ramp(self):
        chain = compiler['ramps_from']
        side = np.array([[0., 0, 0], [50., 0, 0]])
        ramp = np.array([[-22., 1, -3], [.005, 0, 0]])
        tail = np.array([[-22., 1, -3], [-40, 4, -4]])
        np.testing.assert_equal(list(chain(side, [ramp, tail])), [ramp[0], tail[1]])
        np.testing.assert_equal(list(chain(side, [ramp, tail, tail])), [ramp[0]])
        for bad in ([ramp, ramp], [ramp + [0, 0, .05]], [ramp + [.05, 0, 0]], [-ramp], [ramp*5]):
            self.assertEqual(list(chain(side, bad)), [])

    def test_cliff_below_track_is_not_a_collision_at_grade(self):
        mask = np.zeros(grid['DIMS'], bool)
        hull = [[x, y, z] for x in (-100, 100) for y in (-100, 100) for z in (0, 200)]
        def mountains():
            return {'placements': [{'hulls': [hull]}]}
        for z, clear in ((0., False), (3., True)):
            self.assertEqual(compiler['clear_chord'](mask, mountains, np.array([-10, 0, z]),
                                                     np.array([10, 0, z])), clear)

    def test_neighbor_exclusion_uses_rotated_mesh_and_buffer(self):
        unit = dict(t=[0, 0, 0], s=[1, 1, 1], r=[0, 0, 0])
        transform = dict(unit, t=[3000, 1000, 0], r=[0, 90, 0])
        actor = dict(kind='BPConcreteBridge_C', transform=transform,
                     parts=[dict(mesh='Bridge', transform=unit)])
        meshes = {'Bridge': dict(vertices=[[-1000, -200, 0], [1000, 200, 0]])}
        (_, basis, lo, hi), = compiler['road_boxes']([actor], meshes)
        for xy, blocked in (([30, 23], True), ([35, 10], True), ([37, 10], False)):
            p = basis @ xy
            self.assertEqual(np.all((lo <= p) & (p <= hi)), blocked)

    def test_island_needs_facing_ramps_and_a_dry_path(self):
        surface = SimpleNamespace(dry=np.ones(grid['DIMS'], bool), height=np.zeros(grid['DIMS']))
        region = dict(cx=0, cy=0)
        geo = dict(hexWidth=grid['W'], hexHeight=grid['H'])
        left = ('a', np.array([-10, 0, 0]), np.zeros(3))
        right = ('b', np.array([50, 0, 0]), np.array([40, 0, 0]))
        island = compiler['island']
        self.assertEqual(island(region, geo, surface, left, right)['metres'], 60.)
        self.assertIsNone(island(region, geo, surface, left, ('b', right[2], right[1])))
        surface.dry[:, grid['cell']((20, 0))[0]] = False
        self.assertIsNone(island(region, geo, surface, left, right))

    def test_approach_must_reach_dry_ground_at_grade(self):
        surface = SimpleNamespace(dry=np.ones(grid['DIMS'], bool), height=np.zeros(grid['DIMS']))
        region = dict(cx=0, cy=0)
        geo = dict(hexWidth=grid['W'], hexHeight=grid['H'])
        args = (region, geo, surface, {'grid': (40, 0)}, 'deck', np.array([-12, 0, 2]), np.zeros(3))
        approach = compiler['approach']
        self.assertEqual(approach(*args)['via'], [(0., 0.)])
        surface.dry[:, grid['cell']((20, 0))[0]] = False
        self.assertIsNone(approach(*args))
        surface.dry.fill(True)
        surface.height.fill(1.)
        self.assertIsNone(approach(*args))
        surface.height.fill(0.)
        surface.height[:, grid['cell']((20, 0))[0]:] = 2.
        self.assertIsNone(approach(*args))

    def test_published_overlay(self):
        data = load(routing/'rail-bridges.json')
        self.assertEqual((data['schemaVersion'], data['atlasBuild']), (1, '26986104'))
        ids = {n['id'] for n in data['nodes']}
        regions = {i.partition(':')[0] for i in ids}
        self.assertEqual((len(data['nodes']), len(ids), len(regions)), (150, 150, 38))
        allowed = rail['ground_filter'](load(routing/'rail-ground.json'))
        atlas = load(routing.parent/'atlas.json')
        points, connected = {}, set()
        for region in atlas['regions']:
            if region['id'] not in regions:
                continue
            shard = load(routing/f'{region["id"]}.json')
            connected.update(k for e in shard['edges'] if allowed(e['from'], e['to']) for k in (e['from'], e['to']))
            for n in data['nodes']:
                if n['id'].startswith(region['id']+':'):
                    points[n['id']] = grid['local'](region, atlas['geometry'], (n['x'], n['y']))
        spans, accesses, lengths = Counter(), Counter(), Counter()
        for edge in data['edges']:
            a, b = edge['from'], edge['to']
            self.assertEqual((edge['kind'], edge['vehicles']), ('rail', ['big-train-forward']))
            self.assertGreater(edge['metres'], 0)
            self.assertIn(a, ids)
            region, kind, actor, side = a.split(':')
            self.assertEqual(kind, 'rail-deck')
            if 'bridge' in edge:
                self.assertIs(edge['bridge'], True)
                self.assertNotIn('via', edge)
                self.assertEqual((side, b), ('0', f'{region}:rail-deck:{actor}:1'))
                self.assertAlmostEqual(dist(points[a], points[b]), edge['metres'], delta=.006)
                lengths[edge['metres']] += 1
                spans.update((a, b))
            elif b in ids:
                self.assertEqual(region, 'AllodsBightHex')
                self.assertTrue(b.startswith(region+':rail-deck:'))
                self.assertNotEqual(b.split(':')[2], actor)
                self.assertEqual(len(edge['via']), 2)
                accesses.update((a, b))
            else:
                self.assertTrue(b.startswith(region+':surface:'))
                self.assertIn(b, connected)
                self.assertGreaterEqual(len(edge['via']), 1)
                accesses[a] += 1
        self.assertEqual(lengths, {51.01: 48, 89.71: 27})
        self.assertEqual(spans, Counter(ids))
        self.assertTrue(all(n == 1 for n in accesses.values()))
        banks = Counter(accesses[e['from']]+accesses[e['to']] for e in data['edges'] if e.get('bridge'))
        self.assertEqual(banks, {2: 57, 1: 13, 0: 5})


if __name__ == '__main__':
    unittest.main()
