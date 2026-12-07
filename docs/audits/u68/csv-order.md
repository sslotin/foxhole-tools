# Inventory / stockpile clipboard order — U68 devbranch 1.68.12.0

[`parser/data/positions-u68.json`](../../../parser/data/positions-u68.json) contains the generated position arrays for the default public Town Base and land Storage Depot. The Town Base has **231** item rows. The depot has **444** rows: 210 item crates, 108 loose vehicles, 80 vehicle crates, 31 loose structures and 15 structure crates. Every one of the 221 Town Base and 425 depot rows in the U66 reference appears in the same relative order within its section. These devbranch arrays were reconstructed, not captured.

For the installed public build, the U68 [Town Base](../../../parser/examples/u68_base.csv) and [Seaport](../../../parser/examples/u68_stockpile.csv) captures from Baccae Ridge verify all 231 and 460 rows of the [current table](../../../parser/data/positions-current.json). The Seaport admits 124 loose vehicles, including 16 more vessels than the land depot. The remaining four depot sections are identical. Loose vehicles and structures must not be added to their crate counts; both forms can coexist in one export.

The row number used by `parser/csv-parser.js` excludes the header and blank section separators. With **Export Empty Stockpile Entries** disabled, missing zero rows can shift positions even on the same build. The UI's stockpile sort option is not the flag used by the clipboard writer.

## What is alphabetical?

The standard vehicle, vehicle-crate, structure and structure-crate catalogs sort independently by internal `FName` (code name), **not** by the translated label. Items and item crates are a different case: the catalog is ordered by item category and component relationships. Weapons that use the same ammunition can precede a single ammunition row. The clipboard writer emits the sections in the order items → item crates → vehicles → vehicle crates → structures → structure crates, skipping empty sections. A stockpile's configuration and any extra actual contents also affect which rows are present.

### Item sort in the U68 executable

`0x140a65a06` sorts records by their own code name. `0x140a65a24` calls a **stable** second sort at `0x140a4a920`: ascending numeric `ItemCategory`, resolved item component first, then lexical `FName` of the first component-linked code. The initial adjacent-pair pass swaps only on strict less-than (`0x140a4a9ae…0x140a4a9b3`). The in-place merge skips equal keys in the left run (`0x140a4ab36…38`) and moves only strictly smaller keys from the right (`0x140a4abe6…e8`). Thus the original code-name order survives ties; the later linked-item relocation pass can still change it. `0x1413edae0` compares numeric suffixes when two FNames share a base comparison ID. None of these steps sorts translated display names.

### Checks against real CSVs

The English captures in `parser/examples/` show a stronger relationship than merely sharing the first few rows. After removing the crate suffix, **every item crate** in the public depot is present in the Town Base item list in exactly the same relative order: **197/197 in U64, 200/200 in U65, and 200/200 in U66**. The base includes additional rows. Across U64→U65 and U65→U66 **no pair of shared labels exchanged places within any of the six sections** (after normalizing quotation marks). Old relative order is a good test, not proof that new items are appended or a section starts at its old offset.

U66 Town Base has 9,805 out-of-order pairs if sorted by English name. By contrast, all 105 depot vehicles, 74 vehicle crates, 31 structures and 15 structure crates have zero reversed pairs against internal-code order. U66 added a vehicle crate at nonblank stockpile position 309, so the subsequent rows moved even though their order relative to one another did not change.

## Linked-code pass and membership

The item builder walks each sorted record's full related-code list before moving any rows. On a repeated target it retains the original map slot but replaces the owner (`0x1405c4731…0x1405c47bc`). It then visits targets in first-encounter order, reinserting each immediately after the last owner. In particular, several ammo types first introduced by one mortar appear in **reverse** order behind it. Resolving mount and multi-ammo component methods this way eliminates all 13 original inversions among the initially identified U66 item rows. The grenade adapter's alternate list is not active on the class default object.

Membership is a separate native decision: the Town Base default selects items; items and item crates use `bIsStockpilable` and `bIsCratable` on the baked item profile, with `bHideContent` excluded. These are pickup *classes*, not assets whose paths contain `ItemPickups/`. The banner pickups live under `Structures/Banners/`, and a battle-tank ammo pickup lives under `Vehicles/`. Both sorts of omissions shift all rows after them. The two `Rare Materials` pickup names do not create a positional ambiguity: `RareMaterials` is hidden and `FacilityMaterials12` is not. A missing Blueprint `ItemProfileType` does not imply a missing row: `WoundedCarriedPlayer` inherits native `UniqueItem` (constructor `0x140a7c770`, profile byte `+0x328` = 16), which admits neither a loose nor crated row. The cooked AssetRegistry check matched all 837 coded class defaults examined (260 pickups, 190 vehicles, 387 structures).

Do not replace the live arrays with a global alphabetical sort, an incomplete projection, or a merge that appends new items at the end. The native writer can append actual entries not in the standard catalog; these are not predictable from the catalog alone.

Local investigation: `tmp/u68-position-check/patterns.py` (historical ordering checks); `tmp/u68-positions-game/README.md` (client build hash, native functions, historical witnesses and reproducible evidence); `tmp/u68-positions-game/native2/README.md` (component dispatch, linked-code move order).
