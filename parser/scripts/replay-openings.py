#!/usr/bin/env python3
"""Build separately loaded, provenance-pinned opening layouts (offline)."""

import argparse
from base64 import b64decode
from collections import Counter, defaultdict
from datetime import datetime
from hashlib import sha256
from io import BytesIO
import json
from math import hypot
from pathlib import Path
import re
import runpy
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'public/map'
SVG_NS = '{http://www.w3.org/2000/svg}'
TEAM = {'wd': 'WARDENS', 'cl': 'COLONIALS', 'nt': 'NONE'}
ICON = re.compile(r'#icon-(RelicBase|TownBaseTier[123])-(wd|cl|nt)')
BASE = re.compile(r'(.+) (Relic Base|Town Base T[123])')
MAX_INPUT = 12 * 1024 * 1024
IMAGE_URL = re.compile(
    r'https://(?:(?:foxhole\.wiki\.gg|static\.wixstatic\.com|i\.redd\.it)/[^\s?#]+'
    r'\.(?:png|jpe?g|webp)(?:\?[^\s#]*)?'
    r'|web\.archive\.org/web/[0-9]{14}id_/https://(?:i\.redd\.it/[A-Za-z0-9]+'
    r'|media\.discordapp\.net/attachments/[0-9]+/[0-9]+/[A-Za-z0-9_-]+)\.(?:png|jpe?g|webp))',
    re.IGNORECASE,
)


def pinned(path, digest):
    with path.open('rb') as input_file:
        data = input_file.read(MAX_INPUT + 1)
    if len(data) > MAX_INPUT or sha256(data).hexdigest() != digest:
        raise ValueError(f'input larger than budget or different from pinned hash: {path}')
    return data


def source_data(source):
    return pinned(ROOT / source['file'], source['sha256'])


def provenance(source):
    return {k: v for k, v in source.items() if k != 'file'}


def coordinates(snapshot):
    """The later map contributes names and positions only, never ownership."""
    result = defaultdict(list)
    for region, entry in snapshot['regions'].items():
        for item in entry['mapItems']:
            match = BASE.fullmatch(item.get('name', ''))
            if match:
                name, structure = match.groups()
                if (structure == 'Relic Base' and item['iconType'] != 45 or
                        structure.startswith('Town') and item['iconType'] != 55 + int(structure[-1])):
                    continue
                kind = 'relic' if structure == 'Relic Base' else 'town'
                x, y = item['x'], item['y']
                if 0 <= x <= 1 and 0 <= y <= 1:
                    result[region, kind].append({'region': region, 'name': name, 'kind': kind,
                                                  'x': x, 'y': y})
    return result


def in_bin(point, x, y):
    # Mapmaker truncates the icon origin. Recover integer half-pixels before
    # comparing the half-open bounds to avoid rounding errors at the edges.
    for axis, center, size in (('x', x, 341), ('y', y, 296)):
        middle = round(center * 2 * size)
        if not (middle - 1) / (2 * size) <= point[axis] < (middle + 1) / (2 * size):
            return False
    return True


