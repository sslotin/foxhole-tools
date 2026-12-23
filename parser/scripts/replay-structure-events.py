#!/usr/bin/env python3
"""Join pinned public FoxholeStats secondary events to same-war replay layouts offline."""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import re
import runpy
from types import SimpleNamespace

HERE = Path(__file__).resolve().parent
replay = SimpleNamespace(**runpy.run_path(str(HERE / 'replay-generate.py')))
resources = SimpleNamespace(**runpy.run_path(str(HERE / 'replay-resources.py')))
PUBLIC = resources.REPLAY
OUTPUT = PUBLIC / 'structure-events'
# The world page from freeze-live-history.mjs. Its embedded map is used only
# to identify positions, never to move observations past the frozen horizon.
FROZEN = {'shard': 'able', 'war': 143, 'pageKey': '999',
          'archive': 'tmp/war-independent/archive/able-143-FbMCBk/world.html',
          'sha256': '78fa6149c421515be35ff0f336206736b5878b1b2afb8736255b096edc3e4a95'}
TEAM = {'WARDENS': 1, 'COLONIALS': 2}
ACTION = re.compile(r'(.+) was (Taken|Lost|Under Construction|Nuked) by (Wardens|Colonials|Someone)')
# Event feed spellings, not the current in-game display names. Fields have
# only reset notices; they do not carry construction or control observations.
SUFFIX = {
    11: 'Hospital', 12: 'Vehicle Factory', 17: 'Refinery', 18: 'Shipyard', 19: 'Engineering Center',
    27: 'Keep', 28: 'Observation Tower', 32: 'Sulphur Mine', 33: 'Storage Facility', 34: 'Factory',
    35: 'Safehouse', 38: 'Salvage Mine', 39: 'Construction Yard', 40: 'Component Mine',
    51: 'Mass Production', 52: 'Seaport', 53: 'Coastal Gun', 75: 'Oil Rig', 84: 'Mortar House',
    88: 'Aircraft Depot', 89: 'Aircraft Factory', 97: 'AA Gun',
}
IMAGES = {code: name for name, code in resources.SVG_ICONS.items()} | {97: 'AAGunAI'}


def marker_names(entries, regions):
    """Require the entire named layout to agree, including duplicate-name markers."""
    names = {}
    for region, items in entries:
        markers = sorted(((i['x'], i['y'], i['iconType']), replay.clean(i['name']))
                         for i in items if i['iconType'] in IMAGES)
        if region in names or [p for p, _ in markers] != list(map(tuple, regions[region])):
            raise ValueError(f'named layout mismatch: {region}')
        names[region] = [name for _, name in markers]
    if names.keys() != regions.keys():
        raise ValueError('incomplete named layout')
    return names


def names_for(pin, entry, regions, page):
    kind = pin['format']
    if kind in ('grid', 'svg'):
        return None
    if kind == 'official':
        if entry['id'] != 'able-143' or entry['warId'] != pin['warId']:
            raise ValueError('wrong frozen conquest')
        world, *states = json.loads(replay.STATES.search(page)[1])
        if world['mapName'] != 'Conquest_Total':
            raise ValueError('not the frozen world page')
        entries = ((s['mapName'], s['mapItems']['mapItems']) for s in states)
    else:
        data = resources.read_source(pin)
        if kind == 'states':
            entries = resources.html_items(data.decode(), entry['id'], pin, entry['startAt'])
        else:
            entries = resources.snapshot_items(data, entry['id'], pin)
    return marker_names(entries, regions)


def clock_ok(t, day, entry, source, first, last):
    if not day or not entry['startAt'] <= t <= entry['endAt']:
        return False
    if 'anchorMs' in entry:
        return day == 1 + (t * 1000 - entry['anchorMs']) // 3600000
    # Same acceptance windows as replay-generate.py map_rows and baker_windows.
    implied = t - (day - 1) * 3600
    if 'windows' in source:
        return first <= t <= last + 3600 and 1664386200 <= implied < 1664389800
    if source.get('legacy'):
        return t >= first
    if replay.historical_archive(source):
        return (t >= first - 1800 and implied >= source.get('eventClockStartAt', first - 10800)
                and not (day == 1 and t > last - 3600))
    return abs(implied - first) <= 10800


