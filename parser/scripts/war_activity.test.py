"""Run with python3 parser/scripts/war_activity.test.py."""
from pathlib import Path
import unittest

import war_activity as activity


M = activity.MINUTE
START = 1_793_120_403_238
NOW = START + 10 * activity.WINDOW
REGIONS = ['DeadLandsHex', 'MarbanHollow', 'WestgateHex']


def official(war_number=142, start=START, end=None, resistance=None):
    return {'warId': f'able-{war_number}', 'warNumber': war_number, 'conquestStartTime': start,
            'conquestEndTime': end, 'resistanceStartTime': resistance}


def report(warden, colonial, day=10):
    return {'wardenCasualties': warden, 'colonialCasualties': colonial, 'dayOfWar': day}


def api(wars=None, reports=None, maps=REGIONS):
    wars = iter(wars or [official()] * 2)

    def get(endpoint):
        if endpoint == 'war':
            obj = next(wars)
        elif endpoint == 'maps':
            obj = maps
        else:
            obj = reports.get(endpoint.removeprefix('warReport/'), OSError('map unavailable'))
        if isinstance(obj, Exception):
            raise obj
        return obj
    return get


def sample(time, **counts):
    return {'time': time, 'counts': counts}


def state(*samples):
    return {'war': activity.war_fields(official())['key'], 'samples': list(samples)}


