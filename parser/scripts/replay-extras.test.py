#!/usr/bin/env python3
import gzip
import json
from pathlib import Path
import runpy
import unittest

GEN = runpy.run_path(str(Path(__file__).with_name('replay-extras.py')))
ROOT = GEN['ROOT']
PUBLIC = ROOT / 'public/replay'


def load(path):
    return json.loads(path.read_text())


class ReplayExtrasTests(unittest.TestCase):
    def test_timing_uses_audited_absolute_and_paired_prior_samples(self):
        def row(war, tier, elapsed, status='ok'):
            return {'track': 'Aluminum', 'war': war, 'tier': tier,
                    'elapsed_hours': elapsed, 'status': status}

        absolute, paired = GEN['historical_tech']([
            row(107, 1, 200), row(108, 1, 10), row(109, 1, 20), row(110, 1, 22),
            row(108, 2, 15), row(109, 2, 31), row(111, 2, 42), row(108, 2, 15),
            row(110, 2, 1000, 'after_end'), row(127, 2, 999),
        ])
        self.assertEqual((absolute['n'], absolute['mid'], absolute['sd']), (3, 20, 6.429))
        self.assertEqual(absolute['fitted'], {'p5': 6.758, 'p50': 17.333, 'p95': 27.908})
        self.assertEqual((paired['n'], paired['mid']), (3, 31))
        self.assertEqual(paired['fitted'], {'p5': 7.001, 'p50': 29.333, 'p95': 51.665})
        self.assertEqual(paired['previous'], {'n': 2, 'low': 5.15, 'mid': 8, 'high': 10.85, 'sd': 4.243})

    def test_gaussian_fit_with_no_spread_is_a_point(self):
        for sample in ([10], [10, 10]):
            self.assertEqual(GEN['absolute_timing'](sample)['fitted'], {'p5': 10, 'p50': 10, 'p95': 10})

    def test_public_timing_does_not_infer_archive_starts(self):
        tech = load(PUBLIC / 'comparison.json')['wardenTech']
        self.assertEqual(tech['donorRange'], [108, 126])
        self.assertEqual(tech['startsMs'], {'able-142': 1793120403238})
        self.assertEqual({row['track'] for row in tech['rows']}, {'vehicle', 'aluminum'})
        rows = {}
        for r in tech['rows']:
            self.assertTrue(r['low'] <= r['mid'] <= r['high'] and r['sd'] >= 0)
            p5, p50, p95 = (r['fitted'][k] for k in ('p5', 'p50', 'p95'))
            self.assertTrue(0 <= p5 <= p50 <= p95)
            rows[r['track'], r['tier']] = (p5, p50, p95, r['n'])
        self.assertEqual(rows['aluminum', 4], (82.309, 85.173, 88.038, 15))
        self.assertEqual(rows['aluminum', 5], (113.912, 116.629, 119.345, 14))
        self.assertEqual(rows['aluminum', 10], (358.986, 364.814, 370.641, 12))
        self.assertEqual(rows['vehicle', 6], (157.444, 161.499, 165.554, 15))

    def test_regional_overview_keeps_faction_order_and_missing_values(self):
        rows = {'hex': [[1, 0, 7, None, 2], [2, None, None, None, None]]}
        self.assertEqual(GEN['regional_overview']('able-142', [1, 2], rows), {
            'war': 'able-142', 'times': [1, 2], 'regions': {'hex': [[0, 7, None, 2], [None] * 4]},
        })

    def test_control_reads_capture_columns_at_exact_overview_times(self):
        names = ('Warden Players', 'Collie Players', 'Warden Captures', 'Collie Captures',
                 'Warden Casualties', 'Collie Casualties', 'Warden Casualty Rate', 'Collie Casualty Rate')
        page = '''window.location.href = "/index.php?map=Hex&days=WC142"
                  <option selected='selected' value='WC142'>WC142</option>
                  <a class='active' href="https://foxholestats.com/">ABLE'''
        page += ''.join(f"data1.addColumn('number', '{name}');" for name in names)
        row = 'data1.addRow([new Date(1000),4,5,0,7,100,200,30,0,40,0]);'
        expected = {1: [0, 7], 2: [None, None]}

        def parse(rows):
            return GEN['regional_rows'](page + rows, 'Hex', 142, expected, (2, 3))

        self.assertEqual(parse(row + row.replace('1000', '3000')), [[1, 0, 7], [2, None, None]])
        for invalid in ('', row + row, row.replace('1000', '1001'), row.replace(',7,', ',-1,')):
            with self.assertRaises(ValueError):
                parse(invalid)
        for bad in ([None, 7], [7, 0]):
            with self.assertRaises(ValueError):
                GEN['verify_control']('able-142', expected, {'Hex': [[1, *bad], [2, None, None]]})

    def test_published_control_matches_each_world_report_except_known_gaps(self):
        root = PUBLIC / 'regions'
        atlas = {r['id'] for r in load(ROOT / 'public/map/atlas.json')['regions']}
        self.assertEqual({p.stem for p in (root / 'control').glob('*.json')}, atlas)
        wars = load(root / 'manifest.json')['wars']
        series = []
        for region in atlas:
            data = load(root / 'control' / f'{region}.json')
            self.assertEqual((data['schemaVersion'], data['id']), (1, region))
            self.assertEqual(set(data['wars']), set(wars))
            series.append(data['wars'])
        for war in wars:
            times = load(root / war / 'overview.json')['times']
            graph = load(PUBLIC / f'{war}.json')['graph']
            for region in series:
                self.assertEqual([row[0] for row in region[war]], times)
            for i, (t, w, c, _, _) in enumerate(graph):
                pairs = [region[war][i][1:] for region in series]
                if (w, c) == (None, None) or (war, t) == ('able-137', 1783442521):
                    self.assertEqual(pairs, [[None, None]] * len(atlas))
                else:
                    self.assertTrue(all(type(v) is int and v >= 0 for pair in pairs for v in pair))
                    self.assertEqual(tuple(map(sum, zip(*pairs))), (w, c), (war, t))

    def test_regional_manifest_and_every_published_report(self):
        root = PUBLIC / 'regions'
        manifest = load(root / 'manifest.json')
        self.assertEqual(manifest['schemaVersion'], 1)
        self.assertEqual(set(manifest['wars']), {f'able-{i}' for i in range(135, 143)})
        atlas = {r['id'] for r in load(ROOT / 'public/map/atlas.json')['regions']}
        for war, entry in manifest['wars'].items():
            with self.subTest(war=war):
                archive = root / war
                overview_raw = (archive / 'overview.json').read_bytes()
                self.assertLess(len(gzip.compress(overview_raw)), 380 * 1024)
                overview = json.loads(overview_raw)
                times = overview['times']
                self.assertEqual(overview['war'], war)
                self.assertEqual(set(overview['regions']), atlas)
                self.assertEqual((times[0], times[-1], len(times), len(atlas)),
                                 (entry['startAt'], entry['endAt'], entry['sampleCount'], entry['regionCount']))
                graph = load(PUBLIC / f'{war}.json')['graph']
                self.assertEqual(times, [r[0] for r in graph])
                counts = [[0, 0] if r[3] is not None else [None, None] for r in graph]
                source = load(archive / 'sources.json')
                self.assertEqual(source['war'], war)
                self.assertEqual(set(source['sha256']), atlas)
                for region in atlas:
                    self.assertRegex(source['sha256'][region], r'^[0-9a-f]{64}$')
                    capture = load(archive / f'{region}.json')
                    self.assertEqual((capture['id'], capture['war']), (region, war))
                    self.assertEqual([r[0] for r in capture['rows']], times)
                    self.assertEqual(overview['regions'][region], [r[1:] for r in capture['rows']])
                    for i, (_, w, c, wr, cr) in enumerate(capture['rows']):
                        if counts[i][0] is None:
                            self.assertEqual([w, c, wr, cr], [None] * 4)
                        else:
                            counts[i][0] += w
                            counts[i][1] += c
                self.assertEqual(counts, [r[3:5] for r in graph])


if __name__ == '__main__':
    unittest.main()
