#!/usr/bin/env python3
"""Convert local public-client HexMaps textures into bounded WebP tiles and one atlas overview."""
import argparse
import json
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('textures', type=Path, help='local decoded PNGs and BPMapList.json')
    p.add_argument('--output-dir', type=Path, default=ROOT / 'public/map/terrain')
    args = p.parse_args()
    atlas = json.loads((ROOT / 'public/map/atlas.json').read_text())
    world = json.loads((ROOT / 'parser/data/world.json').read_text())
    sources = {r['codeName']: r for r in world['maps'] if r['isInHexGrid']}
    layouts = json.loads((args.textures / 'BPMapList.json').read_text())
    native, = (r['Properties']['MapDatabase'] for r in layouts if r['Name'] == 'Default__BPMapList_C')
    cells = {r['Key']: r['Value'] for r in native if r['Value'].get('bIsInHexGrid') is True}
    if cells.keys() != sources.keys():
        raise ValueError('texture build has a different native region roster')
    g = atlas['geometry']
    scale = 1200 / g['width']
    overview = Image.new('RGBA', (1200, round(g['height'] * scale)))
    args.output_dir.mkdir(parents=True, exist_ok=True)
    for r in atlas['regions']:
        id_ = r['id']
        cell = cells[id_]
        if cell['GridCoord'] != {'X': r['grid']['q'], 'Y': r['grid']['r']} or cell['Image']['ObjectPath'] != sources[id_]['imageObjectPath']:
            raise ValueError(f'{id_}: atlas and texture build use different geography')
        with Image.open(args.textures / f'{id_}.png') as png:
            if png.size != (1024, 888):
                raise ValueError(f'{id_}: unexpected texture size')
            rgba = png.convert('RGBA')
            if rgba.getpixel((0, 0))[3] != 0 or rgba.getpixel((512, 444))[3] == 0:
                raise ValueError(f'{id_}: unexpected hex texture mask')
            tile = rgba.resize((640, 555), Image.Resampling.LANCZOS)
            tile.save(args.output_dir / f'{id_}.webp', quality=79, method=5)
            small = rgba.resize((round(g['hexWidth'] * scale), round(g['hexHeight'] * scale)), Image.Resampling.LANCZOS)
            overview.alpha_composite(small, (round((r['cx']-g['hexRadius'])*scale), round((r['cy']-g['hexHeight']/2)*scale)))
    overview.save(args.output_dir / 'overview.webp', quality=78, method=5)


if __name__ == '__main__':
    main()
