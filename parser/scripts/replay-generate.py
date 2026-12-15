#!/usr/bin/env python3
"""Build compact offline replay assets (see replay-sources.json and replay-data.md)."""

import argparse
from collections import Counter
from hashlib import sha256
from html import unescape
import json
from math import isfinite
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[2]
SHARDS = {
    'able': ('Able', 'foxholestats.com'),
    'baker': ('Baker', 'shard2.foxholestats.com'),
    'charlie': ('Charlie', 'shard3.foxholestats.com'),
}
AIRBORNE = {
    'shard': 'able', 'firstWar': 132,
    'introducedRegions': [
        'GutterHex', 'KuuraStrandHex', 'LykosIsleHex', 'OlavisWakeHex', 'OnyxHex', 'PalantineBermHex',
        'PariPeakHex', 'PipersEnclaveHex', 'TyrantFoothillsHex', 'WrestaHex',
    ],
    'sources': {'releaseNotes': 'https://www.foxholegame.com/post/update-63-release-notes',
                'warHistory': 'https://foxhole.wiki.gg/wiki/World_Conquest'},
}
BASES = {
    '45': ('relic', 'Relic Base', 'RelicBase'),
    '56': ('town', 'Town Base T1', 'TownBaseTier1'),
    '57': ('town', 'Town Base T2', 'TownBaseTier2'),
    '58': ('town', 'Town Base T3', 'TownBaseTier3'),
}
TEAM_ICONS = {'WARDENS': 'Warden', 'COLONIALS': 'Colonial'}
MAX_INPUT = 16 * 1024 * 1024
HISTORICAL_BASES = {
    '0': ('town', r'Town Hall', None),
    '27': ('town', r'Town Hall', 'MapIconKeep'),
    **{str(t + 4): ('town', rf'Town Hall(?: T{t})?', '') for t in (1, 2, 3)},
    '46': ('relic', r'Relic Base', ''),
    '47': ('relic', r'Relic Base', ''),
}
REGION_ALIASES = {'the oarbreaker isles': 'oarbreaker isles', 'umbral wild wood': 'umbral wildwood'}
MAP_LINK = re.compile(r'<a class="mapLink" href="\./\?map=(\w+)&days=(\w+)">([^<]+)</a>')
EVENT_ROW = re.compile(
    r"<li data-iconType='(\d+)' class='[^']*' title='\[(\d+)\]'>"
    r"<span class='(\w+)'>(?:<img src='images/MapIcons/cache/(\w*)\.png' */>)?([^<]*)</span>"
    r"<span class='(\w+)'>\s*(?:Game Day (\d+),\s*)?"
    r"<span style='font-weight:normal;' class='time'>(\d+)</span>")
LEGACY_EVENT = re.compile(
    r"<li data-iconType='(\d+)' class='[^']*' title='\[(\d+)\]'>"
    r"<img src='images/MapIcons/cache/MapIcon(\w+)\.png' */><b>([^<]+)</b>\s*-\s*<b>([^<]+)</b>"
    r"\s+was <b>([^<]+)</b> by <b class='(\w+)'>([^<]+)</b>\s*-\s*"
    r"(?:Game Day (\d+),\s*)?<span style='font-weight:normal;' class='time'>(\d+)</span>")
STATES = re.compile(r'\bvar jsStates\s*=\s*(\[.*?\]);\s*\n')
ACTION = re.compile(r'(.+?) was (Taken|Lost|Nuked|Upgraded to T[23]) by (Wardens|Colonials|Someone)')
CHART = re.compile(r'data1\.addRow\(\[new Date\((\d+)\),([^\r\n]{1,2048}?)\]\);')
COLUMNS = ('Time', 'Warden Players', 'Collie Players', 'Warden Captures', 'Collie Captures',
           'Warden Casualties', 'Collie Casualties')


def clean(text):
    return ' '.join(unescape(text).split())


