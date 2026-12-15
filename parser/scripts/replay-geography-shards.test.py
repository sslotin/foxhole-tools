#!/usr/bin/env python3
import json
from pathlib import Path
import runpy
import unittest
from collections import Counter

HERE = Path(__file__).resolve().parent
SHARDS = runpy.run_path(str(HERE / 'replay-geography-shards.py'))
REPLAY = SHARDS['ROOT'] / 'public/replay'
OUTPUT = json.loads(SHARDS['OUTPUT'].read_text())
WARS = OUTPUT['wars']
PINS = json.loads((HERE / 'replay-geography-shards.sources.json').read_text())
OPENINGS = json.loads((HERE / 'replay-openings-sources.json').read_text())


class ShardGeographyTest(unittest.TestCase):
    def test_exact_footprints_and_no_conflicting_event_regions(self):
        expected = {'baker-3': (23, 0), 'baker-20': (23, 0), 'baker-23': (37, 0),
                    'baker-24': (29, 8), 'baker-26': (37, 0)}
        for n, disabled in enumerate((8, 8, 0, 0, 0, 19, 0, 0, 8, 10, 10, 8, 12, 12, 12, 10, 19, 14, 0, 8), 3):
            total = 37 if n < 5 else 43 if n < 21 else 53
            expected[f'charlie-{n}'] = (total - disabled, disabled)
        self.assertEqual(OUTPUT['schemaVersion'], 1)
        self.assertEqual(WARS.keys(), expected.keys())
        for war_id, war in WARS.items():
            with self.subTest(war_id=war_id):
                rows = war['regions']
                self.assertTrue(war['complete'])
                self.assertEqual(len({r['id'] for r in rows}), len(rows))
                self.assertEqual(len({(r['cx'], r['cy']) for r in rows}), len(rows))
                states = Counter(r['status'] for r in rows)
                self.assertEqual(states, Counter(dict(zip(('active', 'disabled'), expected[war_id]))))
                replay = json.loads((REPLAY / f'{war_id}.json').read_text())
                active = {r['id'] for r in rows if r['status'] == 'active'}
                unresolved = {r['name'] for r in replay['regions'] if r['id'] is None}
                self.assertLessEqual(unresolved, {'Dead Lands'} if war_id in ('baker-3', 'baker-20') else set())
                self.assertLessEqual({r['id'] for r in replay['regions'] if r['id'] is not None}, active)

    def test_period_repositions_and_absent_regions(self):
        def geometry(war_id):
            return {r['id']: (r['cx'], r['cy']) for r in WARS[war_id]['regions']}

        baker = geometry('baker-24')
        charlie = geometry('charlie-15')
        self.assertEqual(geometry('baker-3'), geometry('baker-20'))
        self.assertEqual(geometry('baker-3')['DeadLandsHex'], baker['DeadLandsHex'])
        for war_id in ('baker-23', 'baker-26', 'charlie-3', 'charlie-4'):
            self.assertEqual(baker, geometry(war_id))
        self.assertEqual(geometry('charlie-21'), geometry('charlie-22'))
        self.assertIn('LykosIsleHex', geometry('charlie-21'))
        self.assertEqual(charlie, geometry('charlie-20'))
        self.assertEqual(charlie.keys() - baker.keys(), {
            'ClahstraHex', 'KingsCageHex', 'ReaversPassHex', 'SableportHex', 'StemaLandingHex', 'StlicanShelfHex',
        })
        shifted = {k for k in baker if any(abs(a - b) > .000001 for a, b in zip(baker[k], charlie[k]))}
        self.assertEqual(shifted, {'EndlessShoreHex', 'FarranacCoastHex', 'FishermansRowHex', 'GodcroftsHex',
                                   'OarbreakerHex', 'TempestIslandHex', 'TheFingersHex', 'WestgateHex'})
        self.assertEqual(baker['OarbreakerHex'], (550, 519.61524227))
        self.assertEqual(charlie['OarbreakerHex'], (400, 433.01270189))
        self.assertNotIn('LykosIsleHex', charlie)

    def test_pinned_sources_reproduce_output(self):
        read = SHARDS['OPENINGS']['source_data']
        try:
            self.assertEqual(SHARDS['build'](PINS, OPENINGS), OUTPUT)
        except FileNotFoundError as e:
            self.skipTest(f'archive not cached: {e.filename}')
        page = read(PINS['baker-26']['capture']).decode()
        parse = SHARDS['baker_grid']
        for mismatch in (page.replace('World Conquest 26', 'World Conquest 27', 1),
                         page.replace('1664876761', '1664876762', 1),
                         page.replace('"mapName":"NevishLineHex"', '"mapName":"WrongHex"', 1)):
            with self.assertRaises(ValueError):
                parse(mismatch, 26, PINS['baker-26']['capture'])


if __name__ == '__main__':
    unittest.main()
