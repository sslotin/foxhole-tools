# Within-hex terrain links

`public/map/terrain-routing/links.json` supplies undirected `terrain` edges between existing surface nodes in the same hex. `via` holds atlas coordinates; `metres` is the horizontal length of the full polyline in the native regional frame, not the chord or a 3D slope measurement. No nodes, road edges or border links are added. [Terrain transit](map-terrain-routing.md) retains these edges even when the regional grid is unloaded.

## Dry corridors

The 40 m grid misses connections through narrower dry corridors. The compiler first checks nearby pairs of disconnected surface components using bounded A* on the 2 m dry mask. This recovers 224 links. A second pass finds grid components still sharing one **four-connected dry patch**. Starting from the smaller component's eligible anchors, a multi-source flood searches for another component on that patch. Only cardinal steps are allowed. A recursive line-of-sight check removes staircase turns, keeping the full detour when a cut would leave the mask. The serialized route must fit the 300 m transit edge limit.

Both passes check every raster cell the route touches, including corner contacts, endpoints, and turns after atlas rounding. Unknown, wet and authored blocked pixels remain excluded. Each accepted link merges components. The second pass adds 31 links across 23 hexes, for 255 links total. For example, The Conclave's seaport now reaches all 35 grid nodes on its patch instead of four. The two remaining same-patch splits (DeadLandsHex and LykosIsleHex) each have an isolated pair with no safe anchor: the original 40 m samples lie on row boundaries and only one of the two touched rows is dry. Do not join these by proximity.

## Coverage audit

`map-terrain-links-audit.py` measures a snapshot's storage markers as if built, ignoring ownership. It selects the verified or nearest approximate entrance as for a waypoint, applies road vetoes and tests the combined roads, decks, approaches, links and grid **within each hex**. The baseline is the four-connected dry patch at the stop, not the graph component reachable from it. For off-mask road stops only, `referenceGridMetres` flags the distance to the independently nearest grid node used to identify a comparison patch; this is not a route or evidence of access to that bank. `landmass` labels are local to the raster and region.

- Compare `reachedGrid` to `grid` on each patch. A zero denominator is not a successful grid connection. Isawa's 161-pixel quay has only frontage geometry on the original dry mask.
- `nearPixels` counts `dryPixels` within 40 m of a reachable graph node or terrain bend on that patch. This is a proximity diagnostic, not proof of an unobstructed path from every pixel, a successful runtime snap, or vehicle clearance.
- `otherLandmasses` lists additional patches reached at a surface or frontage node in the same hex, including over modeled bridges. Multiple markers can share a patch; do not sum their areas as unique terrain. The masks exclude unknown surfaces and buffered obstacles, so a patch need not coincide with a whole geographic island.

Regenerate to a staging path and inspect the diff before publishing. Audit a staged routing directory with `--routing` or use the published default. Recheck rail ground and rebuild rail and terrain transit after promoting the links.

```sh
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
python3 parser/scripts/map-terrain-links.py --output tmp/terrain-diagnosis/links.json
python3 parser/scripts/map-terrain-links.test.py
python3 parser/scripts/map-terrain-links-audit.py "$SNAPSHOT" > tmp/terrain-diagnosis/coverage.json
```
