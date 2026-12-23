#!/usr/bin/env python3
"""Build dated marker evidence offline against the published replay resource indices.

Frames are observations, not opening states or a change log. Regional
clocks are native map lastUpdated (milliseconds), or the grid's own time when
that field isn't available. Round up to the first eligible whole replay second.
"""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import runpy
from types import SimpleNamespace

resources = SimpleNamespace(**runpy.run_path(str(Path(__file__).with_name('replay-resources.py'))))
OUTPUT = resources.REPLAY / 'status'
TEAMS = {'NONE': 0, 'WARDENS': 1, 'COLONIALS': 2}
ICONS = set(resources.SVG_ICONS.values()) | resources.WORLD_SITES


# WC139's scoreboard was already the resource pin. The next two scoreboard
# pages supply earlier full maps; reuse their independent page digests.
VICTORY = {
    f'able-{war}': {'format': 'states', 'file': f'tmp/foxholestats/{filename}', 'sha256': digest,
                    'capturedAt': datetime.fromtimestamp(at, timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
                    'day': {142: 95, 143: 10}[war]}
    for war, filename, digest, at, *_ in runpy.run_path(str(resources.HERE / 'replay-victory.py'))['PAGES']
    if war in (142, 143)
}
# DeadLandsHex on the Dec 8 map was updated 3.063 s after the totals tick.
VICTORY['able-143']['lastMarkerMs'] = 1796701505063

# Captured together during the frozen replay import. The official end-of-fetch
# response verifies that the same Conquest was active after the map was saved.
HANDOFF = {
    'file': 'tmp/war-independent/archive/able-143-FbMCBk/world.html',
    'sha256': '78fa6149c421515be35ff0f336206736b5878b1b2afb8736255b096edc3e4a95',
    'format': 'states', 'capturedAt': '2026-12-19T18:43:01Z', 'day': 289,
}
CONQUEST = {
    'file': 'tmp/war-independent/archive/able-143-FbMCBk/final.json',
    'sha256': '7b241a6d19efef9ee1072f52529ced526105e112ce117075b9e7c38d3f94cb0d',
}


def handoff_end(frozen):
    current = json.loads(resources.read_source(CONQUEST))
    if (frozen['id'] != 'able-143' or current['warNumber'] != 143 or current['warId'] != frozen['warId'] or
            current['conquestStartTime'] != frozen['anchorMs'] or current['conquestEndTime'] is not None or
            current['winner'] != 'NONE'):
        raise ValueError('not the same active conquest at handoff')
    # The frozen charts end at 18:33:01, not the war. The same Conquest
    # continues in durable history from 18:55:20. Preserve all dated frames
    # between those feeds; they never advance the playable range or graphs.
    return int(resources.timestamp(HANDOFF))


def observations(war, pin, start):
    data = resources.read_source(pin)
    if pin['format'] in ('grid', 'states'):
        return resources.html_items(data.decode(), war, pin, start, include_time=True)
    if pin['format'] in ('official', 'snapshot'):
        return resources.snapshot_items(data, war, pin, include_time=True)
    raise ValueError(f'not a dated source: {war}')


def capture_limit_ms(pin):
    # Native updates in the WC140 page continue seconds past formatTotals.
    # The pinned Wayback fetch is the upper bound, not a marker clock.
    limit = round(resources.timestamp(pin) * 1000)
    if pin['format'] == 'states':
        match = re.match(r'https://web\.archive\.org/web/(\d{14})/', pin.get('url', ''))
        if match:
            archive = datetime.strptime(match[1], '%Y%m%d%H%M%S').replace(tzinfo=timezone.utc)
            limit = int(archive.timestamp()) * 1000
    return pin.get('lastMarkerMs', limit)


def statuses(entries, layout, start, end, limit_ms):
    result = {}
    seen = set()
    for region, at_ms, items in entries:
        if region in seen or region not in layout:
            raise ValueError(f'duplicate or unknown region: {region}')
        seen.add(region)
        if type(at_ms) is not int or not start * 1000 <= at_ms <= limit_ms:
            raise ValueError(f'invalid marker clock: {region}')
        rows = {}
        for item in items:
            if item['iconType'] not in ICONS:
                continue
            point = item['x'], item['y'], item['iconType']
            flags = item['flags']
            if point in rows or item['teamId'] not in TEAMS or type(flags) is not int or flags < 0:
                raise ValueError(f'ambiguous marker status: {region} {point}')
            rows[point] = [TEAMS[item['teamId']], flags]
        if sorted(rows) != list(map(tuple, layout[region])):
            raise ValueError(f'published marker indices changed: {region}')
        # Partial Baker replays can end before some regions were observed.
        at = (at_ms + 999) // 1000
        if at <= end:
            result[region] = [at, [rows[tuple(point)] for point in layout[region]]]
    if seen != layout.keys() or not result:
        raise ValueError('incomplete source or no playable observations')
    return dict(sorted(result.items()))


def build():
    timeline = {w['id']: w for name in ('manifest.json', 'frozen/manifest.json')
                for w in json.loads((resources.REPLAY / name).read_text())['wars']}
    files = {}
    manifest = {}
    for war, pin in json.loads(resources.PINS.read_text()).items():
        if pin['format'] == 'svg':
            continue
        name = war + '.json'
        layout = json.loads((resources.OUTPUT / name).read_text())
        if layout['schemaVersion'] != 1 or layout['war'] != war:
            raise ValueError(f'wrong resource layout: {war}')
        start, end = timeline[war]['startAt'], timeline[war]['endAt']
        regions = {}
        sources = []
        captures = [(pin, end)]
        if war in VICTORY:
            captures.insert(0, (VICTORY[war], end))
        if war == 'able-143':
            captures.append((HANDOFF, handoff_end(timeline[war])))
        for source, through in captures:
            entries = observations(war, source, start)
            snapshot = statuses(entries, layout['regions'], start, through, capture_limit_ms(source))
            for region, frame in snapshot.items():
                frames = regions.setdefault(region, [])
                if frames and frames[-1][0] >= frame[0]:
                    raise ValueError(f'non-increasing observations: {war} {region}')
                frames.append(frame)
            sources.append({'source': resources.LABELS[source['format']], 'capturedAt': source['capturedAt'],
                            'sourceSha256': source['sha256']})
        files[name] = {'schemaVersion': 1, 'war': war, 'layoutId': resources.layout_id(layout['regions']),
                       'regions': regions}
        manifest[war] = {'file': name, **sources[0], 'regions': len(regions),
                         'markers': sum(len(rows) for frames in regions.values() for _, rows in frames)}
        if len(sources) > 1:
            manifest[war]['additionalSources'] = sources[1:]
    files['manifest.json'] = {'schemaVersion': 1, 'wars': manifest}
    return files


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=OUTPUT)
    output = parser.parse_args().output
    files = build()
    output.mkdir(parents=True, exist_ok=True)
    for name, payload in files.items():
        (output / name).write_text(json.dumps(payload, separators=(',', ':')) + '\n')
