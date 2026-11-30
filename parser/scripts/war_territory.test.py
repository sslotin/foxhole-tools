import copy
import unittest

import war_territory as territory


START = 1_793_120_821_000
HOUR = territory.HOUR


def chart(rows, selected=142, name='Conquest_Total'):
    return '\n'.join([
        f'<option selected="selected" value="999">WC{selected}</option>',
        f'window.location.href = "/index.php?map={name}&days=";',
        "data1.addColumn('number', 'Warden Captures');//3",
        "data1.addColumn('number', 'Collie Captures');//4",
        *(f'data1.addRow([new Date({t}),0,0,{w},{c},10,20,]);' for t, w, c in rows),
    ])


class TerritoryTest(unittest.TestCase):
    def test_chart_identity_columns_cutoff_and_duplicates(self):
        rows = [(START, 23, 19), (START + HOUR, 1, 2), (START, 26, 20)]
        self.assertEqual(territory.chart_rows(chart(rows), 142, START), [(START, 26, 20)])
        self.assertEqual(territory.chart_rows(chart(rows), 142, end=START), [(START, 26, 20)])
        for source in [chart(rows, selected=141), chart(rows, name='DeadlandsHex')]:
            with self.assertRaises(ValueError):
                territory.chart_rows(source, 142)

    def test_exact_age_midrank_with_causal_values_and_missing(self):
        t = START - 1000 * HOUR
        target_age = 5*HOUR
        gap = territory.MAX_GAP
        def readings(w, c, offset):
            return [(t, 40, 40), (t + target_age - offset, w, c), (t + target_age + 1, 999, 0)]
        wars = [readings(5, 95, 1), readings(60, 40, gap), readings(90, 60, 1),
                readings(80, 20, 1), readings(1, 1, 1), readings(55, 45, gap+1), [(t, 45, 55)], []]
        result = territory.compare((3, 2), wars, target_age, 8)
        self.assertEqual((result['n'], result['below'], result['tied'], result['percentile']), (4, 1, 2, 50))
        self.assertEqual(result['endedOrUnobservedBeforeAge'], 1)
        self.assertEqual(result['missingAtAge'], 3)

    def test_replay_cut_and_openings_compares_current_value(self):
        war = {'number': 142, 'start': START, 'end': START + 100*HOUR, 'resistance': START + 101*HOUR}
        t = START - 1000 * HOUR
        past = {1: [(t, 5, 95), (t + 6*HOUR, 20, 80), (t + 7*HOUR, 90, 10)]}
        rows = [(START, 45, 55), (START+6*HOUR, 10, 90), (START+7*HOUR, 60, 40)]
        now = START+7*HOUR+300_000
        base = territory.snapshot(war, now, past, lambda: chart(rows))
        perturbed = copy.deepcopy(past)
        perturbed[1].append((t + 7*HOUR + 1000, 5, 995))
        perturbed[142] = [(START+8*HOUR, 999, 0)]
        full = territory.snapshot(dict(war, winner='ignored'), now, perturbed,
                                  lambda: chart(rows + [(now+1, 200, 800)]))
        self.assertEqual(base, full)
        self.assertEqual(full['point']['warden'], 60)
        self.assertEqual(full['sameAge']['percentile'], 0)
        self.assertEqual(full['vsOpenings']['percentile'], 100)
        self.assertEqual(full['series'][-1], [7*3600, 6000])

    def test_stale_and_resistance_never_rank(self):
        war = {'number': 142, 'start': START, 'end': START + 2*HOUR, 'resistance': START+3*HOUR}
        rows = [(START, 10, 90)]
        stale = territory.snapshot(war, START + territory.MAX_GAP + 1, {}, lambda: chart(rows))
        self.assertEqual(stale['status'], 'stale')
        self.assertIsNone(stale['sameAge'])
        inactive = territory.snapshot(war, START+3*HOUR, {}, lambda: self.fail('fetched in resistance'))
        self.assertEqual(inactive['warStatus'], 'resistance')
        self.assertIsNone(inactive['vsOpenings'])
        self.assertEqual(inactive['series'], [])


if __name__ == '__main__':
    unittest.main()