def svg_markers(data, geometry, positions):
    # SVG is inert input, not a browser document; reject DTDs or entity expansion.
    if b'<!' in data:
        raise ValueError('unexpected SVG declaration')
    root = ET.fromstring(data)
    if root.tag != SVG_NS + 'svg':
        raise ValueError('expected a namespaced SVG')
    images = {element.get('id'): element for element in root.iter(SVG_NS + 'image')}
    uses = Counter(el.get('href') for el in root.iter(SVG_NS + 'use'))
    visible_regions = {key.removeprefix('#composed-hex-') for key in uses if key and key.startswith('#composed-hex-')}
    if not visible_regions or not visible_regions <= geometry.keys():
        raise ValueError('unrecognized SVG regions')
    result, totals = defaultdict(list), Counter()
    seen_regions = set()
    for group in root.iter(SVG_NS + 'g'):
        id_ = group.get('id', '')
        if not id_.startswith('composed-hex-'):
            continue
        region = id_.removeprefix('composed-hex-')
        if region in seen_regions or region not in visible_regions or uses['#' + id_] != 1:
            raise ValueError('ambiguous SVG region groups')
        seen_regions.add(region)
        terrain = images['terrain-' + region]
        if group.get('transform') != 'scale(2)' or (terrain.get('width'), terrain.get('height')) != ('341', '296'):
            raise ValueError('SVG hex frame does not match the pinned mapmaker format')
        for use in group.findall(SVG_NS + 'use'):
            match = ICON.fullmatch(use.get('href', ''))
            if not match:
                continue
            icon, owner = match.groups()
            owner = TEAM[owner]
            totals[owner] += 1
            kind = 'relic' if icon == 'RelicBase' else 'town'
            image = images[f'icon-{icon}-base']
            # Mapmaker truncates the icon's top-left. Undo half the icon
            # dimensions, and center the resulting one-pixel quantization bin.
            x = (int(use.get('x')) + int(image.get('width')) / 2 + .5) / 341
            y = (int(use.get('y')) + int(image.get('height')) / 2 + .5) / 296
            nearby = [(hypot(p['x'] - x, p['y'] - y), p) for p in positions[region, kind]]
            nearby = [(dist, point) for dist, point in nearby if dist < .025]
            if len(nearby) == 1 and nearby[0][0] <= .008:
                point = nearby[0][1]
                if not in_bin(point, x, y):
                    # Identity can survive a small move; the later location cannot.
                    point = {**point, 'x': x, 'y': y, 'approximate': True, 'positionSource': 'svg-bin-center'}
                result[region, kind, point['name']].append({**point, 'owner': owner})
    if seen_regions != visible_regions:
        raise ValueError('missing composed SVG regions')
    return [items[0] for items in result.values() if len(items) == 1], totals


def svg_terrain(data):
    if b'<!' in data:
        raise ValueError('unexpected SVG declaration')
    prefix = 'terrain-'
    result = {}
    for element in ET.fromstring(data).iter(SVG_NS + 'image'):
        id_ = element.get('id', '')
        if id_.startswith(prefix):
            header, sep, body = element.get('href', '').partition(',')
            if header != 'data:image/png;base64' or not sep:
                raise ValueError('unexpected SVG terrain image encoding')
            result[id_.removeprefix(prefix)] = b64decode(body, validate=True)
    return result


def classic_atlas(data, atlas):
    # The 43-hex opening image uses pre-Airborne offsets for Oarbreaker and
    # The Fingers. Recover their coordinates from the pinned WC128 world SVG
    # rather than treating an atlas region ID as an invariant world position.
    root = ET.fromstring(data)
    prefix = '#composed-hex-'
    points = {u.get('href')[len(prefix):]: (int(u.get('x')), int(u.get('y')))
              for u in root.findall(SVG_NS + 'use') if u.get('href', '').startswith(prefix)}
    if len(points) != 43:
        raise ValueError('unexpected classic SVG map registration')
    base_x, base_y = points['DeadLandsHex']
    g = atlas['geometry']
    regions = []
    for r in atlas['regions']:
        if r['id'] not in points:
            continue
        x, y = points[r['id']]
        steps_x, steps_y = (x - base_x) / 513.5, (y - base_y) / 296.5
        if max(abs(steps_x - round(steps_x)), abs(steps_y - round(steps_y))) > .005:
            raise ValueError('classic SVG does not align to its hex grid')
        regions.append({**r, 'cx': g['width']/2 + round(steps_x)*g['hexWidth']*.75,
                        'cy': g['height']/2 + round(steps_y)*g['hexHeight']/2})
    return {**atlas, 'regions': regions}


def area_votes(samples, kind):
    """Reject weak/mixed matches, including ambiguous neutral-looking relic water."""
    scores = [0.0, 0.0, 0.0]
    for dx, dy, candidate in samples:
        scores[candidate] += (1 + (dx*dx + dy*dy) / 12) ** -2
    best = max(range(3), key=scores.__getitem__)
    if scores[best] < 2 or scores[best] < 4 * (sum(scores) - scores[best]):
        return None
    if best == 2 and kind != 'town':
        return None
    return ('COLONIALS', 'WARDENS', 'NONE')[best]


