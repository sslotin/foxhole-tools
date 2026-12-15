#!/usr/bin/env python3
import gzip
from hashlib import sha256
import json
from pathlib import Path
import runpy
import unittest

SCRIPT = Path(__file__).with_name('replay-generate.py')
GEN = runpy.run_path(str(SCRIPT))
ROOT = GEN['ROOT']
PUBLIC = ROOT / 'public/replay'
HISTORICAL_WARS = range(125, 135)


def load(path):
    return json.loads(path.read_text())


def war(id_):
    return load(PUBLIC / f'{id_}.json')


class ReplayCorpusTests(unittest.TestCase):
    def test_manifest_and_all_payloads(self):
        manifest = load(PUBLIC / 'manifest.json')
        entries = manifest['wars']
        self.assertEqual(manifest['schemaVersion'], 1)
        self.assertEqual({shard['id'] for shard in manifest['shards']}, {'able', 'baker', 'charlie'})
        self.assertEqual({w['war'] for w in entries if w['shard'] == 'able'}, set(range(1, 143)))
        self.assertEqual(len(entries), 168)
        self.assertEqual({w['war'] for w in entries if w['shard'] == 'baker'}, {3, 20, 23, 24, 26, 31})
        self.assertEqual({w['war'] for w in entries if w['shard'] == 'charlie'}, set(range(3, 23)))
        atlas = {r['id'] for r in load(ROOT / 'public/map/atlas.json')['regions']}
        names = {p.name for shard in ('able', 'baker', 'charlie') for p in PUBLIC.glob(f'{shard}-*.json')}
        self.assertEqual(names, {w['file'] for w in entries})
        self.assertLess(len(gzip.compress((PUBLIC / 'manifest.json').read_bytes())), 8 * 1024)
        for entry in entries:
            with self.subTest(war=entry['id']):
                raw = (PUBLIC / entry['file']).read_bytes()
                data = json.loads(raw)
                for key in entry.keys() - {'file'}:
                    self.assertEqual(entry[key], data[key])
                self.assertEqual(data['schemaVersion'], 1)
                self.assertEqual(len(data['regions']), len({(r['id'], r['name']) for r in data['regions']}))
                self.assertTrue(all(r['id'] is None or r['id'] in atlas for r in data['regions']))
                self.assertEqual(entry['capabilities'], GEN['capabilities'](data['graph'], data['map']))
                self.assertTrue(data['sources'][0]['url'].startswith('https://'))
                self.assertRegex(data['sources'][0]['sha256'], r'^[0-9a-f]{64}$')
                for stream in ('map', 'graph'):
                    times = [r[0] for r in data[stream]]
                    self.assertEqual(times, sorted(times))
                    self.assertEqual(data['coverage'][f'{stream}StartAt'], times[0] if times else None)
                    self.assertEqual(data['coverage'][f'{stream}EndAt'], times[-1] if times else None)
                    if times:
                        self.assertLessEqual(entry['startAt'], times[0])
                        self.assertLessEqual(times[-1], entry['endAt'])
                self.assertEqual(len({(t, s) for t, s, _ in data['map']}), len(data['map']))
                self.assertEqual({s for _, s, _ in data['map']}, set(range(len(data['sites']))))
                self.assertLessEqual({owner for _, _, owner in data['map']}, {None, 'WARDENS', 'COLONIALS'})
                losses = {(t, i) for t, i, owner in data['map'] if owner is None}
                for i, site in enumerate(data['sites']):
                    self.assertTrue(0 <= site['region'] < len(data['regions']))
                    self.assertIn(site['kind'], ('town', 'relic'))
                    keys = {'region', 'name', 'kind', 'x', 'y'} if data['id'] == 'able-142' else {'region', 'name', 'kind'}
                    if 'lostBy' in site:
                        keys.add('lostBy')
                        for t, team in site['lostBy'].items():
                            self.assertIn(team, ('WARDENS', 'COLONIALS'))
                            self.assertIn((int(t), i), losses)
                    if 'scorchedAt' in site:
                        keys.add('scorchedAt')
                        self.assertIn((site['scorchedAt'], i), losses)
                    self.assertEqual(site.keys(), keys)
                for t, *counts in data['graph']:
                    self.assertIs(type(t), int)
                    self.assertEqual(len(counts), 4)
                    self.assertTrue(all(v is None or (type(v) is int and v >= 0) for v in counts))

    def test_evidence_cutoffs_and_large_war(self):
        for number in range(1, 22):
            data = war(f'able-{number}')
            self.assertEqual(data['capabilities'], {'map': False, 'captures': True, 'casualties': number >= 15})
            self.assertEqual(data['era'], 'early-charts')
            self.assertEqual(data['geography'], 'unavailable')
            self.assertEqual([data[key] for key in ('map', 'sites', 'regions')], [[], [], []])
            if number <= 14:
                self.assertTrue(all(row[3:] == [None, None] for row in data['graph']))
        for number in range(22, 143):
            data = war(f'able-{number}')
            self.assertTrue(data['capabilities']['map'])
            self.assertTrue(any(r['id'] for r in data['regions']))
        self.assertEqual(len(war('able-22')['map']), 36)
        self.assertLess(war('able-22')['endAt'], 1552363201)
        self.assertEqual(war('able-27')['era'], 'named-town-halls')
        self.assertEqual(war('able-28')['era'], 'legacy-bases')
        self.assertEqual(war('able-82')['era'], 'legacy-bases')
        self.assertEqual(war('able-83')['era'], 'modern-bases')
        self.assertEqual(len(war('able-41')['map']), 1142)
        data = war('able-126')
        self.assertEqual(len(data['map']), 10619)
        self.assertIn('Headstone', {s['name'] for s in data['sites']})

    def test_historical_chart_validation_is_field_specific(self):
        data = war('able-28')
        self.assertEqual(data['graph'][0], [1557846901, 77, 79, 0, 1])
        graph = {row[0]: row[1:] for row in war('able-126')['graph']}
        self.assertEqual(graph[1750910522], [None] * 4)
        self.assertEqual(graph[1751642641], [194, 176, None, None])

    def test_clock_cutoffs_baker_column_order_and_chart_gaps(self):
        data = war('baker-24')
        self.assertTrue(data['partial'])
        self.assertEqual(data['graph'][0], [1634663881, 194, 214, 341, 379])
        self.assertEqual(data['endAt'], 1637469481)
        data = war('baker-26')
        self.assertTrue(data['partial'])
        self.assertIn([1666648561, 287, 227, 1263343, 1319555], data['graph'])
        self.assertEqual((len(data['sources']), len(data['graph']), len(data['map'])), (5, 625, 2422))
        self.assertEqual((data['startAt'], data['endAt']), (1664618582, 1667847781))
        for a, b in [(1665108241, 1666648561), (1667059570, 1667590203)]:
            for stream in ('graph', 'map'):
                self.assertFalse(any(a < r[0] < b for r in data[stream]))
        data = war('able-142')
        self.assertFalse(data['partial'])
        self.assertEqual(data['winner'], 'WARDENS')
        self.assertEqual((data['startAt'], data['endAt']), (1793120404, 1795843129))
        self.assertEqual((len(data['graph']), len(data['map'])), (1500, 5191))
        self.assertEqual(data['graph'][-1], [1795841462, 354, 72, 1358555, 1389559])
        self.assertEqual(data['map'][-1][0], 1795842661)
        self.assertLess(data['startAt'], data['map'][0][0])
        self.assertLess(data['startAt'], data['graph'][0][0])
        self.assertEqual(war('charlie-20')['graph'][0], [1769105941, 121, 120, 85, 96])
        for name, first, last, count in (('able-140', 1790601301, 1790610421, 6),
                                         ('charlie-15', 1755843481, 1755843481, 1)):
            missing = [row for row in war(name)['graph'] if None in row]
            self.assertEqual(len(missing), count)
            self.assertEqual((missing[0][0], missing[-1][0]), (first, last))
            self.assertTrue(all(row[1:] == [None] * 4 for row in missing))

    def test_airborne_cutoff_and_observation_only_coverage(self):
        manifest = load(PUBLIC / 'manifest.json')
        airborne = manifest['historicalGeography']['airborne']
        self.assertEqual((airborne['shard'], airborne['firstWar']), ('able', 132))
        added = set(airborne['introducedRegions'])
        atlas = {r['id'] for r in load(ROOT / 'public/map/atlas.json')['regions']}
        self.assertEqual(len(added), 10)
        self.assertTrue(added <= atlas)
        for number in HISTORICAL_WARS:
            with self.subTest(war=number):
                data = war(f'able-{number}')
                self.assertFalse(data['partial'])
                self.assertGreater(data['map'][0][0], data['graph'][0][0])
                self.assertFalse(any('x' in s or 'y' in s for s in data['sites']))
                if number < 132:
                    self.assertFalse(added & {r['id'] for r in data['regions']})
        self.assertIn('LykosIsleHex', {r['id'] for r in war('able-132')['regions']})

    def test_historical_outages_do_not_erase_valid_capture_counts(self):
        for number, count in ((125, 1), (127, 2), (130, 16), (132, 2), (134, 3)):
            graph = war(f'able-{number}')['graph']
            self.assertEqual(sum(row[1:] == [None] * 4 for row in graph), count)
        missing = [row for row in war('able-132')['graph'] if row[1] is not None and row[3] is None]
        self.assertEqual(missing, [[1772118661, 212, 220, None, None],
                                   [1772808541, 209, 221, None, None],
                                   [1773326642, 201, 231, None, None]])

    def test_reset_and_reporting_boundaries(self):
        early = war('able-15')['graph']
        self.assertTrue(all(row[3:] == [None, None] for row in early if row[0] < 1538802901))
        self.assertEqual(next(sum(row[3:]) for row in early if row[3] is not None), 208937)
        self.assertEqual(war('able-33')['graph'][-1], [1563978902, 370, 134, 98616, 116747])
        self.assertEqual(war('able-75')['graph'][0], [1619047501, 53, 41, 52, 60])
        self.assertEqual(war('able-112')['graph'][0][0], 1712165161)
        for number, towns in [(3, 22), (20, 32), (23, 17)]:
            data = war(f'baker-{number}')
            self.assertEqual(sum(site['kind'] == 'town' for site in data['sites']), towns)
            self.assertTrue(all(r['id'] for r in data['regions']))

    def test_positions_derived_only_from_same_war_public_geometry(self):
        replay = war('able-142')
        snapshot = load(ROOT / 'public/map/snapshot.json')
        self.assertEqual(replay['sources'][-1]['sha256'], snapshot['source']['sha256'])
        for site in replay['sites']:
            region = replay['regions'][site['region']]['id']
            suffixes = {45: ' Relic Base'} if site['kind'] == 'relic' else {i: f' Town Base T{i - 55}' for i in (56, 57, 58)}
            matches = [r for r in snapshot['regions'][region]['mapItems'] if r['iconType'] in suffixes
                       and GEN['clean'](r.get('name', '')) == site['name'] + suffixes[r['iconType']]]
            self.assertEqual(len(matches), 1)
            self.assertEqual((site['x'], site['y']), (matches[0]['x'], matches[0]['y']))
            self.assertTrue(all(0 <= site[key] <= 1 for key in ('x', 'y')))

    def test_offline_regeneration_when_pinned_archives_present(self):
        sources = load(SCRIPT.with_name('replay-sources.json'))
        def pinned(s):
            path = ROOT / s['archive']
            return path.is_file() and sha256(path.read_bytes()).hexdigest() == s['sha256']
        available = [s for s in sources if all(map(pinned, s.get('windows', [s])))
                     and ('startEvidence' not in s or pinned(s['startEvidence']))]
        if not available:
            self.skipTest('local pinned archive bytes not present')
        atlas = {r['id']: r for r in load(ROOT / 'public/map/atlas.json')['regions']}
        files, _ = GEN['build_corpus'](available, atlas)
        manifest = load(PUBLIC / 'manifest.json')
        manifest['wars'] = [w for w in manifest['wars'] if w['file'] in files]
        shards = {w['shard'] for w in manifest['wars']}
        manifest['shards'] = [s for s in manifest['shards'] if s['id'] in shards]
        self.assertEqual(GEN['json_bytes'](manifest), files.pop('manifest.json'))
        for path, data in files.items():
            self.assertEqual((PUBLIC / path).read_bytes(), data, path)


if __name__ == '__main__':
    unittest.main()
