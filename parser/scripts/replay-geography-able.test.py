#!/usr/bin/env python3
import copy
import importlib.util
import json
from pathlib import Path
import unittest

SPEC = importlib.util.spec_from_file_location('geography', Path(__file__).with_name('replay-geography-able.py'))
GEOGRAPHY = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(GEOGRAPHY)


class AbleGeography(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.evidence = json.loads(GEOGRAPHY.SOURCES.read_text())
        cls.atlas = json.loads(GEOGRAPHY.ATLAS.read_text())
        cls.payload = GEOGRAPHY.build(cls.evidence, cls.atlas)
        cls.eras = cls.payload['eras']
        cls.native = {r['id']: (r['cx'], r['cy']) for r in cls.atlas['regions']}

    def at(self, war):
        return next(e for e in self.eras if e['firstWar'] <= war <= e['lastWar'])

    def regions(self, war):
        return {r['id']: r for r in self.at(war)['regions']}

    def center(self, war, id_):
        r = self.regions(war)[id_]
        if 'cx' in r:
            return r['cx'], r['cy']
        return self.native[r['id']]

    def test_published_equals_generator(self):
        self.assertEqual(self.evidence['nativeAtlasSha256'], GEOGRAPHY.digest(GEOGRAPHY.ATLAS))
        self.assertEqual(self.payload, json.loads(GEOGRAPHY.OUTPUT.read_text()))

    def test_era_boundaries_and_rosters(self):
        self.assertEqual([(e['firstWar'], e['lastWar'], len(e['regions'])) for e in self.eras], [
            (1, 9, 9), (10, 29, 0), (30, 82, 23), (83, 104, 37), (105, 107, 37),
            (108, 131, 43), (132, 143, 53),
        ])
        self.assertEqual(self.at(1)['shape'], 'square')
        self.assertEqual(self.at(29)['shape'], 'square')
        self.assertEqual(self.regions(1)['Heartlands']['name'], 'Upper Heartlands')
        self.assertFalse(self.regions(1).keys() & self.native.keys())
        self.assertEqual(self.center(1, 'MooringCounty')[0], self.center(1, 'Deadlands')[0] - 200)
        self.assertEqual(self.center(1, 'MooringCounty')[1], self.center(1, 'Deadlands')[1] - 200)
        self.assertNotIn('AcrithiaHex', self.regions(82))
        self.assertIn('AcrithiaHex', self.regions(83))
        self.assertNotIn('SableportHex', self.regions(104))
        self.assertIn('SableportHex', self.regions(105))
        self.assertNotIn('OarbreakerHex', self.regions(107))
        self.assertNotIn('FishermansRowHex', self.regions(107))
        self.assertNotIn('ReaversPassHex', self.regions(107))
        self.assertIn('FishermansRowHex', self.regions(108))
        self.assertIn('ReaversPassHex', self.regions(108))
        self.assertNotIn('GutterHex', self.regions(131))
        self.assertEqual(self.regions(132).keys(), self.native.keys())

    def test_coastal_and_western_relocations(self):
        self.assertEqual(self.center(104, 'OarbreakerHex'), self.center(105, 'FarranacCoastHex'))
        self.assertEqual(self.center(104, 'FishermansRowHex'), self.center(105, 'WestgateHex'))
        self.assertEqual(self.center(104, 'FarranacCoastHex'), self.center(105, 'KingsCageHex'))
        self.assertEqual(self.center(104, 'WestgateHex'), self.center(105, 'SableportHex'))
        self.assertEqual(self.center(107, 'EndlessShoreHex'), self.center(108, 'ClahstraHex'))
        self.assertEqual(self.center(107, 'GodcroftsHex'), self.center(108, 'StlicanShelfHex'))
        self.assertEqual(self.center(107, 'TempestIslandHex'), self.center(108, 'EndlessShoreHex'))
        self.assertEqual(self.center(107, 'TheFingersHex'), self.center(108, 'ReaversPassHex'))
        self.assertEqual(self.center(131, 'OarbreakerHex'), self.center(132, 'GutterHex'))
        self.assertEqual(self.center(131, 'TheFingersHex'), self.center(132, 'WrestaHex'))

    def test_rejects_bad_evidence(self):
        evidence = copy.deepcopy(self.evidence)
        evidence['eras'][4]['move']['FarranacCoastHex'] = [-2, 0]
        with self.assertRaisesRegex(ValueError, 'overlapping regions'):
            GEOGRAPHY.build(evidence, self.atlas)
        evidence = copy.deepcopy(self.evidence)
        evidence['aliases']['FarranacCoastHex'] = ['Westgate']
        with self.assertRaisesRegex(ValueError, 'ambiguous region alias'):
            GEOGRAPHY.build(evidence, self.atlas)


if __name__ == '__main__':
    unittest.main()