def area_markers(data, registration, atlas, anchors, terrain_tiles, profile=None):
    import numpy as np
    from PIL import Image, ImageFilter
    geometry = atlas['geometry']
    if isinstance(registration, dict):
        width, height = registration['size']
        cx, cy = registration['center']
        scale_x, scale_y = registration['scale']
        image_format = registration.get('format', 'PNG')
    else:
        width, height, cx, cy, span_pixels, span_world = registration
        scale_x, scale_y = span_pixels / span_world, height / geometry['height']
        image_format = 'PNG'
    tw = round(geometry['hexWidth'] * scale_x)
    th = round(geometry['hexHeight'] * scale_y)
    with Image.open(BytesIO(data)) as image:
        if image.format != image_format or image.size != (width, height):
            raise ValueError('unexpected opening raster registration')
        raster = np.asarray(image.convert('RGB')).astype('int16')
    raster = np.pad(raster, ((2, 2), (2, 2), (0, 0)))
    by_region = defaultdict(list)
    for a in anchors:
        by_region[a['region']].append(a)
    output = []
    for r in atlas['regions']:
        if r['id'] not in by_region:
            continue
        screen_x = round(cx + (r['cx'] - geometry['width']/2) * scale_x - tw/2)
        screen_y = round(cy + (r['cy'] - geometry['height']/2) * scale_y - th/2)
        if not (-1 <= screen_x <= width-tw+1 and -1 <= screen_y <= height-th+1):
            continue
        with Image.open(BytesIO(terrain_tiles[r['id']])) as image:
            tile = image.convert('RGBA').resize((tw, th), Image.Resampling.BILINEAR)
        rgb_tile = tile.convert('RGB')
        earth = np.asarray(rgb_tile).astype('int16')
        # Avoid blurred terrain edges/roads, alpha edges and region-name ink.
        mask = np.asarray(tile.getchannel('A')) > 127
        alpha = np.asarray(tile.getchannel('A').filter(ImageFilter.MinFilter(5))) == 255
        spread = (np.asarray(rgb_tile.filter(ImageFilter.MaxFilter(3))).astype('int16') -
                  np.asarray(rgb_tile.filter(ImageFilter.MinFilter(3)))).max(axis=2)
        xin, yin = screen_x+2, screen_y+2
        seen = raster[yin:yin+th, xin:xin+tw]
        # The game compositing applies a low-alpha faction tint to the terrain.
        # Empirical fits from the official WC132/133 maps and matching SVGs;
        # classify only if all channels agree and the other tints don't fit.
        is_legacy_dark = profile is None and (width, height) == (1622, 1399)
        if profile is not None:
            predicted = np.array([earth * scale + shift for scale, shift in profile['colors']])
        elif is_legacy_dark:
            colonial = earth * [.670, .662, .690] + [29.9, 37.9, 23.2]
            warden = earth * [.761, .755, .733] + [6.1, 19.6, 34.8]
            predicted = np.array([colonial, warden, earth])
        else:
            colonial = earth * .802 + [14.56, 18, 14]
            warden = earth * .802 + [14.56, 18, 25.9]
            predicted = np.array([colonial, warden, earth])
        errors = np.abs(predicted - seen).max(axis=3)
        candidate = errors.argmin(axis=0)
        best, second, _ = np.sort(errors, axis=0)
        if profile is None:
            safe = ((best <= 5) & (second-best >= 2) & (spread <= 7) & alpha &
                    ((candidate != 2) | (earth[:, :, 0] - earth[:, :, 2] >= 12)))
        else:
            safe = (best <= profile['error']) & (second-best >= 4) & (spread <= 7) & alpha
        for point in by_region[r['id']]:
            px, py = round(point['x']*tw), round(point['y']*th)
            if not (0 <= px < tw and 0 <= py < th and mask[py, px] and
                    0 <= screen_x + px < width and 0 <= screen_y + py < height):
                continue
            samples = [(dx, dy, candidate[py+dy, px+dx]) for dx in range(-5, 6) for dy in range(-5, 6)
                       if 0 <= px+dx < tw and 0 <= py+dy < th and safe[py+dy, px+dx]]
            owner = registered_area_owner(samples) if profile is not None else area_votes(samples, point['kind'])
            if is_legacy_dark and owner == 'NONE':
                owner = None
            output.append({**point, 'owner': owner})
    return output


