# Pinned wiki comparison — U68 devbranch 1.68.12.0 post-build

This is a post-generation value check, not the earlier field-presence/raw-evidence audit. Wiki data is used only as a comparison, never as a generator input.

- Wiki identity: **646/760** audit-census codes verified by code (`code` or `code+title`), across **579** articles. Title-only, related and tier-context matches are excluded.
- Generated metadata: **760** entries; **646/646** verified codes present in this build. At least one equivalent value was compared for **646/646** verified codes.
- Selected infobox occurrences: **12,416/19,099**; **8,760** comparable (8,114 excluding codename anchors), across **103** template/field families.
- Unselected occurrences: **3,882** PRD slots (separate audit); **868** presentation / editorial metadata; **1,933** unselected (no verified comparison rule). These are not missing or discrepant.
- Earlier presence ledger (`stored`, not a verified comparability denominator): **4,869/5,075** occurrences now have an equivalent comparison. Additional comparisons use fields not marked `stored` by that earlier audit.
- Entity class supplement: **3** code-anchored infobox/entity-type conflicts (not counted as infobox properties).
- Facility supplement: 17/17 exact-match facility pages with generated modifications supplied parseable revision-pinned Upgrades costs. This adds **40** upgrade cost rows; no broader production recipe parity is claimed.
- Total comparable: **8,803/12,459** selected rows including supplements. **8,285** exact, **405** precision-compatible, **73** value differences, **22** name drift, **18** classification drift; **525** unconfirmed, **3,131** not comparable.

## By field

