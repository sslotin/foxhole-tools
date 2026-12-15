#!/usr/bin/env python3
import importlib.util
import json
from collections import Counter
from pathlib import Path
import unittest

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location('openings', HERE / 'replay-openings.py')
openings = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(openings)
CONFIG = json.loads((HERE / 'replay-openings-sources.json').read_text())
ROOT = openings.ROOT
PUBLIC = ROOT / 'public/replay/openings'
ATLAS = json.loads((openings.DATA / 'atlas.json').read_text())
GEOMETRY = {r['id']: r for r in ATLAS['regions']}
SNAPSHOT = json.loads((openings.DATA / 'snapshot.json').read_text())


class OpeningTests(unittest.TestCase):
    def test_vote_abstains_on_ties_weak_samples_and_relic_water(self):
        samples = [(x, y, 0) for x in range(-2, 3) for y in range(-2, 3)]
        self.assertEqual(openings.area_votes(samples, 'town'), 'COLONIALS')
        self.assertIsNone(openings.area_votes(samples[:1], 'town'))
        self.assertIsNone(openings.area_votes(samples + [(x, y, 1) for x, y, _ in samples], 'town'))
        neutral = [(x, y, 2) for x, y, _ in samples]
        self.assertEqual(openings.area_votes(neutral, 'town'), 'NONE')
        self.assertIsNone(openings.area_votes(neutral, 'relic'))

    def test_registered_raster_vote_requires_unopposed_center_evidence(self):
        samples = [(x, y, 0) for x in range(-2, 3) for y in range(-2, 3)]
        self.assertEqual(openings.registered_area_owner(samples), 'COLONIALS')
        self.assertIsNone(openings.registered_area_owner([(x+5, y, c) for x, y, c in samples]))
        self.assertIsNone(openings.registered_area_owner([(x, y, 2) for x, y, _ in samples]))
        self.assertIsNone(openings.registered_area_owner(samples + [(4, 4, 1)]))

    def test_name_sources_exclude_team_information(self):
        positions = openings.coordinates(SNAPSHOT)
        point, = [p for p in positions['DeadLandsHex', 'town'] if p['name'] == 'Abandoned Ward']
        self.assertEqual(set(point), {'name', 'region', 'kind', 'x', 'y'})

    def test_published_contract(self):
        manifest = json.loads((PUBLIC / 'manifest.json').read_text())
        self.assertEqual(manifest['schemaVersion'], 1)
        self.assertEqual(set(manifest['wars']), set(CONFIG['wars']))
        for war_id, war in manifest['wars'].items():
            with self.subTest(war_id=war_id):
                self.assertEqual(war['file'], f'{war_id}.json')
                value = json.loads((PUBLIC / war['file']).read_text())
                self.assertEqual((value['schemaVersion'], value['warId']), (1, war_id))
                self.assertTrue(value['note'] and value['sources'])
                points = value['sites']
                if value['basis'] == 'image':
                    self.assertEqual((value['kind'], value['at'], points), ('configured', None, []))
                    self.assertTrue(openings.IMAGE_URL.fullmatch(value['image']))
                    self.assertEqual(value['sources'], [openings.provenance(CONFIG['wars'][war_id]['source'])])
                    self.assertEqual(value['sources'][0]['url'], value['image'])
                    self.assertRegex(value['sources'][0]['sha256'], r'^[0-9a-f]{64}$')
                    continue
                self.assertNotIn('image', value)
                self.assertGreater(len(points), 95)
                self.assertLess((PUBLIC / war['file']).stat().st_size, 50 * 1024)
                self.assertEqual(len({(p['region'], p['kind'], p['name']) for p in points}), len(points))
                for point in points:
                    self.assertIn(point['region'], GEOMETRY)
                    self.assertTrue(point['name'])
                    self.assertIn(point['kind'], {'town', 'relic'})
                    self.assertTrue(0 <= point['x'] <= 1 and 0 <= point['y'] <= 1)
                    self.assertNotIn(point['region'], CONFIG['wars'][war_id].get('excludedRegions', []))
                    self.assertIn(point['owner'], {'WARDENS', 'COLONIALS', 'NONE', None})
                    if point['owner'] is None:
                        self.assertEqual(value['basis'], 'area')
                owners = Counter(point['owner'] for point in points)
                if value['basis'] == 'area':
                    self.assertGreater(owners[None], 0)
                    if 'profile' in CONFIG['wars'][war_id]:
                        self.assertGreater(len(points) - owners[None], 35)
                        self.assertGreater(owners['WARDENS'], 10)
                        self.assertGreater(owners['COLONIALS'], 10)
                        self.assertEqual(owners['NONE'], 0)
                    else:
                        self.assertGreater(len(points) - owners[None], 95)
                if value['basis'] == 'area' or war_id != 'able-141':
                    self.assertIsNone(value['at'])
                    self.assertEqual(value['kind'], 'configured')
        self.assertTrue({f'able-{n}' for n in (*range(31, 41), *range(82, 127), 139, 140)} <= manifest['wars'].keys())

    def test_reference_openings_are_bound_to_matching_replays(self):
        replays = {war['id']: war for war in json.loads((PUBLIC.parent / 'manifest.json').read_text())['wars']}
        for war_id in [*(f'able-{n}' for n in (73, *range(75, 96))), 'baker-24', 'baker-26']:
            with self.subTest(war_id=war_id):
                self.assertIn(war_id, replays)
                reference = CONFIG['wars'][war_id]
                self.assertEqual((reference['kind'], reference['basis'], reference['at']), ('configured', 'image', None))
                self.assertTrue(reference['source']['publishedAt'])
        self.assertEqual(replays['baker-24']['label'], 'S2W24')
        self.assertIn('/qaugtb/', CONFIG['wars']['baker-24']['source']['publication'])
        september = CONFIG['wars']['baker-26']['source']
        self.assertEqual(september['publication'], 'https://www.foxholegame.com/post/able-and-baker-starting-conditions')
        self.assertIn('58bd9b400c8c40b2866e621a625c01e5', september['url'])
        self.assertIn('Baker War 25', CONFIG['wars']['baker-26']['note'])

    def test_reference_image_url_requires_a_direct_trusted_image(self):
        for url in ('http://i.redd.it/example.png', 'https://www.reddit.com/comments/example/',
                    'https://i.redd.it.evil.example/example.png', 'https://i.redd.it@example.com/example.png',
                    'https://i.redd.it/example.html?fake=.png',
                    'https://web.archive.org/web/20210607190942id_/https://example.com/image.png',
                    'https://web.archive.org/web/20210607190942/https://i.redd.it/image.png'):
            self.assertIsNone(openings.IMAGE_URL.fullmatch(url), url)

    def test_war141_baseline_and_war142_abstention(self):
        w141 = json.loads((PUBLIC / 'able-141.json').read_text())
        w142 = json.loads((PUBLIC / 'able-142.json').read_text())
        p141 = json.loads((PUBLIC.parent / 'able-141.json').read_text())
        p142 = json.loads((PUBLIC.parent / 'able-142.json').read_text())
        self.assertEqual((w141['kind'], w141['basis']), ('observed', 'sites'))
        self.assertTrue(p141['startAt'] <= w141['at'] < p141['map'][0][0])
        c141 = Counter(point['owner'] for point in w141['sites'])
        self.assertEqual((c141['WARDENS'], c141['COLONIALS']), tuple(p141['graph'][0][1:3]))
        self.assertEqual(c141['NONE'], 57)
        self.assertIsNone(w142['at'])
        c142 = Counter(point['owner'] for point in w142['sites'])
        self.assertEqual(c142, {'WARDENS': 190, 'COLONIALS': 189, 'NONE': 52})
        self.assertNotEqual((c142['WARDENS'], c142['COLONIALS']), tuple(p142['graph'][0][1:3]))
        names = {p['name']: p['owner'] for p in w142['sites'] if p['region'] == 'DeadLandsHex'}
        self.assertEqual(names["Callahan's Gate"], 'WARDENS')
        self.assertEqual(names['Abandoned Ward'], 'NONE')
        self.assertEqual(names['Liberation Point'], 'COLONIALS')

    def test_local_reproduction_and_raster_controls(self):
        files = [source['file'] for source in CONFIG['coordinateSources'].values()]
        files += [war['source']['file'] for war in CONFIG['wars'].values()]
        files += [f'tmp/replay-openings/official{war}.png' for war in (128, 132, 133)]
        if any(not (ROOT / file).is_file() for file in files):
            self.skipTest('reproduction requires pinned raw captures under tmp/')
        for war, payload in openings.build(CONFIG).items():
            self.assertEqual(openings.json_bytes(payload), (PUBLIC / f'{war}.json').read_bytes())
        positions = openings.coordinates(SNAPSHOT)
        nsites = 0
        for number in (128, 132, 133):
            ref = openings.source_data(CONFIG['coordinateSources'][str(number)])
            official, = [source for source in CONFIG['wars'][f'able-{number}']['corroboration']
                         if 'sha256' in source]
            original = openings.pinned(ROOT / f'tmp/replay-openings/official{number}.png', official['sha256'])
            points, totals = openings.svg_markers(ref, GEOMETRY, positions)
            payload = json.loads((PUBLIC.parent / f'able-{number}.json').read_text())
            self.assertEqual((totals['WARDENS'], totals['COLONIALS']), tuple(payload['graph'][0][1:3]))
            labels = {(p['region'], p['kind'], p['name']): p['owner'] for p in points}
            registration = CONFIG['registrations']['classic' if number < 132 else 'airborne']
            crop_atlas = openings.classic_atlas(ref, ATLAS) if number < 132 else ATLAS
            predicted = openings.area_markers(original, registration, crop_atlas, points, openings.svg_terrain(ref))
            predicted = [point for point in predicted if point['owner'] is not None]
            nsites += len(predicted)
            self.assertGreater(len(predicted), 140)
            for point in predicted:
                self.assertEqual(point['owner'], labels[point['region'], point['kind'], point['name']])
        self.assertGreaterEqual(nsites, 473)


if __name__ == '__main__':
    unittest.main()
