#!/usr/bin/env python3
import json
from pathlib import Path
import runpy
from types import SimpleNamespace
import unittest

resources = SimpleNamespace(**runpy.run_path(str(Path(__file__).with_name('replay-resources.py'))))
PINS = json.loads(resources.PINS.read_text())
INDEX = json.loads((resources.OUTPUT / 'manifest.json').read_text())
RESOURCE = {20, 21, 23, 32, 38, 40, 61, 62, 75}
INDUSTRY = {12, 17, 18, 19, 34, 39, 51, 89}
WORLD_SITES = {11, 27, 28, 33, 35, 52, 53, 84, 88, 97}


def sidecar(war):
    return json.loads((resources.OUTPUT / INDEX['wars'][war]['file']).read_text())


class HistoricalResources(unittest.TestCase):
    def test_only_pinned_wars_and_active_hexes(self):
        self.assertEqual(INDEX['schemaVersion'], 1)
        self.assertEqual(INDEX['wars'].keys(), PINS.keys())
        self.assertTrue({f'able-{n}' for n in range(119, 144)} <= PINS.keys())
        self.assertEqual({p.name for p in resources.OUTPUT.glob('*.json')},
                         {'manifest.json'} | {f'{war}.json' for war in PINS})
        shards = json.loads((resources.REPLAY / 'geography/shards.json').read_text())['wars']
        eras = json.loads((resources.REPLAY / 'geography/able.json').read_text())['eras']
        for war, pin in PINS.items():
            with self.subTest(war=war):
                row = INDEX['wars'][war]
                self.assertEqual(row['file'], f'{war}.json')
                self.assertRegex(pin['sha256'], r'^[0-9a-f]{64}$')
                self.assertNotIn('live.json', pin['file'])
                if pin['format'] == 'svg':
                    self.assertNotIn('capturedAt', row)
                    self.assertEqual(row['publishedAt'], pin['publishedAt'])
                else:
                    self.assertEqual(row['capturedAt'], pin['capturedAt'])
                data = sidecar(war)
                self.assertEqual(set(data), {'schemaVersion', 'war', 'regions'})
                self.assertEqual((data['schemaVersion'], data['war']), (1, war))
                if war.startswith('able-'):
                    n = int(war.split('-')[1])
                    era, = [e for e in eras if e['firstWar'] <= n <= e['lastWar']]
                    active = {r['id'] for r in era['regions']}
                else:
                    active = {r['id'] for r in shards[war]['regions'] if r['status'] == 'active'}
                self.assertEqual(data['regions'].keys(), active)
                icons = []
                for points in data['regions'].values():
                    self.assertEqual(len(points), len(set(map(tuple, points))))
                    for x, y, icon in points:
                        self.assertTrue(0 <= x <= 1 and 0 <= y <= 1)
                        self.assertIn(icon, RESOURCE | INDUSTRY | WORLD_SITES)
                        icons.append(icon)
                self.assertEqual(sum(i in RESOURCE for i in icons), row['resources'])
                self.assertEqual(sum(i in INDUSTRY for i in icons), row['industry'])
                self.assertGreater(row['worldSites'], 0)
                self.assertEqual(sum(i in WORLD_SITES for i in icons), row['worldSites'])

    def test_distinct_war_locations_and_known_totals(self):
        for war, counts in {'able-128': (754, 308), 'able-139': (959, 406), 'able-142': (954, 406),
                            'able-143': (960, 426), 'baker-3': (224, 199), 'baker-24': (261, 201),
                            'charlie-19': (392, 145), 'charlie-21': (958, 425)}.items():
            row = INDEX['wars'][war]
            self.assertEqual((row['resources'], row['industry']), counts)
        for war, count in {'able-128': 634, 'able-142': 818, 'able-143': 809}.items():
            self.assertEqual(INDEX['wars'][war]['worldSites'], count, war)
        self.assertIn([0.479472, 0.143581, 21], sidecar('able-128')['regions']['TheFingersHex'])
        for n, icon in [(142, 20), (143, 21)]:
            self.assertIn([0.22280613, 0.43052363, icon], sidecar(f'able-{n}')['regions']['AcrithiaHex'])
        self.assertEqual(PINS['able-142']['file'], 'public/map/snapshot.json')
        self.assertEqual(PINS['able-143']['format'], 'official')

    def test_never_copy_ownership_flags_names_or_other_sites(self):
        items = [{'iconType': icon, 'teamId': 'WARDENS', 'flags': 17, 'name': 'private', 'x': .3, 'y': .5}
                 for icon in (75, 12, 58, 45, 33, 99)]
        categories = {75: 'resource', 12: 'industry'}
        entries = [('Hex', items)]
        points, _ = resources.locations(entries, {'Hex'}, categories)
        self.assertEqual(points, {'Hex': [(.3, .5, 12), (.3, .5, 75)]})
        for invalid in [[], entries * 2, [('Other', items)], [('Hex', items + items)],
                        [('Hex', [{**items[0], 'y': 1.1}, *items[1:]])]]:
            with self.assertRaises(ValueError):
                resources.locations(invalid, {'Hex'}, categories)

    def test_official_map_must_be_in_conquest_and_match_frozen_war(self):
        pin = PINS['able-143']
        data = dict(shard='Able', warNumber=143, capturedAt=pin['capturedAt'], phase='Conquest',
                    warId=pin['warId'], regions={})
        for change in [dict(warNumber=142), dict(phase='Resistance'), dict(warId='other')]:
            with self.assertRaises(ValueError):
                list(resources.snapshot_items(json.dumps({**data, **change}), 'able-143', pin))

    def test_pinned_sources_reproduce_every_file(self):
        for pin in PINS.values():
            if not (resources.ROOT / pin['file']).is_file():
                self.skipTest(f"archive not cached: {pin['file']}")
        for name, payload in resources.build().items():
            self.assertEqual((resources.OUTPUT / name).read_text(), json.dumps(payload, separators=(',', ':')) + '\n')
        pin = PINS['baker-24']
        page = resources.read_source(pin).decode()
        for war, src in [('baker-26', pin), ('charlie-24', pin), ('baker-24', {**pin, 'day': 0})]:
            with self.assertRaises(ValueError):
                list(resources.html_items(page, war, src, 0))
        with self.assertRaises(ValueError):
            resources.read_source({**pin, 'sha256': '0' * 64})


if __name__ == '__main__':
    unittest.main()
