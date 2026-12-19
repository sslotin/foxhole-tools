#!/usr/bin/env python3
"""Build period terrain offline from Siege Camp's War API release archives (Pillow).

Save https://codeload.github.com/clapfoot/warapi/zip/<commit> as <commit>.zip in
--sources. Only the matching native Maps TGAs are read. Pins cover their names
and bytes, not ZIP metadata or unused files. No third-party artwork is input.
"""
import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
from zipfile import ZipFile

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
REPLAY = ROOT / 'public/replay'

# War IDs follow the release rows in https://foxhole.wiki.gg/wiki/World_Conquest
# and the dated shard evidence in replay-geography-shards.md. The API images
# for 1.61 and 1.64 are also independently corroborated on 1.62 and 1.67 by
# the pinned WC128 and WC141/142 opening SVG backgrounds respectively. These
# are period API maps, not a claim that every client hotfix had identical art.
# Never interpolate coverage merely because a different update has the same grid.
# (version, commit, SHA-256 of ordered region IDs and TGA digests, war intervals)
RELEASES = [
    ('0.41', 'b754e793789924551d90bdc066e5460bc078f5de',
     '1398355ce6e776cc5a60bd660a1eb6e10aa5d0be0385e10c1c8760b25f273a48',
     [('able', 67, 70)]),
    ('0.46', '5a48af7128e398f28b0e5596cce8c366f313220b',
     'c59ceeab33c3ae8dbf3f4f83cd6b3d472fd5c41d40f71f2faf7be57ee3d990a5',
     [('able', 83, 85), ('baker', 23, 24)]),
    ('1.53', '8f0496ca8d66e87e79e84a6ceb91f9cebee01a65',
     'ba559e423ab018e313cd758fdd33c88d53c003cc230a1c2f4f040c1902ed729d',
     [('able', 105, 107)]),
    ('1.59', '13cd5f02846d1cfc0edf4f369c98938209cd5d75',
     'cf03d63cc7ead08943bfa7df9f73390d0498eeb214cb9a68ca71df7e8ec300c1',
     [('able', 119, 122), ('charlie', 9, 11)]),
    ('1.61 / 1.62', '43e39cba7e5288bd511d2cbc698c82c0411288eb',
     'db3516e69659038272ec158f9da9d3c195f324fbc415b8c40f82a91cee59e929',
     [('able', 126, 131), ('charlie', 14, 20)]),
    ('1.63', '883362928f487000cca5c7df36bcfb43693b4a31',
     '729fe0d5526b20d39701a062105dfd7e3c58561fbc0d24ae3a0886d709e32459',
     [('able', 132, 134), ('charlie', 21, 22)]),
    ('1.64 / 1.67', 'f13e3bf28c105842e4890363b1196cd1e5569c2f',
     '34d004d27ea7a46432a629bd00666b7124a87317957ad62a12c7366868b8a716',
     [('able', 135, 136), ('able', 141, 142)]),
]


def rosters():
    eras = json.loads((REPLAY / 'geography/able.json').read_text())['eras']
    shards = json.loads((REPLAY / 'geography/shards.json').read_text())['wars']
    rows = {war: row for war, row in shards.items() if row['complete']}
    for era in eras:
        if era.get('shape', 'hex') == 'hex':
            for war in range(era['firstWar'], era['lastWar'] + 1):
                rows[f'able-{war}'] = era
    # Include disabled regions in the footprint. Participation comes from the
    # geographic sidecars, never from which textures happen to be available.
    return {war: sorted(r['id'] for r in row['regions']) for war, row in rows.items()}


def encode(data):
    with Image.open(BytesIO(data), formats=['TGA']) as image:
        if image.size != (1024, 888) or image.mode != 'RGBA':
            raise ValueError('unexpected War API texture format')
        if image.getpixel((0, 0))[3] != 0 or image.getpixel((512, 444))[3] != 255:
            raise ValueError('unexpected War API hex mask')
        tile = image.resize((640, 555), Image.Resampling.LANCZOS)
        output = BytesIO()
        tile.save(output, 'WEBP', quality=79, method=5)
        return output.getvalue()


def generate(sources):
    footprints = rosters()
    wars, files, encoded = {}, {}, {}
    credits = ['Foxhole map images © Siege Camp (Clapfoot).',
               'Creative Commons Attribution-NonCommercial 4.0 International',
               'https://creativecommons.org/licenses/by-nc/4.0/',
               'https://github.com/clapfoot/warapi/blob/master/LICENSE.md',
               'Native War API textures resized to 640×555 and converted to WebP.',
               'These period API releases may differ from individual client builds.', '']
    for version, commit, digest, intervals in RELEASES:
        ids = [f'{shard}-{number}' for shard, start, end in intervals for number in range(start, end + 1)]
        regions = footprints[ids[0]]
        if any(w in wars or footprints[w] != regions for w in ids):
            raise ValueError(f'{version}: overlapping wars or incompatible footprints')
        paths = {}
        fingerprint = sha256()
        with ZipFile(sources / f'{commit}.zip') as archive:
            prefix = f'warapi-{commit}/Images/Maps/Map'
            names = {}
            for entry in archive.infolist():
                if entry.filename.startswith(prefix) and entry.filename.endswith('.TGA'):
                    key = entry.filename[len(prefix):-4].lower()
                    key = {'marbanhollowhex': 'marbanhollow', 'clahstrahexmap': 'clahstrahex'}.get(key, key)
                    if key in names:
                        raise ValueError(f'{version}: ambiguous texture {key}')
                    names[key] = entry
            # Select by the historical roster: 1.53 still ships the two removed islands.
            for region in regions:
                entry = names[region.lower()]
                if entry.file_size > 4_000_000:
                    raise ValueError(f'{region}: oversized texture')
                data = archive.read(entry)
                key = sha256(data).digest()
                fingerprint.update(region.encode() + b'\0' + key)
                if key not in encoded:
                    webp = encode(data)
                    name = sha256(webp).hexdigest()[:16] + '.webp'
                    if files.setdefault(name, webp) != webp:
                        raise ValueError('conflicting texture names')
                    encoded[key] = '/replay/terrain/' + name
                paths[region] = encoded[key]
        if fingerprint.hexdigest() != digest:
            raise ValueError(f'{version}: unexpected source texture set')
        wars.update(dict.fromkeys(ids, paths))
        credits.extend([f'{version}: ' + ', '.join(ids), f'https://github.com/clapfoot/warapi/tree/{commit}/Images/Maps'])
    files['credits.txt'] = ('\n'.join(credits) + '\n').encode()
    manifest = {'schemaVersion': 1, 'wars': wars}
    files['manifest.json'] = (json.dumps(manifest, separators=(',', ':')) + '\n').encode()
    return files


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sources', type=Path, default=ROOT / 'tmp/war-independent/terrain/sources')
    parser.add_argument('--output-dir', type=Path, default=REPLAY / 'terrain')
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    files = generate(args.sources)
    if args.check:
        if set(p.name for p in args.output_dir.iterdir()) != files.keys():
            raise SystemExit('unexpected public terrain file set')
        for name, data in files.items():
            if (args.output_dir / name).read_bytes() != data:
                raise SystemExit(f'different terrain output: {name}')
    else:
        args.output_dir.mkdir(parents=True, exist_ok=True)
        for name, data in files.items():
            (args.output_dir / name).write_bytes(data)
    print(f'{len(files)-2} WebP files; {sum(map(len, files.values())):,} bytes total')


if __name__ == '__main__':
    main()
