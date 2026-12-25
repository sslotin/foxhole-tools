"""Join first observed storage and refinery completions to published replay base captures."""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import re
import runpy
from types import SimpleNamespace


replay = SimpleNamespace(**runpy.run_path(str(Path(__file__).with_name('replay-generate.py'))))
PUBLIC = replay.ROOT / 'public/replay'
ASSETS = {
    '17': ('Refinery', 'Manufacturing', 'town'),
    '33': ('Storage Facility', 'StorageFacility', 'town'),
    '52': ('Seaport', 'Seaport', 'town'),
    '88': ('Aircraft Depot', 'AircraftDepot', 'relic'),
}
BASE = {**replay.HISTORICAL_BASES, **replay.BASES}


def site_index(war):
    sites = {}
    for i, site in enumerate(war['sites']):
        region = war['regions'][site['region']]
        key = (region['id'] or region['name'], site['name'])
        sites[key] = i if key not in sites else None
    return sites


def observations(source, war, atlas):
    sites = site_index(war)
    first, last = war['graph'][0][0], war['graph'][-1][0]
    historical = replay.historical_archive(source)
    for window in source.get('windows', [source]):
        part = {**source, **window}
        page = replay.archive_page(part)
        labels = replay.map_links(page, replay.page_key(source), atlas)
        lo, hi = war['startAt'], war['endAt']
        if 'windows' in source:
            graph = replay.graph_rows(page, part)
            lo, hi = max(lo, graph[0][0]), min(hi, graph[-1][0] + 3600)
        for code, serial, team, icon, text, clock_team, day, stamp in replay.event_rows(page, source):
            if code not in ASSETS and code not in BASE:
                continue
            t, day = int(stamp), int(day or 0)
            if not lo <= t <= hi or not day or team != clock_team:
                continue
            implied = t - (day - 1) * 3600
            # Same campaign-clock exclusions as replay-generate.map_rows and baker_windows.
            if 'windows' in source and not 1664386200 <= implied < 1664389800:
                raise ValueError('wrong Baker WC26 campaign clock')
            if historical:
                if (t < first - 1800 or implied < source.get('eventClockStartAt', first - 10800)
                        or day == 1 and t > last - 3600):
                    continue
            elif not source.get('legacy') and abs(implied - first) > 10800:
                continue
            label, _, description = replay.clean(text).partition(' - ')
            action = replay.ACTION.fullmatch(description)
            if not action or action[3].upper() != team:
                continue
            place, verb, actor = action.groups()
            taken = verb == 'Taken'
            if taken and team not in replay.TEAM_ICONS:
                continue
            if code in ASSETS:
                suffix, image, kind = ASSETS[code]
                variant = replay.TEAM_ICONS[team] if taken else ''
                if (verb not in ('Taken', 'Lost', 'Nuked') or icon != 'MapIcon' + image + variant
                        or not place.endswith(' ' + suffix)):
                    continue
                name = place[:-len(suffix) - 1]
                asset = int(code)
            else:
                # The published map verifies ownership but does not distinguish upgrades from Taken.
                kind, suffix, _ = BASE[code]
                match = re.fullmatch(r'(.+) ' + suffix, place)
                if not taken or not match:
                    continue
                name, asset = match[1], 0
            key = label.casefold()
            region = labels.get(key)
            if not region and historical:
                region = labels.get(replay.REGION_ALIASES.get(key))
            if not region and source.get('legacy') and key == 'dead lands':
                region = labels.get('deadlands')
            index = sites.get((region or label, name))
            if index is not None and war['sites'][index]['kind'] == kind:
                yield t, int(serial), index, asset, team if taken else None


def completions(control, events):
    captures, assets = {}, {}
    for t, serial, site, code, owner in sorted(set(events)):
        if not code:
            captures.setdefault((t, site, owner), serial)
            continue
        # A same-second loss cancels a flip echo. Keep ID order across different assets.
        key = t, site, code
        if key not in assets or assets[key][-1] != owner:
            assets[key] = (t, serial, site, code, owner)
    changes = [(t, captures.get((t, site, owner), 0), site, 0, owner) for t, site, owner in control]
    holds, operating = {}, defaultdict(dict)
    rows = []
    for t, serial, site, code, owner in sorted([*changes, *assets.values()]):
        if not code:
            if not owner:
                holds.pop(site, None)
            elif site not in holds or holds[site][0] != owner:
                already = {k for k, side in operating[site].items() if side == owner}
                holds[site] = owner, t if serial else None, already
            continue
        operating[site][code] = owner
        if owner and site in holds:
            side, captured, seen = holds[site]
            if owner == side and captured is not None and code not in seen:
                rows.append([t, site, code, owner, captured])
                seen.add(code)
    return rows


def generate():
    sources = json.loads(Path(__file__).with_name('replay-sources.json').read_text())
    sources = {(s['shard'], s['war']): s for s in sources}
    atlas = {r['id']: r for r in json.loads((PUBLIC.parent / 'map/atlas.json').read_text())['regions']}
    wars = {}
    for entry in json.loads((PUBLIC / 'manifest.json').read_text())['wars']:
        if not entry['capabilities']['map']:
            continue
        war = json.loads((PUBLIC / entry['file']).read_text())
        source = sources[entry['shard'], entry['war']]
        pins = [p['sha256'] for p in source.get('windows', [source])]
        if (any(war[k] != entry[k] for k in ('id', 'shard', 'war', 'startAt', 'endAt'))
                or pins != [p['sha256'] for p in war['sources'][:len(pins)]]):
            raise ValueError(f"replay source mismatch: {entry['id']}")
        rows = completions(war['map'], observations(source, war, atlas))
        if rows:
            wars[entry['id']] = rows
    return {'schemaVersion': 1, 'wars': wars}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    result = generate()
    output = PUBLIC / 'storage.json'
    data = replay.json_bytes(result)
    if args.check:
        if output.read_bytes() != data:
            parser.exit(1, 'Replay storage differs\n')
    else:
        output.write_bytes(data)
    print(f"{len(result['wars'])} wars · {sum(map(len, result['wars'].values())):,} storage and refinery completions")
