import unittest

from war_forecast_bands import band, build_bands


def unlock(**fields):
    return dict(dict(track="Aluminum", war="108", tier="1", status="ok", elapsed_hours="20"), **fields)


def spell(**fields):
    return dict(dict(upgrade="Industry", cohort="neutral", war="86", base="TownBaseTier1",
                     already_operating="False", completion_kind="Storage Depot", completion_h="72",
                     limit_h="120"), **fields)


class WarForecastBandsTest(unittest.TestCase):
    def test_linear_central_95_percent_and_small_samples(self):
        self.assertEqual(band([100, 0]), dict(low=2.5, mid=50, high=97.5, n=2))
        self.assertEqual(band([72]), dict(low=72, mid=72, high=72, n=1))
        self.assertEqual(band([]), dict(low=None, mid=None, high=None, n=0))

    def test_usable_warden_unlocks_by_track_and_tier(self):
        result = build_bands([
            unlock(war="107"), unlock(status="after_end"), unlock(elapsed_hours="NaN"),
            unlock(), unlock(track="Iron", tier="2", elapsed_hours="40"),
        ], [])
        self.assertEqual(result["tech"], [
            dict(track="aluminum", tier=1, **band([20])),
            dict(track="vehicle", tier=2, **band([40])),
        ])

    def test_rebuilds_condition_on_eligible_completion(self):
        aircraft = dict(upgrade="Airfields", base="RelicBase", completion_kind="Aircraft Depot")
        result = build_bands([], [
            spell(), spell(completion_kind="Seaport", completion_h="48"),
            spell(cohort="flip", completion_h="96"),
            spell(war="85"), spell(cohort="unknown"), spell(already_operating="True"),
            spell(completion_h=""), spell(completion_h="121"), spell(completion_h="-1"),
            spell(**aircraft, war="131"), spell(**(aircraft | dict(war="132", base="TownBaseTier1"))),
            spell(**aircraft, war="132", completion_h="98"),
        ])["infrastructure"]
        self.assertEqual(result["firstIndustry"]["neutral"], dict(completionHours=[48, 72], **band([48, 72])))
        self.assertEqual(result["firstIndustry"]["flip"], dict(completionHours=[96], **band([96])))
        self.assertEqual(result["aircraftDepot"]["neutral"], dict(base="relic", completionHours=[98], **band([98])))
        self.assertEqual(result["aircraftDepot"]["flip"], dict(base="relic", completionHours=[], **band([])))

    def test_replay_excludes_current_war_and_later_donors(self):
        result = build_bands(
            [unlock(war="126"), unlock(war="142")],
            [spell(war="141"), spell(war="142"), spell(war="143")],
            through_war=141,
        )
        self.assertEqual(result["trainingThroughWar"], dict(tech=126, infrastructure=141))
        self.assertEqual(result["tech"][0]["n"], 1)
        self.assertEqual(result["infrastructure"]["firstIndustry"]["neutral"]["n"], 1)


if __name__ == "__main__":
    unittest.main()
