# Cross-region road graph

`map-road-world.py` joins corroborating road approaches from Steam public client **27156687**. Its only inputs are the native `map-route-extract` region samples, the checked-in atlas/snapshot, and `public/map/roads/`. No third-party routing geometry is included. It reproduces the 43 published regional shards from the raw cache before accepting them and preserves their authored node IDs and coordinates, edge connectivity and original storage access, using region-prefixed IDs.

## Boundary evidence

The regional producer checks at least two unique public marker positions per region. Its frame maps the native local **218,400 × 189,000 cm** rectangle to each atlas cell's width and height, with native +X to the right and +Y down. The joiner projects this calibration into atlas metres (`1890 / hexHeight` metres per atlas unit), then takes the finite perpendicular bisector of adjacent regular-hex centres. This uses the same hex boundary on both sides; the horizontal atlas scale is about 0.074% smaller than the native X scale relative to Y. Distances along clipped approaches still use the native 3D spline scale.

A candidate must start at the actual shared control point of an existing road, follow its sampled centerline outwards, and have a unique terminal control point near the interior of a common edge. Both terminal samples must agree within 3 m horizontally and 0.3 m vertically, and point in opposing directions, also at the clip positions. Each ordinary approach is clipped where its authored shape first crosses the edge. For a terminal at most 0.4 m inside the edge, a road already present in the regional shard can instead keep its endpoint unchanged, but only when the opposing shape crosses the edge. Portals must agree within 0.75 m horizontally and 0.3 m vertically. No matching at hex corners, extrapolated road shapes, duplicated/ambiguous terminal matches, or inferred junctions are added. The short measured portal gap is a crossing edge with the routing model's normal 10 s transition charge.

## Roadside storage starts

The bake matches native storage markers to unique same-icon WC142 public pins (normalized XY residual at most 0.00001). It stores the exact pin coordinates, not rounded native coordinates or ownership. All 167 WC143 public storage pins in the 11 December 2026 14:59 UTC preview capture independently match the native markers and have unchanged WC142 keys; the live feed is not required for regeneration.

Where there is no original storage link, the generator projects to the closest sample span of an existing in-region road within **35 m horizontally** of the oriented storage-use footprint and **3 m vertically** of the native marker grade. Aircraft depots without footprints use the marker for both. The initial 50 m / 4 m probe yielded 127 approximate sites; the tighter caps retain **121** (59 storage depots, 37 seaports, 25 aircraft depots) across all 43 road hexes, with median horizontal gap 7.3 m and maximum 33.4 m. Thirteen other matched sites in the road regions are outside these bounds. Original access is retained: six rows for five sites. An approximate start is on the road only, not a generated driveway, docking route, loading entrance or verified passable connection to the building.

Approximate entries are tagged `approach: 'roadside'`. The generator reuses source nodes when it selects their position; otherwise it deterministically subdivides the particular native edge without joining adjacent roads. The 88 insertions preserve total edge costs to the original centimetre precision; clipping and border edges are untouched. `storage.json` records each selected edge, the native sample and projection fraction, and the distance and grade checks. It is an audit asset, not a runtime dependency.

## Coverage and use

- **43** regions with regional roads; **83** corroborated crossings over **54 of 87** adjacent covered borders, involving **38** regions. All three Sableport/Ash Fields pilot matches are reproduced.
- There are **28** route components that cross any border; the largest spans **10** regions. Other components, road islands, missing landings and inactive/live changes are not bridged. These are geometric matches, not in-game traversal or clearance tests.
- All 53 atlas cells are inspected. Eight have no road splines in this extraction. Gutter and Wresta have samples but do not meet the two-marker calibration requirement. This is not a claim about whether those regions have roads in game.
- At the same WC143 capture, the linked active storage counts were **56 of 71 Warden** and **49 of 68 Colonial** sites. Without territory avoidance, forward truck routes from either faction's starts reached **39 regions** and **507.0 of 613.8 km** of modeled road (82.6%), up from 15 regions and 122.4 km using the original storage accesses alone. This is coverage of the modeled roads, not whole-map or live passability coverage.
- `manifest.json` identifies the atlas build and regions; `graph.json` is a road-only routing-v1 graph (~3.66 MB JSON / 0.66 MB gzip); `crossings.json` records native segment indexes, portals and match measurements for audit. The validated graph has 19,020 nodes, 20,669 positive-distance edges, 15,225 interior vertices and 74,958 spatial index assignments plus three wide spans. Terrain and water pilot graphs are independent; road IDs alone do not authorize a merge.

## Regenerate

Use the native extractor documented in [map-data.md](map-data.md) to produce the region cache for the pinned client. The local cache used for this generation is `tmp/local-shell/route-probe/final/`.

```sh
python3 parser/scripts/map-road-world.py tmp/local-shell/route-probe/final --output-dir tmp/road-world-review
diff -qr public/map/road-world tmp/road-world-review
python3 parser/scripts/map-road-world.test.py
npm test -- parser/scripts/map-road-world.test.mjs
```

The tests check browser validation, source nodes and edge costs, storage pin coordinates and grade limits, forward roadside routes in three hexes, match evidence, and a forward/reverse loaded-truck route from Callahan's Passage via The Linn of Mercy to Deadlands. Inspect changes to `crossings.json` and `storage.json` and compare regional source edges before replacing the published assets.