def page_key(source):
    return source.get('pageKey', '999' if 'captureAt' in source else f'WC{source["war"]}')


def page_url(source):
    host = SHARDS[source['shard']][1]
    return source.get('url', f'https://{host}/index.php?map=Conquest_Total&days={page_key(source)}')


def verify_identity(page, source):
    if source.get('legacy'):
        war = source['war']
        shard2 = r'<a class=\'orange\' href="https://shard2\.foxholestats\.com/">(?:SHARD 2|BAKER)</a>'
        header = rf'(?:Shard 2 War|World Conquest) {war}\b'
        option = rf"<option\s+(?:selected='selected'\s+)?value='999'>(?:S2W|WC){war}</option>"
        selected = rf"<option selected='selected' value='{page_key(source)}'>"
        if source['shard'] != 'baker' or not all(re.search(p, page) for p in (shard2, header, option, selected)):
            raise ValueError(f'archive did not verify legacy Baker war {war}')
        return
    shard, host = SHARDS[source['shard']]
    choices = '|'.join(label.upper() for label, _ in SHARDS.values())
    active_shard = re.findall(rf"<a class='active' href=\"https://([^/]+)/\">({choices})</a>", page)
    selected_war = re.findall(r"<option selected='selected' value='(999|WC\d+)'>(WC\d+)\**</option>", page)
    if active_shard != [(host, shard.upper())] or selected_war != [(page_key(source), f'WC{source["war"]}')]:
        raise ValueError(f'archive did not verify {shard} WC{source["war"]}')
    if 'captureAt' in source:
        states = STATES.search(page)
        times = [int(s['time']) for s in json.loads(states[1]) if s['mapName'] == 'Conquest_Total'] if states else []
        if times != [source['captureAt']]:
            raise ValueError('partial capture timestamp mismatch')


def parse_count(raw):
    raw = raw.strip()
    if raw in ('null', ''):
        return None
    if not raw.isascii() or not raw.isdecimal():
        raise ValueError(f'invalid chart count {raw!r}')
    return int(raw)


def historical_archive(source):
    return source['shard'] == 'able' and (source['war'] <= 124 or source['war'] == 126)


