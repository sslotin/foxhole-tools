# Foxhole tech unlock timing

Two different clocks: **faction research** is measured from war start to a logged research-tier unlock; **base upgrades** are local and measured indirectly, from base capture to the first completed rebuild of a structure that requires the upgrade. Neither dataset supports an exact ETA in a new patch.

## Faction research: Wardens

Source: `Old Warden Tech Progress Dashboard.xlsx`. The Aluminum track covers weapons and structures; Iron covers vehicles. The summary sheets and the old `Current War Timing` tab yield **759 usable unlock timestamps across 35 wars, WC87–126**. The “current” tab is WC126, not live. Three entries were after their respective wars ended and were excluded: both WC97 T11s and WC117 Aluminum T12. The workbook has some historical Colonial tech-tree layouts, but no comparable Colonial timing series; these estimates are **Warden-only**. A research tier is a row in the tree, not a facility's T2/T3 label. Items can move between rows across wars.

The table uses the workbook's WC108+ cohort (15 observed wars, ending at WC126). Each cell is **median hours since war start (historical P10–P90); number of observations**. The map timeline instead uses the [fitted Gaussian P5/P50/P95](parser/scripts/replay-data.md) of each tier's observed hours in this cohort.

| Research tier | Aluminum | Iron |
|---|---:|---:|
| T1 | 16.1 (15.3–17.0); 14 | 17.1 (16.3–18.4); 14 |
| T2 | 35.9 (34.1–37.7); 14 | 37.0 (35.5–38.5); 14 |
| T3 | 60.0 (57.1–63.9); 15 | 60.3 (58.2–62.9); 15 |
| T4 | 85.0 (83.0–87.1); 15 | 87.5 (83.5–90.4); 15 |
| T5 | 116.3 (115.0–118.0); 14 | 119.7 (116.2–122.9); 15 |
| T6 | 159.6 (156.7–160.8); 15 | 161.3 (158.5–164.2); 15 |
| T7 | 202.5 (199.6–206.2); 15 | 206.9 (201.5–211.3); 15 |
| T8 | 250.1 (246.5–253.7); 15 | 249.3 (246.6–253.1); 14 |
| T9 | 308.2 (302.1–311.0); 13 | 309.9 (301.9–312.1); 13 |
| T10 | 363.4 (362.2–368.8); 12 | 357.5 (354.3–363.8); 12 |
| T11 | 427.7 (425.0–433.7); 11 | 413.1 (407.8–420.5); 11 |
| T12 | 606.7 (603.3–613.8); 7 | 473.7 (468.4–479.3); 10 |

- The tracks stay close through T9. The median **within-war** T11 → T12 gap is 181.2 h (7.6 d) for Aluminum and 60.6 h (2.5 d) for Iron. Missing entries are not evidence that the tier never unlocked. Late-tier estimates describe the wars in which the unlock was recorded.
- To update an ETA after a known unlock, add the historical median **within-war split** from that tier to the target, using only wars with both observations. Don't subtract the two unconditional tier medians.
- Rolling validation on 10 later wars (203 logged track-tier unlocks): **2.6 h MAE** at war start using WC108+ donors, versus **3.2 h** using all earlier wars. The WC108+ P10–P90 band covered **63%** of held-out unlocks, not 80%. Anchoring to the prior tier reduced MAE from 2.8 h to 2.5 h on the same 180 eligible observations; it did not improve every tier.

### Which research row unlocks facility tech?

