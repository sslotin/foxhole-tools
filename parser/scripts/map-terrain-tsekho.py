#!/usr/bin/env python3
"""Build local-only map tiles from Tsekho's public U68 assembly art (Pillow + WebP)."""

import argparse
import hashlib
import json
from math import isclose, sqrt
from pathlib import Path
from zipfile import ZipFile

from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / 'tmp/tsekho-u68'
RELEASE = 'https://github.com/Tsekho/fh_map_exporter/releases/tag/U68'
WORLD = (20528, 12704)
TEX_W, TEX_H = 2048, 1776
TILE = (1536, 1332)
INPUTS = {
    'assembly.zip': 'c8469b214bea238bc72244eb43c486bfecf8470f164c18e590e5e4a3e8b9f9c0',
    'utils/mask.png': 'b8346856dc9cad8ab259b95d2e2a4c46439549c2f6fc38e5257cf4bc86ea9f11',
    'utils/region_centers.json': '86e4f15270f71f285de5183a44032d379b21e4176e288bc434b0f7fc7f115320',
}
LAYERS = [('base_layer', 255), ('contours', 64), ('roads_fix', 255), ('roads', 255)]


def crop_boxes(atlas, centers):
    geometry = atlas['geometry']
    if (geometry['orientation'], geometry['coordinateSystem']) != ('flat-top', 'north-up-x-right-y-down'):
        raise ValueError('unsupported atlas orientation')
    radius = geometry['hexRadius']
    hex_h = sqrt(3) * radius
    near = lambda x, y: isclose(x, y, rel_tol=0, abs_tol=1e-6)
    if not near(geometry['hexWidth'], 2 * radius) or not near(geometry['hexHeight'], hex_h):
        raise ValueError('unsupported atlas hex dimensions')
    ids = {r['id'].lower() for r in atlas['regions']}
    if len(ids) != len(atlas['regions']) or ids != centers.keys() - {'homeregionc', 'homeregionw'}:
        raise ValueError('atlas does not match the upstream non-home region roster')

    boxes = {}
    for r in atlas['regions']:
        id_ = r['id']
        q, axial_r = r['grid']['q'], r['grid']['r']
        dx, dy = q, 2 * axial_r + q
        if not (near(r['cx'], geometry['width']/2 + 1.5 * radius * dx)
                and near(r['cy'], geometry['height']/2 + hex_h/2 * dy)):
            raise ValueError(f'{id_}: atlas position does not match its axial grid')
        x, y = centers[id_.lower()]
        if (x, y) != (10264 + 1540 * dx, 6352 + 888 * dy):
            raise ValueError(f'{id_}: upstream image center does not match atlas lattice')
        # Upstream step 5 stitches a 2048px square at this named center. Step 6
        # trims 136 rows at each end, as for the native texture (1024×888 at 1×).
        # Home-region artwork and step-5 margins make a world-size ratio invalid.
        boxes[id_] = (x-TEX_W//2, y-TEX_H//2, x+TEX_W//2, y+TEX_H//2)
    return boxes


def read_mask(path):
    with Image.open(path) as image:
        if image.size != (TEX_W, TEX_W):
            raise ValueError('unexpected upstream hex mask size')
        trim = (TEX_W - TEX_H) // 2
        mask = image.convert('L').crop((0, trim, TEX_W, TEX_W - trim))
    return mask.point(lambda v: 255 if v else 0)


def make_tile(world, box, mask, opacity, *, base=False):
    cropped = world.crop(box)
    alpha = cropped.getchannel('A')
    if base and ImageChops.subtract(mask, alpha).getbbox():
        raise ValueError('upstream base artwork does not cover the expected hex')
    alpha = ImageChops.darker(alpha, mask)
    if opacity != 255:
        alpha = alpha.point(lambda v: round(v * opacity / 255))
    cropped.putalpha(alpha)
    return cropped.resize(TILE, Image.Resampling.LANCZOS)


def apply_layer(archive, layer, opacity, boxes, mask, tiles):
    # One decoded world image at a time; the retained working set is resized tiles.
    # Relax Pillow's bomb check only enough for the pinned world PNG dimensions.
    previous_max = Image.MAX_IMAGE_PIXELS
    try:
        Image.MAX_IMAGE_PIXELS = WORLD[0] * WORLD[1]
        with archive.open(f'assembly/{layer}.png') as member, Image.open(member) as world:
            if world.size != WORLD or world.mode != 'RGBA':
                raise ValueError(f'{layer}: expected a {WORLD[0]}×{WORLD[1]} RGBA PNG')
            for id_, box in boxes.items():
                base = layer == 'base_layer'
                try:
                    tile = make_tile(world, box, mask, opacity, base=base)
                except ValueError as exc:
                    raise ValueError(f'{id_}: {exc}') from exc
                if base:
                    tiles[id_] = tile
                else:
                    tiles[id_].alpha_composite(tile)
    finally:
        Image.MAX_IMAGE_PIXELS = previous_max


def local_output(path):
    if not path.resolve().is_relative_to(ROOT / 'tmp'):
        raise ValueError('third-party terrain output must stay under repository tmp/')
    return path


def main():
    parser = argparse.ArgumentParser(description=__doc__, epilog=f'Artwork credit: {RELEASE}')
    parser.add_argument('--source-dir', type=Path, default=SOURCE,
                        help='local U68 assembly.zip and tagged utils/mask.png + utils/region_centers.json')
    parser.add_argument('--output-dir', type=Path, default=SOURCE / 'terrain',
                        help='destination under repository tmp/ (never public/)')
    args = parser.parse_args()
    output = local_output(args.output_dir)
    for name, expected in INPUTS.items():
        with (args.source_dir / name).open('rb') as f:
            if hashlib.file_digest(f, 'sha256').hexdigest() != expected:
                raise ValueError(f'{name}: SHA-256 does not match the pinned Tsekho U68 source')

    atlas = json.loads((ROOT / 'public/map/atlas.json').read_text())
    boxes = crop_boxes(atlas, json.loads((args.source_dir / 'utils/region_centers.json').read_text()))
    mask = read_mask(args.source_dir / 'utils/mask.png')
    tiles = {}
    with ZipFile(args.source_dir / 'assembly.zip') as archive:
        for layer, opacity in LAYERS:
            print(f'Compositing {layer}', flush=True)
            apply_layer(archive, layer, opacity, boxes, mask, tiles)

    output.mkdir(parents=True, exist_ok=True)
    # Preserve the common mask alpha after stacking resampled overlays at its edges.
    tile_alpha = mask.resize(TILE, Image.Resampling.LANCZOS)
    total = 0
    for id_, tile in tiles.items():
        tile.putalpha(tile_alpha)
        partial = output / f'{id_}.partial'
        tile.save(partial, 'WEBP', quality=84, method=5)
        total += partial.stat().st_size
        partial.replace(output / f'{id_}.webp')
    manifest = {'schemaVersion': 1, 'atlasBuild': atlas['source']['buildId'], 'regions': sorted(tiles)}
    partial = output / 'manifest.partial'
    partial.write_text(json.dumps(manifest, indent=2) + '\n')
    partial.replace(output / 'manifest.json')
    print(f'{len(tiles)} × {TILE[0]}×{TILE[1]} tiles, {total / 1024**2:.2f} MiB in {output}')


if __name__ == '__main__':
    main()
