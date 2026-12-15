#!/usr/bin/env python3
from base64 import b64decode
from itertools import pairwise
import json
import os
from math import dist, pi
from pathlib import Path
from runpy import run_path
import unittest

import numpy as np

compiler = run_path(str(Path(__file__).with_name('map-terrain-approaches.py')))
ROOT, W, H = (compiler[k] for k in ('ROOT', 'W', 'H'))
best_stop, dry_at_grade, match_markers, nearest_box_point, terrain_nodes, touched_cells = (
    compiler[k] for k in ('best_stop', 'dry_at_grade', 'match_markers', 'nearest_box_point', 'terrain_nodes', 'touched_cells'))


class SurveyedRoadExits(unittest.TestCase):
    def setUp(self):
        self.section = dict(vertices=[[-400,-100,150], [400,-100,150], [-400,100,150], [400,100,150]],
                            indices=[0,1,2, 1,3,2])
        a, b = [0, 0, 50], [900, 0, 50]
        self.raw = dict(region='R', roads=[{'from': 7, 'to': 8, 'points': [a,b]}])
        self.survey = dict(region='R', sections={'raised': self.section}, roads=[dict(points=[a,b], ends=[
            dict(position=p, mesh='raised', basis=[1,1,1], scale=None, roll=-pi/2, offset=None,
                 tangent=dict(X=1,Y=0,Z=0)) for p in (a,b)])])
        self.dry = np.ones((H//2+1, W//2+1), dtype=bool)
        self.heights = np.full(self.dry.shape, 2.)

    def test_require_complete_flat_mesh_section_and_unique_xyz_match(self):
        def levels():
            return list(compiler['surveyed_levels'](self.raw, self.survey, 'R'))
        self.assertEqual(levels(), [('R:road:7', (0,0,.5), 2.), ('R:road:8', (9,0,.5), 2.)])
        self.section['indices'] = [0,1,2]
        self.assertEqual(levels(), [])  # missing far section, despite correct bounding box
        self.section['indices'] += [1,3,2]
        self.section['vertices'][2][2] = 100
        self.assertEqual(levels(), [])
        self.section['vertices'][2][2] = 150
        self.survey['roads'][0]['ends'][0]['roll'] = 0
        self.assertEqual(len(levels()), 1)
        self.survey['roads'].append(self.survey['roads'][0])
        self.assertEqual(levels(), [])
        self.survey['roads'].pop()
        self.survey['roads'][0]['points'][0] = [0,0,49]
        self.assertEqual(levels(), [])

    def test_no_grade_jump_wet_corner_missing_height_or_steep_interior(self):
        def length(a=(0,1), b=(6,7), level=2.):
            return compiler['spur_length'](a,b,level,self.dry,self.heights)
        self.assertAlmostEqual(length(), 72**.5)
        self.assertIsNone(length(level=3.1))
        self.assertIsNone(length((0,1), (.6,1), 2.4))
        self.assertIsNone(length((0,1), (37,1)))
        i, j = W//4, H//4+1
        self.dry[j,i+1] = False
        self.assertIsNone(length())
        self.dry[j,i+1] = True
        for h in (np.nan, 3.):
            self.heights[j,i+2] = h
            self.assertIsNone(length((0,1), (8,1)))

    def test_sparse_joins_respect_existing_exits_exclusions_and_required_mask(self):
        a, b = 'R:road:7', 'R:road:8'
        roads = dict(nodes=[dict(id=a,x=0,y=0),dict(id=b,x=9,y=0)],
                     edges=[{'from':a,'to':b,'metres':9}])
        shard = dict(edges=[], blockedMask='present')
        def exits(excluded=()):
            return [edge['from'] for edge, _ in compiler['road_spurs'](
                dict(id='R',cx=0,cy=0), dict(hexWidth=W,hexHeight=H), roads, shard,
                {'R:surface:0,10': (0,10)}, self.dry, self.heights, self.raw, self.survey, set(excluded))]
        self.assertEqual(exits(), [a])
        self.assertEqual(exits([a,b]), [])
        shard['edges'].append({'from':b,'to':'R:surface:0,10'})
        self.assertEqual(exits(), [])
        del shard['blockedMask']
        with self.assertRaisesRegex(ValueError, 'mountain'):
            exits()


class GroundsideStops(unittest.TestCase):
    def test_native_rotated_footprint_and_inside_node(self):
        use = dict(center=(100, 200, 300), extent=(400, 200, 100), angle=pi/2)
        np.testing.assert_allclose(nearest_box_point((6, 9), use), (3, 6))
        self.assertEqual(nearest_box_point((1, 5), use), (1, 5))

    def test_corner_and_grid_boundary_cells_are_not_skipped(self):
        i, j = W//4, H//4
        # x=0 is a raster sample; y=1 is a sample (the centered H span is odd).
        self.assertEqual(touched_cells((0, 1), (2, 3)), {(i, j+1), (i+1, j+1), (i, j+2), (i+1, j+2)})
        self.assertEqual(touched_cells((1, 1), (1, 3)), {(i, j+1), (i+1, j+1), (i, j+2), (i+1, j+2)})

    def test_entire_segment_must_be_dry_and_at_compatible_grade(self):
        dry = np.ones((H//2+1, W//2+1), dtype=bool)
        heights = np.zeros(dry.shape)
        a, b = (-4, 1), (4, 1)
        self.assertTrue(dry_at_grade(a, b, dry, heights, 0))
        dry[H//4+1, W//4] = False
        self.assertFalse(dry_at_grade(a, b, dry, heights, 0))
        dry[H//4+1, W//4] = True
        heights[H//4+1, W//4] = 3.01
        self.assertFalse(dry_at_grade(a, b, dry, heights, 0))
        heights[H//4+1, W//4] = np.nan
        self.assertFalse(dry_at_grade(a, b, dry, heights, 0))

    def test_nearest_wet_approach_is_rejected_without_moving_the_node(self):
        dry = np.ones((H//2+1, W//2+1), dtype=bool)
        heights = np.zeros(dry.shape)
        use = dict(center=(0, 100, 300), extent=(100, 100, 100), angle=0)
        actor = dict(point=(0, 100, 0), use=use)
        points = {'closer-wet': (8, 1), 'farther-dry': (-30, 1), 'out-of-range': (-40, 1)}
        dry[H//4+1, W//4+2] = False
        gap, ident, point, target = best_stop(points, actor, dry, heights)
        self.assertEqual((gap, ident, point, target), (29, 'farther-dry', (-30, 1), (-1, 1)))
        dry[H//4+1, W//4-3] = False
        self.assertIsNone(best_stop(points, actor, dry, heights))

    def test_public_marker_match_requires_one_native_actor_with_use_box(self):
        actor = dict(point=(0, 0, 100), icon=33, use=dict(center=(0, 0, 0)))
        rows = {(33, .5, .5): [], (52, .5, .5): [], (33, .51, .5): []}
        matched = {key: match for key, _, match in match_markers({'storage': [actor]}, rows)}
        self.assertIs(matched[(33, .5, .5)], actor)
        self.assertIsNone(matched[(52, .5, .5)])
        self.assertIsNone(matched[(33, .51, .5)])
        self.assertIsNone(next(match_markers({'storage': [actor, actor]}, {(33, .5, .5): []}))[2])
        self.assertIsNone(next(match_markers({'storage': [dict(actor, use=None)]}, {(33, .5, .5): []}))[2])

    def test_apron_path_cannot_cut_wet_corners_excessive_slopes_or_use_the_wrong_bank(self):
        dry = np.zeros((H//2+1, W//2+1), dtype=bool)
        heights = np.full(dry.shape, 2.)
        actor = dict(name='port', point=(0, 0, 0), use=dict(center=(0, 2003, 296), extent=(2000, 900, 385), angle=0))
        path = compiler['frontage_path']
        points = {'surface': (0, 56)}
        i, j = W//4, (H//2+55)//2
        dry[j:j+2,i] = True
        dry[j-1,i+1] = True
        # No diagonal shortcut into the closer cell, and no virtual edge
        # from a valid stop through the remaining, unmodeled gap.
        gap, length, line, node = path(points, actor, dry, heights)
        self.assertAlmostEqual(gap, 55-compiler['APRON_FRONT'])
        self.assertEqual((length, line, node), (1, [(0, 55), (0, 56)], 'surface'))
        dry[j-1,i] = True
        self.assertEqual(path(points, actor, dry, heights)[2][0], (0, 53))
        heights[j-1,:] = 3.
        self.assertEqual(path(points, actor, dry, heights)[2][0], (0, 55))
        heights.fill(20.)
        self.assertIsNone(path(points, actor, dry, heights))
        heights.fill(2.)
        dry[j+1,i] = False  # one side of the existing grid endpoint is wet
        self.assertIsNone(path(points, actor, dry, heights))
        dry[H//4:H//4+2,i] = True
        self.assertIsNone(path({'surface': (0, 0)}, actor, dry, heights))

    def test_published_rows_are_unique_pinned_markers_and_exact_connected_grid_nodes(self):
        geometry = ROOT / 'public/map'
        routing = geometry / 'terrain-routing'
        read = lambda path: json.loads(path.read_text())
        manifest = read(routing / 'manifest.json')
        approaches = read(Path(os.environ.get('APPROACHES', routing / 'approaches.json')))
        atlas = read(geometry / 'atlas.json')
        snapshot = read(geometry / 'snapshot.json')
        self.assertEqual(approaches['schemaVersion'], 1)
        self.assertEqual(approaches['atlasBuild'], atlas['source']['buildId'])
        self.assertEqual(set(approaches), {'schemaVersion', 'atlasBuild', 'access', 'nodes', 'edges'})
        markers = {(region, m['iconType'], m['x'], m['y']) for region, row in snapshot['regions'].items()
                   for m in row['mapItems'] if m['iconType'] in compiler['STORAGE_ICONS']}
        regions = {r['id']: r for r in atlas['regions']}
        nodes, seen = {}, set()
        frontage = {n['id']: n for n in approaches['nodes']}
        self.assertEqual(len(frontage), len(approaches['nodes']))
        for ident, n in frontage.items():
            region, kind, local = ident.split(':')
            self.assertEqual(kind, 'frontage')
            x, y = map(int, local.split(','))
            self.assertEqual(n['x'], round(regions[region]['cx']+x*atlas['geometry']['hexWidth']/W, 5))
            self.assertEqual(n['y'], round(regions[region]['cy']+y*atlas['geometry']['hexHeight']/H, 5))
        for row in approaches['access']:
            fields = {'region', 'iconType', 'x', 'y', 'node', 'approach'}
            if row['iconType'] == 52:
                fields.add('gapMetres')
                self.assertTrue(0 <= row['gapMetres'] <= compiler['MAX_GAP'])
                self.assertIn(row['node'], frontage)
            self.assertEqual(set(row), fields)
            self.assertEqual(row['approach'], 'groundside')
            region = row['region']
            key = (region, row['iconType'], row['x'], row['y'])
            self.assertIn(key, markers)
            self.assertNotIn(key, seen)
            seen.add(key)
            if region not in nodes:
                shard = read(routing / manifest['regions'][region])
                nodes[region] = terrain_nodes(shard, atlas['geometry'], regions[region])
            self.assertTrue(row['node'].startswith(region + ':'))
            if row['iconType'] != 52:
                self.assertIn(row['node'], nodes[region])
        roads = read(geometry / 'road-world/graph.json')
        road_stops = {(a['region'], a['iconType'], a['x'], a['y']) for a in roads['access']}
        self.assertFalse(markers - seen - road_stops)
        road_nodes = {n['id']: n for n in roads['nodes']}
        excluded = {e[k] for e in manifest['roadExclusions'] for k in ('from', 'to')}
        exits = set()
        self.assertEqual({row['node'] for row in approaches['access'] if row['iconType'] == 52},
                         {e['from'] for e in approaches['edges'] if ':frontage:' in e['from']})
        self.assertEqual(set(frontage), {e[k] for e in approaches['edges'] for k in ('from', 'to') if ':frontage:' in e[k]})
        for edge in approaches['edges']:
            self.assertEqual(edge['kind'], 'terrain')
            region = edge['from'].split(':')[0]
            self.assertTrue(edge['to'].startswith(region + ':'))
            shard = read(routing / manifest['regions'][region])
            if region not in nodes:
                nodes[region] = terrain_nodes(shard, atlas['geometry'], regions[region])
            self.assertTrue(edge['to'] in nodes[region] or edge['to'] in frontage)
            dry = b64decode(shard['dryMask'])
            blocked = b64decode(shard.get('blockedMask', ''))
            if ':road:' in edge['from']:
                self.assertTrue(blocked)
                self.assertNotIn(edge['from'], excluded | exits)
                exits.add(edge['from'])
                self.assertIn(edge['to'], nodes[region])
                self.assertFalse(any(edge['from'] in (e['from'], e['to']) for e in shard['edges']))
                self.assertEqual(set(edge), {'from','to','metres','kind'})
            def local(ident):
                if ':road:' in ident:
                    n = road_nodes[ident]
                    return ((n['x']-regions[region]['cx'])*W/atlas['geometry']['hexWidth'],
                            (n['y']-regions[region]['cy'])*H/atlas['geometry']['hexHeight'])
                return tuple(map(int, ident.split(':')[-1].split(',')))
            via = [(round((x-regions[region]['cx'])*W/atlas['geometry']['hexWidth']),
                    round((y-regions[region]['cy'])*H/atlas['geometry']['hexHeight'])) for x,y in edge.get('via', [])]
            path = [local(edge['from']), *via, local(edge['to'])]
            length = sum(dist(a,b) for a,b in pairwise(path))
            self.assertGreater(length, 0)
            self.assertTrue(length-.005 <= edge['metres'] <= length*(1+compiler['pilot']['GRADE']**2)**.5+.005)
            for a,b in pairwise(path):
                for i,j in touched_cells(a,b):
                    bit = j*(W//2+1)+i
                    self.assertTrue(dry[bit//8] & (1 << bit%8), (edge, i, j))
                    self.assertFalse(blocked and blocked[bit//8] & (1 << bit%8))


if __name__ == '__main__':
    unittest.main()
