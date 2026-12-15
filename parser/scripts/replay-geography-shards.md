# Historical Baker and Charlie geography

`public/replay/geography/shards.json` is independent of the event replay and opening ownership sidecars. It records layout and participation, not ownership. A complete row set includes both active and disabled hexes in the period layout; omitted cells did not exist in that layout. The coordinates are centers in the current atlas's SVG units, without assuming the current position of a given region ID. Contemporaneous map evidence, not presence or absence in the event stream, determines participation.

| Replay ID | Footprint | Active | Disabled | Evidence |
| --- | ---: | ---: | ---: | --- |
| `baker-3`, `baker-20` | 23 | 23 | 0 | April 18 and August 2, 2021 live grids, respectively. |
| `baker-23` | 37 | 37 | 0 | September 24, 2021 live grid. |
| `baker-24` | 37 | 29 | 8 | Same eight dark opening cells and explicit inactive grid cells in the in-war FoxholeStats archive. The opening image is a dated community repost, not an independently verified Siege Camp post. |
| `baker-26` | 37 | 37 | 0 | September 28 developer opening and October 4 archived FoxholeStats live roster agree. October 7, October 27 and November 7 also retain 37 populated cells with the same positions. |
| `charlie-3`, `charlie-4` | 37 | 29 | 8 | December 12 and 24, 2022 live grids, respectively. |
| `charlie-5`–`7`, `9`, `10` | 43 | 43 | 0 | Each war’s developer starting map. |
| `charlie-8`, `19` | 43 | 24 | 19 | Each war’s developer starting map. |
| `charlie-11`, `14` | 43 | 35 | 8 | Each war’s developer starting map. |
| `charlie-12`, `13`, `18` | 43 | 33 | 10 | Each war’s developer starting map. |
| `charlie-16`, `17` | 43 | 31 | 12 | Each war’s developer starting map. |
| `charlie-15` | 43 | 31 | 12 | August 2025 developer starting map and August 11/23 in-war FoxholeStats grids. |
| `charlie-20` | 43 | 29 | 14 | January 2026 developer starting map and January 29/31 in-war FoxholeStats grids. |
| `charlie-21` | 53 | 53 | 0 | February 10, 2026 live grid. Eight unnamed padding anchors are outside the 53-cell footprint. |
| `charlie-22` | 53 | 45 | 8 | April 7, 2026 developer starting map. |

**Baker numbering:** The October 2022 archived live map is visibly labeled `World Conquest 26` with BAKER active and `WC26` as the current-war option. Its embedded game day 137 on October 4 matches the September 28 launch announced as **Baker War 25** by Siege Camp. The October 27 replay source has game day 701, and the November 7 capture still has WC26 and game day 962. Siege Camp's separate [Baker War 26](https://www.foxholegame.com/post/baker-war-26-starting-conditions) was scheduled to begin November 9 and is not the event timeline stored as `baker-26`. The 2021 October 31, November 3 and November 25 (resistance) captures agree on the Baker S2W24 positions and inactive slots.

**Spatial audit:** The Baker HTML contains a seven-column region grid with region IDs and per-region game state for every active slot. The October 4 capture of the September 2022 war supplies the IDs of all slots, including the eight unnamed inactive slots in the same 2021 grid. This grid translates relative to Deadlands. No Baker WC31 configuration is inferred from post-chart regional state.

Charlie WC3–4 use the 37-slot grid with eight explicitly inactive slots. Their December captures must not be confused with the September–November 2022 archives that reused the same local selectors. Charlie WC5–20 use the older 43-region layout registered in `replay-openings-sources.json`; the ten Airborne additions are absent rather than disabled. WC21–22 use 53 cells: the pinned Airborne SVG verifies the atlas roster and offsets; the actual participation evidence is Charlie-specific. The joint WC21 post only labels the illustrated map as Able, so it is not used.

The generator compares non-edge terrain in every registered cell to the pinned reference terrain and checks whole-hex darkening against the in-war grid rosters and the per-war Charlie exclusions where available. WC5 and WC6 have separate developer posts publishing the same image. Shared Able/Charlie posts qualify only where the post explicitly names both shards for the image or has a separate Charlie panel. An opening alone establishes the configured layout, not whether it changed later. A darkened hex differs from neutral subhexes and black outside the footprint. The Charlie WC15 and WC20 configurations persisted at the archived observation times; other dates are not directly observed. WC20's nearest archived home-page captures are of WC19 and WC21, so the pinned WC20 evidence is from contemporaneous regional-chart pages that also embed the live world grid.

To regenerate, save the input images and raw Wayback HTML at the paths pinned in `replay-geography-shards.sources.json` (decompress gzip before checking the digest). For opening/source registration and input for Charlie, see `replay-openings.md`. Then run `python3 parser/scripts/replay-geography-shards.py` and `python3 parser/scripts/replay-geography-shards.test.py`. The builder runs offline and requires Pillow and NumPy as used by the opening generator. Use `--output` to write the sidecar to a review path before comparing it with the published file.