| Field | Selected | Compared | Exact | Precision-compatible | Value differences | Name drift | Classification drift | Unconfirmed | Not comparable |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `addedburning` | 4 | 2 | 2 | 0 | 0 | 0 | 0 | 2 | 0 |
| `agility` | 38 | 37 | 37 | 0 | 0 | 0 | 0 | 1 | 0 |
| `airspeed` | 16 | 16 | 16 | 0 | 0 | 0 | 0 | 0 | 0 |
| `ammo` | 53 | 44 | 44 | 0 | 0 | 0 | 0 | 8 | 1 |
| `ammo2` | 6 | 2 | 2 | 0 | 0 | 0 | 0 | 4 | 0 |
| `ammo3` | 4 | 2 | 2 | 0 | 0 | 0 | 0 | 2 | 0 |
| `ammo4` | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| `armour_hp` | 100 | 100 | 99 | 0 | 1 | 0 | 0 | 0 | 0 |
| `armour_type` | 394 | 356 | 356 | 0 | 0 | 0 | 0 | 38 | 0 |
| `armourdamagemodifier` | 6 | 6 | 6 | 0 | 0 | 0 | 0 | 0 | 0 |
| `bapplytankarmourmechanics` | 10 | 10 | 10 | 0 | 0 | 0 | 0 | 0 | 0 |
| `base_tier` | 80 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 80 |
| `boostspeed` | 11 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 11 |
| `boostspeed_off` | 10 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 10 |
| `breachingmodifier` | 6 | 4 | 1 | 0 | 3 | 0 | 0 | 1 | 1 |
| `build_amount` | 168 | 129 | 128 | 0 | 1 | 0 | 0 | 11 | 28 |
| `build_material` | 162 | 131 | 131 | 0 | 0 | 0 | 0 | 3 | 28 |
| `built_with` | 170 | 101 | 101 | 0 | 0 | 0 | 0 | 0 | 69 |
| `capacity` | 21 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 20 |
| `category` | 229 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 229 |
| `chassis` | 42 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 42 |
| `chassisname` | 447 | 431 | 425 | 0 | 0 | 6 | 0 | 16 | 0 |
| `codename` | 646 | 646 | 646 | 0 | 0 | 0 | 0 | 0 | 0 |
| `construction_type` | 209 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 209 |
| `crate_amount` | 200 | 196 | 194 | 0 | 2 | 0 | 0 | 0 | 4 |
| `crew` | 186 | 107 | 102 | 0 | 5 | 0 | 0 | 4 | 75 |
| `damage` | 60 | 36 | 36 | 0 | 0 | 0 | 0 | 3 | 21 |
| `damage_multiplier` | 47 | 46 | 46 | 0 | 0 | 0 | 0 | 1 | 0 |
| `damage_no_bug` | 16 | 16 | 16 | 0 | 0 | 0 | 0 | 0 | 0 |
| `damage_type` | 66 | 59 | 58 | 0 | 0 | 0 | 1 | 3 | 4 |
| `decay_duration` | 187 | 187 | 137 | 47 | 3 | 0 | 0 | 0 | 0 |
| `decay_rdz_immune` | 13 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 13 |
| `decay_start` | 187 | 187 | 120 | 63 | 4 | 0 | 0 | 0 | 0 |
| `disable` | 145 | 145 | 143 | 2 | 0 | 0 | 0 | 0 | 0 |
| `disable_chance_fueltank` | 43 | 43 | 43 | 0 | 0 | 0 | 0 | 0 | 0 |
| `disable_chance_tracks` | 59 | 59 | 57 | 0 | 2 | 0 | 0 | 0 | 0 |
| `disable_chance_turret` | 56 | 56 | 56 | 0 | 0 | 0 | 0 | 0 | 0 |
| `disable_chance_turret2` | 11 | 11 | 11 | 0 | 0 | 0 | 0 | 0 | 0 |
| `encumbrance` | 224 | 201 | 200 | 0 | 1 | 0 | 0 | 20 | 3 |
| `encumbrance_bonus` | 81 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 81 |
| `encumbrance_worn` | 30 | 30 | 30 | 0 | 0 | 0 | 0 | 0 | 0 |
| `entity_class` | 3 | 3 | 0 | 0 | 0 | 0 | 3 | 0 | 0 |
| `equipmentslot` | 174 | 169 | 168 | 0 | 0 | 0 | 1 | 2 | 3 |
| `explosion_radius_inner` | 28 | 23 | 23 | 0 | 0 | 0 | 0 | 3 | 2 |
| `explosion_radius_outer` | 47 | 42 | 42 | 0 | 0 | 0 | 0 | 3 | 2 |
| `facility modification build cost` | 40 | 40 | 40 | 0 | 0 | 0 | 0 | 0 | 0 |
| `faction` | 646 | 270 | 270 | 0 | 0 | 0 | 0 | 2 | 374 |
| `fire_rate` | 52 | 5 | 2 | 3 | 0 | 0 | 0 | 47 | 0 |
| `firing_mode` | 56 | 10 | 10 | 0 | 0 | 0 | 0 | 0 | 46 |
| `firing_time` | 13 | 3 | 3 | 0 | 0 | 0 | 0 | 10 | 0 |
| `fuelcap` | 170 | 160 | 159 | 0 | 1 | 0 | 0 | 0 | 10 |
| `fuelrate` | 135 | 124 | 120 | 3 | 1 | 0 | 0 | 0 | 11 |
| `fuelrate_boost` | 10 | 10 | 10 | 0 | 0 | 0 | 0 | 0 | 0 |
| `fuelrate_water` | 35 | 32 | 31 | 0 | 1 | 0 | 0 | 3 | 0 |
| `fueltype` | 50 | 41 | 41 | 0 | 0 | 0 | 0 | 1 | 8 |
| `fuze` | 16 | 6 | 6 | 0 | 0 | 0 | 0 | 2 | 8 |
| `halfanglemax` | 38 | 37 | 37 | 0 | 0 | 0 | 0 | 1 | 0 |
| `halfanglemin` | 38 | 37 | 37 | 0 | 0 | 0 | 0 | 1 | 0 |
| `husk_armour_type` | 6 | 6 | 6 | 0 | 0 | 0 | 0 | 0 | 0 |
| `husk_decay_duration` | 70 | 70 | 53 | 16 | 1 | 0 | 0 | 0 | 0 |
| `husk_decay_start` | 70 | 70 | 52 | 17 | 1 | 0 | 0 | 0 | 0 |
| `husk_hp` | 70 | 70 | 67 | 0 | 3 | 0 | 0 | 0 | 0 |
| `intel_range` | 25 | 8 | 8 | 0 | 0 | 0 | 0 | 17 | 0 |
| `intel_range_anchored` | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 4 |
| `intel_type` | 26 | 5 | 5 | 0 | 0 | 0 | 0 | 21 | 0 |
| `intelligence_icon` | 258 | 19 | 19 | 0 | 0 | 0 | 0 | 10 | 229 |
| `is_mounted` | 12 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 12 |
| `itemcategory` | 232 | 228 | 228 | 0 | 0 | 0 | 0 | 1 | 3 |
| `itemflags` | 152 | 151 | 143 | 0 | 0 | 0 | 8 | 0 | 1 |
| `itemprofiletype` | 247 | 243 | 243 | 0 | 0 | 0 | 0 | 1 | 3 |
| `linked mount firing duration` | 103 | 60 | 57 | 2 | 1 | 0 | 0 | 40 | 3 |
| `linked mount magazine` | 121 | 87 | 86 | 0 | 1 | 0 | 0 | 34 | 0 |
| `linked mount maximum range` | 196 | 0 | 0 | 0 | 0 | 0 | 0 | 64 | 132 |
| `linked mount reload` | 186 | 125 | 106 | 0 | 19 | 0 | 0 | 59 | 2 |
| `linked mount traverse` | 170 | 99 | 97 | 0 | 2 | 0 | 0 | 54 | 17 |
| `magazine` | 40 | 40 | 40 | 0 | 0 | 0 | 0 | 0 | 0 |
| `maintenance_amount` | 15 | 11 | 10 | 0 | 1 | 0 | 0 | 4 | 0 |
| `map_icon` | 43 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 43 |
| `max_pen_chance` | 96 | 96 | 61 | 34 | 1 | 0 | 0 | 0 | 0 |
| `min_pen_chance` | 100 | 100 | 98 | 0 | 2 | 0 | 0 | 0 | 0 |
| `mobility` | 189 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 189 |
| `name` | 646 | 645 | 629 | 0 | 0 | 16 | 0 | 1 | 0 |
| `offspeed` | 121 | 113 | 0 | 109 | 4 | 0 | 0 | 0 | 8 |
| `packable` | 44 | 44 | 44 | 0 | 0 | 0 | 0 | 0 | 0 |
| `pallet_amount` | 66 | 65 | 64 | 0 | 1 | 0 | 0 | 0 | 1 |
| `passengers` | 65 | 48 | 44 | 0 | 4 | 0 | 0 | 1 | 16 |
| `rammable` | 15 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 15 |
| `range_effective` | 37 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 37 |
| `range_max` | 60 | 2 | 2 | 0 | 0 | 0 | 0 | 0 | 58 |
| `reload` | 51 | 34 | 34 | 0 | 0 | 0 | 0 | 17 | 0 |
| `repair` | 373 | 373 | 372 | 0 | 1 | 0 | 0 | 0 | 0 |
| `shippable_size` | 189 | 141 | 136 | 0 | 0 | 0 | 5 | 0 | 48 |
| `slot` | 169 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 169 |
| `slots` | 160 | 112 | 112 | 0 | 0 | 0 | 0 | 0 | 48 |
| `speed` | 124 | 113 | 0 | 109 | 4 | 0 | 0 | 0 | 11 |
| `stabilitycostpershot` | 38 | 32 | 32 | 0 | 0 | 0 | 0 | 1 | 5 |
| `stabilityfloorfrommovement` | 38 | 34 | 34 | 0 | 0 | 0 | 0 | 4 | 0 |
| `stabilitygainrate` | 38 | 37 | 37 | 0 | 0 | 0 | 0 | 1 | 0 |
| `storable` | 187 | 187 | 187 | 0 | 0 | 0 | 0 | 0 | 0 |
| `structure_hp` | 204 | 204 | 203 | 0 | 1 | 0 | 0 | 0 | 0 |
| `tankarmourpenetrationfactor` | 10 | 7 | 6 | 0 | 1 | 0 | 0 | 3 | 0 |
| `techid` | 246 | 246 | 246 | 0 | 0 | 0 | 0 | 0 | 0 |
| `tier_cost` | 99 | 99 | 99 | 0 | 0 | 0 | 0 | 0 | 0 |
| `towed_weight` | 19 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 19 |
| `towing_power` | 11 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 11 |
| `trigger_mines` | 172 | 171 | 171 | 0 | 0 | 0 | 0 | 0 | 1 |
| `type` | 623 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 623 |
| `vehicle_hp` | 189 | 189 | 189 | 0 | 0 | 0 | 0 | 0 | 0 |
| `volume` | 6 | 5 | 5 | 0 | 0 | 0 | 0 | 0 | 1 |
| `waterspeed` | 33 | 4 | 4 | 0 | 0 | 0 | 0 | 0 | 29 |

