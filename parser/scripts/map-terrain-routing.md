# Lazy dry-terrain routing overlays

`public/map/terrain-routing/manifest.json` indexes one overlay per exact atlas region ID. The roads and the existing [land and water pilots](map-travel.md) remain independent assets. Heights, water brushes and the 1024×888 native `HexMaps/Processed` masks come from Steam public **27156687**. Coordinates use the compatible atlas build **26986104**. This is a conservative static terrain estimate, not the game's collision or navigation system.

## Data contract

The manifest has `schemaVersion: 1`, `atlasBuild`, and `regions` mapping exact atlas IDs to relative filenames, and `roadExclusions`: exact `{from,to}` edge pairs to remove from the bundled road graph before routing, including routes through regions whose terrain shard has not loaded. `pilotExclusions` is a dictionary of exact blocked terrain edge pairs for each independent legacy land pilot filename. Each overlay has `schemaVersion`, `atlasBuild`, `region`, `nodes`, `edges`, and `dryMask`. Its graph rows use [routing v1](../../src/war-map/routing-contract.md), but are not standalone imports: only newly added nodes are emitted. All edges are non-directional `terrain`; a connector may reference a world-road node `${region}:road:${nativeId}`. There are no additional storage starts, speeds, road edges or inter-region transitions. Existing authored world crossings supply any regional transitions. A roadless shard can route within its connected terrain components, not to an unlinked storage marker or across a border. Missing coverage is unknown rather than impassable.

`dryMask` is standard base64 of 129,248 bytes: 1093 columns × 946 rows, contiguous row-major, north to south, least significant bit first. Padding bits in the last byte are zero. Samples are 2 m apart from local (-1092 m, −945 m); use the nearest sample, ties to the even raster index. Local x is `(atlasX−centerX) * 2184 / hexWidth`; local y uses `1890 / hexHeight`. The mask distinguishes conservative dry evidence from unknown/unsupported surfaces, including water. It does not declare that every positive pixel can reach a grid edge or that a negative pixel is water. It does not veto separately sourced roads or bridge decks. The optional `blockedMask` uses the identical 2 m bit frame and marks impassable mountain/cliff footprints, not merely uncertain or wet terrain. These bits are disjoint from dry samples; clicks on them must not snap to nearby land or roads.

## Evidence and bounds

The compiler shares the pilot's 40 m lattice, 2 m segment checks, 32% grade and 4 m terrain buffer, slope-inclusive edge lengths, obstacle treatment, and native road-join limits (≤36 m gap, ≤1 m grade difference). In addition, it requires independently visible art and rejects terrain at or less than 0.7 m above any native open-ocean surface. Native road joins are matched to the published world ID and to within 2 cm of their raw cooked spline samples. Dry land does not cross unknown water or connect separate native islands by proximity. It has no dynamic construction, general placed-mesh collision, clearance, or guaranteed vehicle passability. The mask does not establish a route to the exact cursor; only matched network geometry is timed.

### Mountain and road vetoes

A separate PAK read extracts placed `RockShorlineMountain*` and `RockShorlineCliff*` meshes, including snowy, red and ivy variants, plus four localized `Cliff01` instances. These are native static mesh components with BlockAll `BodySetup.AggGeom.ConvexElems`; many mountain and cliff instances also explicitly use `WalkableSlope_Unwalkable`. Rock cluster actors contribute selected cliff/mountain components, not every decorative rock they contain. Pitch, yaw, roll, scale and attachment placement transform each native convex into the checked regional frame. On the 2 m raster, a sample is blocked where a convex's top rises more than 0.60 m above the landscape; this rejects the authored rock mass as well as exposed cliff faces, but not buried stone. The existing dry grid/joins also stay at least 4 m away from blocked samples. Raster edge checks reject cuts with two good endpoints. Neither height above sea level nor the white/grey map palette classifies mountains. The estimate does not identify all possible terrain-only escarpments, dynamic obstructions, mesh types outside the audited families, or engine movement limits.

World-road spline spans are reconstructed in 3D from the pinned raw cache (including storage splits and both sides of clipped border links). An edge is excluded only when more than 0.40 m of its native polyline penetrates an authored convex inset 0.20 m on each face, at 0.85 m above the spline grade. This confirmation does not reject a road merely because it shares a projected pixel with a rock below or beside it. The two verified conflicts are `PariPeakHex:road:5609` → `PariPeakHex:road:5514` and `StemaLandingHex:road:7274` → `StemaLandingHex:road:7343`; the audit gives their actor and position. The 109 separate modeled bridge connectors were independently checked against the authored convexes at their reconstructed 3D deck grades; none met this veto. A legacy land pilot must also apply its `pilotExclusions`, produced by checking the whole segment footprint against the buffered mountain mask; this removes only terrain edges, including any affected road-to-grid or use-area connectors. The manifest is about 21 KiB gzip, including those legacy vetoes.

| Region | Blocked point (local m, +y south) | Previously valid grid cut now rejected (both endpoints remain usable) |
| --- | --- | --- |
| Sableport | (−40, −160), `RockShorlineMountain02_2` | (400, 800) to (440, 840) |
| Callahan’s Passage | (−360, 240), `RockShorlineMountain57` | (−600, −360) to (−640, −320) |
| Basin Sionnach | (480, 880), `RockShorlineMountainSnow51` | (480, 720) to (520, 760) |
| Reavers Pass | (−400, 920), `RockShorlineMountainRed29` | (−720, 40) to (−680, 80) |

Callahan’s Passage still has a dry-road join at (80, 320), on native ground at 37.96 m elevation. By comparison, the landscape under the blocked point above sits at only 9.27 m before the authored rock reaches 175.94 m. A universal elevation threshold would miss the placement or incorrectly disable traversable upland. The Sableport central sample (0, 0) is blocked by placed rock on the once-dry landscape; (0, 40) remains dry.

