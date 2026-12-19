# Opening control evidence

`public/replay/openings/` is optional, independently loaded replay data. Its manifest indexes
only covered wars. No complete source image, terrain definition, event archive or SVG ships
with it. Image-only payloads instead link to the public historical image. A site omitted
from a payload has **unknown** opening status; `NONE` is explicit neutral evidence. Area anchors without enough tint evidence carry `owner: null`; these
positions preserve unknown cells rather than letting an adjacent known cell expand. Positions are normalized within their atlas hex. Actual borders are not
reconstructed by these points.

- **Sites:** marker-team codes from a game-data SVG of the opening. The generator verifies
  the active atlas regions, icon family, texture frame and quantization. It joins each marker
  to a unique same-region, same-base-kind name within 0.008 normalized units and rejects a
  second candidate within 0.025 or a duplicate identity. The dated WC142 capture supplies
  geography only; its later factions and flags are never used. Direct SVGs cover Able
  WC128, WC132–133, and WC141–142. The first chart counters corroborate rendered faction
  totals for WC128, WC132, WC133 and WC141. WC132 is a later replacement and its exact capture
  instant is unknown. A name match does not establish that the base stayed in place.
  The later coordinates must fit both original SVG pixel bins (341 × 296 local frame).
  Nine matches do not: Scarlethold in WC128/132/133, and Leiri Hermanni, Windburn Landing
  and Syrinx Pass in WC132/133. No same-war full-precision marker is pinned for these.
  Their `positionSource` is `svg-bin-center`, with `approximate: true`; error from
  quantization is at most half a source pixel per axis. The other coordinates remain
  compatible with the rendering, not independently proven to subpixel precision.
- **Area:** in the developer-published opening raster, sample faction tint around a named
  anchor. Registration is the matching classic or Airborne atlas footprint; each historical
  anchor is tied to a same-era SVG marker, but its team is ignored. The classic SVG
  gives period world offsets for The Oarbreaker Isles and The Fingers. Compare all RGB channels
  with era-matched terrain and require several agreeing pixels with no plausible competing
  tint. Text, noisy terrain, inactive Charlie regions, boundary/mixed samples and ambiguous
  neutral-looking relic water do not get a classified owner. Inactive and off-frame anchors are omitted. Able WC125 uses the older darker palette; neutral
  is not classified there. The RGB and registration controls recover 473 of the confidently
  joined SVG sites across the WC128/132/133 official images without any conflicting faction
  or neutral labels. These controls are not proof for unclassified points or absent regions.
  The result represents configured subhex fill at the sampled position, not whether a base
  was built or held there. It must not be used to seed event replay.
  Approximate marker centers are never copied into other wars. For displaced sites,
  a unique same-kind, same-region marker from the selected war's archived map can
  corroborate the old SVG bin. `positionSource: same-war-map` identifies 22 such
  full-precision samples (Able WC119–127, WC129–131, WC134–136; Charlie WC15/20).
  Only coordinates come from these captures. Re-sampling the opening image at those
  points leaves Scarlethold in WC119–121/123–124 and Windburn Landing in WC134
  unclassified. Elsewhere the calibrated snapshot positions remain reference samples,
  not claims of a precise same-war location.
- **Earlier rasters:** register map crops separately. Terrain landmarks resolve an axis-aligned
  transformation to the classic WC128 or Airborne WC138 reference raster. Inliers for WC96–124
  range from about 1,000 to 2,100; WC139 and WC140 match about 185 and 980 respectively, with
  residuals under two source pixels for retained matches. Their archived in-game screenshots
  depict starting configurations, not timed observations. Period tint fits use the same-era
  SVG terrain comparison with stricter central-pixel agreement, abstaining on neutral. Early
  coastal layout changes, inactive regions, clipped edges, and weak matches are excluded or
  left unknown. WC126's published map matches the WC128 reference registration without a
  new transform. These samples are at reference **marker coordinates**, not the native
  territory polygon seeds.
- **Image:** Able WC31–40 use the [Wiki's World Conquest archive](https://foxhole.wiki.gg/wiki/World_Conquest).
  WC31–33 are credited to Sethfire and Kastow’s Foxhole Interactive Map by the source file
  pages. Able WC73 and WC75–88 and Baker S2W24 use contemporaneous community posts explicitly
  showing starting conditions. The WC73 and WC77 attachments survive in the Internet Archive.
  Able WC89–95 use the developer’s original inline images, located by
  the [official post sitemap](https://www.foxholegame.com/blog-posts-sitemap.xml). WC91 is a
  schematic. The September 2022 Baker replay (`baker-26`) matches the developer’s Baker War 25
  map, not the separate November 2022 developer War 26. The original media and source posts
  are pinned independently of replay dates. None of these images are aligned to the atlas or
  assigned a capture time; the sidecars include no named points.
- **Timing:** `at` is UTC Unix seconds or `null`. WC141 uses the verified publication time of
  the marker rendering, before the first replay event, not an asserted capture second. WC142
  was published ten minutes before the official start, but the first chart sample is at
  17:07:01 UTC (seven minutes after start) and reports 194 Warden / 192 Colonial captures;
  the SVG has 190 / 189 faction markers and 52 neutral. It is not assigned to a replay instant.
  Raster and other configured evidence have no inferred date. Starting territory is shown
  separately from scrubbed event history.

Configured georeferenced layouts cover Able WC96–140 and WC142–143; WC141 has a
separately timed marker rendering. The Charlie archive covers WC15 and WC20. WC143 is
available in the matching map snapshot even without an archived replay. Able WC31–40,
WC73, WC75–95 and Baker 24/26 have image-only coverage. No verified opening
layouts are pinned for Able WC1–30, WC41–72 or WC74. The [official War API](https://github.com/clapfoot/warapi)
serves the current state, not numbered historical maps. The FoxholeStats
[WC63–111 SQL release](https://foxholestats.com/data/) contains aggregate `Conquest_Total`
rows only—not historical map items. Numbered chart pages are not map snapshots, and
archived event batches mix gameplay capture/construction and warp/reset artifacts. A
FoxholeStats replay video's dated first frame can show the first recorded layout; it is
not evidence of the pre-game configuration or a base ownership seed.

## Reproduction

`replay-openings-sources.json` specifies image URLs and SHA-256 digests, exact raster frames,
anchor captures, and any excluded regions. Keep the downloaded original image bytes under
`tmp/replay-openings/`. The public atlas, snapshot, and current terrain tiles are hash-pinned
inputs as well. The same-war cross-check uses `replay-resources.py` and the archived
HTML captures pinned in `replay-resources.sources.json` (Able WC119–127, WC129–131,
WC134–138 and Charlie WC15/20); place them at the listed paths. Replay start times
come from `public/replay/manifest.json`. NumPy and Pillow are required only for offline
raster classification.

```sh
python3 parser/scripts/replay-openings.py --output-dir tmp/replay-openings/derived
python3 parser/scripts/replay-openings.py --check
python3 parser/scripts/replay-openings.test.py
```

Compare the reviewed files against the public sidecars before replacing them. Reproduction
and raster-control tests additionally run when pinned source images are available locally.