def graph_rows(page, source):
    columns = re.findall(r"data1\.addColumn\('(?:datetime|number)', '([^']+)'\)", page)
    if source.get('legacy'):
        expected = ('Time', 'Collies', 'Wardens', COLUMNS[4], COLUMNS[3], *COLUMNS[5:])
    else:
        expected = COLUMNS
    if tuple(columns[:len(expected)]) != expected:
        raise ValueError('chart column contract changed')
    indices = [expected.index(name) - 1 for name in COLUMNS[3:]]
    rows = {}
    discards = set(source.get('discardChart', ()))
    seen_discards = set()
    gap = source.get('chartGap')
    gap_count = 0
    zero_windows = source.get('zeroChart', ())
    zero_casualties = set(source.get('zeroCasualties', ()))
    seen_windows = set()
    seen_casualties = set()
    for row in CHART.finditer(page):
        millis, values = row.groups()
        t, subseconds = divmod(int(millis), 1000)
        if subseconds:
            raise ValueError('unexpected subsecond chart sample')
        if t in discards:
            seen_discards.add(t)
            continue
        if t < source.get('chartStartAt', 0) or ('endAt' in source and t > source['endAt']):
            continue
        columns = values.split(',', 6)
        if len(columns) != 7:
            raise ValueError('truncated chart sample')
        captures_and_casualties = [parse_count(columns[i]) for i in indices]
        for start, end in zero_windows:
            if start <= t <= end:
                if captures_and_casualties != [0] * 4:
                    raise ValueError(f'expected all-zero chart placeholder at {t}')
                captures_and_casualties = [None] * 4
                seen_windows.add((start, end))
                break
        # WC15 first reports counters nine days in, jumping from zero to 208,937 deaths.
        if t < source.get('casualtiesStartAt', 0):
            if captures_and_casualties[2:] != [0, 0]:
                raise ValueError(f'unexpected early casualty report at {t}')
            captures_and_casualties[2:] = [None, None]
        if t in zero_casualties:
            if captures_and_casualties[2:] != [0, 0] or not any(captures_and_casualties[:2]):
                raise ValueError(f'expected casualty-only reset at {t}')
            captures_and_casualties[2:] = [None, None]
            seen_casualties.add(t)
        if gap and gap[0] <= t <= gap[1]:
            captures_and_casualties = [None] * 4
            gap_count += 1
        if t in rows and rows[t][1:] != captures_and_casualties:
            if not historical_archive(source):
                raise ValueError('conflicting graph samples at one timestamp')
            captures_and_casualties = [a if a == b else None for a, b in zip(rows[t][1:], captures_and_casualties)]
        rows[t] = [t, *captures_and_casualties]
    if (discards != seen_discards or (gap and not gap_count) or not rows or seen_windows != {tuple(w) for w in zero_windows}
            or zero_casualties != seen_casualties):
        raise ValueError('missing chart data or configured chart exceptions')
    result = [rows[t] for t in sorted(rows)]
    historical = historical_archive(source)
    highest = [None, None]
    no_casualties = historical and not any(row[3] or row[4] for row in result)
    for row in result:
        if historical and (no_casualties or row[1:] == [0] * 4):
            row[3:] = [None, None]
        if row[1:3] == [0, 0]:
            if not historical:
                raise ValueError(f'both territory reports are zero at {row[0]}; inspect the archive')
            row[1:3] = [None, None]
        for i, count in enumerate(row[3:]):
            if count is not None:
                if highest[i] is not None and count < highest[i]:
                    if not historical:
                        raise ValueError(f'casualty counter went backward at {row[0]}; inspect the archive')
                    row[3 + i] = None
                else:
                    highest[i] = count
    return result


def map_links(page, key, atlas):
    labels = {}
    for region_id, war_key, name in MAP_LINK.findall(page):
        if war_key != key or region_id not in atlas:
            continue
        label = clean(name).casefold()
        if label in labels and labels[label] != region_id:
            raise ValueError(f'ambiguous atlas match for {label!r}')
        labels[label] = region_id
    if not labels:
        raise ValueError('no archive region name-to-ID links in atlas')
    return labels


def event_rows(page, source):
    if not source.get('legacy'):
        for match in EVENT_ROW.finditer(page):
            yield match.groups()
        return
    for code, event_id, icon, region, place, action, team, actor, day, stamp in LEGACY_EVENT.findall(page):
        # The older feed uses all three relic tiers, represented by the same label/icon family.
        if code in ('46', '47') and icon.startswith('RelicBase'):
            code = '45'
        yield code, event_id, team, 'MapIcon' + icon, f'{region} - {place} was {action} by {actor}', team, day, stamp


def fixed_positions(source):
    """Only same-war static base geometry; ignore teamId, flags, and marker timestamps."""
    raw = (ROOT / 'public/map/snapshot.json').read_bytes()
    snapshot = json.loads(raw)
    if (sha256(raw).hexdigest() != source['snapshotSha256'] or snapshot['warNumber'] != source['war']
            or snapshot['shard'].lower() != source['shard']):
        raise ValueError('map snapshot does not match replay')
    positions = {}
    for region_id, section in snapshot['regions'].items():
        for marker in section['mapItems']:
            base = BASES.get(str(marker['iconType']))
            if not base:
                continue
            kind, suffix, _ = base
            name = clean(marker.get('name', ''))
            x, y = marker.get('x'), marker.get('y')
            if not name.endswith(' ' + suffix):
                continue
            key = (region_id, name[:-(len(suffix) + 1)], kind)
            valid = all(type(v) in (float, int) and isfinite(v) and 0 <= v <= 1 for v in (x, y))
            # Even identical duplicate rows do not establish which site was observed.
            positions[key] = {'x': x, 'y': y} if valid and key not in positions else None
    return positions


