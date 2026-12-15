#!/usr/bin/env python3
import unittest
from pathlib import Path
from runpy import run_path

import numpy as np

compiler = run_path(str(Path(__file__).with_name('map-bridges.py')))
existing_crossing = compiler['existing_crossing']
candidates = compiler['candidates']
connector = compiler['connector']
deck_profile = compiler['deck_profile']
approaches = compiler['approximate_approaches']
choose = compiler['choose_approximate']
identity = lambda p: p
profile = np.linspace(-1000, 1000, 201), np.zeros(201)
wide = np.full((2, len(profile[0])), 200)


def road(i, start, end, points):
    return i, {'from': start, 'to': end}, np.array(points)


class BridgeEvidence(unittest.TestCase):
    def test_existing_native_crossing_keeps_shared_control_points(self):
        left = road(3, 10, 11, [[-1050, 0, 0], [0, 0, 0]])
        right = road(4, 11, 12, [[0, 0, 0], [1050, 0, 0]])
        unrelated = road(5, 15, 16, [[-1050, 0, -400], [1050, 0, -400]])
        self.assertEqual(existing_crossing([left, right, unrelated], identity, profile), [3, 4])
        self.assertEqual(existing_crossing([left, unrelated], identity, profile), [])
        disconnected = road(4, 50, 12, [[0, 0, 0], [1050, 0, 0]])
        self.assertEqual(existing_crossing([left, disconnected], identity, profile), [])
        parallel = road(6, 20, 21, [[-1050, 400, 0], [1050, 400, 0]])
        self.assertEqual(existing_crossing([parallel], identity, profile), [])

    def test_only_matched_opposing_approaches_with_compatible_height(self):
        left = (10, 3, np.array([[-900, 20, 0], [-1250, 25, 0]]))
        right = (11, 4, np.array([[950, -20, 0], [1300, -30, 0]]))
        low = (12, 5, np.array([[950, 10, -400], [1300, 10, -400]]))
        side = (13, 6, np.array([[950, 0, 0], [940, -350, 0]]))
        beyond = (14, 7, np.array([[1300, 0, 0], [1650, 0, 0]]))
        ends = candidates([left, right, low, side, beyond], identity, profile)
        self.assertEqual([[row[0] for row in side] for side in ends], [[10], [11]])
        route = connector([side[0] for side in ends], identity, profile)
        np.testing.assert_array_equal(route[0], left[2][0])
        np.testing.assert_array_equal(route[-1], right[2][0])

    def test_expanded_connector_uses_verified_lane_and_bounded_apron(self):
        stubs = {
            10: [(0, np.array([[-900, 160, -100], [-1400, 160, -100]]))],
            11: [(1, np.array([[1390, 0, -80], [1790, 0, -100]]))],
            12: [(2, np.array([[1510, 0, 0], [2000, 0, 0]]))],  # apron too long
            13: [(3, np.array([[1390, 0, -160], [1790, 0, -160]]))],  # apron too steep
            14: [(4, np.array([[950, 10, -400], [1400, 10, -400]]))],  # grade separated
            15: [(5, np.array([[950, 40, 0], [950, 450, 0]]))],  # road across deck axis
        }
        sides = approaches(stubs, identity, profile, wide)
        pair, route = choose(sides, profile, wide, identity)
        self.assertEqual([[a['node'] for a in s] for s in sides], [[10], [11]])
        self.assertEqual(pair[1]['apron'], 390)
        self.assertEqual(pair[1]['station'], 1000)
        np.testing.assert_array_equal(route[0], stubs[10][0][1][0])
        np.testing.assert_array_equal(route[-1], stubs[11][0][1][0])
        narrowed = approaches(stubs, identity, profile, np.full_like(wide, 100))
        self.assertFalse(narrowed[0])

    def test_junction_requires_an_outbound_stub_and_no_road_continuing_across(self):
        stubs = {10: [(0, np.array([[-900, 0, 0], [-1300, 0, 0]])),
                      (1, np.array([[-900, 0, 0], [-900, 500, 0]]))]}
        eligible, _ = approaches(stubs, identity, profile, wide)
        self.assertEqual((eligible[0]['node'], eligible[0]['degree']), (10, 2))
        stubs[10].append((2, np.array([[-900, 0, 0], [-500, 0, 0]])))
        self.assertEqual(approaches(stubs, identity, profile, wide), [[], []])

    def test_ambiguity_only_blocks_equally_plausible_pairs(self):
        stubs = {10: [(0, np.array([[-900, 0, 0], [-1400, 0, 0]]))],
                 11: [(1, np.array([[900, 0, 0], [1400, 0, 0]]))],
                 12: [(2, np.array([[900, 20, 0], [1400, 20, 0]]))]}
        self.assertIsNone(choose(approaches(stubs, identity, profile, wide), profile, wide, identity))
        stubs[12][0][1][:, 1] = 160
        pair, _ = choose(approaches(stubs, identity, profile, wide), profile, wide, identity)
        self.assertEqual([a['node'] for a in pair], [10, 11])

    def test_surveyed_mesh_gap_does_not_make_one_continuous_deck(self):
        transform = {'t': [0, 0, 0], 'r': [0, 0, 0], 's': [1, 1, 1]}
        span = [[-1000, -150, 0], [-1000, 150, 0], [1000, 150, 0], [1000, -150, 0]]
        mesh = {'vertices': span, 'indices': [0, 1, 2, 0, 2, 3]}
        parts = [{'mesh': 'span', 'transform': transform}]
        x, z = deck_profile(parts, {'span': mesh}, False)
        self.assertGreater(np.ptp(x), 1900)
        self.assertEqual(np.ptp(z), 0)
        left = [[min(x, -150), y, z] for x, y, z in span]
        right = [[max(x, 150), y, z] for x, y, z in span]
        both = {'vertices': left+right, 'indices': mesh['indices'] + [i+4 for i in mesh['indices']]}
        x, _ = deck_profile(parts, {'span': both}, False)
        self.assertGreater(x[0], 0) if x[-1] > 0 else self.assertLess(x[-1], 0)


if __name__ == '__main__':
    unittest.main()