[Technology](https://foxhole.wiki.gg/wiki/Technology#Special_Technologies) lists Tier 2 and Tier 3 Facilities as named automatic unlocks on **Weapons and Structures (Aluminum)**, not on Iron and not local base upgrades. They use the same refinery icon. Counting from the top in the archived full trees, its first occurrence is **row 5 (Tier 2 Facilities)** and its second is **row 10 (Tier 3 Facilities)** in all five inspected trees: [WC110 Warden](https://foxhole.wiki.gg/wiki/File:Tech_Tree.png), WC115 [Warden](https://foxhole.wiki.gg/wiki/File:Tech_Tree_Warden_115.jpg) and [Colonial](https://foxhole.wiki.gg/wiki/File:Tech_Tree_Colonial_115.jpg), and WC137 [Warden](https://foxhole.wiki.gg/wiki/File:Tech_Tree_Warden_137.jpg) and [Colonial](https://foxhole.wiki.gg/wiki/File:Tech_Tree_Colonial_137.jpg).

Applied to the historical Warden timings, row 5 gives **4.85 d** (116.3 h, P10–P90 115.0–118.0 h) and row 10 gives **15.14 d** (363.4 h, P10–P90 362.2–368.8 h). These are **row-based proxies**, not a directly sampled facility-unlock distribution: the workbook has no facility labels on its timing rows, and none of those three screenshot wars has its timing recorded there. Check the target war's tree before using the mapping.

### Stable row examples and the Iron → Copper switch

Across the five archived trees linked above, the **Bayonet** was at Aluminum T1 (16 h median), **T2 Gates and Walls** at Aluminum T3 (2.50 d), **Sledge Hammer and MG Pillbox** at Aluminum T4 (3.54 d), and **T3 Gates and Walls** at Aluminum T7 (8.44 d). Sledge Hammer was also T4 wherever recorded in the older workbook's named trees (9 Warden, 6 Colonial); the older Warden WC87–95 median for that row was 3.77 d.

Four more unlocks were on the same row in all five screenshots. Compare faction-specific items by shared `techId` in `parser/data/metadata.json`, not by display name. ETA ranges below are the Warden WC108–126 row distributions above, not measurements of the individual named unlocks.

| Unlock | Shared tech ID | Observed row | Median (historical P10–P90) |
|---|---|---|---:|
| Medic uniform | `UnlockMedicUniform` | Aluminum T1 | 16.1 h (15.3–17.0 h) |
| Ambulance | `UnlockAmbulance` | Vehicle T1 | 17.1 h (16.3–18.4 h) |
| BMS Black Bolt locomotive | `UnlockTrainEngine` | Vehicle T6 | 6.72 d (6.61–6.84 d) |
| Super-heavy tank (Predator / Ares) | `UnlockSuperTank` | Vehicle T12 | 19.74 d (19.52–19.97 d) |

These placements are **not verified hardcoded rows**. The Medic uniform also held at T1 in all 15 older named layouts; the older Warden Ambulance moved between T1–T3 and the Bayonet often appeared at T2–T3. A few later unlocks also demonstrably move: the Rocket Platform was at Aluminum T12 in WC110/115 but T11 in WC137; the Dry Dock was at Aluminum T7 in WC110, T5 in WC115, and T6 in WC137.

- **Mobile Harvester (BMS – Scrap Hauler):** Vehicle T8 in the old workbook (8 Warden and 6 Colonial placements) and the WC110/115 screenshots; it moved to **Vehicle T6 for both factions in WC137**. The only matched Harvester placements and completion timestamps are seven older Warden wars (WC87 and WC89–94): 227.2–257.7 h, median 252.9 h; WC88 has placement but no T8 timestamp. The historical Warden timing model puts T8 at **10.39 d** (P10–P90 10.28–10.55 d) and T6 at **6.72 d** (6.61–6.84 d). WC137 timings were not measured here; the latter is an old-era row proxy, not an Airborne ETA distribution. From the previous vehicle-row completion, the historical Warden median remaining time was **41.5 h** for T5 → T6 (P10–P90 38.7–44.8 h), **44.4 h** for T6 → T7 (41.1–47.6 h), and **43.4 h** for T7 → T8 (39.6–48.0 h).
- **Iron → Copper:** Iron Alloy funds the Harvester row, inclusive; Copper Alloy funds the row after it and all subsequent vehicle rows. The wiki's [Iron](https://foxhole.wiki.gg/wiki/Iron) and [Copper](https://foxhole.wiki.gg/wiki/Copper) pages describe the old T8 case. The U68 client validator (`0x140d182d0`) checks each vehicle row for `IronA` until it has seen `UnlockHarvester`, then checks `CopperA`; it does not check an absolute row number. The U68 editor test trees (`game_data/active-exports/War/Content/Blueprints/TechTree/BPEditorTechTree{W,C}.json`) demonstrate Harvester at T7 and first Copper at T8. They are not live war layouts. The switch is a faction tech milestone, not a shared calendar time. Actual field drops are a separate mechanism: the U68 spawn resolver (`0x140ccbd60`) checks vehicle-category completion and gives Copper priority on an Iron candidate when `CopperAmount < TargetCopperAmount`; it does not directly test the Harvester or its row. This matches the [older binary analysis](game_data/rares.md). The server's target-generation policy was not verified, so don't treat the research rule as a timestamp for the first Copper node.
- **Nearby vehicle unlocks change by layout.** In the named WC87–94 Warden and WC88–93 Colonial workbook trees, the 68 mm field cannon was at T7 in 14/14 trees; an anti-tank half-track was there in 7/8 Warden trees, and the Hoplite in 6/6 Colonial trees. At T8 the Warden 74c-2 Gunship appeared in 5/8 and the Colonial Doru in 4/6. In WC110/115, the row before Harvester included half-track variants and the Harvester row included light tanks. In WC137, the preceding row had scout aircraft and early armor; the Harvester row also had fighters, a light tank, gunboats, and a train locomotive. These are useful landmarks in those trees, not gates for Copper.
- **Stationary Harvesters are different:** base Salvage and Coal models have no faction-tech gate; Components and Sulfur, plus the Components Excavator, require Tier 2 Facilities. The Salvage, Coal, and Sulfur Excavators require Tier 3 Facilities. See `src/facility-calc/recipes.mjs` and the extracted structure `techId`s in `parser/data/metadata.json`.

## Base tech: capture to usable infrastructure

Sources: FoxholeStats Able event logs through WC142, aggregating both factions. The primary sample is the **first completed capture of a base inferred to start neutral**; enemy-to-friendly ownership flips are separate. A first T1 Town Base or Relic Base construction/capture can signal neutrality, but a prior tier upgrade or loss of an owned base is evidence against it. Match by war, region, and normalized site name. Stop at base loss, opposing construction/capture, or war end. Sites need a matching structure in the log; sites where it was already operating for the capturing faction are excluded. A same-faction structure `Taken` event is a proxy for the first usable rebuild. `Under Construction` is less consistently logged and is tracked separately; neither event records the unlock itself.

| Building / capture cohort | Able wars | Median days | Historical P10–P90 | Logged by 7 d | Logged before loss or war end |
|---|---|---:|---:|---:|---:|
| Seaport or storage depot / neutral | WC86–142 | **3.0** | 2.0–4.3 | 43% | 90/211 (43%) |
| Seaport or storage depot / neutral, aircraft era | WC132–142 | **3.2** | 1.9–4.5 | 42% | 37/88 (42%) |
| Aircraft depot / neutral | WC132–142 | **6.7** | 4.3–9.2 | 14% | 8/29 (28%) |
| Seaport or storage depot / enemy flip | WC86–142 | 2.8 | 2.1–4.6 | 7.8% | 1,252/16,051 (7.8%) |
| Aircraft depot / enemy flip | WC132–142 | 4.3 | 3.7–7.5 | 7.0% | 70/875 (8.0%) |

The medians and percentiles describe **completed rebuilds only**. The last two columns instead use **all eligible captures**, including short-lived holds and captures without a logged completion. Of the captures without a completion, 117/121 for neutral Industry and 17/21 for neutral Airfields ended at base loss or an opposing claim rather than war end. The observed frequencies are not probabilities assuming indefinite control or perfect log coverage. In the post-patch neutral sample, a seaport was first in 47 capture spells (median 2.7 d) and a storage depot in 43 (median 3.1 d). These are not independent type-specific forecasts where both buildings could be present. **All eight neutral aircraft rebuilds followed Relic Base captures**, across four wars; there is no neutral Town Base aircraft estimate. For neutral Industry, a rolling backtest across 37 WC132+ rebuilds gave **20.5 h MAE** and **76%** coverage for the historical P10–P90 band. Aircraft has too few observations for a useful backtest.

### How to interpret the proxy

- [Seaports](https://foxhole.wiki.gg/wiki/Seaport) and [storage depots](https://foxhole.wiki.gg/wiki/Storage_Depot) require **Industry** at a nearby Town Base. [Update 0.47](https://foxhole.wiki.gg/wiki/Update_0.47) significantly increased Industry unlock times; WC86 is the first post-update war, so WC83–85 are excluded from the main baseline.
- [Aircraft depots](https://foxhole.wiki.gg/wiki/Aircraft_Depot), first observed in WC132, require **Fortifications and Airfields** at a nearby Town Base or Relic Base. These are existing world structures rebuilt after destruction, not freely placed facilities.
- The [Base Upgrades wiki](https://foxhole.wiki.gg/wiki/Base_Upgrades) lists approximate **passive upgrade times** in friendly vs. neutral/enemy territory: Town Industry **1.6 vs. 5 days**; Town Fortifications and Airfields **19 h vs. 2.5 days**; Relic Fortifications and Airfields **29 h vs. 3.75 days**. These assume no assigned player spawns, at least five friendly structures in range, and at least 800 Salvage-equivalent in stockpile. Activity can shorten the wait; reconstruction can add time after the upgrade is ready. These figures are mechanics context, not measured percentiles or bounds.

## Front-page forecasts and replay

The Able dashboard uses the official war clock, not the currently selected catalog version. It displays local calendar times using the browser’s time zone. Its **historical 95% ranges** are the interpolated 2.5th and 97.5th percentiles of the recorded durations, not confidence intervals for the mean or guaranteed coverage for a future war. Research uses the Warden cohort above. For a pending map rebuild, compare only same-cohort completed rebuilds whose elapsed duration was at least the site's observed age; fewer than five such observations yields no ETA. This conditions on a rebuild eventually completing, not on maintaining ownership. Colors on the casualty table distinguish the two measured faction rates; the cutoff is their sum ≥100 deaths/hour.

The `?war=wc142` replay freezes the clock at **29 October 2026 18:00 UTC**. It excludes WC142 from rebuild training, and site selection uses no event after the cutoff. Eight of 53 measured hexes met the casualty threshold. Three open depot spells qualified. As a check against subsequent events, Loggerhead and Liar’s Haven rebuilt within their displayed intervals; Arcadia was lost before rebuilding. These two successes are not a calibration study. The replay has no verified aircraft-depot or seaport spell at that instant.

`npm run war:refresh` refreshes the small JSON snapshots in `public/war/`. Vite dev and preview refresh requested feeds at most once per ten minutes. When serving static files independently, use `npm run war:watch -- /path/to/served/war` on the publishing machine or publish regularly refreshed snapshots. A static build alone cannot keep a live feed current. The casualty collector pairs regional counter snapshots about an hour apart; on a cold start it reports warmup, not zero. Resistance, stale feeds and mixed-war snapshots do not produce active forecasts. Regenerate the bands with `python3 parser/scripts/war_forecast_bands.py`; use `--through-war 141 --output parser/examples/war-dashboard/forecast-bands.json` for the replay.

## Reproduction and handoff

Run from the project root. Dependencies: Python 3, NumPy, Matplotlib, `openpyxl` for the workbook, pandas for the event logs. The scripts, raw caches, and outputs under `tmp/` are **gitignored** and not part of the app. A fresh clone will not have them; preserve the local files if handing this off on a different machine. This document carries the main results independently of those files.

```sh
python3 tmp/warden-tech/model.py "$HOME/Downloads/Old Warden Tech Progress Dashboard.xlsx"
python3 tmp/industry-timing/model.py
python3 -m unittest discover -s tmp/warden-tech
python3 -m unittest discover -s tmp/industry-timing
```

### Faction research pipeline

- [Model](tmp/warden-tech/model.py) · [chart](tmp/warden-tech/unlock_timing.png) · [tier stats](tmp/warden-tech/tier_stats.csv) · [audited timestamps](tmp/warden-tech/unlocks.csv) · [backtest](tmp/warden-tech/backtest.csv).
- Workbook SHA-256: `2c5f49418ee9e48a4f1197f88f76c9d129270f74cac4c68133ec960bded65ccf`. The two numbered Downloads copies have the same hash. Use the raw timestamp cells in `Alu Summary` and `Iron Summary` (war labels, start, T1–T12); don't use cached average, chart, or prediction cells. The rows are ragged; a plain `zip` silently drops the WC126 column. Match `Current War Timing` to WC126 by start timestamp and deduplicate by `(track, war, tier)`. That tab supplies nine additional Iron timestamps. The `War 94 Progress Track` tab has sparse within-tier progress measurements and was not used for the ETA model.
- Subtract timestamps within each war and do not treat naive worksheet clocks as UTC. For the audit, `tmp/foxholestats/territory_data.json` supplies historical war lengths; the script flags timestamps before start or over six hours past the rounded duration. `unlocks.csv` retains flagged entries and the source sheet. Don't fill blanks, `N/A`, or spreadsheet errors with zero.
- `tier_stats.csv` contains both all-war and WC108+ counts/percentiles plus the median adjacent-tier gap and its own sample size. `--from-war` selects donors for CLI ETAs, `--anchor TRACK:TIER:HOURS` sets the latest observed unlock (one per track), and `--start` optionally turns the median elapsed hours into a calendar ETA; supply an explicit time-zone offset for calendar use. Backtesting uses only prior wars, on shared cases where each compared method has at least four donors. WC108 is a preexisting workbook split, not an estimated breakpoint.

### Base-tech pipeline

- [Model](tmp/industry-timing/model.py) · [distributions](tmp/industry-timing/distribution.png) · [stats](tmp/industry-timing/stats.csv) · [capture-level data](tmp/industry-timing/capture_spells.csv) · [backtest](tmp/industry-timing/backtest.csv).
- `tmp/foxholestats/war_events.csv` is the older parsed Able cache through WC139. `tmp/foxholestats/parse_war_events.py` parses the WC140 and WC141 HTML snapshots under `chart_pages/`. `territory_data.json` supplies chart windows; the last chart bin gets 30 minutes of slack. At collection time completed WC142 was still at FoxholeStats `index.php?map=Conquest_Total&days=999&slim=1`, not the `WC142` route. Its saved HTML is `tmp/industry-timing/WC142.html`; `wc142-war.json` is a snapshot of the [official war endpoint](https://war-service-live.foxholeservices.com/api/worldconquest/war) used to cut off resistance-mode events at the real war end. Do not assume `999` still points to WC142. For a refresh, save a war-numbered snapshot and verify its identity and full time coverage before including it.
- Use Unix timestamp differences for the waits; FoxholeStats `Game Day` is a one-indexed **hour**, used only to filter out startup/reset rows. Sort ties by event ID, deduplicate IDs per war, merge Town Base tier suffixes, and recognize `StorageFacility` as the Storage Depot icon. The model removes same-side, same-icon `Taken`/`Built` → `Lost` pairs within 120 seconds as likely region-flip echoes, but preserves failed `Under Construction` → `Lost` events. A same-faction upgrade to a higher Town Base tier is not a new ownership spell. Don't guess a different parent from a neighboring name; the exact-name join can miss legitimate sites.
- `capture_spells.csv` is one row per eligible named base capture and upgrade group before the already-operating exclusion. Use `cohort`, `war`, `upgrade`, `already_operating`, `completion_h`, `limit_h`, and `stop_reason` when recomputing the curves; `capture_id`, `attempt_id`, and `completion_id` trace cases back to the log. `completion_kind` is the **first** candidate building to finish. `attempt_h` may be missing when completion exists; a later rebuild's construction should not substitute for it. `stats.csv` has separate attempt/completion rows, empirical fractions by horizon, and 95% bootstrap intervals for the conditional mean (resample whole wars, not individual capture spells). The chart's top panels condition on completion; the bottom panels do not.
- The older July session `2026-07-31T07-54-57-972Z_019fb72b-5434-780a-9ee8-3ae1701ff24c.jsonl`, lines 2007–2065, established the first-neutral rule. Its WC83–140 median of 2.50 d (55 matches) was for a different matcher, using construction starts and pooling pre-patch wars. Don't compare it directly as a time trend against the completion medians above.

### If extending the models

- To forecast whether a currently held base will finish, estimate a separate probability of completion. Base loss is a competing event, not evidence that Industry didn't unlock; war end cuts off observation. The plotted fractions are descriptive, not a competing-risks model. A site roster independent of later build events would make the denominator usable prospectively. An actual unlock timestamp or observed progress snapshots would separate research time from the decision and labor to rebuild.
- Obtain comparable Colonial and current-patch timestamps before fitting faction effects or extrapolating the Warden tier model. For item/facility ETAs, map the item or facility gate to the target war's research row first. For aircraft depots, keep Town and Relic Bases separate once there is enough data; don't borrow the Relic median as a Town estimate.