def map_rows(page, source, first_chart, last_chart, atlas, *, window_events=None):
    labels = map_links(page, page_key(source), atlas)
    stats = Counter()
    unmapped = Counter()
    events = {}
    region_names = {}
    destroyed_sites = {}
    start = source.get('startMs')
    historical = historical_archive(source)
    cutoff = source.get('captureAt', source.get('endAt', last_chart + 3600))
    clock_start = source.get('eventClockStartAt', first_chart - 10800)
    stream = event_rows(page, source) if window_events is None else window_events
    for code, event_id, team, icon, text, clock_team, day, stamp in stream:
        stats['parsedEvents'] += 1
        legacy_hall = source.get('legacy') and code in ('5', '6', '7')
        if code not in BASES and not legacy_hall and not (historical and code in HISTORICAL_BASES):
            continue
        label, sep, description = clean(text).partition(' - ')
        action = ACTION.fullmatch(description)
        if not sep or not action:
            continue
        t = int(stamp)
        # Unnumbered opening events can be from old map state around reset.
        # The legacy clock restarts midwar; use the verified chart window instead.
        day = int(day or 0)
        implied_start = t - (day - 1) * 3600
        if source.get('legacy'):
            clock_ok = t >= first_chart
        elif historical:
            # Some old logs restart the Game Day counter midwar. Reject clocks
            # from before this war and the day-one reset at its closing boundary.
            clock_ok = (t >= first_chart - 1800 and implied_start >= clock_start
                        and not (day == 1 and t > last_chart - 3600))
        else:
            clock_ok = abs(implied_start - first_chart) <= 3 * 3600
        if day < 1 or not clock_ok or t > cutoff or (start is not None and t * 1000 < start):
            stats['unverifiedWarClock'] += 1
            continue
        place, verb, actor = action.groups()
        # Rebuilding can jump straight from construction to an explicit T2/T3
        # upgrade without a Taken row. Construction alone never proves ownership.
        if actor == 'Someone' and verb != 'Nuked':
            continue
        if (verb.startswith('Upgraded') and (code, verb[-1]) not in (('57', '2'), ('58', '3'))
                and not (legacy_hall and (code, verb[-1]) in (('6', '2'), ('7', '3')))):
            continue
        held = verb not in ('Lost', 'Nuked')
        faction_icon = TEAM_ICONS.get(team, '') if held else ''
        if legacy_hall:
            tier = int(code) - 4
            kind, suffix = 'town', f'Town Hall T{tier}'
            icons = {f'MapIconStaticBase{tier}{faction_icon}'}
        elif code in BASES:
            kind, suffix, icon_base = BASES[code]
            suffix = re.escape(suffix)
            icons = {'MapIcon' + icon_base + faction_icon}
        else:
            kind, suffix, icon_base = HISTORICAL_BASES[code]
            icons = {None if icon_base is None else icon_base + faction_icon}
        match = re.fullmatch(r'(.+) ' + suffix, place)
        if team != actor.upper() or team != clock_team or icon not in icons or not match:
            stats['inconsistentEvent'] += 1
            continue
        name = match[1]
        if not name:
            stats['inconsistentEvent'] += 1
            continue
        normalized = label.casefold()
        id_ = labels.get(normalized) or (labels.get(REGION_ALIASES.get(normalized)) if historical else None)
        if id_ is None and source.get('legacy') and normalized == 'dead lands':
            id_ = labels.get('deadlands')
        if id_ is None:
            unmapped[label] += 1
        # Keep a historical name even if the modern atlas cannot position it.
        region = (id_, '') if id_ in atlas else (None, label)
        region_names[region] = atlas[id_]['name'] if id_ in atlas else label
        site = (region, name, kind)
        if verb == 'Nuked':
            destroyed_sites[site] = min(t, destroyed_sites.get(site, t))
        observation = (t, site, team if held else None, team if verb == 'Lost' else None)
        event_id = int(event_id)
        if event_id in events and events[event_id] != observation:
            raise ValueError(f'conflicting event ID {event_id}')
        if event_id not in events:
            stats[verb] += 1
            events[event_id] = observation
    if not events and not (historical and source['war'] <= 21):
        raise ValueError('no verified public base observations')
    # The source records integer seconds. At the same instant, retain the last
    # event per site in feed ID order; don't synthesize time between events.
    observations = {}
    for event_id, (t, site, owner, lost_by) in sorted(events.items(), key=lambda e: (e[1][0], e[0])):
        observations[t, site] = owner, lost_by
    region_order = sorted(region_names, key=lambda x: (x[0] is None, x[0] or x[1]))
    region_index = {key: i for i, key in enumerate(region_order)}
    site_order = sorted({site for _, site in observations}, key=lambda x: (region_index[x[0]], x[1], x[2]))
    site_index = {key: i for i, key in enumerate(site_order)}
    regions = [{'id': key[0], 'name': region_names[key]} for key in region_order]
    positions = fixed_positions(source) if 'snapshotSha256' in source else {}
    sites = []
    for region, name, kind in site_order:
        entry = {'region': region_index[region], 'name': name, 'kind': kind}
        point = positions.get((region[0], name, kind))
        if point:
            entry.update(point)
        if (region, name, kind) in destroyed_sites:
            entry['scorchedAt'] = destroyed_sites[region, name, kind]
        sites.append(entry)
    rows = []
    previous = {}
    for (t, site), (owner, lost_by) in observations.items():
        i = site_index[site]
        # A first Lost report identifies the preceding faction, never the
        # capture time. Only store evidence not already in the ownership stream.
        if lost_by and previous.get(i) != lost_by:
            sites[i].setdefault('lostBy', {})[str(t)] = lost_by
        if owner or lost_by:
            previous[i] = owner or lost_by
        rows.append([t, i, owner])
    return regions, sites, rows, {**stats, 'unmappedRegions': dict(sorted(unmapped.items()))}


