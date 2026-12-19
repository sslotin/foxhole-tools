# Updating the Foxhole data

The app serves the installed Steam public **U68 1.68.13.0 (26986104)**. See the [public spreadsheet coverage ledger](../../docs/audits/u68/public-sheet-coverage.md) and [wiki-field follow-up](../../docs/audits/u68/public-wiki-fields.md) for what has actually been compared. The prior [value](../../docs/audits/u68/values/summary.md) and [production](../../docs/audits/u68/production/summary.md) wiki comparisons are pinned to U68 devbranch, not the public release. The [stockpile position generator](stockpile-positions/README.md) independently verifies the current public clipboard layout. `npm run generate-positions` is for the older historical tables only.

## From a local PAK

Use the already installed PAK as read-only input. Put extraction, generator staging and build output on external storage; do not copy the full game or modify its installation. The Linux extractor uses .NET 10 and [FabianFG/CUE4Parse](https://github.com/FabianFG/CUE4Parse) (tested at `2115257`). The local checkout is `tmp/tsekho/CUE4Parse-Fabian`. Point `WORK` at external storage, `PAK` at the original `War-WindowsNoEditor.pak`, and `CUE` at the absolute path to CUE4Parse.

```sh
dotnet build parser/scripts/pak/FoxholeExtract.csproj -c Release -p:Cue4ParseRoot="$CUE" --artifacts-path "$WORK/artifacts"
dotnet "$WORK/artifacts/bin/FoxholeExtract/release/FoxholeExtract.dll" "$PAK" "$WORK/exports"
```

A **new** output directory is required, with a 37 GiB free-space reserve on its filesystem. The extractor reads the UE4.24 blueprint packages, referenced icons and stockpile art, normalizes object paths, and records the adjacent Steam manifest's build/branch when available. U68 yielded 4,495 blueprint JSON files and 749 texture PNGs; the one absent icon reference was an unused prototype. It does not unpack the entire game. For fresh executable enums, run `python3 parser/scripts/read-game-enums.py <War-Win64-Shipping.exe> $(jq -r 'keys[]' parser/scripts/overrides/game-enums.json)` and review against the checked-in dictionary **before** replacing it.

## Generate and verify

```sh
FOXHOLE_EXPORTS="$WORK/exports" FOXHOLE_OUTPUT="$WORK/staged" FOXHOLE_ICON_AUDIT="$WORK/icons-audit.json" node parser/scripts/process-game-data.js
```

`FOXHOLE_EXPORTS` contains `War/Content/Blueprints`, **not** the Blueprints directory itself. With no override, the generator uses `game_data/active-exports` if available, then the legacy exports directory. `FOXHOLE_OUTPUT` defaults to the project. The generator gathers data and renders PNGs in a scratch directory before installing icons; review `parser/data/{metadata.json,recipes.json,damage-payloads.json,missing.txt}` and the icon coverage groups. Check the supplemental `definitions.json`, `combat-definitions.json`, `logistics-definitions.json`, `resource-fields.json`, `vehicle-component-profiles.json` and `world.json` separately: raw table keys, component instances and live catalog identities are not interchangeable. The MPF native pack derivation also requires `game-build.json` to record the verified shipping `clientSha256` for that Steam build; an unknown build produces no inferred packs. Run `npm test` and `npm run build` against the updated data. Restart Vite if its watcher loses the swapped icon directory. When publishing, push the verified release to `origin/main` and confirm Netlify has published that exact commit.

- Values come from cooked tables, component defaults and inheritance, or separately labeled derivations/fallbacks. Facility cost, repair cost and recipe I/O are different fields. Unreal FName joins are case-insensitive; structure placement proxies do not replace real vehicles. Aircraft frames are synthetic links, not operational planes.
- [U68 projectile impact model](../../docs/audits/u68/projectile-damage.md): ammo `Damage` remains the configured value. The hit table uses a flat direct-impact estimate only for verified delivery paths in this build, applies target resistance before integer HP loss and counts whole hits. The impact-distance control models other contact geometries, not range from the shooter.
- Compare public depot compatibility, not private admission; documented stations and gun mounts, not maximum crew; nominal movement values, not timed driving runs. Pallet and liquid units have source paths. Diesel's native canister size is not serialized; the calculator labels its historical fallback.
- `world-structures.mjs` accepts intact bridge blueprints and selected world actors with matching native health rows even if the description or inventory icon is absent. Variant labels separate shared display names using the game identifiers. Do not infer damage resistance from a husk or build site. Resource fields use the gathering extractor, not the sentinel health in the structure table.
- When the blueprint export lacks a neutral map texture, the catalog uses the matching cooked asset under `public/map/site-icons` (see `map-site-icons/generate.mjs`). The Garage and Shipyard retain the production UI artwork; the stationary crane shares the mobile crane pictogram only.
- An icon is verified through a game reference, a documented alias or a historical CSV asset match. Missing damage art stays text-only. Catalog coverage does not imply every obsolete name referenced by an unrelated raw table still exists.

## Wiki audit (separate from generation)

Use the English MediaWiki API to capture a **new** snapshot with `requests` and `mwparserfromhell` installed. Keep the entire snapshot to rerun offline; `fields.tsv`, `matches.tsv`, `infoboxes.json` and the `pages/` revision cache are inputs. Same-named historical articles and uncertain title matches are not evidence of identity.

```sh
python3 parser/scripts/collect-wiki.py --output "$WORK/wiki-audit"
python3 parser/scripts/compare-wiki.py --fields "$WORK/wiki-audit/fields.tsv" --matches "$WORK/wiki-audit/matches.tsv" --pages-dir "$WORK/wiki-audit/pages" --output "$WORK/values" --phase 'U68 devbranch 1.68.12.0'
python3 parser/scripts/compare-wiki-production.py --audit-dir "$WORK/wiki-audit" --export-dir "$WORK/exports" --out-dir "$WORK/production"
python3 parser/scripts/compare-wiki.test.py && python3 parser/scripts/compare-wiki-production.test.py
```

Production groups are matched independently of slot order and retain the raw crate/item/liquid channel. A mismatch is not automatically a wiki error. Page revisions, selected denominators and excluded fields are in the reports. Older community datamine tables (`tmp/datamine/u66json/json2`, `tmp/sheets_parsed`) and the local movement/enum research (`game_data/decompile`) are useful leads, not U68 ground truth. No wiki scrape is part of the site build.

## CSV updates

Keep the existing `parser/data/positions-*.js` until actual new stockpile **and** base CSVs are available. Check each with `npm run check-diff -- <csv>`. After setting the canonical example paths in `generate-positions.js`, `npm run generate-positions` regenerates both position tables. Matching names alone does not verify a new export's row order.
