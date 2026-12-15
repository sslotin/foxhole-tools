# Native dry-grid border links

`public/map/terrain-routing/borders.json` adds undirected terrain edges only. Endpoints are existing connected `surface` IDs in adjacent [terrain shards](map-terrain-routing.md); `via` holds the two 12 m inland points and the shared atlas boundary between them, in traversal order. Each edge counts one region crossing. No road, storage, water or additional portal nodes are inferred.

The generator uses the same public 27156687 native extraction and processed textures as the shards and checks their dry evidence against the reconstructed terrain. It scans the exact flat-top atlas bisector at 2 m intervals, omitting the ends near triple junctions. Local metre scales differ slightly in x and y. To group lanes, both sides must sustain dry approaches from 4 to 12 m inland over at least 8 m of border, with finite native profiles at ≤32% grade all the way to the cut. At the same boundary XY the independent bilinear heights must agree within 0.5 m, and the 4 m span centred on the cut must also pass the grade limit.

The first pass starts near the middle of each section of a run (up to four per run). To avoid long along-border detours on broad openings, a second pass groups the same eligible samples in 40 m bins centred at multiples of the terrain grid pitch along the seam. It searches from each bin centre outwards and keeps at most one additional crossing per bin. It never restores the 4 m margins at run ends. Only the first accepted geometry for each undirected grid pair is kept.

`primaryCount` is the length of the initial block of central crossings, followed by the additional grid-pitch crossings. The land and assumed-rail transit bakes retain corridors for the central terminals as well as those selected with the full set: adding terminals can split a shortest-path territory and otherwise discard a faster route. Split the sources **before** filtering for rail eligibility. Neither bake consults an older graph.

**The selected path must be dry through the seam itself**. Every in-hex enclosing raster sample along each normal profile must be dry and unblocked, with dry support within 2 m at every step. This handles diagonal clipping without mistaking out-of-domain pixels for land: the interior dry samples already carry the native 4 m buffer. The complete supercover of both normal legs and the inland grid connections is checked for in-hex vetoes. A grid endpoint must lie at least as far inland as the inset, within 48 m of it. Each inland link must pass both its endpoint-grade check and the same 32% grade limit between successive bilinear heights spaced ≤2 m apart. Metres include sampled profile slopes and the 3D grid approach lengths. These are static estimates, not evidence of live travel permissions or vehicle clearance. Missing links do not prove an impassable border.

Regenerate from the same `$NATIVE` and `$TEXTURES` as the published terrain overlays. Test the staged asset, compare changed endpoint pairs and shapes, then rebuild land transit after promotion. The rail ground filter requires its own independent grade screening before new pairs can be used by trains.

```sh
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 timeout 60s python3 parser/scripts/map-terrain-borders.py \
  "$NATIVE" "$TEXTURES" --output tmp/terrain-routing/borders.json
BORDER_FILE=tmp/terrain-routing/borders.json python3 parser/scripts/map-terrain-borders.test.py
cmp tmp/terrain-routing/borders.json public/map/terrain-routing/borders.json
```