def registered_area_owner(samples):
    # Tilt, JPEG artifacts and a small cross-era registration mismatch can
    # move a sample by a pixel. Require a consistent tint at the center and
    # around it; an apparent neutral color only rules out faction assignment.
    candidates = {c for _, _, c in samples}
    if len(candidates) != 1 or len(samples) < 9 or sum(max(abs(x), abs(y)) <= 2 for x, y, _ in samples) < 3:
        return None
    return area_votes(samples, 'relic')


def identity(point):
    return point['region'], point['kind'], point['name']


def same_war_positions(displaced, rows):
    # Only use a unique, same-kind marker in this war and in the reference
    # marker's original pixel bin. No teams or flags from the later capture.
    result = {}
    for key, marker in displaced.items():
        region, kind, name = key
        icons = (45,) if kind == 'relic' else (56, 57, 58)
        x, y = marker['x'], marker['y']
        nearby = [item for item in rows.get(region, []) if item['iconType'] in icons and
                  hypot(item['x'] - x, item['y'] - y) < .025]
        if len(nearby) == 1 and in_bin(nearby[0], x, y):
            item = nearby[0]
            result[key] = {'region': region, 'name': name, 'kind': kind,
                           'x': item['x'], 'y': item['y'], 'positionSource': 'same-war-map'}
    return result


