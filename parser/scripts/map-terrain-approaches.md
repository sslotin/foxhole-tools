# Supplemental road exits

`map-terrain-approaches.py` retains the [storage and frontage survey](map-terrain-routing.md) and can add **terrain** edges from existing native road control points to connected dry grid nodes in `approaches.json`. Transit includes them even when a region's full grid is unloaded. They do not add storage, change rates, infer junctions between roads or modify the original splines. Rail uses only the frontage and ground stops.

## Why a second grade check?

A landscape spline's `Points.Center` is a deformation origin, not necessarily the driving surface. For example, on the matched Kalokai and Umbral Wildwood alignments, `RoadGreatMarch01` has a flat central LOD0 section **158.12 cm above** the local origin. The original ±1 m join test rejected those centreline elevations. A global increase in tolerance would also attach roads under hills or above lower ground.

The supplemental survey works across all road regions without regional or asset-specific offsets:

- Use the published graph and its original build **27156687** road extraction for identity. Match each incident segment to exactly one surveyed segment by **every ordered XYZ sample**, not by export index. The mesh survey used build **27293478**. Reject conflicting, missing or ambiguous matches. The road node must still agree with the original XY to 2 cm.
- Require directly attached, BlockAll, Y-forward spline meshes with a supported transform, near-unit effective scale, small bank and negligible offsets. For each mesh, use actual indexed LOD0 edges at both end planes. Require uninterrupted coverage of the central 6 m at a common height (1 mm tolerance). Project this measured offset vertically using endpoint pitch and roll. The placed mesh origin must agree with the spline endpoint within 2 cm; all incident road-top estimates must agree within 2 cm. This is a static estimate, not a reconstruction of suspension, wheel clearance, shoulders or dynamic collision.
- Do not use excluded road endpoints or add a second exit to an already joined anchor. Require 0.3–36 m to an existing grid node, a complete supercover of dry, finite cells including corner contacts, and a present, disjoint mountain mask. Sample the landscape bilinearly at ≤2 m spacing using only dry support. Keep the 1 m road-to-ground tolerance. Reject grades over 32% on the terrain, on the profile starting at the measured crown and end to end. Charge the resulting slope-inclusive length. Prefer shorter verified exits, suppressing another exit within 40 m **along the road network**, not by XY proximity.

The 43-region pass adds 96 exits (32 Great March, 31 Kalokai, 23 Umbral Wildwood, 10 Deadlands). The 9.15 m horizontal Umbral witness has a 9.16 m terrain leg. The 0.68 m Kalokai witness reconnects through neighboring exits, **not** by treating the sub-metre gap as a valid slope. Unsupported geometry, unknown or wet ground and large grade separations remain unjoined.

## Reproduction

Build `map-route-extract` as in [map data](map-data.md). Keep `$RAW_ROADS` from the pinned road-world extraction; do **not** substitute the newer survey's object IDs. For each distinct region prefix of `:road:` nodes in the road-world graph, run `MapRouteExtract.dll` on the read-only original PAK with the usual region and fresh destination `$SURVEY/<region>.json`, appending `--survey`. Without that flag the extractor retains its original output. Keep survey files out of the public tree.

Pass `--raw-roads "$RAW_ROADS" --road-survey "$SURVEY"` when baking land approaches. This requires all road-region surveys. Omit both for the original storage-only comparison or `--rail-frontage`. Use `--audit` for individual spline and road-top elevations. To check a staged result before promotion, set `APPROACHES` to that file when running `map-terrain-approaches.test.py`. Verify that removing just the new road exits restores the storage-only result exactly, then regenerate land transit.