### Landscape / water evidence

Endless Shore, Kuura Strand and Godcrofts contain slightly tilted landscape roots. Their rotation is applied in 3D, projecting the transformed native heightfield back onto the shared raster; the inverse sampler checks that the field does not fold and excludes unresolved samples. Reavers Pass and Stlican Shelf have a water brush attached to a scaled ocean mesh. Its world placement follows Unreal's positive-scale translation/rotation/scale composition, rather than treating the brush's relative position as world position. The attached brush and terrain buffer reject 12,883 Reavers Pass samples and 4,603 Stlican Shelf samples that would otherwise appear dry. Shipped pilot outputs regenerate byte-for-byte from fresh extraction.

All 53 atlas regions have a dry shard. Together they contain 54,176 nodes and 183,068 edges, including 16,676 world-road joins. Gzip sizes range from 14.3 to 75.3 KiB (2.59 MiB total). A systematic sample records proximity to a grid node per region; it is not a guarantee of connected or unobstructed access from that pixel. Ten shards have no world-road joins: Endless Shore, Farranac Coast, Fisherman's Row, Godcrofts, The Gutter, Heartlands, Kuura Strand, Oarbreaker Isles, Tempest Island and Wresta. These hexes can still have storage hover through verified dry stops and connected terrain.

## Storage and through routes

`approaches.json` contains 110 approximate depot and aircraft depot stops and 22 seaport approaches missing from the road graph. They match exact public markers to native structures; ownership and usability are determined at runtime. Checked 2 m dry paths lead to or toward the surveyed seaport apron. Five stop short (12.7–63.9 m); Isawa has only a local 28.15 m spur. The unverified gaps are not graph edges. This is separate from [water access](map-seaport-approaches.md).

`transit.json` composes [255 fine-grid links](map-terrain-links.md), [1,456 dry crossings](map-terrain-borders.md), [74 additional bridge decks and six modular links](map-terrain-bridges.md), [96 measured road exits](map-terrain-approaches.md) and the frontage spurs with a subset of the 40 m grids. Multi-source Dijkstra assigns grid nodes to their nearest terminal, grouping connected roads after bridge additions and mountain vetoes. Keep the shortest actual path between each touching pair of terminal territories. Keep both the primary corridors (central seam witnesses and original terminals) and those rebuilt with the denser exits: changing terminal ownership can otherwise remove shortcuts. This retains connectivity, not necessarily every shortcut through a distant region. There are 11,367 added nodes and 16,161 edges (~265 KiB gzip). Only endpoint regions need full grids and picking masks. Every crossing charges 10 s; a bridge is a road edge, its dry approaches terrain edges. Missing or incompatible transit falls back to the existing road and local grids.

The Able WC143 capture at 20:43 UTC on 11 December 2026 has 167 storage markers, including 26 neutral. All have a usable local land edge. 149 reach another region. Eight cannot reach another storage by land: Solas Gorge, Isawa, Faden Point, Erebus Islet, Cyrus, Aetherwood, The Conclave and Alchimio Estate. This is separate from the [within-hex dry-patch audit](map-terrain-links.md#coverage-audit): 165 markers reach every grid node on their nonempty reference patch. Isawa’s original frontage has no grid but reaches all 41 nodes on a neighboring patch via the drawbridge. Cyrus has a seven-node road fragment, not a checked path to the nearest grid. These are limits of the verified graph, not claims about live passability.

## Reproduction

Follow the native extraction in [the pilot](map-travel.md) for all IDs in `public/map/atlas.json`. Use the original build-27156687 PAK read-only; ensure the Steam app manifest matches before extracting. A per-region read and its matching `.json`/`.u16` files are independent. Bound each read (the 53-region pass averaged about 2 s per new level locally), use external staging and retain the decoded PNGs and pinned source roads, not a copied PAK. No extraction belongs in the site build. Use a fresh scratch `$MOUNTAINS` directory for the per-region authored convex reads. Compile and test with:

```sh
timeout 60s dotnet build parser/scripts/map-mountain-extract -c Release \
  -p:Cue4ParseRoot="$CUE" --artifacts-path "$PWD/tmp/terrain-routing/mountain-artifacts"
jq -r '.regions[].id' public/map/atlas.json | while IFS= read -r region; do
  timeout 25s dotnet tmp/terrain-routing/mountain-artifacts/bin/MapMountainExtract/release/MapMountainExtract.dll \
    "$PAK" "$region" "$MOUNTAINS/$region.json" || exit 1
done
OPENBLAS_NUM_THREADS=1 timeout 600s python3 parser/scripts/map-terrain-routing.py \
  "$NATIVE" "$TEXTURES" "$RAW_ROADS" "$MOUNTAINS" \
  --output-dir tmp/terrain-routing/review --audit tmp/terrain-routing/review-audit.json
python3 parser/scripts/map-terrain-routing.test.py
```

The compiler requires NumPy, Pillow and SciPy. It reports omitted regions explicitly and fails if any input or shard is incomplete. Inspect the audit, compare the emitted manifest and assets against the published versions, and only then promote the output.

After promoting the reviewed grids, regenerate the approaches and the three linked overlays, then rebuild transit last. Its test compares terminal connectivity with the uncompressed graph, independently of live ownership.

```sh
python3 parser/scripts/map-terrain-approaches.py "$NATIVE" "$TEXTURES" --raw-roads "$RAW_ROADS" --road-survey "$SURVEY" --output tmp/terrain-routing/approaches.json
python3 parser/scripts/map-terrain-approaches.test.py
python3 parser/scripts/map-terrain-transit.py --output tmp/terrain-routing/transit.json
python3 parser/scripts/map-terrain-transit.test.py
```
