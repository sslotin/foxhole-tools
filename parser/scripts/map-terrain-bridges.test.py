from collections import Counter
from itertools import product
from pathlib import Path
from runpy import run_path
import unittest

import numpy as np

compiler = run_path(str(Path(__file__).with_name('map-terrain-bridges.py')))
grid, load, world = (compiler[k] for k in ('grid', 'load', 'MAP'))


class TerrainBridgesTest(unittest.TestCase):
    def test_modular_lane_requires_a_continuous_drivable_top(self):
        survey = run_path(str(Path(__file__).with_name('map-terrain-supports.py')))
        a, b = np.array([0.,0.,5.]), np.array([10.,0.,5.])

        def slab(x, length, y=0, z=5):
            transform = dict(t=[0,0,0], r=[0,0,0], s=[1,1,1])
            part = dict(box=[length*50,200,50], transform=dict(transform,t=[100*x,100*y,100*z-50]))
            return next(survey['surfaces'](dict(transform=transform, parts=[part]), {}))

        lane = survey['supported']
        self.assertTrue(lane(np.concatenate([slab(2.5,5),slab(7.5,5)]),a,b))
        self.assertFalse(lane(np.concatenate([slab(2,4),slab(8,4)]),a,b))  # water gap
        self.assertFalse(lane(np.concatenate([slab(5,10),slab(6,.5,z=6)]),a,b))  # parapet
        self.assertFalse(lane(slab(5,10,y=1.5),a,b))  # unsupported shoulder
        self.assertFalse(lane(slab(5,10,z=2),a,b))  # surface below the road
        self.assertFalse(lane(slab(5,10),a,b+[0,0,4]))

    def test_bends_follow_supported_modules_not_the_chord(self):
        survey = run_path(str(Path(__file__).with_name('map-terrain-supports.py')))
        a, bend, b = np.array([[0.,0.,0.],[8.,0.,0.],[8.,8.,0.]])
        skin = np.array([[[-2,-2,0],[10,-2,0],[10,2,0]],[[-2,-2,0],[10,2,0],[-2,2,0]],
                         [[6,-2,0],[10,-2,0],[10,10,0]],[[6,-2,0],[10,10,0],[6,10,0]]])
        self.assertIsNone(survey['dam_path'](skin, [], a, b))
        np.testing.assert_equal(survey['dam_path'](skin, [bend], a, b), [a,bend,b])

    def test_buried_ramp_must_meet_contiguous_supported_ground(self):
        x = np.arange(301)/10
        side = np.column_stack((x, np.ones_like(x), x/5-1))
        dry = np.ones(grid['DIMS'], dtype=bool)
        height = np.zeros_like(dry, dtype=float)
        landing = compiler['landing']
        self.assertEqual(landing(side, dry, height), 50)
        self.assertIsNone(landing(side, dry, height-2))
        self.assertIsNone(landing(side, dry, height+6))
        dry[grid['cell']((2, 1))[::-1]] = False
        self.assertIsNone(landing(side, dry, height))

    def test_convex_below_span_does_not_establish_a_deck_collision(self):
        hull = list(product([-100, 100], [-100, 100], [-100, 100]))
        source = {'placements': [{'hulls': [hull]}]}
        span = np.array([[-.1, 0, 0], [0, 0, 0], [.1, 0, 0]])
        self.assertFalse(compiler['clear_deck'](span, source))
        self.assertTrue(compiler['clear_deck'](span+[0, 0, 2], source))

    def test_overlapping_ramps_need_a_common_axis_and_grade(self):
        x = np.arange(301)/10
        ramp = np.column_stack((x, np.ones_like(x), np.zeros_like(x)))
        opposite = ramp*[-1,1,1]+[8,0,0]
        overlap = compiler['overlap']
        self.assertEqual(overlap(ramp, {'b':opposite}), (45, ('b',0)))
        self.assertIsNone(overlap(ramp, {'b':opposite+[0,1,0]}))
        self.assertIsNone(overlap(ramp, {'b':opposite+[0,0,1]}))

    def test_road_transfer_requires_unique_aligned_grade_compatible_stub(self):
        x = np.arange(301)/10
        ramp = np.column_stack((x, np.ones_like(x), np.zeros_like(x)))
        clear = np.ones(grid['DIMS'], dtype=bool)
        transfer = compiler['on_deck']
        path = np.array([[5.,1,0],[1.,1,0]])
        self.assertEqual(transfer(ramp, {'a':(path,None)}, clear, [])[0], 60)
        self.assertIsNone(transfer(ramp, {'a':(path,None),'b':(path,None)}, clear, []))
        for bad in (path[::-1], path+[0,0,4], path+[0,2,0], path-[12,0,0]):
            self.assertIsNone(transfer(ramp, {'a':(bad,None)}, clear, []))
        clear[grid['cell']((5,1))[::-1]] = False
        self.assertIsNone(transfer(ramp, {'a':(path,None)}, clear, []))

    def test_stone_approach_needs_intervening_aligned_placements(self):
        x = np.arange(301)/10
        ramp = np.column_stack((x, np.ones_like(x), np.zeros_like(x)))
        clear = np.ones(grid['DIMS'], dtype=bool)
        transfer = compiler['on_deck']
        path = np.array([[-16.,1,0],[-20.,1,0]])
        stubs = {'road':(path,None)}
        boxes = [dict(kind='BridgeStoneBox_C',origin=[x,100,-270]) for x in (-540,-1280)]
        self.assertEqual(transfer(ramp,stubs,clear,boxes)[0], 0)
        self.assertIsNone(transfer(ramp,stubs,clear,boxes[:1]))
        boxes[1]['origin'][0] = -1800
        self.assertIsNone(transfer(ramp,stubs,clear,boxes))
        boxes[1]['origin'] = [-1280,400,-270]
        self.assertIsNone(transfer(ramp,stubs,clear,boxes))

    def test_no_dry_ground_means_no_landing_or_stage(self):
        x = np.arange(301)/10
        ramp = np.column_stack((x, np.ones_like(x), np.zeros_like(x)))
        wet = np.zeros(grid['DIMS'], dtype=bool)
        self.assertIsNone(compiler['bank'](ramp,wet,wet.astype(float),{'a':(-10,1)}))
        self.assertIsNone(compiler['stage']({'id':'test'},{},ramp[0,:2],np.array([-1,0]),wet,{}))

    def test_published_spans_are_surveyed_and_join_existing_grids(self):
        routing = world/'terrain-routing'
        data = load(routing/'decks.json')
        audit = load(world/'bridges/audit.json')
        self.assertEqual((data['schemaVersion'], data['atlasBuild']), (1, audit['atlasBuild']))
        surveyed = {(a['region'], a['actor']): a['deckMetres'] for a in audit['actors']
                    if a['status'] in compiler['PENDING'] and a['class'] in compiler['bridge']['INTACT_DECKS']}
        ids = {n['id'] for n in data['nodes']}
        self.assertEqual(len(ids), len(data['nodes']))
        regions = {k.split(':')[0] for k in ids}
        grid_ids, joins = set(), []
        links = load(routing/'links.json')['edges']
        road, dry = Counter(), Counter()
        for name in regions:
            shard = load(routing/f'{name}.json')
            nodes = {n['id'] for n in shard['nodes']}
            grid_ids.update(nodes)
            joins.extend(shard['edges'])
        frontage = load(routing/'approaches.json')
        existing = {n['id'] for n in frontage['nodes']}
        self.assertFalse(existing & ids)
        self.assertEqual(len(ids-grid_ids), len(ids))
        native = {n['id'] for n in load(world/'road-world/graph.json')['nodes']}
        graph = grid['Components'](ids | grid_ids | existing | native)
        for e in [*joins, *links]:
            if e['from'] in grid_ids and e['to'] in grid_ids:
                graph.join(e['from'], e['to'])
        before = len(graph.size)-len(ids)
        for edge in data['edges']:
            a, b = edge['from'], edge['to']
            region, kind, actor, side = a.split(':')
            self.assertEqual((kind, b.split(':')[0]), ('deck', region))
            self.assertGreater(edge['metres'], 0)
            if edge['kind'] == 'road':
                self.assertIs(edge['bridge'], True)
                self.assertEqual((side, b), ('0', f'{region}:deck:{actor}:1'))
                # A modeled bank blend can add a little 3D length.
                self.assertLessEqual(edge['metres'], surveyed[region, actor]+.5)
                road.update((a, b))
            else:
                self.assertEqual(edge['kind'], 'terrain')
                self.assertNotIn('bridge', edge)
                dry.update((a, b))
            graph.join(a, b)
        expected = {f'{r}:deck:{a}:{j}' for r,a in surveyed for j in (0,1)}
        self.assertEqual(road, Counter(expected))
        self.assertEqual(len(expected), 2*74)
        self.assertTrue(all(':frontage:' in k and dry[k] for k in ids-expected))
        self.assertEqual(len(ids-expected), 7)
        for e in data['supports']:
            self.assertEqual((e['kind'], e['bridge']), ('road', True))
            self.assertIn(e['to'], native)
            if e['structure'] == 'dam':
                self.assertIn(e['from'], expected)
                self.assertFalse(dry[e['from']])  # no transfer to a buried ramp
                dry.update([e['from']])
            else:
                self.assertIn(e['from'], native)
        supported = Counter(sum(bool(dry[f'{r}:deck:{a}:{j}']) for j in (0,1)) for r,a in surveyed)
        self.assertEqual(supported, {2:62, 1:9, 0:3})
        self.assertEqual(graph.root('GodcroftsHex:frontage:82,-459'), graph.root('GodcroftsHex:surface:-80,-480'))
        self.assertEqual(graph.root('ViperPitHex:road:15842'), graph.root('ViperPitHex:road:15829'))
        self.assertGreaterEqual(before-len(graph.size), 15)
        self.assertEqual(graph.root('DeadLandsHex:surface:-240,-160'), graph.root('DeadLandsHex:surface:-240,-40'))


if __name__ == '__main__':
    unittest.main()
