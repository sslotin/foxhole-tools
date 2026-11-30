#!/usr/bin/env python3
r"""Extract named scoped Unreal reflection enums from a 64-bit Windows game binary.

Refresh overrides/game-enums.json from the matching game build:
    python parser/scripts/read-game-enums.py /path/to/War-Win64-Shipping.exe \
        EBuildTool ECharacterActivityState EItemFlags EMapIntelContainerFlag \
        EProjectileFiringMode EUniformType EVehicleSubsystem \
        > parser/scripts/overrides/game-enums.json

Checked-in source: U68 devbranch 1.68.12.0 (Steam build 26978095), executable
SHA-256 e4e69eea4bceebbf6f6bf29c8c46f3974e6651ca1138e474b6fa99900d17a27f.

Unreal's generated FEnumeratorParam entries are contiguous (name VA, int64 value)
records. Read the values from those records, not the order of the names in a
strings dump. This reader supports multi-member enums with ASCII scoped names
in PE32+ data sections.
"""

import argparse
import json
import mmap
import re
import struct
import sys


def data_sections(image):
    pe = struct.unpack_from('<I', image, 0x3c)[0]
    if image[:2] != b'MZ' or image[pe:pe + 4] != b'PE\0\0':
        raise ValueError('not a PE image')
    nsecs = struct.unpack_from('<H', image, pe + 6)[0]
    opt_size, = struct.unpack_from('<H', image, pe + 20)
    optional = pe + 24
    if struct.unpack_from('<H', image, optional)[0] != 0x20b:
        raise ValueError('expected PE32+')
    image_base, = struct.unpack_from('<Q', image, optional + 24)
    table = optional + opt_size
    for i in range(nsecs):
        section = table + i * 40
        name = image[section:section + 8].rstrip(b'\0')
        if name not in (b'.rdata', b'.data', b'.rodata'):
            continue
        rva, size, offset = struct.unpack_from('<III', image, section + 12)
        if size and offset + size <= len(image):
            yield offset, offset + size, image_base + rva - offset


def read_enum(image, sections, enum):
    if not re.fullmatch(r'[A-Za-z_]\w*', enum, flags=re.ASCII):
        raise ValueError(f'invalid enum name: {enum}')
    pattern = re.compile(rb'(?<![\w:])' + enum.encode() + rb'::([A-Za-z_]\w*)\0')
    names = {}
    for start, end, delta in sections:
        for match in pattern.finditer(image, start, end):
            names[match.start() + delta] = match[1].decode()

    records = {}
    for addr, name in names.items():
        pointer = struct.pack('<Q', addr)
        for start, end, delta in sections:
            pos = start
            while (pos := image.find(pointer, pos, end - 8)) != -1:
                if (pos + delta) % 8 == 0:
                    records[pos] = (name, struct.unpack_from('<q', image, pos + 8)[0])
                pos += 1

    # Reject isolated name pointers (which can be used elsewhere, e.g. metadata)
    # and tables that cannot account for all distinct scoped names we found.
    candidates = []
    distinct_names = set(names.values())
    for pos in records:
        if pos - 16 in records:
            continue
        entries = {}
        while pos in records:
            name, value = records[pos]
            if name in entries:
                break
            entries[name] = value
            pos += 16
        if len(entries) >= 2 and entries.keys() == distinct_names and entries not in candidates:
            candidates.append(entries)
    if len(candidates) != 1:
        raise ValueError(f'{enum}: expected one complete reflection enum table, found {len(candidates)}')
    return candidates[0]


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('executable')
    parser.add_argument('enums', nargs='+')
    args = parser.parse_args()
    try:
        with open(args.executable, 'rb') as file, mmap.mmap(file.fileno(), 0, access=mmap.ACCESS_READ) as image:
            sections = list(data_sections(image))
            result = {enum: read_enum(image, sections, enum) for enum in sorted(set(args.enums))}
    except (OSError, ValueError, struct.error) as error:
        parser.exit(1, f'{error}\n')
    json.dump(result, sys.stdout, indent=2)
    print()


if __name__ == '__main__':
    main()
