#!/usr/bin/env python3
"""Build the historical Baker/Charlie footprint sidecar from pinned map sources."""
import argparse
from io import BytesIO
import json
from pathlib import Path
import re
import runpy

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OPENINGS = runpy.run_path(str(HERE / 'replay-openings.py'))
OUTPUT = ROOT / 'public/replay/geography/shards.json'
COLS = (4, 5, 6, 7, 6, 5, 4)


def published_sources(*sources):
    return [{**{k: source[k] for k in ('label', 'url')},
             **({'publication': source['publication']} if 'publication' in source else {})}
            for source in sources]


def baker_grid(page, war, capture):
    header = f'Shard 2 War {war}' if war < 26 else f'World Conquest {war}'
    option = f'S2W{war}' if 3 < war < 26 else f'WC{war}'
    shard = r'''<a class='orange' href="https://shard2\.foxholestats\.com/">(?:SHARD 2|BAKER)</a>'''
    if 'at' in capture and not re.search(rf'''WorldMapControl\.png\?t={capture['at']}\b''', page):
        raise ValueError(f'not the verified Baker {option} capture time')
    shape = (2, 3, 4, 5, 4, 3, 2) if war in (3, 20) else COLS
    return live_grid(page, header, option, shard, capture['day'], shape)


def live_grid(page, header, option, shard, day, shape):
    if not all(re.search(pattern, page) for pattern in (
        shard,
        rf'<span style="color: #[0-9a-f]{{6}};">{header}\s',
        rf"value='999'>{option}</option>",
        rf'''formatTotals\(JSON\.parse\('\{{"regionId":"0","mapName":"Conquest_Total","day":"{day}"''',
    )):
        raise ValueError(f'not the verified {option} live grid')
    grid, = re.findall(r'<table class="mapGrid"[^>]*>(.*?)</table>', page, re.S)
    cells = tuple(tuple(a or None for a in re.findall(
        r'<a class="(?:grid (\w+)(?: region_\d+)?|inactive grid\s*)"', cell))
        for cell in re.findall(r'<td>(.*?)</td>', grid, re.S))
    if tuple(map(len, cells)) != shape:
        raise ValueError(f'unexpected {option} grid shape')
    ids = [region for col in cells for region in col if region]
    raw_states = re.findall(r'''formatMapGrid\(JSON\.parse\('\{"regionId":"\d+","mapName":"(\w+)"''', grid)
    if ids != raw_states or len(set(ids)) != len(ids):
        raise ValueError(f'{option} grid links and embedded region state disagree')
    return cells


def charlie_grid_disabled(page, war, day, regions):
    shape = {37: COLS, 43: (3, 4, 5, 6, 7, 6, 5, 4, 3),
             53: (3, 4, 5, 4, 5, 6, 7, 6, 5, 4, 5, 4, 3)}[len(regions)]
    shard = r'''<a class='(?:orange|active)' href="https://shard3\.foxholestats\.com/">CHARLIE</a>'''
    actual = live_grid(page, f'World Conquest {war}', f'WC{war}', shard, day, shape)
    ordered = sorted(regions.values(), key=lambda r: (r['cx'], r['cy']))
    if war == 21:
        # The first Airborne grid pads the island columns with eight empty
        # anchors outside the map. All 53 real cells carry live region state.
        if [r for col in actual for r in col if r] != [r['id'] for r in ordered]:
            raise ValueError('incomplete or misaligned Charlie WC21 island grid')
        return set()
    disabled = set()
    for r, found in zip(ordered, (k for col in actual for k in col), strict=True):
        if found is None:
            disabled.add(r['id'])
        elif found != r['id']:
            raise ValueError(f'Charlie WC{war} grid and coordinate reference disagree')
    return disabled


