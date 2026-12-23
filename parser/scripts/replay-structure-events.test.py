#!/usr/bin/env python3
import json
from pathlib import Path
import runpy
from types import SimpleNamespace
import unittest
from unittest.mock import patch

log = SimpleNamespace(**runpy.run_path(str(Path(__file__).with_name('replay-structure-events.py'))))


def read(path):
    return json.loads(path.read_text())


class StructureEvents(unittest.TestCase):
    def test_exact_name_or_single_unnamed_marker_only(self):
        regions = {'A': [[.1, .2, 34], [.2, .2, 34], [.3, .2, 34], [.4, .2, 52]]}
        names = {'A': ['East Factory', 'East Factory', 'West Factory', 'West Seaport']}
        rows = [(1, 1, 'A', 34, 'East Factory', 2, 0), (2, 2, 'A', 34, 'West Factory', 1, 4),
                (3, 3, 'A', 52, 'East Seaport', 2, 0), (4, 4, 'B', 52, 'West Seaport', 1, 0)]
        self.assertEqual(log.transitions(regions, names, rows), {'A': [[2, 2, 1, 4]]})
        self.assertEqual(log.transitions(regions, None, rows), {'A': [[3, 3, 2, 0]]})
        self.assertFalse(log.transitions(regions, None, rows + [(5, 5, 'A', 52, 'West Seaport', 1, 0)]))
        self.assertFalse(log.transitions(regions, None, rows[:1]))

    def test_named_layout_never_snaps(self):
        item = {'iconType': 34, 'x': .1, 'y': .2, 'name': 'West Factory'}
        entries = [('A', [item])]
        self.assertEqual(log.marker_names(entries, {'A': [[.1, .2, 34]]}), {'A': ['West Factory']})
        with self.assertRaises(ValueError):
            log.marker_names(entries, {'A': [[.1000001, .2, 34]]})

    def test_verified_actions_and_same_second_id_order(self):
        def row(at, serial, verb, image='Seaport', actor='Wardens', code='52'):
            text = f'Hex - West Seaport was {verb} by {actor}'
            return code, str(serial), 'WARDENS', 'MapIcon' + image, text, 'WARDENS', '1', str(at)

        rows = [row(100, 1, 'Under Construction', 'SeaportWarden'),
                row(101, 3, 'Lost'), row(101, 2, 'Taken', 'SeaportWarden'),
                row(102, 4, 'Taken', 'SeaportWarden'), row(103, 5, 'Lost', actor='Colonials'),
                row(104, 6, 'Taken', 'SeaportColonial'), row(105, 7, 'Taken', 'SeaportWarden', code='56'),
                row(106, 8, 'Lost'), row(106, 9, 'Reset', actor='Someone'), row(107, 10, 'Nuked'),
                row(108, 11, 'Lost')]
        entry = {'startAt': 100, 'endAt': 107, 'anchorMs': 100000}
        regions = {'A': [[.4, .6, 52]]}
        with patch.object(log.replay, 'event_rows', return_value=rows):
            page = '<a class="mapLink" href="./?map=A&days=999">Hex</a>'
            events = log.observations(page, log.FROZEN, entry, regions, 100, 107)
            self.assertEqual(log.transitions(regions, None, events), {
                'A': [[100, 0, 1, 4], [101, 0, 0, 0], [102, 0, 1, 0], [107, 0, 0, 16]]})
        self.assertFalse(log.clock_ok(101, 2, entry, log.FROZEN, 100, 107))

    def test_published_contract(self):
        index = read(log.OUTPUT / 'manifest.json')
        self.assertEqual(index['schemaVersion'], 1)
        self.assertEqual(index['wars'].keys(), read(log.resources.PINS).keys())
        timeline = {w['id']: w for path in ('manifest.json', 'frozen/manifest.json')
                    for w in read(log.PUBLIC / path)['wars']}
        for war, meta in index['wars'].items():
            with self.subTest(war=war):
                self.assertEqual(meta['file'], war + '.json')
                data = read(log.OUTPUT / meta['file'])
                points = read(log.resources.OUTPUT / meta['file'])['regions']
                self.assertEqual((data['schemaVersion'], data['war'], data['layoutId']),
                                 (1, war, log.resources.layout_id(points)))
                self.assertEqual(sum(map(len, data['regions'].values())), meta['events'])
                for region, rows in data['regions'].items():
                    keys = [(row[0], row[1]) for row in rows]
                    self.assertEqual(keys, sorted(set(keys)))
                    scorched = set()
                    for t, i, team, flags in rows:
                        self.assertTrue(timeline[war]['startAt'] <= t <= timeline[war]['endAt'])
                        self.assertGreaterEqual(i, 0)
                        self.assertIn(points[region][i][2], log.SUFFIX)
                        self.assertIn((team, flags), {(0, 0), (0, 16), (1, 4), (2, 4), (1, 0), (2, 0)})
                        self.assertNotIn(i, scorched)
                        if flags == 16:
                            scorched.add(i)

    def test_buckler_sound_and_frozen_coverage(self):
        wc142 = read(log.OUTPUT / 'able-142.json')['regions']
        wc143 = read(log.OUTPUT / 'able-143.json')['regions']
        self.assertEqual(sum(map(len, wc142.values())), 5869)
        self.assertEqual(sum(map(len, wc143.values())), 2772)
        # Two identically named safehouses must not be assigned the single report.
        points = read(log.resources.OUTPUT / 'able-142.json')['regions']['StonecradleHex']
        hits = [points[i][2] for t, i, team, flags in wc142['StonecradleHex']
                if t == 1794932101 and flags == 16]
        self.assertCountEqual(hits, [34, 39, 84])

    def test_offline_regeneration(self):
        if not (log.resources.ROOT / log.FROZEN['archive']).is_file():
            self.skipTest('local pinned archives not present')
        result = log.build()
        self.assertEqual(result.keys(), {p.name for p in log.OUTPUT.glob('*.json')})
        for filename, payload in result.items():
            self.assertTrue((log.OUTPUT / filename).read_bytes() == log.replay.json_bytes(payload), filename)


if __name__ == '__main__':
    unittest.main()
