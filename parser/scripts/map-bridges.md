# Authored highway bridge roads

`public/map/bridges/manifest.json` adds **109 same-hex road edges in 35 hexes**, including all 39 original edges verbatim and 70 new approximate links. Edges connect existing road node IDs, with a `via` polyline where needed. No overlay nodes or changes to native road geometry, IDs, timings, or storage access records are needed. The model assumes an **intact road deck in its closed position**; it does not know whether a bridge is open to boats, demolished, rebuilt, blocked, or safe in a particular war. Nominal routes and ETAs do not establish collision, lane clearance, or drawbridge delay. No rail, water, player-built or visibly ruined assets are routed here.

## Evidence and bounds

The 53 master maps and all mesh data were read from the original **Steam public build 27156687** PAK, not from minimap art, Steam mods, the wiki, or an unpacked game copy. The atlas frame remains compatible build `26986104`, and existing road IDs and coordinates come from the published regional shards. `MapBridgeExtract` reads placed actor roots and directly attached deck components, including blueprint defaults where the map omits a field. Known roadway assets are `BPConcreteBridge` / `BPConcreteBridgeNoBlocker` with the intact `Bridge` static mesh, and `BPDrawbridgeA/B/C` with the two intact skeletal mesh halves in their closed reference geometry. A and C also have two static proxy approaches. A/C naming of a map actor does not always match its class; `audit.json` distinguishes them.

`map-bridges.py` traces the longest continuous road-height surface of the *transformed LOD0 triangles* in three lanes every 10 cm, including the native height of the attached approaches. It rejects discontinuity, large seam/crossfall, and grade-separated approaches. The compiler tests for a through road spline at deck height, including shared-point chains across separate spline segments. It found none on the supported profiled bridge actors or individual dam modules in this build's raw road cache. This is not a census of every bridge-shaped feature a native road passes over.

The original strict pass requires a unique degree-one road node on each side inside the deck, at most 1 m off center, within 1 m vertically of the sampled deck and facing into the span within ~20°. Where that fails, the approximate pass:

- Allows an outward-facing authored stub at a native junction only if there is no compatible road already continuing in toward the span. It scores on-axis, grade-compatible candidates, rejecting near ties among grade-checked pairs and rejecting contested endpoints between bridge actors. A bridge does not attach to an arbitrary nearby road just because it is close.
- Allows up to 2 m of lateral offset only where the additional sampled lanes support it at road height. Up to 2 m of vertical mismatch is permitted on the inboard transition; a mismatch above 1.8 m requires facing cosine ≥0.97 and an offset within the original 1 m lane. The route blends onto the surveyed centerline over a maximum of 12 m while staying within the verified lanes. Final grade remains capped at 34%, including the join. These are geometric screening rules, not game engine limits.
- Allows a short bank apron only from a properly aligned endpoint within 5 m horizontally of the surveyed road deck, including lateral displacement and only at a compatible grade. The only two emitted off-mesh links are the two aprons of one bridge in Linn of Mercy (3.70 and 4.03 m). It neither extrapolates a span over water nor splits a native road spline at a guessed midpoint.

The full available mesh-backed centerline is surveyed even where the authored road splines extend onto the deck. To avoid duplicating those splines, the graph adds only the unmatched part between the chosen native IDs (plus any bounded apron). Length is measured on the modeled 3D route; the graph's `via` is simplified in the atlas projection. `audit.json` distinguishes strict `connector` and `approximate-connector` rows; the latter record full surveyed ends, mesh entry, apron length, facing, native road degree, vertical discrepancy, and maximum modeled grade.

### Coverage and remaining gaps

Of **183** eligible concrete and drawbridge placements, **35** are outside published road coverage. The remaining 148 yield **109** matches: 5 concrete, 28 drawbridge A, 64 B and 12 C. Thirty-eight lack opposing compatible approaches and one has no supported unambiguous grade-checked pair. For example, the paired central Deadlands A actors centered near `(982.20, 597.08)` and `(990.01, 599.69)` have no approach endpoints within the bounds: the nearest raw road nodes to their mesh ends are at least 43 m away on one side and at least 126 m on the other. The north-central concrete deck at `(993.80, 570.80)` has an opposing stub over 9 m off the deck and not aligned with it. These exclusions are not evidence that the gaps are impassable in game.

Of 91 named static bridge mesh placements, 28 are partial road-like `DamBridge01`, `DamBridge01a` or `DamBridgeT01` modules and 63 are excluded (e.g. bridge ruins, stone steps, walkways and trenches). For example, Howl County has visible native road approaches at opposite ends of a series of dam modules, but the inspected named modules do not cover the full intervening deck. The class inventory separately records 75 train bridge actors, 57 platform actors and other structures; none author an edge.

### Waypoint witnesses

Use the loaded truck and no control filter on the road-world graph; coordinates are north-up atlas points, not screen pixels. Both points lie on native approaches. The expanded overlay restores paths for 61 of 70 newly joined endpoint-approach pairs that had no route with the original 39 edges; the other nine had detours. The original two authored road bridges in Callahan’s Passage already route on the road-world graph.

| Region / deck | First point | Second point | Original overlay → expanded overlay |
| --- | --- | --- | --- |
| Deadlands · west B, junction | (941.71060, 597.86055) | (941.06947, 604.26123) | no route → 70.88 m / 4.98 s |
| Deadlands · northwest B, ramp | (936.42171, 575.05983) | (924.56680, 574.79311) | no route → 129.92 m / 9.14 s |
| Deadlands · east A, ramp | (1052.03019, 625.41815) | (1048.88923, 632.15408) | no route → 81.74 m / 5.75 s |
| Loch Mor · concrete | (823.45977, 689.45645) | (830.76148, 691.03969) | no route → 82.52 m / 5.80 s |
| Linn of Mercy · concrete, bank aprons | (896.01973, 496.48792) | (897.90574, 488.84165) | 2,013.20 m / 161.58 s → 86.77 m / 6.10 s |
| Callahan’s Passage · western B | (933.17150, 434.21244) | (934.64423, 429.29785) | unchanged, 56.40 m / 3.97 s |
| Callahan’s Passage · eastern B | (953.59928, 437.78857) | (953.72652, 432.59612) | unchanged, 56.86 m / 4.00 s |

## Reproduction

Use the installed client with `steamapps/appmanifest_505460.acf` reporting `27156687` and the original `War-WindowsNoEditor.pak` (25,952,255,465 bytes). `$CUE` is the CUE4Parse checkout documented in [parser tooling](README.md), `$PAK` is the full original PAK path, and `$RAW_ROADS` is the matching raw cache from [map-road-world.md](map-road-world.md). The extractor mounts that one PAK in place. Supply a new native cache destination; never write into Steam.

```sh
timeout 60s dotnet build parser/scripts/map-bridge-extract -c Release \
  -p:Cue4ParseRoot="$CUE" --artifacts-path "$PWD/tmp/bridges/artifacts"
timeout 120s dotnet tmp/bridges/artifacts/bin/MapBridgeExtract/release/MapBridgeExtract.dll \
  "$PAK" public/map/atlas.json tmp/bridges/native-review
OPENBLAS_NUM_THREADS=1 timeout 45s python3 parser/scripts/map-bridges.py \
  tmp/bridges/native-review "$RAW_ROADS" --output-dir tmp/bridges/derived-review
diff -qr public/map/bridges tmp/bridges/derived-review
python3 parser/scripts/map-bridges.test.py
npm test -- parser/scripts/map-bridges.test.mjs
```