def era(source):
    if source.get('legacy'):
        return 'legacy-shard'
    if source['shard'] != 'able':
        return 'modern-bases'
    for first, label in ((132, 'airborne'), (83, 'modern-bases'), (28, 'legacy-bases'), (22, 'named-town-halls')):
        if source['war'] >= first:
            return label
    return 'early-charts'


def capabilities(graph, events):
    return {'map': bool(events), 'captures': any(a is not None and b is not None for _, a, b, _, _ in graph),
            'casualties': any(a is not None or b is not None for _, _, _, a, b in graph)}


def conquest_result(source):
    evidence = source['startEvidence']
    raw = (ROOT / evidence['archive']).read_bytes()
    war = json.loads(raw)
    if (source['shard'] != 'able' or sha256(raw).hexdigest() != evidence['sha256']
            or war['warNumber'] != source['war'] or war['conquestStartTime'] != source['startMs']
            or war['winner'] not in TEAM_ICONS or not isinstance(war['conquestEndTime'], int)):
        raise ValueError('invalid official conquest result')
    return war['conquestEndTime'] // 1000, war['winner']


def archive_page(source):
    path = ROOT / source['archive']
    if path.exists():
        with path.open('rb') as raw:
            data = raw.read(MAX_INPUT + 1)
    else:
        data = b''
    if len(data) > MAX_INPUT or sha256(data).hexdigest() != source['sha256']:
        raise ValueError(f'archive unavailable, too large or hash mismatch: {path}')
    page = data.decode('utf-8')
    verify_identity(page, source)
    return page


