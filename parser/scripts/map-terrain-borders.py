#!/usr/bin/env python3
"""Join adjacent dry grids only across sustained, grade-compatible native seams."""

import argparse
from base64 import b64decode
from collections import defaultdict
from itertools import combinations
import json
from math import ceil, dist, hypot
from pathlib import Path
from runpy import run_path
from typing import NamedTuple

import numpy as np
from scipy.ndimage import map_coordinates
from scipy.spatial import cKDTree

approaches = run_path(str(Path(__file__).with_name('map-terrain-approaches.py')))
pilot = approaches['pilot']
ROOT, W, H, PIXEL, GRADE, Surface, in_hex = (pilot[k] for k in ('ROOT', 'W', 'H', 'PIXEL', 'GRADE', 'Surface', 'in_hex'))
load, terrain_nodes, touched_cells = (approaches[k] for k in ('load', 'terrain_nodes', 'touched_cells'))
BUILD = '26986104'
SHAPE = H // PIXEL + 1, W // PIXEL + 1
ORIGIN = np.array([W/2, H/2])
STEP, INSET = 2, 12  # along seam, then normal to seam (metres)
OFFSETS = np.arange(-500, 501, STEP)  # keep clear of triple junctions
DEPTHS = np.arange(0, INSET + 1, PIXEL)


def mask(encoded):
    bits = np.frombuffer(b64decode(encoded, validate=True), dtype=np.uint8)
    if bits.size != ceil(np.prod(SHAPE) / 8):
        raise ValueError('incorrect terrain mask size')
    return np.unpackbits(bits, bitorder='little', count=int(np.prod(SHAPE))).reshape(SHAPE).astype(bool)


class Region:
    def __init__(self, region, geo, shard, native, textures):
        name = region['id']
        if (shard['schemaVersion'], shard['atlasBuild'], shard['region']) != (1, BUILD, name):
            raise ValueError(f'{name}: mismatched terrain shard')
        self.center = np.array([region['cx'], region['cy']])
        points = terrain_nodes(shard, geo, region)
        self.ids = list(points)
        self.tree = cKDTree(list(points.values()))
        self.dry = mask(shard['dryMask'])
        if 'blockedMask' in shard:
            self.dry &= ~mask(shard['blockedMask'])
        surface = Surface(native / name, textures / f'{name}.png')
        if (self.dry & ~surface.safe['terrain']).any():
            raise ValueError(f'{name}: published land contradicts native terrain')
        self.height = surface.height

    def join(self, inset, normal, z):
        """Stay inland of the inset and verify the whole leg to a connected grid node."""
        candidates = self.tree.query_ball_point(inset, 48)
        for gap, i in sorted((dist(self.tree.data[i], inset), i) for i in candidates):
            p = self.tree.data[i]
            if gap < .1 or (p-inset) @ normal < 0:
                continue
            if not all(self.dry[y, x] for x, y in touched_cells(p, inset)):
                continue
            x, y = np.rint((p + ORIGIN)/PIXEL).astype(int)
            dz = float(self.height[y, x]) - z
            if not np.isfinite(dz) or abs(dz) > GRADE * gap:
                continue
            # A shallow chord can conceal an abrupt rise along a grid approach.
            steps = ceil(gap/PIXEL)
            cols, rows = ((np.linspace(p, inset, steps+1) + ORIGIN)/PIXEL).T
            heights = map_coordinates(self.height, [rows, cols], order=1, prefilter=False)
            if np.all(np.abs(np.diff(heights)) <= GRADE * gap/steps):
                return self.ids[i], hypot(gap, dz)


def profiles(region, cuts, normal):
    """Require dry support up to the exact seam, not just at two inset endpoints."""
    points = cuts[:, None, :] + DEPTHS[None, :, None] * normal
    x, y = np.moveaxis((points + ORIGIN)/PIXEL, -1, 0)
    # Atlas centers are rounded. Clamp only sub-mm noise at the north/south limits.
    if y.min() < -1e-4 or y.max() > SHAPE[0]-1+1e-4:
        raise ValueError('seam outside raster')
    y = np.clip(y, 0, SHAPE[0]-1)
    z = map_coordinates(region.height, [y, x], order=1, prefilter=False)
    grade = np.isfinite(z).all(axis=1) & (np.abs(np.diff(z, axis=1)) <= GRADE * PIXEL).all(axis=1)
    # A diagonal seam clips some enclosing raster centres out of this hex. Check
    # every in-hex corner, and require one within 2 m. The shard's 4 m dry
    # buffer covers the residual subpixel strip; never skip an in-hex veto.
    ok = np.ones_like(z, dtype=bool)
    near = np.zeros_like(ok)
    for i in (np.floor(x).astype(int), np.ceil(x).astype(int)):
        for j in (np.floor(y).astype(int), np.ceil(y).astype(int)):
            inside = in_hex(i*PIXEL-W/2, j*PIXEL-H/2)
            ok &= ~inside | region.dry[j, i]
            near |= inside & ((i-x)**2 + (j-y)**2 <= 1 + 1e-8)
    dry = ok & near
    # Group lanes by sustained buffered approaches. Diagonal clipping of the
    # art alpha buffer can fragment the outer 4 m of a single opening. The
    # actual selected line must still pass every check down to depth zero.
    return grade & dry[:, DEPTHS >= 4].all(axis=1), dry.all(axis=1), z


