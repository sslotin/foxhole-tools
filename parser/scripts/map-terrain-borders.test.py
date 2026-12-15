#!/usr/bin/env python3
from itertools import pairwise
from math import dist
from os import environ
from pathlib import Path
from runpy import run_path
from types import SimpleNamespace
import unittest

import numpy as np

compiler = run_path(str(Path(__file__).with_name('map-terrain-borders.py')))
ROOT, W, H, PIXEL, SHAPE, ORIGIN = (compiler[k] for k in ('ROOT', 'W', 'H', 'PIXEL', 'SHAPE', 'ORIGIN'))
load, mask, profiles, compatible, lanes, in_hex, touched_cells = (
    compiler[k] for k in ('load', 'mask', 'profiles', 'compatible', 'lanes', 'in_hex', 'touched_cells'))


class DryBorders(unittest.TestCase):
    def test_inland_buffer_is_not_itself_a_crossing(self):
        region = SimpleNamespace(dry=np.ones(SHAPE, bool), height=np.zeros(SHAPE))
        cut = np.array([[0, -H/2]])
        normal = np.array([0, 1])
        approach, seam, z = profiles(region, cut, normal)
        self.assertTrue(approach[0] and seam[0])
        region.dry[0, W//4] = False
        approach, seam, _ = profiles(region, cut, normal)
        self.assertTrue(approach[0])
        self.assertFalse(seam[0])
        region.dry[0, W//4] = True
        region.dry[3, W//4] = False
        self.assertFalse(profiles(region, cut, normal)[0][0])
        region.dry[3, W//4] = True
        region.height[2, W//4] = 1
        self.assertFalse(profiles(region, cut, normal)[0][0])
        self.assertFalse(compatible(z, z + .51)[0])
        self.assertFalse(compatible(np.array([[0, -.6]]), np.array([[.3, .9]]))[0])

    def test_spread_and_minimum_width(self):
        self.assertEqual(list(lanes(np.array([1, 1, 1, 1, 0, 1], bool))), [])
        self.assertEqual(list(lanes(np.ones(5, bool))), [[2]])
        centres = [lane[0] for lane in lanes(np.ones(501, bool))]
        self.assertEqual(len(centres), 4)
        self.assertTrue(all(b-a > 100 for a, b in pairwise(centres)))

    def test_long_opening_fills_grid_gaps_but_never_skips_a_seam_veto(self):
        def side(name, y, depth):
            region = compiler['Region'].__new__(compiler['Region'])
            region.center = np.array([0, y])
            region.dry = np.ones(SHAPE, bool)
            region.height = np.zeros(SHAPE)
            xs = range(-480, 481, 40)
            region.ids = [f'{name}:surface:{x},{depth}' for x in xs]
            region.tree = compiler['cKDTree']([(x, depth) for x in xs])
            return region

        a, b = side('north', 0, 920), side('south', H, -920)
        tiers, edges = zip(*compiler['crossings'](a, b, np.ones(2)))
        self.assertEqual(tiers, (True,) * 4 + (False,) * 21)
        pairs = {(e['from'], e['to']) for e in edges}
        self.assertEqual(len(edges), len(pairs))
        self.assertEqual(pairs, set(zip(a.ids, b.ids)))
        # The sustained inland run is unchanged, but this strip is not dry at the cut.
        b.dry[0, W//4-20:W//4+21] = False
        checked = list(compiler['crossings'](a, b, np.ones(2)))
        self.assertTrue(checked)
        self.assertTrue(all(abs(e['via'][1][0]) > 40 for _, e in checked))

    def test_join_rejects_a_step_hidden_by_average_grade(self):
        region = compiler['Region'].__new__(compiler['Region'])
        region.dry = np.ones(SHAPE, bool)
        region.height = np.zeros(SHAPE)
        region.ids = ['node']
        region.tree = compiler['cKDTree']([(0, -905)])
        inset, normal = np.array([0, -933]), np.array([0, 1])
        self.assertEqual(region.join(inset, normal, 0), ('node', 28))
        region.height[12, W//4] = 1
        self.assertIsNone(region.join(inset, normal, 0))

    def test_published_links(self):
        routing = ROOT / 'public/map/terrain-routing'
        atlas = load(routing.parent / 'atlas.json')
        data = load(Path(environ.get('BORDER_FILE', routing / 'borders.json')))
        self.assertEqual((data['schemaVersion'], data['atlasBuild']), (1, '26986104'))
        geo = atlas['geometry']
        scale = np.array([W/geo['hexWidth'], H/geo['hexHeight']])
        regions = {r['id']: r for r in atlas['regions']}
        masks, nodes = {}, {}
        for name, filename in load(routing / 'manifest.json')['regions'].items():
            shard = load(routing / filename)
            masks[name] = mask(shard['dryMask'])
            if 'blockedMask' in shard:
                masks[name] &= ~mask(shard['blockedMask'])
            nodes.update(compiler['terrain_nodes'](shard, geo, regions[name]))
        seen, pairs = set(), set()
        for edge in data['edges']:
            self.assertEqual((edge['kind'], edge['borderCrossings']), ('terrain', 1))
            keys = edge['from'], edge['to']
            self.assertNotIn(frozenset(keys), seen)
            seen.add(frozenset(keys))
            a, b = [key.split(':')[0] for key in keys]
            pairs.add((a, b))
            q, r = (regions[a]['grid'][k]-regions[b]['grid'][k] for k in ('q', 'r'))
            self.assertEqual(max(abs(q), abs(r), abs(q+r)), 1)
            start, cut, end = np.array(edge['via'])
            length = 0
            for name, ident, inset in ((a, keys[0], start), (b, keys[1], end)):
                centre = np.array([regions[name]['cx'], regions[name]['cy']])
                point = nodes[ident]
                local, seam = (inset-centre)*scale, (cut-centre)*scale
                self.assertAlmostEqual(max(abs(seam[1])/(H/2), 2*abs(seam[0])/W + abs(seam[1])/H), 1, places=7)
                self.assertAlmostEqual(dist(local, seam), 12, places=5)
                length += dist(point, local) + dist(local, seam)
                for x, y in touched_cells(point, local) | touched_cells(local, seam):
                    if in_hex(x*PIXEL-ORIGIN[0], y*PIXEL-ORIGIN[1]):
                        self.assertTrue(masks[name][y, x], (ident, x, y))
            self.assertGreaterEqual(edge['metres']+.006, length)
            self.assertLess(edge['metres'], length*1.051+.006)
        self.assertTrue({('TheFingersHex', 'TyrantFoothillsHex'), ('OnyxHex', 'WrestaHex'),
                         ('OnyxHex', 'ReaversPassHex'), ('GutterHex', 'PariPeakHex'),
                         ('OlavisWakeHex', 'PariPeakHex')} <= pairs)
        self.assertNotIn(('TempestIslandHex', 'TheFingersHex'), pairs)


if __name__ == '__main__':
    unittest.main()