def baker_windows(source, atlas):
    # FoxholeStats reused WC26 for a second campaign starting on November 9.
    # Each dated event must imply the same September 28 Game Day 1 hour
    # (17:30–18:30 UTC), not a precise official conquest start.
    if not (source['shard'] == 'baker' and source['war'] == 26 and source.get('legacy')
            and source.get('partial') and source.get('pageKey') == '3' and source['windows']):
        raise ValueError('unsupported replay windows')
    samples = {}
    events = []
    links = None
    for window in source['windows']:
        required = {'archive', 'url', 'sha256'}
        if not required <= window.keys() or window.keys() - required - {'zeroChart', 'discardChart'}:
            raise ValueError('unexpected Baker window metadata')
        part = {**window, 'shard': 'baker', 'war': 26, 'legacy': True, 'pageKey': '3'}
        page = archive_page(part)
        names = map_links(page, page_key(part), atlas)
        if links is not None and names != links:
            raise ValueError('inconsistent Baker region names')
        links = names
        graph = graph_rows(page, part)
        for row in graph:
            if row != samples.setdefault(row[0], row):
                raise ValueError('conflicting graph samples across Baker windows')
        before = len(events)
        for event in event_rows(page, part):
            day, stamp = event[-2:]
            if not day or not graph[0][0] <= int(stamp) <= graph[-1][0] + 3600:
                continue
            implied = int(stamp) - (int(day) - 1) * 3600
            if not 1664386200 <= implied < 1664389800:
                raise ValueError('wrong Baker WC26 campaign clock')
            events.append(event)
        if len(events) == before:
            raise ValueError('missing Baker campaign clock')
    graph = [samples[t] for t in sorted(samples)]
    for i in (3, 4):
        counts = [row[i] for row in graph if row[i] is not None]
        if counts != sorted(counts):
            raise ValueError('Baker casualties regressed across windows')
    # Keep raw IDs until map_rows de-duplicates and applies same-second ordering.
    return graph, map_rows(page, source, graph[0][0], graph[-1][0], atlas, window_events=events)


def build_war(source, atlas):
    if 'windows' in source:
        graph, observations = baker_windows(source, atlas)
    else:
        page = archive_page(source)
        graph = graph_rows(page, source)
        observations = map_rows(page, source, graph[0][0], graph[-1][0], atlas)
    regions, sites, events, diagnostics = observations
    shard, war = source['shard'], source['war']
    id_ = f'{shard}-{war}'
    earliest = min(graph[0][0], events[0][0]) if events else graph[0][0]
    latest = max(graph[-1][0], events[-1][0]) if events else graph[-1][0]
    start = earliest
    partial = 'captureAt' in source or source.get('partial', False)
    if 'startMs' in source:
        start = (source['startMs'] + 999) // 1000
    end, winner = conquest_result(source) if 'startEvidence' in source and not partial else (source.get('captureAt', latest), None)
    if not start <= earliest < latest <= end:
        raise ValueError(f'inconsistent war timeline {id_}')
    geography = ('unavailable' if not events else 'matched-regions' if all(r['id'] is not None for r in regions)
                 else 'partially-matched-regions')
    manifest_row = {'id': id_, 'shard': shard, 'war': war, 'label': source.get('label', f'WC{war}'), 'file': f'{id_}.json',
                    'startAt': start, 'endAt': end, 'partial': partial, 'geography': geography}
    coverage = {'mapStartAt': events[0][0] if events else None, 'mapEndAt': events[-1][0] if events else None,
                'graphStartAt': graph[0][0], 'graphEndAt': graph[-1][0]}
    payload = {'schemaVersion': 1, **{k: v for k, v in manifest_row.items() if k != 'file'},
               'coverage': coverage, 'regions': regions, 'sites': sites, 'map': events, 'graph': graph,
               'sources': [{'label': ('FoxholeStats public event log and world history' if events else
                                      'FoxholeStats public world history'), 'url': part.get('url') or page_url(source),
                            'sha256': part['sha256']} for part in source.get('windows', [source])]}
    if winner:
        manifest_row['winner'] = payload['winner'] = winner
        evidence = source['startEvidence']
        payload['sources'].append({'label': 'War API conquest result', 'url': evidence['url'], 'sha256': evidence['sha256']})
    if 'snapshotSha256' in source:
        ref = json.loads((ROOT / 'public/map/snapshot.json').read_bytes())['source']
        payload['sources'].append({'label': 'Same-war base coordinates', 'url': ref['url'], 'sha256': ref['sha256']})
    metadata = {'capabilities': capabilities(graph, events), 'era': era(source)}
    manifest_row.update(metadata)
    payload.update(metadata)
    diagnostics.update({'coverage': coverage, 'regions': len(regions), 'sites': len(sites),
                        'positionedSites': sum('x' in site for site in sites),
                        'mapRows': len(events), 'graphRows': len(graph),
                        'graphRowsWithMissing': sum(None in row for row in graph),
                        'graphIntervalsOverOneHour': [[a[0], b[0]] for a, b in zip(graph, graph[1:])
                                                      if b[0] - a[0] > 3600]})
    return manifest_row, payload, diagnostics


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n').encode('utf-8')


