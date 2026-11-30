#!/usr/bin/env python3
"""Build TECH.md's dashboard timing bands from the audited local CSVs.

Bounds are linearly interpolated historical percentiles, not calibrated
prediction intervals or physical limits. Rebuild bands condition on completion.
"""

import argparse
import csv
import json
import math
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TRACKS = {"Aluminum": "aluminum", "Iron": "vehicle"}
# These are first completions for the upgrade group, not per-building ETAs.
INFRASTRUCTURE = {
    "Industry": ("firstIndustry", "First industry rebuild (seaport or storage depot)",
                 86, "TownBaseTier1", {"Seaport", "Storage Depot"}),
    "Airfields": ("aircraftDepot", "Aircraft depot rebuild", 132, "RelicBase", {"Aircraft Depot"}),
}
COHORTS = ("neutral", "flip")


def hours(value):
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    return result if math.isfinite(result) and result >= 0 else None


def band(sample):
    values = sorted(sample)

    def percentile(p):
        if not values:
            return None
        index = p * (len(values) - 1)
        lower = math.floor(index)
        return round(values[lower] + (values[math.ceil(index)] - values[lower]) * (index - lower), 3)

    return dict(low=percentile(0.025), mid=percentile(0.5), high=percentile(0.975), n=len(values))


def build_bands(unlocks, spells, through_war=None):
    tech = defaultdict(list)
    rebuilds = defaultdict(list)
    tech_wars, rebuild_wars = set(), set()
    for row in unlocks:
        war = int(row["war"])
        track = TRACKS.get(row["track"])
        elapsed = hours(row["elapsed_hours"])
        if (war >= 108 and (through_war is None or war <= through_war)
                and track and row["status"] == "ok" and elapsed is not None):
            tech[track, int(row["tier"])].append(elapsed)
            tech_wars.add(war)

    for row in spells:
        upgrade, cohort = row["upgrade"], row["cohort"]
        if upgrade not in INFRASTRUCTURE or cohort not in COHORTS or row["already_operating"] != "False":
            continue
        _, _, from_war, base, kinds = INFRASTRUCTURE[upgrade]
        war = int(row["war"])
        if (war < from_war or (through_war is not None and war > through_war)
                or row["base"] != base or row["completion_kind"] not in kinds):
            continue
        elapsed, limit = hours(row["completion_h"]), hours(row["limit_h"])
        if elapsed is not None and limit is not None and elapsed <= limit:
            rebuilds[upgrade, cohort].append(elapsed)
            rebuild_wars.add(war)

    infrastructure = {}
    for upgrade, (key, label, *_rest) in INFRASTRUCTURE.items():
        infrastructure[key] = {"label": label}
        for cohort in COHORTS:
            values = rebuilds[upgrade, cohort]
            summary = band(values)
            # A pending site's rebuild cannot have occurred before its last map observation.
            # Store durations only, in hours, to condition on the observed age in the browser.
            summary['completionHours'] = sorted(round(v, 4) for v in values)
            if upgrade == "Airfields":
                summary["base"] = "relic"
            infrastructure[key][cohort] = summary

    return {
        "tech": [dict(track=track, tier=tier, **band(sample))
                 for (track, tier), sample in sorted(tech.items())],
        "infrastructure": infrastructure,
        "trainingThroughWar": {"tech": max(tech_wars, default=None),
                               "infrastructure": max(rebuild_wars, default=None)},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--through-war", type=int, help="latest eligible donor war (inclusive)")
    parser.add_argument("--output", type=Path, default=ROOT / "src/war-dashboard/forecast-bands.json")
    args = parser.parse_args()
    with (ROOT / "tmp/warden-tech/unlocks.csv").open(newline="") as unlocks, \
            (ROOT / "tmp/industry-timing/capture_spells.csv").open(newline="") as spells:
        result = build_bands(csv.DictReader(unlocks), csv.DictReader(spells), args.through_war)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
