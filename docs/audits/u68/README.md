# Update 68 devbranch audit

**Game:** 1.68.12.0, Steam build 26978095. **Wiki:** the English page revisions identified in the ledgers; they need not describe this devbranch build. No gameplay value is filled from a wiki disagreement.

| Scope | Result |
|---|---|
| [Field values](values/summary.md) | 646 catalog codes anchored across 579 pages. Of 19,099 nonempty infobox occurrences, 8,760 had a comparable non-production value. The 8,803 comparisons including supplements yielded 8,285 exact, 405 compatible at displayed precision, [73 numerical or other value differences](values/discrepancies.tsv), [22 names](values/name-drift.tsv) and [18 classifications](values/classification-drift.tsv). |
| [Production](production/summary.md) | 3,882 infobox parameters grouped into 531 production entries. 404 matched a recipe by identity; all 404 input costs and 403 comparable output quantities agreed. 127 could not be matched safely. A Factory queue label and one timer differed. |
| [Icon provenance](icons.json) | 760/760 catalog icons, 664/664 search entries, 33/33 families, 382/382 historical CSV keys, 319/319 facility I/O and 41/41 vehicle armament ammunition keys. 58/66 destruction-table keys have art, including the revolver placeholder the game itself assigns to `FlameBackpackAmmo`. The other eight render as text. |

[CSV order investigation](csv-order.md): the public U68 Town Base (231 rows) and Seaport (460 rows) are verified against actual captures. The land Storage Depot (444 rows) is reconstructed from the client and cross-checked against the historical U66 depot.

[Projectile impact investigation](projectile-damage.md): why a 240 HP Mammon can land for about 229 before resistance, and how the hit table handles the difference.

## Examples worth reviewing

| Value | Extracted U68 | Pinned wiki |
|---|---:|---:|
| [ISG Overwatch Garrison husk HP, T1/T2/T3](https://foxhole.wiki.gg/wiki/Special:PermanentLink/137607) | 650 / 1,600 / 3,450 | 750 / 2,000 / 3,750 |
| Silverhand secondary reload / firing duration | 5 s / 1.5 s | 4.5 s / 2 s |
| Silverhand track disable chance | 25% | 30% |
| Depth charges per material pallet | 120 | 60 |
| Mini depth charge base production timer | 100 s | 120 s |

By contrast, all 99 comparable veterancy costs, 40 facility modification costs, and 16 aircraft movement caps agreed. Ground speed estimates are **nominal**, not timed measurements. The wiki’s land storage designation checks public compatibility, not private reserve admission or actual submission of a particular vehicle.

The [unresolved source list](../../../parser/data/missing.txt) distinguishes stale raw references from missing catalog art. `RadioAircraft` is referenced in the factory data with no matching catalog pickup; `StrongMaterials` is a dangling material reference. The raw pallet allowlist names `BattleTankAmmoAA` rather than the pickup’s `BattleTankAAAmmo`; the generator does not guess an alias. Diesel’s 100 L calculator conversion remains explicitly labeled as a fallback. CSV row order, prose, operational timings and unmatched articles are not certified by this audit.

[Extraction and audit commands](../../../parser/scripts/README.md). The offline input cache for this run is `tmp/u68-wiki-audit/`; the PAK and matching targeted exports are on external storage.
