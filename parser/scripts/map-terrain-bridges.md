# Intact road decks and bank access

`public/map/terrain-routing/decks.json` complements the [109 paired native road links](map-bridges.md). The overlay supplies **all 74 other surveyed concrete and drawbridge spans in 27 hexes**. Each has a road edge and two `:deck:` vertices. Of these, **62 have modeled approaches at both ends, 9 at one end and 3 at neither**. This is coverage of 183 specific intact-class placements assuming built, closed decks. It is not a census of bridge-shaped scenery, a claim of live passability, or evidence that every deck joins two routable landmasses. The six `supports` links are separate from that span count; none relies on destroyed assets, rail bridges or an unsupported water gap.

The 129 terrain-cost transfers end at 99 grid nodes (counting transfers, not unique destinations), 12 native road endpoints, three existing storage frontages, seven new dry `:frontage:` staging points and eight other deck ends. The new staging points are explicit short selectable bank paths where no through join was found, **not** storage access records. A deck may lead only to another deck, a short landing, or nowhere beyond its surveyed end. For example, on Godcrofts `BPDrawbridge4` reaches the Isawa frontage, while `BPDrawbridge6` reaches a separate local bank. Never infer a road or connect two islands by proximity.

## Checks and assumptions

* Recompute each centerline from the same placed transforms and 10 cm triangle survey as the road-only audit. The original landing method looks for continuous dry support from mesh tip to a bank intersection within 40 cm vertically. Where it fails, look for a dry station **on** the outer third of the actual deck (at most 45 m inboard), not an extrapolation to a distant shore. Allow up to 2.2 m bank mismatch, blended to the surveyed grade over at most 18 m. Final 3D grade is capped at 34%. Length includes that blend; a few ramps become slightly longer than the original 3D profile without extending the horizontal span.
* Retain native height, 32% terrain grade, water brushes, ocean clearance, visible art and buffered mountain vetoes. First try the stricter generic obstacle circles. The fallback removes point-radius proxies around bridge actors and deeply submerged `BPUnderwaterRockShorline*` origins (at or below −8 m in native coordinates), **not** water or mountain masks. This is a local approach estimate, not collision clearance or a change to the published dry raster. The outermost pixel fallback uses only immediate neighbors of cells with a 4 m setback on the 2 m raster: these neighbors passed the underlying evidence tests. The full mountain setback stays mandatory. Recheck every ground segment by supercover after atlas projection. Search outward up to 165 m for grid or frontage anchors; bound raster detours by 210 m and 2.5× direct distance. A short middle-island link requires an actual dry path between landings.
* An aligned, unique terminal native road within 1 m of the surveyed axis can meet the deck directly (facing cosine ≥0.94, station at most 0.5 m outside the tip, grade discrepancy ≤2.6 m). The transfer ends about 1 m inside the ramp. No unpublished road network is assumed. The separate 15.92 m Viper Pit abutment to road `15829` is an explicit **approximation** supported by two aligned `BridgeStoneBox` placements between surveyed tip and native road, not a triangle survey of those boxes. It requires compatible grade and spacing and is checked against mountain convexes at the modeled elevation. `BPConcreteBridge14` and `15` overlap on the same axis above a pier; the seam transfer requires matching elevation on both meshes. Where rock projects beneath a deck, check its native hull at deck height +85 cm instead of using the height of the ground below.

### Modular supports

`map-terrain-supports.py` checks placed `BPPlatformBridge` collision slabs and end caps, stone ramp LOD0 triangles and intact dam modules. Match the supplemental survey against all earlier bridge placements and meshes, plus the older native actor origins for platforms and ramps. The new survey is Steam build 27293478, not a claim that the complete maps are identical across builds.

Candidate straight legs require five continuously supported lanes across 2 m, sampled at ≤10 cm, including the highest surface rather than ignoring parapets. Reject steps ≥25 cm, crossfall ≥35 cm, departures ≥55 cm from the road profile, grades above 34% and mountain intrusions. These are planning tolerances, not exact vehicle collision. Three platform links and a stone ramp connect existing road ends. Dam approaches follow a visibility graph through area-weighted module centers; require continuous support up to a shared level section on **both** sides of the actual drawbridge. Replace buried ramps and their invalid ground transfers rather than attaching the high road to terrain below.

At Checkpoint Bua this restores both approaches but does not cut directly across the parapet to the relic base. The truck route follows the dam, east-bank roads and paired platforms. No locations or actor IDs select the generated paths.

### Unjoined ends

Side numbers follow the surveyed mesh axis, not compass directions. These are deliberately selectable span ends, not missing straight-line links to the nearest dry point.

| Region | Actor and unsupported side |
| --- | --- |
| Endless Shore | `BPDrawbridge2` and `BPDrawbridge_106` both ends; `BPConcreteBridge2:1`, `BPConcreteBridge9_68:0`, `BPConcreteBridge6:1` |
| Fisherman's Row | `BPConcreteBridge_306:0` |
| Gutter | `BPDrawbridgeA_2:1`, `BPDrawbridgeB2:1`, `BPDrawbridgeB_8:1` |
| Kuura Strand | `BPDrawbridgeB_2` both ends |
| Lykos Isle | `BPDrawbridge_317:1` (Cyrus: submerged terrain, 11.3 m gap to road `4954`; nearby stone-box placements are inboard and off-axis, and the placed seaport and side platform meshes both miss the gap by over 10 m laterally) |
| Viper Pit | `BPConcreteBridge10:0` (road `16341` is 4.76 m below the surveyed ramp) |

## Reproduction

Use the bridge survey, terrain height, processed texture, mountain convex (including expanded regional replacements), and raw road caches from the linked workflows for Steam build 27156687. Generate after the storage approaches, before terrain transit. Stage and compare before publishing.

```sh
dotnet "$BRIDGE_EXTRACT" "$SUPPLEMENTAL_PAK" public/map/atlas.json "$SUPPORTS" --supports
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 TMPDIR="$PWD/tmp" python3 parser/scripts/map-terrain-bridges.py \
  "$BRIDGES" "$NATIVE" "$TEXTURES" "$MOUNTAINS" "$RAW_ROADS" --supports "$SUPPORTS" --output tmp/decks-review.json
cmp tmp/decks-review.json public/map/terrain-routing/decks.json
python3 parser/scripts/map-terrain-bridges.test.py
```
