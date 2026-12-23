#!/usr/bin/env python3
from collections import Counter
import json
from pathlib import Path
import runpy
from types import SimpleNamespace
import unittest

status = SimpleNamespace(**runpy.run_path(str(Path(__file__).with_name('replay-status.py'))))
resources = status.resources
PINS = json.loads(resources.PINS.read_text())
INDEX = json.loads((status.OUTPUT / 'manifest.json').read_text())


def sidecar(war):
    return json.loads((status.OUTPUT / (war + '.json')).read_text())


class HistoricalStatus(unittest.TestCase):
    def test_published_coverage_clocks_and_layout_binding(self):
        timeline = {w['id']: w for name in ('manifest.json', 'frozen/manifest.json')
                    for w in json.loads((resources.REPLAY / name).read_text())['wars']}
        self.assertEqual(INDEX['schemaVersion'], 1)
        self.assertEqual(INDEX['wars'].keys(), {war for war, pin in PINS.items() if 'capturedAt' in pin})
        self.assertEqual({p.name for p in status.OUTPUT.glob('*.json')},
                         {'manifest.json'} | {war + '.json' for war in INDEX['wars']})
        flags = Counter()
        for war, row in INDEX['wars'].items():
            with self.subTest(war=war):
                pin = PINS[war]
                self.assertEqual(row['file'], war + '.json')
                sources = [row, *row.get('additionalSources', [])]
                expected = ([status.VICTORY[war]] if war in status.VICTORY else []) + [pin]
                if war == 'able-143':
                    expected.append(status.HANDOFF)
                self.assertEqual([(s['sourceSha256'], s['capturedAt']) for s in sources],
                                 [(p['sha256'], p['capturedAt']) for p in expected])
                layout = json.loads((resources.OUTPUT / row['file']).read_text())['regions']
                data = sidecar(war)
                self.assertEqual((data['schemaVersion'], data['war']), (1, war))
                self.assertEqual(data['layoutId'], resources.layout_id(layout))
                regions = data['regions']
                omitted = {'baker-3': 6, 'baker-20': 4, 'baker-23': 3}.get(war, 0)
                self.assertEqual(len(regions), len(layout) - omitted)
                self.assertEqual(row['regions'], len(regions))
                self.assertEqual(row['markers'], sum(len(rows) for frames in regions.values() for _, rows in frames))
                through = timeline[war]['endAt']
                if war == 'able-143':
                    self.assertEqual(sum(frames[-1][0] > through for frames in regions.values()), 20)
                    through = 1797705781  # Same-Conquest capture, not a chart endpoint.
                for region, frames in regions.items():
                    self.assertEqual(len(frames), len(sources))
                    previous = timeline[war]['startAt'] - 1
                    for at, rows in frames:
                        self.assertTrue(previous < at <= through)
                        previous = at
                        self.assertEqual(len(rows), len(layout[region]))
                        for team, bits in rows:
                            self.assertIn(team, (0, 1, 2))
                            flags[bits] += 1
        self.assertEqual(flags, {0: 57555, 4: 30, 8: 485, 16: 24})

    def test_known_regional_clocks_and_indices(self):
        self.assertEqual(sidecar('able-143')['layoutId'], 4265955296)
        for war, at in [('able-119', 1733015881), ('able-138', 1786895527),
                        ('able-142', 1794763696), ('able-143', 1797020582)]:
            self.assertEqual(sidecar(war)['regions']['AcrithiaHex'][int(war in status.VICTORY)][0], at)
        self.assertEqual(sidecar('able-143')['regions']['DeadLandsHex'][0][0], 1796701506)
        self.assertEqual(sidecar('able-140')['regions']['NevishLineHex'][0][0], 1789515850)
        self.assertEqual(sidecar('able-143')['regions']['AcrithiaHex'][1][1][:4],
                         [[0, 0], [0, 0], [0, 0], [2, 0]])

    def test_exact_positions_no_backdating_or_unknown_as_neutral(self):
        layout = {'Hex': [[.1, .2, 75], [.1, .2, 88]]}
        items = [dict(x=.1, y=.2, iconType=88, teamId='WARDENS', flags=8),
                 dict(x=.1, y=.2, iconType=75, teamId='COLONIALS', flags=0)]

        def generate(rows=items, at=10001, end=11, points=layout):
            return status.statuses([('Hex', at, rows)], points, 10, end, 11000)

        self.assertEqual(generate(), {'Hex': [11, [[2, 0], [1, 8]]]})
        for at in [9999, 11001, None]:
            with self.assertRaises(ValueError):
                generate(at=at)
        with self.assertRaises(ValueError):
            generate(end=10)
        with self.assertRaises(ValueError):
            generate(points={'Hex': layout['Hex'][::-1]})
        for change in [dict(teamId='UNKNOWN'), dict(flags=None), dict(x=.100000001)]:
            with self.assertRaises(ValueError):
                generate([{**items[0], **change}, items[1]])
        for rows in [items[:1], items * 2]:
            with self.assertRaises(ValueError):
                generate(rows)

    def test_pinned_sources_reproduce_every_file(self):
        for pin in [status.HANDOFF, status.CONQUEST, *status.VICTORY.values(), *(PINS[war] for war in INDEX['wars'])]:
            if not (resources.ROOT / pin['file']).is_file():
                self.skipTest(f"archive not cached: {pin['file']}")
        frozen = json.loads((resources.REPLAY / 'frozen/manifest.json').read_text())['wars'][0]
        with self.assertRaises(ValueError):
            status.handoff_end({**frozen, 'warId': 'other'})
        with self.assertRaises(ValueError):
            status.observations('able-142', {**PINS['able-142'], 'sha256': '0' * 64}, 0)
        for name, payload in status.build().items():
            self.assertEqual((status.OUTPUT / name).read_text(), json.dumps(payload, separators=(',', ':')) + '\n')


if __name__ == '__main__':
    unittest.main()
