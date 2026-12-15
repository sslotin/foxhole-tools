#!/usr/bin/env python3
import base64
import math
from pathlib import Path
from runpy import run_path
import unittest

import numpy as np

compiler = run_path(str(Path(__file__).with_name('map-terrain-routing.py')))
pilot = compiler['pilot']
load, ROOT, W, H = (pilot[k] for k in ('load', 'ROOT', 'W', 'H'))
GRID_W, GRID_H = W // 2 + 1, H // 2 + 1
MAP = ROOT / 'public/map'
ASSETS = MAP / 'terrain-routing'


def mask(raw, field='dryMask'):
    if field == 'blockedMask' and field not in raw:
        return np.zeros((GRID_H, GRID_W), dtype=bool)
    bits = base64.b64decode(raw[field], validate=True)
    assert len(bits) == (GRID_W * GRID_H + 7) // 8
    decoded = np.unpackbits(np.frombuffer(bits, dtype=np.uint8), bitorder='little')
    assert not decoded[GRID_W * GRID_H:].any()
    return decoded[:GRID_W * GRID_H].reshape(GRID_H, GRID_W)


def sample(dry, x, y):
    return dry[np.rint((y+H/2)/2).astype(int), np.rint((x+W/2)/2).astype(int)]


class TerrainOverlay(unittest.TestCase):
    def test_tilt_projection_inverts_xy_instead_of_sampling_from_yaw_only(self):
        c, s = math.cos(.001), math.sin(.001)
        pitch = np.array([[c,0,-s], [0,1,0], [s,0,c]])
        z = np.array([[5., 8., 11.], [6., 9., 12.], [7., 10., 13.]])
        source = np.array([.5, 1.5, 8.])
        world = pitch @ source
        x = np.array([[world[0], -2], [world[0], 3]])
        y = np.full((2,2), world[1])
        sampled = pilot['tilted_tile'](z, x, y, pitch, 1, 1, 2)
        np.testing.assert_allclose(sampled[:,0], world[2], atol=.00001)
        self.assertTrue(np.isnan(sampled[:,1]).all())
        with self.assertRaisesRegex(ValueError, 'single-valued'):
            pilot['tilted_tile'](z * 1000, x, y, pitch, 1, 1, 2)

    def test_all_atlas_regions_have_only_checked_grid_and_shared_road_edges(self):
        atlas = load(MAP / 'atlas.json')
        published = load(MAP / 'road-world/graph.json')
        manifest = load(ASSETS / 'manifest.json')
        self.assertEqual(manifest['schemaVersion'], 1)
        self.assertEqual(manifest['atlasBuild'], atlas['source']['buildId'])
        self.assertEqual(set(manifest['regions']), {r['id'] for r in atlas['regions']})
        roads = {n['id']: (n['x'],n['y']) for n in published['nodes']}
        regions_with_joins = 0
        for r in atlas['regions']:
            region = r['id']
            with self.subTest(region=region):
                file = manifest['regions'][region]
                self.assertEqual(file, f'{region}.json')
                raw = load(ASSETS / file)
                self.assertEqual((raw['schemaVersion'], raw['atlasBuild'], raw['region']), (1, manifest['atlasBuild'], region))
                self.assertFalse('access' in raw)
                dry = mask(raw)
                blocked = mask(raw, 'blockedMask')
                self.assertFalse((dry & blocked).any())
                grid = {}
                frame = pilot['Shard'](atlas, [region], 'terrain')
                for n in raw['nodes']:
                    prefix = f'{region}:surface:'
                    self.assertTrue(n['id'].startswith(prefix))
                    p = tuple(map(int,n['id'][len(prefix):].split(',')))
                    self.assertTrue(all(v % 40 == 0 for v in p))
                    self.assertTrue(sample(dry, *p))
                    self.assertLess(math.dist(frame.world(region, p), (n['x'], n['y'])), .00001)
                    grid[n['id']] = p
                self.assertEqual(len(grid), len(raw['nodes']))
                self.assertTrue(grid)
                joins, pairs, connected = set(), set(), set()
                for e in raw['edges']:
                    a, b = e['from'], e['to']
                    self.assertEqual(set(e), {'from','to','metres','kind'})
                    self.assertEqual(e['kind'], 'terrain')
                    self.assertIn(b, grid)
                    self.assertNotEqual(a,b)
                    self.assertNotIn((b,a), pairs)
                    pairs.add((a,b))
                    connected.add(b)
                    if a in grid:
                        p, q = grid[a], grid[b]
                        xy = math.dist(p,q)
                        self.assertTrue(math.isclose(xy,40) or math.isclose(xy,40*math.sqrt(2)))
                        connected.add(a)
                    else:
                        self.assertTrue(a.startswith(f'{region}:road:'))
                        self.assertNotIn(a, joins)
                        p, q = frame.local(region, roads[a]), grid[b]
                        xy = math.dist(p,q)
                        self.assertTrue(.3 <= xy <= 36)
                        joins.add(a)
                    self.assertTrue(xy-.0051 <= e['metres'] < xy+4)
                    n = math.ceil(xy / 2)
                    # Match the published segment's native-frame sampling, including nearest-sample ties.
                    t = np.arange(n+1)
                    x, y = p[0]+(q[0]-p[0])*t/n, p[1]+(q[1]-p[1])*t/n
                    self.assertTrue(sample(dry, x, y).all(), (a, b))
                self.assertEqual(connected, set(grid))
                self.assertEqual(len(pairs), len(raw['edges']))
                regions_with_joins += bool(joins)
        self.assertEqual(regions_with_joins, 43)

    def test_authored_mountains_remove_old_flat_ground_and_crossing_edges(self):
        witnesses = {
            'SableportHex': ((-40, -160), (400, 800), (440, 840), (80, -560)),
            'CallahansPassageHex': ((-360, 240), (-600, -360), (-640, -320), (80, 320)),
            'BasinSionnachHex': ((480, 880), (480, 720), (520, 760), (320, 920)),
            'ReaversPassHex': ((-400, 920), (-720, 40), (-680, 80), (80, 880)),
        }
        for region, (top, a, b, grade) in witnesses.items():
            with self.subTest(region=region):
                raw = load(ASSETS / f'{region}.json')
                blocked = mask(raw, 'blockedMask')
                dry = mask(raw)
                node = lambda p: f'{region}:surface:{p[0]},{p[1]}'
                self.assertTrue(sample(blocked, *top))
                self.assertFalse(sample(dry, *top))
                nodes = {n['id'] for n in raw['nodes']}
                self.assertNotIn(node(top), nodes)
                self.assertLessEqual({node(a), node(b), node(grade)}, nodes)
                self.assertTrue(any(e['to'] == node(grade) and ':road:' in e['from'] for e in raw['edges']))
                pairs = {(e['from'], e['to']) for e in raw['edges']}
                self.assertNotIn((node(a), node(b)), pairs)
                self.assertNotIn((node(b), node(a)), pairs)
                chain = np.linspace(a, b, 61)
                self.assertTrue(sample(blocked, *chain.T).any())

    def test_mountain_road_overlap_requires_interior_at_road_height(self):
        from scipy.spatial import ConvexHull
        hull = ConvexHull(np.array([[x,y,z] for x in [-2, 2] for y in [-2, 2] for z in [2, 8]]))
        road_hit = compiler['mountains']['road_hit']
        def road(y, z):
            return road_hit(hull.equations, np.array([-4, y, z]), np.array([4, y, z]))
        self.assertEqual(road(0, 3), [0, 0, 3])
        self.assertIsNone(road(0, 9))  # surveyed deck above a projected obstruction
        self.assertIsNone(road(1.95, 4))  # grazing overlap is insufficient confirmation
        self.assertIsNone(road(3, 4))  # a road cut beside the cliff is genuine

    def test_road_exclusion_manifest_references_exact_edges(self):
        manifest = load(ASSETS / 'manifest.json')
        world = load(MAP / 'road-world/graph.json')
        bridges = load(MAP / 'bridges/manifest.json')
        pairs = {(e['from'], e['to']) for e in world['edges'] + bridges['edges']}
        exclusions = manifest['roadExclusions']
        self.assertTrue(all(set(e) == {'from', 'to'} for e in exclusions))
        keys = [(e['from'], e['to']) for e in exclusions]
        self.assertEqual(keys, sorted(set(keys)))
        self.assertLessEqual(set(keys), pairs)
        self.assertEqual(keys, [
            ('PariPeakHex:road:5609', 'PariPeakHex:road:5514'),
            ('StemaLandingHex:road:7274', 'StemaLandingHex:road:7343'),
        ])

    def test_pilots_cannot_restore_legacy_mountain_shortcuts(self):
        manifest = load(ASSETS / 'manifest.json')
        atlas = load(MAP / 'atlas.json')
        vetoes = manifest['pilotExclusions']
        self.assertEqual(vetoes, compiler['pilot_exclusions'](atlas, manifest, ASSETS))
        self.assertEqual({name: len(rows) for name, rows in vetoes.items()}, {
            'land.json': 2506, 'westgate.json': 83, 'deadlands.json': 669, 'callahans-passage.json': 1612,
        })
        self.assertIn({'from': 'SableportHex:surface:400,800', 'to': 'SableportHex:surface:440,840'}, vetoes['land.json'])
        self.assertIn({'from': 'CallahansPassageHex:surface:-600,-360', 'to': 'CallahansPassageHex:surface:-640,-320'}, vetoes['callahans-passage.json'])

    def test_inland_ground_and_coastal_water_are_not_interchangeable(self):
        sableport = mask(load(ASSETS / 'SableportHex.json'))
        oarbreaker = mask(load(ASSETS / 'OarbreakerHex.json'))
        self.assertTrue(sample(sableport, 0, 40))
        self.assertFalse(sample(sableport, -600, 300))
        self.assertFalse(sample(oarbreaker, 328, -240))

    def test_attached_water_volume_vetoes_ground_the_art_mask_alone_would_accept(self):
        reavers = mask(load(ASSETS / 'ReaversPassHex.json'))
        stlican = mask(load(ASSETS / 'StlicanShelfHex.json'))
        self.assertFalse(sample(reavers, 670, -89))
        self.assertFalse(sample(stlican, -244, 61))


if __name__ == '__main__':
    unittest.main()