class ActivityTests(unittest.TestCase):
    def run_live(self, getter, cache=None, previous=None, now=NOW):
        return activity.live(getter, cache or {}, previous, lambda: now)

    def test_warmup_and_closest_hour_rates_scale_by_exact_interval(self):
        getter = api(reports={'DeadLandsHex': report(1000, 250)})
        first, cache = self.run_live(getter)
        self.assertEqual(first['coverage']['status'], 'warming-up')
        self.assertEqual(first['casualties'], [])
        self.assertEqual(len(cache['samples']), 1)
        getter = api(reports={'DeadLandsHex': report(1110, 250)})
        result, _ = self.run_live(getter, cache, now=NOW + 66 * M)
        self.assertEqual(result['coverage']['status'], 'partial')
        self.assertEqual(result['coverage']['windowMinutes'], 66)
        self.assertEqual(result['coverage']['measuredRegions'], 1)
        self.assertEqual(result['coverage']['expectedRegions'], 3)
        self.assertEqual(result['casualties'], [{'region': 'DeadLandsHex', 'warden': 100.0, 'colonial': 0.0}])

    def test_always_uses_closest_in_range_baseline(self):
        records = [sample(NOW - offset * M) for offset in (85, 72, 63, 52, 13)]
        self.assertEqual(activity.interval(records, NOW), records[2])
        self.assertIsNone(activity.interval([records[0], records[-1]], NOW))

    def test_uses_known_zero_but_excludes_missing_or_reset_reports(self):
        cache = state(sample(NOW - 60 * M, DeadLandsHex=[100, 200, 9], MarbanHollow=[120, 250, 9],
                             WestgateHex=[30, 28, 9]),
                      sample(NOW - 30 * M, DeadLandsHex=[100, 200, 9], MarbanHollow=[1, 2, 1]))
        getter = api(reports={'DeadLandsHex': report(100, 200), 'MarbanHollow': report(200, 300),
                              'WestgateHex': {'wardenCasualties': 100}})
        result, _ = self.run_live(getter, cache)
        self.assertEqual(result['casualties'], [{'region': 'DeadLandsHex', 'warden': 0.0, 'colonial': 0.0}])
        self.assertEqual(result['coverage']['excluded'], {'MarbanHollow': 'counter-reset', 'WestgateHex': 'missing'})

    def test_gap_is_stale_not_scaled_into_an_hour(self):
        getter = api(reports={'DeadLandsHex': report(1000, 900)})
        result, cache = self.run_live(getter, state(sample(NOW - 100 * M, DeadLandsHex=[0, 0, 0])))
        self.assertEqual(result['coverage']['status'], 'stale')
        self.assertEqual(result['casualties'], [])
        self.assertEqual(len(cache['samples']), 1)

    def test_official_identity_change_during_collection_discards_samples(self):
        getter = api([official(), official(143, start=NOW)], reports={'DeadLandsHex': report(100, 100)})
        result, cache = self.run_live(getter, state(sample(NOW - 60 * M, DeadLandsHex=[0, 0, 0])))
        self.assertEqual(result['warNumber'], 143)
        self.assertEqual(result['coverage']['status'], 'warming-up')
        self.assertEqual(result['casualties'], [])
        self.assertEqual(cache, {})

    def test_transition_into_resistance_rejects_an_in_progress_snapshot(self):
        getter = api([official(), official(end=NOW - M, resistance=NOW)],
                     reports={'DeadLandsHex': report(100, 100)})
        result, cache = self.run_live(getter, state(sample(NOW - 60 * M, DeadLandsHex=[0, 0, 0])))
        self.assertEqual(result['warStatus'], 'resistance')
        self.assertEqual(result['endTime'], activity.iso(NOW - M))
        self.assertEqual(result['casualties'], [])
        self.assertEqual(cache, {})

    def test_no_rates_from_stale_reports(self):
        getter = api(reports={name: activity.StaleResponse('old map') for name in REGIONS})
        result, _ = self.run_live(getter, state(sample(NOW - 60 * M, DeadLandsHex=[0, 0, 0])))
        self.assertEqual(result['warStatus'], 'active')
        self.assertEqual(result['coverage']['status'], 'stale')
        self.assertEqual(result['casualties'], [])

    def test_samples_from_another_war_with_same_number_are_ignored(self):
        getter = api([official(start=START + 60 * M)] * 2, reports={'DeadLandsHex': report(100, 100)})
        result, cache = self.run_live(getter, state(sample(NOW - 60 * M, DeadLandsHex=[0, 0, 0])))
        self.assertEqual(result['coverage']['status'], 'warming-up')
        self.assertEqual(len(cache['samples']), 1)
        self.assertNotEqual(cache['war'], state()['war'])

    def test_resistance_and_scheduled_do_not_request_reports(self):
        for data, phase in ((official(end=NOW - M, resistance=NOW), 'resistance'),
                            (official(end=NOW - M, resistance=NOW + M), 'ended'),
                            (official(start=NOW + M), 'scheduled')):
            with self.subTest(phase=phase):
                result, cache = self.run_live(api([data]))
                self.assertEqual(result['warStatus'], phase)
                self.assertEqual(result['coverage']['status'], phase)
                self.assertEqual(result['casualties'], [])
                self.assertEqual(cache, {})

    def test_failed_clock_does_not_make_old_data_look_current(self):
        previous_time = NOW - 60 * M
        previous = activity.payload(activity.war_fields(official()), previous_time, 'ok')
        previous['casualties'] = [{'region': 'DeadLandsHex', 'warden': 300, 'colonial': 250}]
        result, _ = self.run_live(api([activity.StaleResponse('old clock')]), previous=previous)
        self.assertEqual(result['warStatus'], 'unavailable')
        self.assertEqual(result['coverage']['status'], 'stale')
        self.assertEqual(result['asOf'], activity.iso(previous_time))
        self.assertEqual(result['casualties'], [])

    def test_poll_throttles_report_collection_without_changing_sample_time(self):
        result, cache = self.run_live(api(reports={'DeadLandsHex': report(100, 100)}))
        updated, _ = self.run_live(api([official()]), cache, result, now=NOW + M)
        self.assertEqual(updated['coverage'], result['coverage'])
        self.assertNotEqual(updated['asOf'], result['asOf'])

    def test_malformed_report_is_not_measured(self):
        for field in ('wardenCasualties', 'colonialCasualties', 'dayOfWar'):
            for value in (-1, None, '0', False):
                data = {**report(100, 100), field: value}
                with self.subTest(data=data), self.assertRaises(ValueError):
                    activity.report_counts(data)

    def test_chart_requires_identity_and_war_start_coverage_and_ignores_future(self):
        html = "<option selected='selected' value='999'>WC142</option>\n"
        html += 'window.location.href = "/index.php?map=DeadLandsHex&days="+this.value;\n'
        html += 'data-map="DeadLandsHex"\n'
        html += "data1.addColumn('number', 'Warden Casualties');//5\n"
        html += "data1.addColumn('number', 'Collie Casualties');//6\n"
        for stamp, warden, colonial in [(START, 0, 1), (START + M, 2, 3), (NOW + M, 1000, 1000)]:
            html += f'data1.addRow([new Date({stamp}),0,0,0,0,{warden},{colonial},0]);\n'
        war = activity.war_fields(official())
        names, rows = activity.read_regional_chart(html, 'DeadLandsHex', war, NOW)
        self.assertEqual(names, {'DeadLandsHex'})
        self.assertEqual(rows, [{'time': START, 'counts': [0, 1]}, {'time': START + M, 'counts': [2, 3]}])
        with self.assertRaises(ValueError):
            activity.read_regional_chart(html, 'WestgateHex', war, NOW)
        with self.assertRaises(ValueError):
            activity.read_regional_chart(html.replace('WC142', 'WC143'), 'DeadLandsHex', war, NOW)
        with self.assertRaises(ValueError):
            activity.read_regional_chart(html.replace(str(START), str(NOW)).replace(str(START + M), str(NOW + M)),
                                         'DeadLandsHex', war, NOW)

    def test_checked_in_replay_is_real_non_future_clock_and_per_hex_rate_data(self):
        path = Path(__file__).resolve().parents[1] / 'examples/war-dashboard/activity.json'
        fixture = activity.read_json(path)
        self.assertTrue(fixture['historical'])
        self.assertIsNone(fixture['endTime'])
        self.assertEqual(fixture['warNumber'], 142)
        self.assertEqual(fixture['warStatus'], 'active')
        self.assertEqual(fixture['asOf'], '2026-10-29T18:00:00Z')
        self.assertLess(fixture['coverage']['windowEnd'], fixture['asOf'])
        self.assertEqual(fixture['coverage']['windowMinutes'], 61.02)
        self.assertEqual(fixture['coverage']['measuredRegions'], 53)
        self.assertIn({'region': 'DeadLandsHex', 'warden': 433.7, 'colonial': 526.1}, fixture['casualties'])
        self.assertEqual(len({row['region'] for row in fixture['casualties']}), len(fixture['casualties']))
        self.assertNotIn('Conquest_Total', {row['region'] for row in fixture['casualties']})


if __name__ == '__main__':
    unittest.main()
