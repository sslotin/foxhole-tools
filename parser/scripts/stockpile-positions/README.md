# Native stockpile positions

`generate.py` derives the standard full public Town Base, land Storage Depot, and (for the current build) Seaport tables from build-pinned FModel exports and the corresponding `native-*.json` metadata. It does not need a running game. Run `python parser/scripts/stockpile-positions/generate.py --exports "$EXPORTS" --output "$OUT"`, then compare with `parser/data/positions-current.json`. The generator validates the exports' `game-build.json`, checks the U66 historical witnesses and, for the current build, the U68 Town Base and Seaport captures in `parser/examples`, and refuses to overwrite an existing output. The current build is the default; `--exports` defaults to `game_data/active-exports` for that build. To reproduce the archives, use `--version u67` or `--version u68` with their own explicit exports path and compare with `parser/data/u67/positions.json` or `parser/data/positions-u68.json`, respectively. The runtime does not load either archive.

## Current public build: 1.68.13.0 / 26986104

The installed client and PAK hashes and Steam depot manifest are pinned in `native-current.json`. The public PE differs from the devbranch PE. The anchors below were rechecked in the public executable; addresses are preferred virtual addresses, not runtime process addresses.

| Path | Public PE witness |
|---|---|
| Clipboard event, header, section and row writers | `0x140f32ea0`, `0x14110cdd0`, `0x1410e1e10`, `0x14108ec60`, reaching the platform clipboard writer at `0x141601a30` |
| Export-empty flag and per-type catalogs | `0x1412262d0` setter, `0x141091200` catalog iteration and fallback, `0x140a297e0` / `0x140a29a50` getters with matching seven-way jump tables |
| Town Base and Storage Depot defaults | Town Base constructor chain reaches `0x140bbbd20` (Items config); Storage Depot's public component authors the five depot types, no override list, and uses the native no-water/no-air defaults at `0x140a19730` |
| Item registration and order | `0x140a651c0` builder, `0x140a4a8c0` stable sort, `0x1405c4731` sparse-map replacement; `0x1411aafd0` dispatch, with CDO slots and reflected category values recovered independently in the public PE |
| Vehicle and structure catalogs | `0x140d974b0` / `0x140da8c00` vehicle registration and sorting, `0x140d89260` crate admission, `0x140bc89c0` assembly crate registration; `0x140bfbf80` / `0x140c08660` structure registration and sorting, `0x140bf5330` Construction Yard filter |

The listed native logic and relevant defaults match devbranch after accounting for relocated addresses. The public PAK's cooked AssetRegistry independently matched all 837 exported coded class defaults (260 pickups, 190 vehicles, 387 structures), without extra coded candidates or any selected abstract class. This is a cooked-data check, not an observation of runtime registration.

Re-extraction produces **231 Town Base rows** and **444 Storage Depot rows** (210 item crates, 108 vehicles, 80 vehicle crates, 31 structures and 15 structure crates), with no code or order differences from build 26978095. All 646 U66 witness rows remain in relative order in their own sections. Baccae Ridge public U68 captures verify every Town Base and Seaport row, including zeros. The Seaport’s `GenericStockpileComponent.bAllowWaterVehicles` admits 124 loose vehicles (16 more than the land depot); the other four sections match the depot, giving 460 rows. No U68 land depot capture was supplied.

## Archived builds

The PAK provides the authored classes and properties; the executable provides class ancestry, native defaults, virtual dispatch and catalog rules. U67 metadata comes from installed public `1.67.10.2` (engine log string, not the stale PE `ProductVersion`) and Steam build `26058282`. The matching client/PAK digests, Steam depot manifest, and native addresses are in `native-u67.json`. The patch number is also listed by the [revision-pinned wiki changelog](https://foxhole.wiki.gg/wiki/Update_1.67?oldid=136355), which is not a catalog input.

For U67, the installed serializer selects the standard catalogs with **Export Empty Stockpile Entries** enabled, then writes the sections by stockpile type. The item builder sorts by category, component presence and first related `FName` after a code-name presort; its linked-code pass visits targets by first encounter and reinserts them after their last owner. Vehicle and structure catalogs use the lexical `FName` comparator. Their native admission paths distinguish land from shipyard vehicles, exclude the five relics from vehicle crates, add the two facility assembly lists, and select Construction Yard for structure crates. The six resulting section sizes are 221, 200, 105, 74, 31 and 15. Each matches the complete corresponding U66 witness in order, without extra or unresolved rows. U68 derivation and its distinct section sizes are documented in `docs/audits/u68/csv-order.md`.

The U66 files are historical witnesses, not exact-build captures. Neither layout establishes the positions of compact exports, per-stockpile overrides, seaports, or appended live contents. A row count and section split can reject some unsupported inputs, but do not authenticate a version or rule out substitutions with the same shape.