def baker_geometry(cells, atlas):
    geo = atlas['geometry']
    known = {row['id']: row for row in atlas['regions']}
    if cells[3][len(cells[3]) // 2] != 'DeadLandsHex' or any(k not in known for col in cells for k in col):
        raise ValueError('full Baker grid does not align to the atlas')
    # The seven columns have a symmetric footprint around Deadlands. Several
    # outer cells were later moved (not just renamed) when newer regions arrived.
    return {k: {'id': k, 'cx': geo['width'] / 2 + (q - 3) * .75 * geo['hexWidth'],
                'cy': geo['height'] / 2 + (r - (len(col) - 1) / 2) * geo['hexHeight']}
            for q, col in enumerate(cells) for r, k in enumerate(col)}


def opening_disabled(data, size, image_format, registration, regions, tiles, geometry):
    import numpy as np
    from PIL import Image, ImageFilter

    cx, cy, sx, sy = registration
    tw, th = round(geometry['hexWidth'] * sx), round(geometry['hexHeight'] * sy)
    disabled = set()
    with Image.open(BytesIO(data)) as original:
        if original.size != tuple(size) or original.format != image_format:
            raise ValueError('opening raster does not match registered image')
        raster = original.convert('RGB')
    for r in regions.values():
        x = round(cx + (r['cx'] - geometry['width'] / 2) * sx - tw / 2)
        y = round(cy + (r['cy'] - geometry['height'] / 2) * sy - th / 2)
        with Image.open(BytesIO(tiles[r['id']])) as original:
            tile = original.convert('RGBA').resize((tw, th), Image.Resampling.BILINEAR)
        earth = np.asarray(tile)[:, :, :3].astype('int16')
        opaque = np.asarray(tile.getchannel('A').filter(ImageFilter.MinFilter(9))) == 255
        base = earth.sum(axis=2)
        mask = opaque & (earth.max(axis=2) - earth.min(axis=2) > 15) & (base > 90)
        seen = np.asarray(raster.crop((x, y, x + tw, y + th))).sum(axis=2)
        if mask.sum() < 500 or int(np.count_nonzero(seen[mask])) < .95 * mask.sum():
            raise ValueError(f"missing colored terrain at registered cell {r['id']}")
        # Dark overlay is ~0.66 of base terrain; colored and neutral active
        # terrain is >0.77. Do not equate any gray-looking color with disabled.
        ratio = np.median(seen[mask] / base[mask])
        if .61 <= ratio <= .71:
            disabled.add(r['id'])
        elif not .77 <= ratio <= 1.1:
            raise ValueError(f"ambiguous opening-map activity for {r['id']}: {ratio:.3f}")
    return disabled


def war_entry(label, note, regions, disabled, sources):
    rows = [{**{k: (round(r[k], 8) if k != 'id' else r[k]) for k in ('id', 'cx', 'cy')},
             'status': 'disabled' if r['id'] in disabled else 'active'} for _, r in sorted(regions.items())]
    return {'label': label, 'complete': True, 'note': note, 'sources': sources, 'regions': rows}


def build(sources, opening):
    baker = {k: v for k, v in sources.items() if k.startswith('baker-')}
    atlas = json.loads(OPENINGS['pinned'](ROOT / 'public/map/atlas.json', opening['atlasSha256']))
    geo = atlas['geometry']
    svg_source = opening['coordinateSources']['128']
    read = OPENINGS['source_data']
    svg = read(svg_source)
    classic = {r['id']: r for r in OPENINGS['classic_atlas'](svg, atlas)['regions']}
    tiles = OPENINGS['svg_terrain'](svg)
    grids = {war_id: baker_grid(read(src['capture']).decode(), int(war_id.split('-')[1]), src['capture'])
             for war_id, src in baker.items()}
    full = grids['baker-26']
    baker_regions = baker_geometry(full, atlas)
    result = {}
    for war_id, src in baker.items():
        if 'opening' not in src:
            regions = baker_geometry(grids[war_id], atlas)
            result[war_id] = war_entry(src['label'], src['note'], regions, set(), published_sources(src['capture']))
            continue
        disabled = set()
        for expected, column in zip(full, grids[war_id]):
            for region, found in zip(expected, column):
                if found is None:
                    disabled.add(region)
                elif found != region:
                    raise ValueError(f'{war_id}: grid not aligned with the full 37-cell footprint')
        raster = src['opening']
        w, h = raster['span']
        if opening_disabled(read(raster), raster['size'], raster['format'],
                            (raster['size'][0] / 2, h / 2, w / 1100, h / geo['height']),
                            baker_regions, tiles, geo) != disabled:
            raise ValueError(f'{war_id}: opening map and dated in-war grid disagree')
        result[war_id] = war_entry(src['label'], src['note'], baker_regions, disabled,
                                   published_sources(raster, src['capture']))
    w, h, cx, cy, pixels, span = opening['registrations']['classic']
    for n in (15, 20):
        war_id = f'charlie-{n}'
        row = opening['wars'][war_id]
        raster = row['source']
        disabled = opening_disabled(read(raster), (w, h), 'PNG',
                                    (cx, cy, pixels / span, h / geo['height']), classic, tiles, geo)
        if disabled != set(row['excludedRegions']):
            raise ValueError(f'{war_id}: opening-map darkness disagrees with audited exclusions')
        captures = sources[war_id]['captures']
        for capture in captures:
            if charlie_grid_disabled(read(capture).decode(), n, capture['day'], classic) != disabled:
                raise ValueError(f'{war_id}: opening and archived live grid disagree')
        result[war_id] = war_entry(f'Charlie WC{n}', sources[war_id]['note'], classic, disabled, published_sources(raster, {
            **svg_source, 'label': 'Classic 43-cell coordinate reference',
        }, *captures))
    airborne = {r['id']: r for r in atlas['regions']}
    air_source = opening['coordinateSources']['132']
    air_svg = read(air_source)
    air_tiles = OPENINGS['svg_terrain'](air_svg)
    positions = {key: (int(x), int(y)) for key, x, y in re.findall(
        r'<use href="#composed-hex-(\w+)" x="(-?\d+)" y="(-?\d+)"', air_svg.decode())}
    if positions.keys() != airborne.keys():
        raise ValueError('Airborne coordinate reference has a different roster')
    x0, y0 = positions['DeadLandsHex']
    for key, (x, y) in positions.items():
        r = airborne[key]
        if (round((x - x0) / 512) != round((r['cx'] - geo['width'] / 2) / (.75 * geo['hexWidth'])) or
                round((y - y0) / 296) != round((r['cy'] - geo['height'] / 2) / (.5 * geo['hexHeight']))):
            raise ValueError(f'Airborne coordinates disagree at {key}')
    registrations = {'naval': (1578, 1369, 789, 684.5, 1578, 1400), **opening['registrations']}
    for war_id, src in sources.items():
        if war_id in result:
            continue
        n = int(war_id.split('-')[1])
        if 'opening' in src:
            raster = src['opening']
            air = src['registration'] == 'airborne'
            regions = airborne if air else classic
            w, h, cx, cy, pixels, span = registrations[src['registration']]
            disabled = opening_disabled(read(raster), (w, h), 'PNG',
                                        (cx, cy, pixels / span, h / geo['height']), regions,
                                        air_tiles if air else tiles, geo)
            evidence = published_sources(raster, {
                **(air_source if air else svg_source), 'label': f'{len(regions)}-cell terrain reference',
            })
        else:
            capture, = src['captures']
            regions = baker_regions if n in (3, 4) else airborne
            disabled = charlie_grid_disabled(read(capture).decode(), n, capture['day'], regions)
            reference = baker['baker-26']['capture'] if n in (3, 4) else air_source
            evidence = published_sources(capture, {**reference, 'label': f'{len(regions)}-cell coordinate reference'})
        result[war_id] = war_entry(f'Charlie WC{n}', src['note'], regions, disabled, evidence)
    return {'schemaVersion': 1, 'wars': result}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=OUTPUT)
    args = parser.parse_args()
    data = build(json.loads((HERE / 'replay-geography-shards.sources.json').read_text()),
                 json.loads((HERE / 'replay-openings-sources.json').read_text()))
    args.output.parent.mkdir(exist_ok=True, parents=True)
    args.output.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