def observations(page, source, entry, regions, first, last):
    labels = replay.map_links(page, replay.page_key(source), regions)
    # An entire hex can replay stale changes on reset (e.g. WC140 Marban
    # Hollow reported Taken for scorched buildings). Discard that batch only.
    rows = list(replay.event_rows(page, source))
    resets = {(stamp, replay.clean(text).partition(' - ')[0].casefold())
              for _, _, _, _, text, _, _, stamp in rows if 'was Reset by Someone' in text}
    for code, serial, team, image, text, clock_team, day, stamp in rows:
        icon, t = int(code), int(stamp)
        if icon not in SUFFIX or not clock_ok(t, int(day or 0), entry, source, first, last):
            continue
        label, _, description = replay.clean(text).partition(' - ')
        action = ACTION.fullmatch(description)
        if not action or action[3].upper() != team or team != clock_team:
            continue
        place, verb, actor = action.groups()
        if not place.endswith(' ' + SUFFIX[icon]) or actor == 'Someone' and verb != 'Nuked':
            continue
        held = verb in ('Taken', 'Under Construction')
        variant = replay.TEAM_ICONS[team] if held else ''
        base = 'FortKeep' if icon == 27 and source.get('legacy') else IMAGES[icon]
        if image != 'MapIcon' + base + variant:
            continue
        key = label.casefold()
        if (stamp, key) in resets:
            continue
        region = labels.get(key)
        if not region and replay.historical_archive(source):
            region = labels.get(replay.REGION_ALIASES.get(key))
        if not region and source.get('legacy') and key == 'dead lands':
            region = labels.get('deadlands')
        if region:
            flags = {'Under Construction': 4, 'Nuked': 16}.get(verb, 0)
            yield t, int(serial), region, icon, place, TEAM[team] if held else 0, flags


def transitions(regions, names, events):
    # Without a named layer, require one marker AND one reported place for
    # the entire (region, icon) group. Never transfer control from a town.
    positions = defaultdict(list)
    for region, points in regions.items():
        for index, (_, _, icon) in enumerate(points):
            positions[region, icon, names[region][index] if names else None].append(index)
    places = defaultdict(set)
    events = sorted(set(events))
    for _, _, region, icon, place, _, _ in events:
        places[region, icon].add(place)
    final = {}
    for t, serial, region, icon, place, team, flags in events:
        indices = positions[region, icon, place if names else None]
        if len(indices) != 1 or not names and len(places[region, icon]) != 1:
            continue
        # Like replay-storage, use feed ID order to settle same-second echoes.
        # Preserve subsequent fresh reports, even with no change in between:
        # an independent snapshot may have superseded the previous log row.
        final[region, t, indices[0]] = team, flags
    rows = defaultdict(list)
    for (region, t, index), (team, flags) in sorted(final.items()):
        rows[region].append([t, index, team, flags])
    return dict(rows)


def build():
    timeline = {w['id']: w for path in ('manifest.json', 'frozen/manifest.json')
                for w in json.loads((PUBLIC / path).read_text())['wars']}
    sources = {f"{s['shard']}-{s['war']}": s for s in json.loads((HERE / 'replay-sources.json').read_text())}
    sources['able-143'] = FROZEN
    # A missing marker would turn an ambiguous group into a false singleton.
    layouts = resources.build()
    files, manifest = {}, {}
    for war, pin in json.loads(resources.PINS.read_text()).items():
        entry, source = timeline[war], sources[war]
        filename = war + '.json'
        layout = layouts[filename]
        if (resources.OUTPUT / filename).read_bytes() != replay.json_bytes(layout):
            raise ValueError(f'regenerate resource layout: {war}')
        regions = layout['regions']
        events = []
        for window in source.get('windows', [source]):
            part = {**source, **window}
            page = replay.archive_page(part)
            first, last = entry['startAt'], entry['endAt']
            if 'anchorMs' not in entry:
                graph = replay.graph_rows(page, part)
                first, last = graph[0][0], graph[-1][0]
            events.extend(observations(page, source, entry, regions, first, last))
        rows = transitions(regions, names_for(pin, entry, regions, page), events)
        if rows:
            files[filename] = {'schemaVersion': 1, 'war': war, 'layoutId': resources.layout_id(regions), 'regions': rows}
            manifest[war] = {'file': filename, 'events': sum(map(len, rows.values()))}
    files['manifest.json'] = {'schemaVersion': 1, 'wars': manifest}
    return files


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--output', type=Path, default=OUTPUT)
    args = parser.parse_args()
    result = build()
    if not args.check:
        args.output.mkdir(parents=True, exist_ok=True)
    for name, payload in result.items():
        data = replay.json_bytes(payload)
        path = args.output / name
        if args.check:
            if not path.exists() or path.read_bytes() != data:
                parser.exit(1, f'Replay structure events differ: {name}\n')
        else:
            path.write_bytes(data)
    wars = result['manifest.json']['wars']
    print(f"{len(wars)} wars · {sum(w['events'] for w in wars.values()):,} secondary structure observations")
