# Ocean travel

`map-ocean.py` reads `Default__BPMapList_C.MapDatabase[].Value.OceanBoarderConnectionsMap` (native spelling) from the extracted `BPMapList.json`. It verifies reciprocal ordered lists of map IDs and edge directions. [Regions → Ocean Travel](https://foxhole.wiki.gg/wiki/Regions#Ocean_Travel) corroborates the full-map pairing and the absence of an extra ocean transit cost; the wiki does not supply graph data.

For each row, use the first active face in each column independently. The current Able roster, not a missing file or failed request, determines availability. With all regions present only **The Oarbreaker Isles ↔ Lykos Isle** is active, in both directions. No wrap links for land, rail or aircraft.

| West, in priority order | East, in priority order |
| --- | --- |
| The Oarbreaker Isles NW → Fisherman's Row SW → Westgate NW | Lykos Isle NE → Godcrofts SE → Stlican Shelf NE |
| The Oarbreaker Isles SW → Stema Landing NW → Westgate SW | Lykos Isle SE → Tempest Island NE → Stlican Shelf SE |

The overlay uses existing [water nodes](map-water-routing.md). Sample the same north-to-south fraction along each paired edge, test both short wet paths to the boundary, and keep up to three lanes per pair. These are estimated positions, not known spawn points. The overlay has 54 anchors, 798 regional shortest-path costs and 54 candidate lanes across all layouts; six lanes are active on the full map. Each crossing costs the two short sailing legs plus the normal 10 s border delay. Navigation treats it as one indivisible edge; the renderer splits each direction at the boundary, including in previews and water logi.

Rebuild **after** the regional water bake, even when the coastal anchors appear unchanged: new channels can change the regional shortest paths. Use the same heightfields and tile directory (including `BPMapList.json`) as the water and atlas workflows. Compare the staged file against `public/map/ocean.json` before promotion.

```sh
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 python3 parser/scripts/map-ocean.py "$NATIVE" "$TEXTURES" --output tmp/ocean-review.json
python3 parser/scripts/map-ocean.test.py
npm test -- src/war-map/ocean.test.mjs src/war-map/use-map-routing.test.mjs --maxWorkers 1
```
