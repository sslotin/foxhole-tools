from math import pi
import unittest
from pathlib import Path
from runpy import run_path

world = run_path(str(Path(__file__).with_name('map-road-world.py')))
Border, approach, agrees, unique_pairs = (world[name] for name in ('Border', 'approach', 'agrees', 'unique_pairs'))
project, split_edge = (world['STORAGE_TOOLS'][name] for name in ('project', 'split_edge'))


def candidate(points, side=1, kept=False, segment=0):
    return approach(Border((side, 0), (0, 0), 20), tuple(points), start=1, end=2, segment=segment, endpoint=-1,
                    fully_inside=kept, inside=lambda p: p[0] * side <= 1e-8 and abs(p[1]) <= 20)


class RoadBorders(unittest.TestCase):
    def test_clips_native_span_and_interpolates_elevation(self):
        a = candidate([(-5, 0, 0), (-1, 0, 0), (1, 0, .4)])
        b = candidate([(5, 0, .2), (1, 0, .2), (-.5, 0, .2)], side=-1)
        self.assertEqual(a.span, ((-5, 0, 0), (-1, 0, 0), (0, 0, .2)))
        self.assertTrue(agrees(a, b))

    def test_existing_tiny_inset_is_never_extended(self):
        here = [(-5, 0, 0), (-.37, 0, 0)]
        inset = candidate(here, kept=True)
        other = candidate([(5, 0, 0), (-1, 0, 0)], side=-1)
        self.assertIsNone(candidate(here))
        self.assertIsNone(candidate([(-5, 0, 0), (-.5, 0, 0)], kept=True))
        self.assertFalse(inset.clipped)
        self.assertEqual(inset.portal, here[-1])
        self.assertTrue(agrees(inset, other))
        other_inset = candidate([(5, 0, 0), (.1, 0, 0)], side=-1, kept=True)
        self.assertFalse(agrees(inset, other_inset))

    def test_does_not_link_parallel_displaced_or_grade_separated_roads(self):
        a = candidate([(-5, 0, 0), (1, 0, 0)])
        for b in [candidate([(5, 0, .31), (-1, 0, .31)], side=-1),
                  candidate([(5, .76, 0), (-1, .76, 0)], side=-1),
                  candidate([(5, -8, 0), (.25, -.25, 0), (-.25, .25, 0)], side=-1)]:
            self.assertIsNotNone(b)
            self.assertFalse(agrees(a, b))

    def test_ignores_corner_and_reentering_splines_and_ambiguous_pairs(self):
        self.assertIsNone(candidate([(-5, 18, 0), (1, 18, 0)]))
        self.assertIsNone(candidate([(-5, 0, 0), (.5, 0, 0), (-.2, 0, 0), (1, 0, 0)]))
        a = candidate([(-5, 0, 0), (1, 0, 0)])
        b = candidate([(5, 0, 0), (-1, 0, 0)], side=-1)
        c = candidate([(5, .1, 0), (-1, .1, 0)], side=-1, segment=1)
        self.assertEqual(unique_pairs([a], [b, c]), ([], 2))


class RoadsideStorage(unittest.TestCase):
    def test_projects_to_rotated_footprint_and_prefers_its_center_when_tied(self):
        marker = {'point': (0, 0, 0), 'use': {'center': (0, 0, 0), 'extent': (40, 10, 4), 'angle': pi / 2}}
        score, i, fraction, point = min(project([(25, -100, 0), (25, 100, 0)], marker))
        self.assertAlmostEqual(score[0], 15)
        self.assertEqual((i, fraction, point), (0, .5, (25, 0, 0)))
        self.assertEqual(list(project([(25, -100, 0), (25, 100, 0)], marker, max_horizontal=14)), [])

    def test_constrains_grade_before_minimizing_horizontal_distance(self):
        marker = {'point': (0, 0, 0)}
        self.assertEqual(list(project([(-50, 0, 500), (50, 0, 500)], marker)), [])
        score, i, fraction, point = min(project([(0, 0, 400), (100, 0, 0)], marker))
        self.assertEqual((score[0], i, fraction, point), (25, 0, .25, (25, 0, 300)))

    def test_multiple_projections_split_only_the_source_edge_and_conserve_weight(self):
        base = {'from': 'a', 'to': 'b', 'metres': 5.13, 'kind': 'road', 'via': [[50, 0]]}
        span = [(0, 0, 0), (0, 200, 30), (200, 200, 20)]
        cuts = [(1, .5, (100, 200, 25), 'y'), (0, .5, (0, 100, 15), 'x')]
        pieces = split_edge(base, span, cuts, lambda p: list(p[:2]), lambda p: p)
        self.assertEqual([(e['from'], e['to']) for e in pieces], [('a', 'x'), ('x', 'y'), ('y', 'b')])
        self.assertEqual(sum(round(e['metres'] * 100) for e in pieces), 513)
        self.assertEqual(pieces[1]['via'], [[0, 200]])


if __name__ == '__main__':
    unittest.main()
