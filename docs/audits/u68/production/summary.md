# Pinned wiki production audit

Game export / generated build: `{"steamBuildId": "26978095", "branch": "devbranch"}`.

531 wiki PRD groups, 3,882 PRD fields. 404 groups resolved to 404 distinct generated recipes; 127 unresolved. Comparisons evaluated 2,996 explicit PRD fields (including source/category identity where established).

**Coverage units:** one wiki group is one output code, pinned revision, infobox and PRD rank. A conversion can also be documented on several co-product pages; comparisons below count wiki groups, not distinct generated recipes. A side matches only when the full aggregate of typed code/amount pairs matches. An empty set is a valid comparison. Blank status means not compared. `different` is a wiki/generated disagreement, not a diagnosis of which source is right.

| Comparison | Match | Different | Not compared |
|---|---:|---:|---:|
| Input cost | 404 | 0 | 127 |
| Output quantity / coproducts | 403 | 0 | 128 |
| Factory queue | 130 | 1 | 400 |
| Explicit Factory MPF eligibility | 100 | 0 | 431 |
| Timer duration | 403 | 1 | 127 |

## Recipe identity and limits

- Pinned `fields.tsv` groups are cross-checked with cached infoboxes and page revision IDs. Output is the pinned infobox code matched to metadata, not a title guess. Ingredient names must map uniquely to a generated code through exact normalized generated/pinned display names or code; conflicts remain unresolved.
- **Factory:** the wiki source `Factory` means an actual Factory item queue, not all generated `factory.crateRecipes` and not any row with legacy `CostPerCrate`. The raw `BPFactory` queue and generated metadata queue must agree; the generated row must agree with raw `BPItemDynamicData` I/O. A positive explicit `IsMPFable` is checked against `BPMassProduction` and the generated MPF queue; an omitted flag is not a negative assertion. This verifies the underlying crate cost/output and eligibility, not discounted batch pricing, MPF-only timing or vehicle/structure MPF rules.
- **Facilities:** exact source display name identifies a generated facility code, and the category must identify the exact modification display name (e.g. `Metalworks Factory / Blast Furnace`), not a queue enum or a global mod search. Absent category means base only. Within scope a canonical output identifies a recipe; if several recipes yield that output, a unique typed input/output identity signature can disambiguate without matching any quantity or duration. The raw blueprint must corroborate generated I/O and preserve item, crate, liquid and prerequisite vehicle channels that are flattened in generated JSON. Aircraft Assembly matches a generated frame through `frameOf`; the depot/ExtraPart stage is separate.
- **Output basis:** the wiki [Item](https://foxhole.wiki.gg/wiki/Template:Item_Infobox), [Vehicle](https://foxhole.wiki.gg/wiki/Template:Vehicle_Infobox) and [Structure](https://foxhole.wiki.gg/wiki/Template:Structure_Infobox) Infobox Cargo stores default `OutputAmount` to 1 and mark Factory and Infantry Kit Factory crate outputs. Factory generated output is in individual units, so multiply wiki crate count by pinned `crate_amount`; Infantry Kit Factory raw/generated output is a crate count. For example, `Radio` produces five individual units per Factory crate, while `SniperRifleW` consumes one `RifleW` crate and produces one `SniperRifleW` crate on the Special-Issue Firearms Assembly. Liquids use explicit `L`; output ranges are not compared as fixed numbers.
- **Not equivalent:** Refinery personal queues (`RefinableItems`), hammer-built Garage/Shipyard/Construction Yard, mine availability ranges, tier-unspecified Engine Room, and other missing generated scopes are not force-matched to a generic `buildCost`/`crateCost` or another facility. Power, queue limits, MPF batch timers and aircraft extra parts are not compared.

## Coverage by wiki source

| Wiki source | Groups | I/O compared (both) | Unresolved | PRD fields checked / total |
|---|---:|---:|---:|---:|
| Factory | 133 | 130 | 2 | 853 / 866 |
| Small Assembly Station | 84 | 84 | 0 | 717 / 801 |
| Garage | 53 | 0 | 53 | 0 / 210 |
| Infantry Kit Factory | 47 | 47 | 0 | 304 / 351 |
| Ammunition Factory | 37 | 36 | 1 | 219 / 258 |
| Large Assembly Station | 31 | 31 | 0 | 352 / 431 |
| Aircraft Maintenance Factory | 16 | 16 | 0 | 120 / 136 |
| Shipyard | 16 | 0 | 16 | 0 / 72 |
| Construction Yard | 15 | 0 | 15 | 0 / 70 |
| Dry Dock | 12 | 12 | 0 | 76 / 88 |
| Metalworks Factory | 12 | 12 | 0 | 105 / 118 |
| Refinery | 10 | 0 | 10 | 0 / 52 |
| Materials Factory | 9 | 9 | 0 | 64 / 73 |
| Coal Refinery | 5 | 5 | 0 | 51 / 56 |
| Large Structure Foundation | 5 | 0 | 5 | 0 / 40 |
| Aircraft Hangar | 4 | 0 | 4 | 0 / 12 |
| Engine Room | 4 | 0 | 4 | 0 / 18 |
| Oil Refinery | 4 | 4 | 0 | 36 / 40 |
| Concrete Mixer | 3 | 3 | 0 | 14 / 14 |
| Oil Well | 3 | 3 | 0 | 17 / 19 |
| Base Ship | 2 | 0 | 2 | 0 / 6 |
| Component Mine | 2 | 0 | 2 | 0 / 14 |
| Home Base | 2 | 0 | 2 | 0 / 6 |
| Offshore Platform | 2 | 2 | 0 | 10 / 10 |
| Salvage Mine | 2 | 0 | 2 | 0 / 14 |
| Stationary Harvester (Coal) | 2 | 2 | 0 | 13 / 15 |
| Stationary Harvester (Components) | 2 | 2 | 0 | 13 / 15 |
| Stationary Harvester (Salvage) | 2 | 2 | 0 | 13 / 15 |
| Stationary Harvester (Sulfur) | 2 | 2 | 0 | 15 / 16 |
| Sulfur Mine | 2 | 0 | 2 | 0 / 14 |
| (no source) | 1 | 0 | 1 | 0 / 1 |
| BMS Bloodtender | 1 | 0 | 1 | 0 / 5 |
| Beach | 1 | 0 | 1 | 0 / 3 |
| Crane Railway Track | 1 | 0 | 1 | 0 / 4 |
| Field Hospital | 1 | 0 | 1 | 0 / 5 |
| Hospital | 1 | 0 | 1 | 0 / 5 |
| Medical Room | 1 | 0 | 1 | 0 / 5 |
| Water Pump | 1 | 1 | 0 | 4 / 4 |

## Unresolved (not counted as data errors)

- 113 × no exact generated facility (build/queue/resource source or tier label): e.g. `AircraftScout2C` / PRD1 / Aircraft Hangar.
- 10 × explicit non-timer recipe type: e.g. `EmplacedAAC` / PRD1 / Construction Yard.
- 2 × no corroborated Factory queue and generated crate recipe: e.g. `BarbedWireMaterials` / PRD1 / Factory (raw Factory queue: none; generated crate recipe: absent).
- 1 × incomplete wiki input slot 1: e.g. `BattleTankAAAmmo` / PRD1 / Ammunition Factory.
- 1 × no wiki production source (Cargo does not emit this row): e.g. `MortarAT` / PRD1 / (no source).
- Partial: `MiniDepthChargeAmmo` / PRD1 / Factory: no pinned wiki crate_amount; units per crate cannot be checked.

## Concrete disagreements

### Factory queue

- `MaintenanceSupplies` PRD1 (Factory; [rev. 135226](https://foxhole.wiki.gg/wiki/Special:PermanentLink/135226)) → `factory.crateRecipes.MaintenanceSupplies`: wiki category Resources vs generated/raw Factory queue Supplies.

### Duration

- `MiniDepthChargeAmmo` PRD1 (Factory; [rev. 137628](https://foxhole.wiki.gg/wiki/Special:PermanentLink/137628)) → `factory.crateRecipes.MiniDepthChargeAmmo`: wiki timer 120 s vs generated timer 100 s (raw CrateProductionTime 100.0 s).