def compatible(a, b):
    # Match the two independent landscape samples at the same XY and check the
    # actual grade through the first pixel on each side, not an inset-to-inset average.
    return (np.abs(a[:, 0]-b[:, 0]) <= .5) & (np.abs(a[:, 1]-b[:, 1]) <= 2*PIXEL*GRADE)


def lanes(valid):
    indices = np.flatnonzero(valid)
    for run in np.split(indices, np.flatnonzero(np.diff(indices) > 1)+1):
        if len(run) < 5:
            continue
        for lane in np.array_split(run[2:-2], min(4, ceil(len(run)*STEP/250))):
            yield sorted(lane, key=lambda i: abs(i - (lane[0]+lane[-1])/2))


def grid_lanes(sections):
    """Fill long openings at grid pitch, reusing only the sustained lane interiors."""
    pitch = pilot['STEP']
    bins = defaultdict(list)
    for lane in sections:
        for i in lane:
            centre = (OFFSETS[i] + pitch//2) // pitch * pitch
            bins[centre].append(i)
    for centre, indices in sorted(bins.items()):
        yield sorted(indices, key=lambda i: (abs(OFFSETS[i]-centre), i))


class Side(NamedTuple):
    region: Region
    inward: np.ndarray
    insets: np.ndarray
    approach: np.ndarray
    dry: np.ndarray
    z: np.ndarray


def crossings(a, b, scale):
    # The atlas bisector is exact in world coordinates. Its normal transforms
    # by inverse scale, not like a displacement (W/H is not exactly 2/sqrt(3)).
    delta = (b.center-a.center)/scale
    normal = delta/np.linalg.norm(delta)
    tangent = np.array([-normal[1], normal[0]])
    seams = (a.center+b.center)/2 + OFFSETS[:, None]*tangent/scale
    sides = []
    for region, inward in ((a, -normal), (b, normal)):
        cuts = (seams-region.center)*scale
        sides.append(Side(region, inward, cuts + INSET*inward, *profiles(region, cuts, inward)))
    left, right = sides
    ok = left.approach & right.approach & compatible(left.z, right.z)
    used = set()
    # Keep the central witnesses first: short or fragmented openings may not
    # contain a grid centre, and an existing endpoint pair must keep its shape.
    sections = list(lanes(ok))
    for index, lane in enumerate([*sections, *grid_lanes(sections)]):
        for i in lane:
            if not (left.dry[i] and right.dry[i]):
                continue
            ids, via, metres = [], [], 0
            for side in sides:
                region, inset = side.region, side.insets[i]
                cut = (seams[i]-region.center)*scale
                if any(not region.dry[y, x] for x, y in touched_cells(cut, inset)
                       if in_hex(x*PIXEL-W/2, y*PIXEL-H/2)):
                    break
                link = region.join(inset, side.inward, float(side.z[i, -1]))
                if not link:
                    break
                ident, length = link
                ids.append(ident)
                via.append(region.center + inset/scale)
                metres += length + float(np.hypot(PIXEL, np.diff(side.z[i])).sum())
            if len(ids) == 2 and tuple(ids) not in used:
                used.add(tuple(ids))
                via.insert(1, seams[i])
                edge = {'from': ids[0], 'to': ids[1], 'metres': round(metres, 2),
                        'via': np.round(via, 8).tolist(), 'kind': 'terrain', 'borderCrossings': 1}
                yield index < len(sections), edge
                break


def compile_borders(atlas, routing, native, textures):
    manifest = load(routing / 'manifest.json')
    geo = atlas['geometry']
    if atlas['source']['buildId'] != BUILD or (manifest['schemaVersion'], manifest['atlasBuild']) != (1, BUILD):
        raise ValueError('expected pinned terrain and atlas builds')
    scale = np.array([W/geo['hexWidth'], H/geo['hexHeight']])
    regions = {}
    for r in atlas['regions']:
        shard = load(routing / manifest['regions'][r['id']])
        regions[r['id']] = Region(r, geo, shard, native, textures)
    primary, extra = [], []
    for a, b in combinations(atlas['regions'], 2):
        q, r = (b['grid'][k]-a['grid'][k] for k in ('q', 'r'))
        if max(abs(q), abs(r), abs(q+r)) == 1:
            for central, edge in crossings(regions[a['id']], regions[b['id']], scale):
                (primary if central else extra).append(edge)
    return dict(schemaVersion=1, atlasBuild=BUILD, primaryCount=len(primary), edges=primary + extra)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('native', type=Path)
    parser.add_argument('textures', type=Path)
    parser.add_argument('--routing', type=Path, default=ROOT / 'public/map/terrain-routing')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    out = compile_borders(load(ROOT / 'public/map/atlas.json'), args.routing, args.native, args.textures)
    args.output.write_text(json.dumps(out, separators=(',', ':'), allow_nan=False) + '\n')
    print(len(out['edges']), 'dry crossings')
