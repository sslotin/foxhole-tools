import json
from pathlib import Path
import runpy
from types import SimpleNamespace
import unittest
from unittest.mock import patch


storage = SimpleNamespace(**runpy.run_path(str(Path(__file__).with_name('replay-storage.py'))))
W, C = 'WARDENS', 'COLONIALS'


class StorageTest(unittest.TestCase):
    def test_capture_holds_and_rebuilds(self):
        control = [[1, 0, W], [2, 0, W], [3, 0, W], [8, 0, None], [10, 0, W], [14, 0, C]]
        events = [(1, 1, 0, 0, W), (2, 2, 0, 0, W), (4, 3, 0, 33, C),
                  (5, 4, 0, 33, W), (6, 5, 0, 33, None), (7, 6, 0, 33, W),
                  (9, 7, 0, 52, W), (10, 8, 0, 0, W), (11, 9, 0, 52, None),
                  (12, 10, 0, 52, W), (14, 11, 0, 0, C), (15, 12, 0, 52, C)]
        self.assertEqual(storage.completions(control, events), [[5, 0, 33, W, 1], [15, 0, 52, C, 14]])

    def test_upgrade_alone_is_not_taken(self):
        self.assertEqual(storage.completions([[1, 0, W]], [(2, 2, 0, 33, W)]), [])

    def test_same_second_order_and_echo(self):
        control = [[1, 0, W], [1, 1, C]]
        events = [(1, 1, 0, 33, W), (1, 2, 0, 0, W), (1, 3, 1, 0, C),
                  (1, 4, 1, 88, C), (1, 5, 1, 88, None), (2, 6, 1, 88, C), (2, 7, 0, 52, W)]
        self.assertEqual(storage.completions(control, reversed(events + events)),
                         [[2, 1, 88, C, 1], [2, 0, 52, W, 1]])

    def test_exact_join_and_verb(self):
        war = {'startAt': 100, 'endAt': 200, 'graph': [[100], [200]],
               'regions': [{'id': 'A', 'name': 'Alpha'}, {'id': 'B', 'name': 'Beta'}],
               'sites': [{'region': 0, 'name': 'Port', 'kind': 'town'},
                         {'region': 1, 'name': 'Port', 'kind': 'town'}]}
        def event(t, verb, place='Port'):
            return ('52', str(t), W, 'MapIconSeaportWarden',
                    f'Beta - {place} Seaport was {verb} by Wardens', W, '1', str(t))
        events = [event(99, 'Taken'), event(101, 'Under Construction'), event(102, 'Taken', 'port'),
                  event(103, 'Taken'), event(201, 'Taken')]
        with patch.object(storage.replay, 'archive_page', return_value=''), \
             patch.object(storage.replay, 'map_links', return_value={'beta': 'B'}), \
             patch.object(storage.replay, 'event_rows', return_value=events):
            source = {'shard': 'able', 'war': 142}
            self.assertEqual(list(storage.observations(source, war, {})), [(103, 103, 1, 52, W)])
            war['sites'].append(war['sites'][1])
            self.assertEqual(list(storage.observations(source, war, {})), [])

    def test_refinery_requires_operating_icon_and_named_town(self):
        war = {'startAt': 100, 'endAt': 200, 'graph': [[100], [200]],
               'regions': [{'id': 'A', 'name': 'Alpha'}],
               'sites': [{'region': 0, 'name': 'Port', 'kind': 'town'},
                         {'region': 0, 'name': 'Fort', 'kind': 'relic'}]}
        def event(t, place='Port Refinery', verb='Taken', icon='ManufacturingWarden'):
            return ('17', str(t), W, 'MapIcon' + icon,
                    f'Alpha - {place} was {verb} by Wardens', W, '1', str(t))
        events = [event(101, verb='Under Construction'), event(102, icon='RefineryWarden'),
                  event(103, icon='ManufacturingColonial'), event(104, 'Port Oil Refinery'),
                  event(105, 'Fort Refinery'), event(106), event(107, verb='Lost', icon='Manufacturing'),
                  event(108)]
        with patch.object(storage.replay, 'archive_page', return_value=''), \
             patch.object(storage.replay, 'map_links', return_value={'alpha': 'A'}), \
             patch.object(storage.replay, 'event_rows', return_value=events):
            rows = list(storage.observations({'shard': 'able', 'war': 142}, war, {}))
        self.assertEqual(rows, [(106, 106, 0, 17, W), (107, 107, 0, 17, None), (108, 108, 0, 17, W)])
        self.assertEqual(storage.completions([[100, 0, W]], [(100, 100, 0, 0, W), *rows]),
                         [[106, 0, 17, W, 100]])

    def test_baccae_ridge(self):
        war = json.loads((storage.PUBLIC / 'able-142.json').read_text())
        rows = json.loads((storage.PUBLIC / 'storage.json').read_text())['wars']['able-142']
        self.assertEqual(war['sites'][74]['name'], 'Baccae Ridge')
        self.assertIn([1793535841, 74, 17, C, 1793412721], rows)
        self.assertIn([1793535961, 74, 52, C, 1793412721], rows)


if __name__ == '__main__':
    unittest.main()
