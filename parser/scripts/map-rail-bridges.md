# Railway bridges for assumed track

`public/map/terrain-routing/rail-bridges.json` includes **all 75 intact railway placements in 38 hexes**. Each pair of `:rail-deck:` nodes has a selectable `bridge: true` edge between the actual span sockets. Only `big-train-forward` can use the 75 spans and 126 unflagged approach edges. There are no road nodes, road bridge links, small-train links, or transfers.

## Bank access

* **57** spans have through access to the [assumed-track ground grid](map-rail-ground.md). Two of these cross a small island in Allods Bight: a 47.52 m dry gap between opposing preplaced ramp sockets passes the same grade and dry checks. Only unambiguous pairs with independent outer ground access qualify.
* **13** spans have one checked bank. They are reachable from that side only; the route stops at the opposite deck socket.
* **5** spans have no supported dry approach: one each in Acrithia, Drowned Vale, Endless Shore, Great March and Piper’s Enclave. These can be crossed between points on the surveyed deck but cannot be used to reach the surrounding terrain. The absence of a connection means insufficient evidence, not necessarily impassability.

## Evidence and bounds

The [bridge extractor](map-bridges.md) in `--rail` mode reads the same Steam public **27156687** PAK, compatible with atlas **26986104**. The map places 48 `BPTrainBridgeA_C` and 27 `BPTrainBridgeC_C` actors. The blueprint default has `bIsRailBridge` true. The extractor reads the actual class, not the instance name (often `BPTrainBridgeB…`). It selects neither a construction site (`BPTrainBridge*BuildSite`) nor a destroyed variant (`BPDestroyedTrainBridge*`). Those are separate blueprint references, not proof of another crossing. An intact-class placement supplies a location and reference geometry, **not** evidence of completion, repair or operation in a war.

* Both intact `SK_TrainBridgeLifting` halves and both `TrainBridgeEnd` meshes are required; C also has two `TrainBridgeSection` parts. In the closed reference pose, transformed LOD0 triangles have paired rail heads at ±110 cm laterally and 80–81 cm above the local origin. Ray tests every 5 cm require at least 98% paired coverage between measured ends. Small joints in the moving halves do not independently establish a continuous track.
* All 75 actors also have a unique `BPNoVisRailTrackSpline_C` with both placed sockets within 15 cm horizontally of those ends and 40–50 cm below the rendered rail heads. Use those sockets and their 3D separation, not the dimensions of the supports. The result is 48 A spans (51.01 m) and 27 C spans (89.71 m).
* Follow only unique `BPPreplacedRailTrackSplineBiarc_C` continuations matching the previous socket within 4 cm in **3D**, including between successive preplaced sections. Bound the observed chords to 5–90 m horizontally, 150 m total, with an outward first chord (directional cosine ≥0.8). No extrapolation across a missing ramp. These are survey filters, not player construction rules.
* Where a deck or ramp chord overlaps the ground mountain mask, test the native cliff convexes at the authored grade plus 85 cm every 10 cm, as for [terrain bridges](map-terrain-bridges.md). Rocks below the track are not necessarily obstructions.
* Beyond a preplaced ramp, require its outside socket to meet dry native ground within 40 cm. Preserve water, grade, art, obstacle and buffered mountain checks. Replace the generic 70 m exclusion of each surveyed neighboring intact road bridge with a 4 m buffered oriented box around **all** its transformed mesh vertices. This keeps the actual obstacle without blocking a parallel railway. Restore only the involved railway exclusions, never third-party railways, ruins or platform bridges.
* Try up to 12 nearest outward grid nodes within 120 m having an allowed incident grid edge. Use direct or bounded dry paths (≤145 m and ≤2.5× straight distance), recheck the full raster supercover after atlas projection and apply the [rail ground](map-rail-ground.md) sliding grade test across bends. Connector `via` points include the authored ramp sockets followed by any dry-path turns.

The native biarc ramps are represented by 3D socket chords, not exact curves. Dry spurs use horizontal distance. Only the dry portions assume additional track; the player-track slope screen is not applied to authored ramp splines. The model assumes closed intact decks and does not infer actual player track, live drawbridge state, clearance, turning radius, switch fit, or construction feasibility.

## Reproduction

Use the PAK, CUE4Parse checkout and extractor build command from [map-bridges.md](map-bridges.md). Regenerate **after** the bridge audit, terrain shards and `rail-ground.json`, **before** rail transit. `$NATIVE` and `$TEXTURES` are the height/water source and processed textures from [terrain routing](map-terrain-routing.md). `$ROADS` is the intact road bridge mesh cache from that extractor without `--rail`, and `$MOUNTAINS` is the full per-region convex cache used for the terrain shards. The extractor requires a new cache directory.

```sh
D=tmp/map-multimodal/rail-survey
mkdir -p "$D"
timeout 120s dotnet tmp/bridges/artifacts/bin/MapBridgeExtract/release/MapBridgeExtract.dll \
  "$PAK" public/map/atlas.json "$D/native-review" --rail
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 timeout 600s python3 parser/scripts/map-rail-bridges.py \
  "$D/native-review" "$NATIVE" "$TEXTURES" "$ROADS" "$MOUNTAINS" --output "$D/rail-bridges.json"
cmp "$D/rail-bridges.json" public/map/terrain-routing/rail-bridges.json
python3 parser/scripts/map-rail-bridges.test.py
```
