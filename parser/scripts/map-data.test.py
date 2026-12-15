import importlib.util
from math import hypot
from pathlib import Path
import unittest

SPEC = importlib.util.spec_from_file_location('map_data', Path(__file__).with_name('map-data.py'))
m = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(m)


class MapDataTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.world = m.read_json(m.ROOT / 'parser/data/world.json')
        cls.atlas = m.read_json(m.ROOT / 'public/map/atlas.json')
        cls.snapshot = m.read_json(m.ROOT / 'public/map/snapshot.json')
        cls.regions = {row['id']: row for row in cls.atlas['regions']}

    def test_atlas_uses_the_build_map_export(self):
        self.assertEqual(self.atlas, m.build_atlas(self.world))
        self.assertEqual(self.atlas['source']['buildId'], '26986104')
        self.assertEqual(len(self.regions), 53)
        self.assertNotIn('HomeRegionW', self.regions)
        self.assertNotIn('FishermansRowHexFCL', self.regions)
        self.assertEqual(self.regions['LochMorHex']['name'], 'Loch Mór')
        self.assertEqual(self.regions['OnyxHex']['name'], 'Ónyx')

    def test_atlas_orientation_and_bounds(self):
        geo = self.atlas['geometry']
        self.assertEqual(geo['orientation'], 'flat-top')
        self.assertEqual(geo['coordinateSystem'], 'north-up-x-right-y-down')
        self.assertAlmostEqual(min(a['cx'] for a in self.regions.values()) - geo['hexWidth'] / 2, 0)
        self.assertAlmostEqual(max(a['cx'] for a in self.regions.values()) + geo['hexWidth'] / 2, geo['width'])
        self.assertAlmostEqual(min(a['cy'] for a in self.regions.values()) - geo['hexHeight'] / 2, 0)
        self.assertAlmostEqual(max(a['cy'] for a in self.regions.values()) + geo['hexHeight'] / 2, geo['height'])
        deadlands = self.regions['DeadLandsHex']
        for id_, dx, dy in (('CallahansPassageHex', 0, -1), ('MarbanHollow', 1, -.5),
                            ('DrownedValeHex', 1, .5), ('UmbralWildwoodHex', 0, 1),
                            ('LochMorHex', -1, .5), ('LinnMercyHex', -1, -.5)):
            neighbor = self.regions[id_]
            x, y = neighbor['cx'] - deadlands['cx'], neighbor['cy'] - deadlands['cy']
            self.assertAlmostEqual(x, dx * 1.5 * geo['hexRadius'])
            self.assertAlmostEqual(y, dy * geo['hexHeight'])
            self.assertAlmostEqual(hypot(x, y), geo['hexHeight'])

    def test_snapshot_matches_curated_icon_types_and_coverage(self):
        snapshot = self.snapshot
        self.assertTrue(snapshot['historical'])
        self.assertEqual((snapshot['shard'], snapshot['warNumber'], snapshot['capturedAt']),
                         ('Able', 142, '2026-11-15T17:32:02Z'))
        self.assertEqual(snapshot['regions'].keys(), self.regions.keys())
        markers = []
        for region in snapshot['regions'].values():
            self.assertGreater(region['lastUpdated'], 1794740000000)
            self.assertLessEqual(region['lastUpdated'], 1794763922000)
            self.assertLessEqual(region['casualtiesLastUpdated'], 1794763922000)
            self.assertEqual(region['casualties'].keys(), {'wardens', 'colonials'})
            for marker in region['mapItems']:
                self.assertEqual(m.public_marker(marker), marker)
                self.assertIn(str(marker['iconType']), self.atlas['iconTypes'])
                self.assertIn('name', marker)
                markers.append(marker)
        self.assertEqual(len(markers), 2642)
        self.assertEqual({self.atlas['iconTypes'][str(item['iconType'])]['category'] for item in markers},
                         {'base', 'stockpile', 'industry', 'resource', 'other'})
        deadlands = snapshot['regions']['DeadLandsHex']
        self.assertIn({'x': 0.40299416, 'y': 0.5016613, 'iconType': 33, 'teamId': 'COLONIALS',
                       'flags': 0, 'name': 'Abandoned Ward Storage Facility'}, deadlands['mapItems'])
        self.assertEqual(deadlands['casualties'], {'wardens': 201678, 'colonials': 190689})

    def test_import_only_keeps_public_fields_and_does_not_infer_markers(self):
        public = {'x': .42, 'y': .53, 'iconType': 33, 'teamId': 'NONE', 'flags': 0}
        public_with_metadata = dict(public, privateField='not copied')
        private = dict(public, x=.65, teamId='COLONIALS')
        state = {'mapName': 'DeadLandsHex', 'time': '10', 'wardenCasualties': '4', 'colonialCasualties': '9',
                 'mapItems': {'lastUpdated': 9000, 'mapItems': [public_with_metadata],
                              'mapItemsC': [private], 'mapItemsW': [private]}}
        result = m.snapshot_regions([state], {'DeadLandsHex'}, 11000)['DeadLandsHex']
        self.assertEqual(result['mapItems'], [public])
        self.assertEqual(result['lastUpdated'], 9000)
        self.assertEqual(result['casualtiesLastUpdated'], 10000)
        for states, ids, time in (([state, state], {'DeadLandsHex'}, 11000),
                                  ([state], {'DeadLandsHex', 'LochMorHex'}, 11000),
                                  ([state], {'DeadLandsHex'}, 8000)):
            with self.assertRaises(ValueError):
                m.snapshot_regions(states, ids, time)
        for malformed in (dict(public, iconType=999), dict(public, teamId='UNKNOWN'),
                          dict(public, x=1.1), dict(public, y=False)):
            with self.assertRaises(ValueError):
                m.public_marker(malformed)
        with self.assertRaisesRegex(ValueError, 'pinned'):
            m.build_snapshot(b'not the archived page', self.atlas)

    def test_control_changes_are_recent_attributed_captures(self):
        changes = self.snapshot['changes']
        self.assertEqual(len(changes), 20)
        self.assertEqual(changes[0], {'region': 'StemaLandingHex', 'name': 'Verge Wing',
                                      'teamId': 'WARDENS', 'at': 1794763621000, 'kind': 'capture'})
        self.assertEqual(changes[1]['region'], 'KingsCageHex')
        times = [change['at'] for change in changes]
        self.assertEqual(times, sorted(times, reverse=True))
        self.assertTrue(all(m.CAPTURE_START_MS <= at <= m.CAPTURE_TIME * 1000 for at in times))
        self.assertTrue(all(c['region'] in self.regions and c['kind'] == 'capture'
                            and c['teamId'] in {'COLONIALS', 'WARDENS'} for c in changes))
        self.assertNotIn(1794761040000, times)  # Den of Knaves was lost again after 62 seconds.

    def test_control_history_excludes_ambiguous_or_unverified_rows(self):
        def row(id_, label, offset, *, icon=45, css='WARDENS', hour=457):
            at = m.CAPTURE_TIME + offset
            return (f"<li data-iconType='{icon}' class='' title='[{id_}]'>"
                    f"<span class='{css}'><img src='images/MapIcons/cache/icon.png' /> {label}</span>"
                    f"<span class='{css}'> Game Day {hour}, <span class='time'>{at}</span></span></li>")

        states = [{'mapName': 'KingsCageHex', 'displayName': 'Kings Cage'}]
        page = ''.join([row(1, 'Kings Cage - A &amp; B Relic Base was Taken by Wardens', -100),
                        row(2, 'Kings Cage - Flap Relic Base was Taken by Wardens', -180),
                        row(3, 'Kings Cage - Flap Relic Base was Lost by Wardens', -120),
                        row(4, 'Kings Cage - Depot Storage Facility was Taken by Wardens', -110, icon=33),
                        row(5, 'Kings Cage - Lost Relic Base was Lost by Wardens', -100),
                        row(6, 'Kings Cage - Built Relic Base was Built by Wardens', -90),
                        row(7, 'Kings Cage - Secured Relic Base was Secured by Wardens', -80),
                        row(8, 'Kings Cage - Mismatch Relic Base was Taken by Colonials', -70),
                        row(9, 'Invalid Region - Unjoined Relic Base was Taken by Wardens', -60),
                        row(10, 'Kings Cage - Wrong Hour Relic Base was Taken by Wardens', -50, hour=12),
                        row(11, 'Kings Cage - Future Relic Base was Taken by Wardens', 1),
                        row(12, 'Kings Cage - A &amp; B Relic Base was Lost by Wardens', 1)])
        self.assertEqual(m.archived_changes(page, states, {'KingsCageHex'}, m.CAPTURE_TIME * 1000),
                         [{'region': 'KingsCageHex', 'name': 'A & B', 'teamId': 'WARDENS',
                           'at': (m.CAPTURE_TIME - 100) * 1000, 'kind': 'capture'}])

    def test_verified_raw_export_reproduces_atlas_if_available(self):
        exports = m.ROOT / 'game_data/active-exports'
        if not (exports / m.MAP_LIST).is_file():
            self.skipTest('local build export not installed')
        world = m.world_from_exports(exports)
        if world['gameBuild']['steamBuildId'] != self.atlas['source']['buildId']:
            self.skipTest('local build differs from the bundled atlas')
        self.assertEqual(m.build_atlas(world), self.atlas)

    def test_pinned_public_capture_reproduces_snapshot_if_available(self):
        archive = m.ROOT / 'tmp/foxholestats/live_999_refresh.html'
        if not archive.is_file() or m.sha256(archive.read_bytes()).hexdigest() != m.CAPTURE_SHA256:
            self.skipTest('pinned local HTML capture bytes not installed')
        self.assertEqual(m.build_snapshot(archive.read_bytes(), self.atlas), self.snapshot)


if __name__ == '__main__':
    unittest.main()
