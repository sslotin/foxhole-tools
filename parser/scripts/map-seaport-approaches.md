# Approximate waterside seaport stops

`public/map/water-routing/approaches.json` is a separate v1 index for the ships-only water graph. Each row matches a displayed Seaport marker by exact region, icon `52`, and normalized War API coordinates. It points at an existing node in that region's water shard; it does not add a node, edge, ownership decision, or permission to dock. A missing row means **no verified estimate**, not that the port is impassable. Some qualifying stops have only within-region routes; cross-region travel still requires a reachable published portal.

The extractor reads Steam public **27156687** in place. Each stop must match a unique placed `BPSeaport_C` and its companion obstacle by name and native location, and the marker within 0.00001 normalized units (about 2 cm). The compiler uses the two `Dockyard` boxes and `UseAreaBox`, including Blueprint defaults and placed overrides. For 57 ports the long axis points away from the land use box; the proof starts 24 m past the outward tip and stays within a 30° cone. The two Godcrofts roots have unsupported transforms. Rather than invent their box headings, use the matching independent actor origins and check a radial wet strip from 32 m to a node at most 70 m away.

All proof lines require every touched raster cell to pass the [water mask](map-water-routing.md) with **known** seabed at least 2.5 m below the placed or estimated level. No obstacle exemption is used. Nodes must be 35–145 m from the origin in a component spanning at least 160 m along one regional axis. Prefer components reaching a border and conservative 40 m lattice stops when available; channel points provide closer staging in confined water. No portion of the off-graph proof line or marker gap is drawn or timed. Mesh collision, berth entry, loading, vessel clearance and transfers are not established.

The WC142 snapshot and WC143 Able capture agree on all **59** positions. All 59 have stops, 35 on the conservative lattice, 22 on channel estimates and two radial witnesses. Offsets range from 35.51 to 113.11 m. Every stop reaches a regional portal and all 59 are mutually connected even without ocean shortcuts, including Ashtown, The Iris, Jade Cove, Lochan Berth and Thunderfoot. This assumes built ports and available water passages, not live ownership, admission or bridge state.

## Reproduction

Follow the [pinned PAK and CUE4Parse setup](README.md) and [native map extraction](map-travel.md). Use the same decoded PNGs and height/water caches used to generate the water shards. `$LIVE_CAPTURE` is an available War API capture, not the static availability stub. Keep extraction and audit files under `tmp/`; compare against published data before promoting the single `approaches.json` file.

```sh
dotnet build parser/scripts/map-seaport-extract/MapSeaportExtract.csproj -c Release \
  -p:Cue4ParseRoot="$CUE" --artifacts-path "$PWD/tmp/seaport-approaches/artifacts"
dotnet tmp/seaport-approaches/artifacts/bin/MapSeaportExtract/release/MapSeaportExtract.dll \
  "$PAK" public/map/atlas.json tmp/seaport-approaches/native.json
python3 parser/scripts/map-seaport-approaches.py public/map/water-routing "$NATIVE" "$TEXTURES" \
  tmp/seaport-approaches/native.json public/map/snapshot.json "$LIVE_CAPTURE" \
  --output tmp/seaport-approaches/approaches.json --audit tmp/seaport-approaches/audit.json
npm test -- parser/scripts/map-seaport-approaches.test.mjs
```