def build_corpus(sources, atlas):
    files = {}
    wars = []
    diagnostics = {}
    for source in sorted(sources, key=lambda source: (source['shard'], -source['war'])):
        try:
            row, payload, details = build_war(source, atlas)
        except ValueError as error:
            raise ValueError(f'{source["shard"]}-{source["war"]}: {error}') from error
        name = row['file']
        if name in files:
            raise ValueError(f'duplicate replay {name}')
        contents = files[name] = json_bytes(payload)
        wars.append(row)
        diagnostics[row['id']] = {**details, 'jsonBytes': len(contents)}
    if not wars:
        raise ValueError('no wars selected')
    shards = [{'id': id_, 'name': SHARDS[id_][0]} for id_ in sorted({war['shard'] for war in wars})]
    if set(AIRBORNE['introducedRegions']) - atlas.keys():
        raise ValueError('Airborne geography references unknown atlas regions')
    files['manifest.json'] = json_bytes({'schemaVersion': 1, 'shards': shards, 'wars': wars,
                                        'historicalGeography': {'airborne': AIRBORNE}})
    return files, diagnostics


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sources', type=Path, default=Path(__file__).with_name('replay-sources.json'))
    parser.add_argument('--output-dir', type=Path, default=ROOT / 'public/replay')
    parser.add_argument('--check', action='store_true', help='verify byte-for-byte regeneration without publishing')
    parser.add_argument('--diagnostics', type=Path, help='write non-browser coverage diagnostics here')
    args = parser.parse_args()
    sources = json.loads(args.sources.read_text())
    atlas = {r['id']: r for r in json.loads((ROOT / 'public/map/atlas.json').read_text())['regions']}
    files, diagnostics = build_corpus(sources, atlas)
    if args.check:
        expected = set(files)
        existing = {p.name for p in args.output_dir.glob('*.json')
                    if p.name == 'manifest.json' or re.fullmatch(r'(?:able|baker|charlie)-\d+\.json', p.name)}
        changed = sorted((expected ^ existing) | {name for name in expected & existing
                         if (args.output_dir / name).read_bytes() != files[name]})
        if changed:
            parser.exit(1, f'Replay data differs: {", ".join(changed)}\n')
    else:
        args.output_dir.mkdir(parents=True, exist_ok=True)
        for name, contents in files.items():
            (args.output_dir / name).write_bytes(contents)
    if args.diagnostics:
        args.diagnostics.parent.mkdir(parents=True, exist_ok=True)
        args.diagnostics.write_text(json.dumps(diagnostics, indent=2) + '\n')
    print(f'{len(diagnostics)} wars · {sum(len(data) for data in files.values()):,} JSON bytes')


if __name__ == '__main__':
    main()
