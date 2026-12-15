#!/usr/bin/env python3
from base64 import b64decode
from pathlib import Path
from runpy import run_path
from types import SimpleNamespace
import unittest

import numpy as np

rail = run_path(str(Path(__file__).with_name('map-rail-ground.py')))
routing, load, ground_filter = (rail[k] for k in ('ROUTING', 'load', 'ground_filter'))


class RailGround(unittest.TestCase):
    def test_grid_profile(self):
        a, b = 'R:surface:0,0', 'R:surface:40,0'
        r = SimpleNamespace(ids=[a, b], tree=SimpleNamespace(data=np.array([[0, 0], [40, 0]])),
                            dry=np.ones((946, 1093), bool), height=np.zeros((946, 1093)))

        def allowed():
            mask, _ = rail['grid_edges'](r, [{'kind': 'terrain', 'from': b, 'to': a}])
            return ground_filter(dict(schemaVersion=1, atlasBuild='26986104', regions={'R': mask}, extra=[]))(a, b)

        self.assertTrue(allowed())
        # A horizontal lattice edge touches two raster rows, not just the nearest even one.
        r.dry[473, 556] = False
        self.assertFalse(allowed())
        r.dry[:] = True
        r.height[:, 556] = 1  # a steep interior rise despite matching endpoints
        self.assertFalse(allowed())
        r.height[:, 556] = np.nan
        self.assertFalse(allowed())
        for slope, expected in ((.176, True), (.177, False)):
            r.height[:] = slope*np.arange(1093)*2
            self.assertEqual(allowed(), expected)

    def test_extras_follow_via_and_both_halves_of_border(self):
        regions = {name: SimpleNamespace(dry=np.ones((946, 1093), bool), height=np.zeros((946, 1093)))
                   for name in ('R', 'S')}
        frame = SimpleNamespace(local=lambda region, p: p)
        a, b = 'R:surface:-40,0', 'S:surface:40,0'
        nodes = {a: (-40, 0), b: (40, 0)}
        e = {'kind': 'terrain', 'borderCrossings': 1, 'from': a, 'to': b, 'via': [(-12, 8), (0, 8), (12, 8)]}

        def status():
            return rail['extra_status'](e, frame, regions, nodes)

        self.assertEqual(status(), 'allowed')
        regions['S'].dry[476, 550] = False
        self.assertEqual(status(), 'wet')
        regions['S'].dry[:] = True
        regions['S'].height[:] = 1
        self.assertEqual(status(), 'grade')

    def test_road_joins_are_not_rail_candidates(self):
        grid = 'R:surface:40,0'
        stop = {'from': 'R:frontage:14,3', 'to': grid, 'kind': 'terrain'}
        joins = [{'from': 'R:road:1', 'to': grid, 'kind': 'terrain'},
                 {'from': grid, 'to': 'R:road:2', 'kind': 'terrain'}]
        self.assertEqual(list(rail['rail_candidates']([*joins, stop])), [stop])

    def test_published_allowlist(self):
        data = load(routing/'rail-ground.json')
        files = load(routing/'manifest.json')['regions']
        self.assertEqual(set(data['regions']), set(files))
        allowed = ground_filter(data)
        for bad in ('AcrithiaHex:road:1', 'AcrithiaHex:surface:00,0', 'Unknown:surface:0,0', 'AcrithiaHex:surface:1,0'):
            self.assertFalse(allowed(bad, 'AcrithiaHex:surface:40,0'))
        total = count = 0
        for name, file in files.items():
            present = 0
            for edge in load(routing/file)['edges']:
                a, b = edge['from'], edge['to']
                if ':surface:' not in a or ':surface:' not in b:
                    self.assertFalse(allowed(a, b))
                    continue
                total += 1
                ok = allowed(a, b)
                self.assertEqual(ok, allowed(b, a))
                present += ok
            self.assertEqual(present, sum(byte.bit_count() for byte in b64decode(data['regions'][name])))
            self.assertGreater(present, 0)
            count += present
        self.assertEqual((total, count), (data['counts']['grid']['total'], data['counts']['grid']['allowed']))
        pairs = []
        for name in ('links', 'borders', 'approaches', 'rail-frontages'):
            edges = load(routing/f'{name}.json')['edges']
            candidates = list(rail['rail_candidates'](edges))
            self.assertEqual(len(candidates), data['counts'][name]['total'])
            matched = [[e['from'], e['to']] for e in edges if allowed(e['to'], e['from'])]
            self.assertTrue(all(':road' not in node for pair in matched for node in pair))
            self.assertEqual(len(matched), data['counts'][name]['allowed'])
            pairs.extend(matched)
        self.assertEqual(data['extra'], pairs)


if __name__ == '__main__':
    unittest.main()
