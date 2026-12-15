from itertools import pairwise
from math import dist
from pathlib import Path
from runpy import run_path
import unittest

import numpy as np
from scipy.ndimage import label

links = run_path(str(Path(__file__).with_name('map-terrain-links.py')))
ROOT = links['ROOT']
WORLD = ROOT/'public/map'
TERRAIN = WORLD/'terrain-routing'


class TerrainLinksTest(unittest.TestCase):
    def test_pixel_path_does_not_cut_a_corner_or_take_an_unbounded_detour(self):
        mask = np.array([[True, False], [False, True]])
        self.assertIsNone(links['pixel_path'](mask, (0, 0), (1, 1), 10))
        mask = np.array([[True, True, True], [True, False, True], [True, False, True]])
        self.assertIsNone(links['pixel_path'](mask, (0, 2), (2, 2), 11))
        self.assertEqual(links['pixel_path'](mask, (0, 2), (2, 2), 12),
                         [(0, 2), (0, 1), (0, 0), (1, 0), (2, 0), (2, 1), (2, 2)])

    def test_flood_finds_a_winding_corridor_from_a_different_anchor(self):
        mask = np.ones((5, 6), bool)
        mask[1:, 3] = False
        mask[0, 0] = False
        starts = [(0, 4), (2, 1)]
        targets = [(4, 1), (5, 4)]
        self.assertEqual(links['flood_path'](mask, starts, targets),
                         [(2, 1), (2, 0), (3, 0), (4, 0), (4, 1)])
        mask[0, 2] = False  # only a diagonal corner contact remains
        self.assertIsNone(links['flood_path'](mask, starts, targets))
        self.assertIsNone(links['flood_path'](np.ones((1, 500), bool), [(0, 0)], [(499, 0)]))

    def test_coverage_counts_only_the_requested_patch_not_a_nearby_bank(self):
        audit = run_path(str(Path(__file__).with_name('map-terrain-links-audit.py')))
        labels = np.zeros(links['DIMS'], dtype=int)
        labels[0, :22] = 1
        labels[2, :22] = 2
        # First 21 samples (0 through 40 m), no second-bank or wrapped cells.
        self.assertEqual(audit['coverage'](labels, 1, [links['point']((0, 0))]), 21)
        self.assertEqual(audit['coverage'](labels, 1, []), 0)

    def test_smoothing_preserves_land_around_a_hole(self):
        mask = np.ones(links['DIMS'], dtype=bool)
        point = links['point']
        start, end = point((546, 473)), point((550, 473))
        mask[473, 548] = False
        self.assertFalse(links['is_dry'](mask, start, end))
        route = links['dry_path'](mask, start, end, 16)
        self.assertGreater(len(route), 2)
        self.assertEqual((route[0], route[-1]), (start, end))
        # Independently check the emitted shape against its excluded pixel's
        # continuous bounding box, not merely its centre.
        for a, b in pairwise(route):
            self.assertFalse(intersects_cell(a, b, point((548, 473))))

    def test_checked_in_overlay_is_dry_and_joins_existing_components(self):
        atlas = links['load'](WORLD/'atlas.json')
        manifest = links['load'](TERRAIN/'manifest.json')
        data = links['load'](TERRAIN/'links.json')
        geo = atlas['geometry']
        regions = {r['id']: r for r in atlas['regions']}
        grouped = {}
        self.assertEqual((data['schemaVersion'], data['atlasBuild']), (1, atlas['source']['buildId']))
        for e in data['edges']:
            frm, to = e['from'].split(':'), e['to'].split(':')
            self.assertEqual((frm[0], frm[1], to[1], e['kind']), (to[0], 'surface', 'surface', 'terrain'))
            grouped.setdefault(frm[0], []).append(e)
        self.assertGreater(len(grouped), 40)
        for r in regions:
            edges = grouped.get(r, [])
            shard = links['load'](TERRAIN/manifest['regions'][r])
            nodes = {n['id']: (n['x'], n['y']) for n in shard['nodes']}
            components = links['Components'](nodes)
            for e in shard['edges']:
                if e['kind'] == 'terrain' and e['from'] in nodes and e['to'] in nodes:
                    components.join(e['from'], e['to'])
            dry = links['decode'](shard['dryMask'])
            if 'blockedMask' in shard:
                dry &= ~links['decode'](shard['blockedMask'])
            before = len(components.size)
            for e in edges:
                a, b = e['from'], e['to']
                shape = [links['local'](regions[r], geo, q) for q in (nodes[a], *e.get('via', []), nodes[b])]
                metres = sum(dist(p, q) for p, q in pairwise(shape))
                self.assertAlmostEqual(metres, e['metres'], delta=.00501)
                self.assertLessEqual(metres, links['MAX_CORRIDOR'])
                self.assertTrue(components.join(a, b), e)
                for p, q in pairwise(shape):
                    self.assertTrue(links['in_hex'](*p) and links['in_hex'](*q), e)
                    x0, y0 = links['cell']((min(p[0], q[0]), min(p[1], q[1])))
                    x1, y1 = links['cell']((max(p[0], q[0]), max(p[1], q[1])))
                    for y in range(max(y0-1, 0), min(y1+2, dry.shape[0])):
                        for x in range(max(x0-1, 0), min(x1+2, dry.shape[1])):
                            if not dry[y, x]:
                                self.assertFalse(intersects_cell(p, q, links['point']((x, y))), e)
            self.assertEqual(len(components.size), before-len(edges))

            # Compare the resulting graph to independent four-way flood labels,
            # not just the presence of a connector or one edge at a storage.
            labels, _ = label(dry)
            roots = {}
            for name in nodes:
                x, y = map(int, name.split(':')[-1].split(','))
                i, j = links['cell']((x, y))
                # Coarse y lies exactly between raster rows. A one-sided dry
                # endpoint cannot witness a supercover-safe new connector.
                if dry[j, i] and dry[j+1, i]:
                    root = components.root(name)
                    self.assertEqual(roots.setdefault(labels[j, i], root), root, name)


def intersects_cell(a, b, center):
    # Slab intersection with the closed square; independent of touched_cells.
    start, end = 0., 1.
    for first, last, mid in zip(a, b, center):
        delta = last-first
        lo, hi = mid-1., mid+1.
        if abs(delta) < 1e-12:
            if not lo <= first <= hi:
                return False
        else:
            e, l = sorted(((lo-first)/delta, (hi-first)/delta))
            start, end = max(start, e), min(end, l)
    return start <= end


if __name__ == '__main__':
    unittest.main()