## Examples to review

- [`FortISGAIT1`](https://foxhole.wiki.gg/wiki/Special:PermanentLink/137607) `husk_hp`: wiki `750`, generated `650` (HP).
- [`FortISGAIT2`](https://foxhole.wiki.gg/wiki/Special:PermanentLink/137607) `husk_hp`: wiki `2000`, generated `1600` (HP).
- [`FortISGAIT3`](https://foxhole.wiki.gg/wiki/Special:PermanentLink/137607) `husk_hp`: wiki `3750`, generated `3450` (HP).
- [`FortISGAIT1`](https://foxhole.wiki.gg/wiki/Special:PermanentLink/137607) `husk_decay_duration`: wiki `0.75`, generated `28.846153` (h).
- [`DestroyerTankW`](https://foxhole.wiki.gg/wiki/Special:PermanentLink/135697) `disable_chance_tracks`: wiki `20`, generated `23.00` (%).
- [`Motorcycle2IntelC`](https://foxhole.wiki.gg/wiki/Special:PermanentLink/137872) `speed`: wiki `15.19`, generated `11.572125000000002` (m/s).
- [`AircraftScout2C`](https://foxhole.wiki.gg/wiki/Special:PermanentLink/137821) `a1_reloadtime`: wiki `2`, generated `5` (s).
- [`MediumTankOffensiveC`](https://foxhole.wiki.gg/wiki/Special:PermanentLink/135975) `armour_hp`: wiki `10500`, generated `13550` (HP).
- [`ArmourMedicUniformC`](https://foxhole.wiki.gg/wiki/Special:PermanentLink/137904) `crate_amount`: wiki `15`, generated `5` (items/crate).

## Interpretation

- **Different** means comparable values differ; **name drift** and **classification drift** are separate (including code-anchored class conflicts, editorial names, raw enum/flag differences). The wiki revision date is not a game version; even a `devbranch` tag may refer to another build. No automatic wiki or site edits.
- **Precision-compatible** means a continuous value agrees at the wiki’s printed precision (at least one decimal except decay/RPM). Decimal decay, speed and vehicle disable thresholds may also differ by less than one last-place digit due to truncation/ceiling. HP, items, and rounds are compared exactly.
- **Unconfirmed** covers absent or ambiguous links, omitted/inherited values and missing data. Zero is compared when explicitly present and comparable; omitted equipped weights or subsystem values are not assumed zero.
- **Not comparable** covers unit/operational uncertainty, scope or wiki syntax. Only generated nominal `vehicleSpeed` values are compared with the wiki’s m/s fields ([MovementSpeed template revision 128907](https://foxhole.wiki.gg/wiki/Special:PermanentLink/128907)). This compares nominal data, not live runs under particular load, surface, or fuel.
- Armament slots are linked by resolvable ammunition and, where needed, exact weapon labels. No wiki slot is matched by game array index; competing slots, unlinked ammo, and modular/payload candidates are not forced.
- `built_with` is one tool **or** a placement item/material ([Structure Infobox rev 137161](https://foxhole.wiki.gg/wiki/Special:PermanentLink/137161), [Construction rev 135767](https://foxhole.wiki.gg/wiki/Special:PermanentLink/135767)). Named tools test membership of their `EBuildTool` bit in `ValidBuildTools`; extra game tools are not discrepancies. Materials, deployment and world-structure rebuilding are excluded.
- `trigger_mines` tests only the documented named profile flag; “No” is not a verified complete flag set. `intel_type` compares a target mask, not an icon group. See [vehicle template documentation rev 129705](https://foxhole.wiki.gg/wiki/Special:PermanentLink/129705) (also defines the inverse `MinorDamagePercent` disable threshold).
- Item cadence uses a verified automatic `FiringRate` interval only ([Item Infobox rev 136723](https://foxhole.wiki.gg/wiki/Special:PermanentLink/136723) uses rounds/min); reload may use a uniquely linked Reloading activity. Operational and datamined damage are not mixed when the wiki provides both. Liquid volume and pallet limits use raw transport provenance (or liquid component capacity); legacy values without independent game provenance are not checked.
- Vehicle fuel uses dynamic tank capacity and generated fuel consumption, including explicit boost/water rates and water-only basis; raw Coal capacity and unmatched structure operating inputs are not treated as liquid equivalents.
- `storable` checks public-depot compatibility only (or named depot membership), not private reserves. `packable` Yes/No checks convertibility; Reservable checks the separate post-packing reserve flag.
- Facility modification costs use only generated `buildCostsByTier` and exact-name joins to revision-matched page tables, not existing wiki-sourced overrides, recipe inputs, or base facility build costs.

## Files

- [discrepancies.tsv](discrepancies.tsv): comparable value differences only.
- [name-drift.tsv](name-drift.tsv) and [classification-drift.tsv](classification-drift.tsv): comparable name and classification changes, separate from value differences.
- [unconfirmed.tsv](unconfirmed.tsv) and [not-comparable.tsv](not-comparable.tsv): review candidates, not discrepancies.
- [precision-compatible.tsv](precision-compatible.tsv): numeric display-rounding cases.
- [values.tsv](values.tsv): all selected occurrences with wiki title/revision, raw wiki text, comparable value or candidate, units and provenance/caveat.

## Input fingerprints (SHA-256)

- fields: `/home/sereja/Projects/foxhole/tmp/u68-wiki-audit/fields.tsv` — `b11d2ee6991520222f73f20c092bf9423b85901e64c6ae4ab01adf373912c313`
- matches: `/home/sereja/Projects/foxhole/tmp/u68-wiki-audit/matches.tsv` — `bc4f0a5b52da17be76c16db620c68c5ff33c01f8842b08111f24018aa7f90f4c`
- metadata: `/home/sereja/Projects/foxhole/parser/data/metadata.json` — `24b94cfaac618a04b34d1eaa7d675708302bd262fcaca1d8dfbf7a696596e20e`
- recipes: `/home/sereja/Projects/foxhole/parser/data/recipes.json` — `b43455f5421776db876dd09605da4d1eb27630378a321d711e389a90caa22522`
- enum definitions: `parser/scripts/overrides/game-enums.json` — `b1c2d99ec31cb1aa13e73ba389f8b3c26bc29031aba71f0dbb35e9ee9eb36b20`
- page cache: `tmp/u68-wiki-audit/pages` (cost rows identified by title + revision in the TSVs).