def build(config):
    atlas = json.loads(pinned(DATA / 'atlas.json', config['atlasSha256']))
    snapshot = json.loads(pinned(DATA / 'snapshot.json', config['coordinateSha256']))
    geometry = {r['id']: r for r in atlas['regions']}
    positions = coordinates(snapshot)
    reference = {identity(p): p for points in positions.values() for p in points}
    resources = runpy.run_path(str(Path(__file__).with_name('replay-resources.py')))
    pins = json.loads(resources['PINS'].read_text())
    starts = {w['id']: w['startAt'] for w in json.loads((ROOT / 'public/replay/manifest.json').read_text())['wars']}
    anchors, era_terrain = {}, {}
    old_atlas = classic_atlas(source_data(config['coordinateSources']['128']), atlas)
    for key, source in config['coordinateSources'].items():
        source_svg = source_data(source)
        anchors[int(key)] = svg_markers(source_svg, geometry, positions)
        era_terrain[int(key)] = svg_terrain(source_svg)
    terrain = {r: (DATA / 'terrain' / f'{r}.webp').read_bytes() for r in geometry}
    if sha256(b''.join(terrain[r] for r in sorted(terrain))).hexdigest() != config['terrainSha256']:
        raise ValueError('terrain differs from the pinned color calibration')
    wars = {}
    for war_id, war in sorted(config['wars'].items()):
        source = war['source']
        basis = war['basis']
        sources = [provenance(source)]
        if not re.fullmatch(r'(able|baker|charlie)-[1-9]\d*', war_id):
            raise ValueError(f'invalid war identifier: {war_id}')
        if basis == 'image':
            if war['kind'] != 'configured' or war['at'] is not None or not IMAGE_URL.fullmatch(source['url']):
                raise ValueError(f'{war_id}: invalid reference opening image')
            source_data(source)
            wars[war_id] = {'schemaVersion': 1, 'warId': war_id, 'kind': 'configured', 'basis': 'image',
                            'at': None, 'note': war['note'], 'sources': sources,
                            'sites': [], 'image': source['url']}
            continue
        matched, totals = anchors[war['anchors']]
        if basis == 'sites':
            observed = war['kind'] == 'observed' and (
                type(war['at']) is int and war['at'] == int(datetime.fromisoformat(source['publishedAt']).timestamp()))
            if not (observed or war['kind'] == 'configured' and war['at'] is None):
                raise ValueError(f'{war_id}: unverified opening timestamp')
            if source['sha256'] != config['coordinateSources'][str(war['anchors'])]['sha256']:
                raise ValueError(f'{war_id}: site ownership must come from the selected rendering')
            if dict(totals) != war['renderedCounts']:
                raise ValueError(f'{war_id}: rendered faction totals changed')
            sites = matched
            sources.extend(war.get('corroboration', []))
            note = (f'{len(sites)} of {sum(totals.values())} displayed town/relic markers '
                    'have an unambiguous named position. No observation for unmatched sites.')
            approximate = sum(p.get('approximate', False) for p in sites)
            if approximate:
                note += (f' Approximate positions: {approximate} at SVG pixel-bin centers where '
                         'the later coordinates fall outside the marker bin.')
        elif basis == 'area' and war['kind'] == 'configured' and war['at'] is None:
            # Only the raster supplies ownership; the reference SVG contributes
            # same-kind named anchors and map geometry, not faction or flags.
            allowed = [p for p in matched if p['region'] not in war.get('excludedRegions', [])]
            crop_atlas = old_atlas if war['layout'].startswith('classic') else atlas
            registration = war['registration'] if 'registration' in war else config['registrations'][war['layout']]
            profile = config['rasterProfiles'][war['profile']] if 'profile' in war else None
            tiles = (era_terrain[war['anchors']] if profile is not None or war['anchors'] != 142 else terrain)
            # Never transfer an approximate SVG bin center into a different
            # war. Re-sample displaced anchors at corroborated same-war points;
            # without those, retain the original calibrated reference sample.
            displaced = {identity(p): p for p in allowed if p.get('approximate')}
            pin = pins.get(war_id)
            exact = {}
            if displaced and pin and pin['format'] in ('grid', 'states'):
                rows = resources['html_items'](source_data(pin).decode(), war_id, pin, starts[war_id])
                exact = same_war_positions(displaced, dict(rows))
            points = [exact.get(identity(p), reference[identity(p)]) for p in allowed]
            sites = area_markers(source_data(source), registration, crop_atlas, points, tiles, profile)
            if any(p.get('positionSource') == 'same-war-map' for p in sites):
                sources.append({**{k: pin[k] for k in ('url', 'sha256', 'capturedAt')},
                                'label': 'Same-war FoxholeStats base positions only (same-war-map)'})
            anchor = provenance(config['coordinateSources'][str(war['anchors'])])
            sources.append({**anchor, 'label': 'Spatial anchor reference (coordinates only)'})
            colored = sum(p['owner'] is not None for p in sites)
            if not colored:
                raise ValueError(f'{war_id}: no verified faction or neutral colors')
            note = ('Configured subhex color sampled at matched base positions, not observed base control. '
                    f'{colored} of {len(sites)} in-coverage reference positions passed the color checks.')
        else:
            raise ValueError(f'{war_id}: invalid opening basis')
        if not sites or len({(p['region'], p['kind'], p['name']) for p in sites}) != len(sites):
            raise ValueError(f'{war_id}: missing or duplicate opening sites')
        note += ' ' + war.get('note', '')
        sources.append({**provenance(snapshot['source']), 'label': 'Archived place names and coordinates only'})
        wars[war_id] = {'schemaVersion': 1, 'warId': war_id, 'kind': war['kind'], 'basis': basis,
                        'at': war['at'], 'note': note.rstrip(), 'sources': sources,
                        'sites': sorted(sites, key=lambda p: (p['region'], p['name'], p['kind']))}
    return wars


def json_bytes(value):
    return (json.dumps(value, separators=(',', ':'), ensure_ascii=False) + '\n').encode()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sources', type=Path, default=Path(__file__).with_name('replay-openings-sources.json'))
    parser.add_argument('--output-dir', type=Path, default=ROOT / 'public/replay/openings')
    parser.add_argument('--check', action='store_true')
    opts = parser.parse_args()
    wars = build(json.loads(opts.sources.read_text()))
    manifest = {'schemaVersion': 1, 'wars': {war_id: {'file': war_id+'.json'} for war_id in wars}}
    files = {f'{war_id}.json': payload for war_id, payload in wars.items()}
    files['manifest.json'] = manifest
    if opts.check:
        if {p.name for p in opts.output_dir.glob('*.json')} != set(files):
            raise SystemExit('opening file set differs')
        for filename, payload in files.items():
            if (opts.output_dir / filename).read_bytes() != json_bytes(payload):
                raise SystemExit(f'opening data differs: {filename}')
    else:
        opts.output_dir.mkdir(parents=True, exist_ok=True)
        for filename, payload in files.items():
            (opts.output_dir / filename).write_bytes(json_bytes(payload))


if __name__ == '__main__':
    main()
