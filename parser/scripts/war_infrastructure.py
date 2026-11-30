#!/usr/bin/env python3
"""Refresh Able's capture-to-rebuild inputs, not local upgrade progress.

Live mode reads the official war and regional public map endpoints and the
FoxholeStats full current-war page. Run periodically; unavailable refreshes
replace, rather than carry over, the previous snapshot. Consumers should also
expire published snapshots if the job stops running.

Historical mode uses --as-of, --war (official JSON), --events (FoxholeStats
full saved HTML), optional --roster (industry-timing capture_spells.csv), and
an explicit --output. No live queries or use of the saved page's later map
state. Replay reports only assets visible in the log by the selected time.
"""

from __future__ import annotations

import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import csv
from dataclasses import dataclass
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from html import unescape
from http.client import HTTPException
import json
import math
from pathlib import Path
import re
import sys
from tempfile import NamedTemporaryFile
from time import monotonic, time
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[2]
PUBLIC = ROOT / 'public/war/infrastructure.json'
API = 'https://war-service-live.foxholeservices.com/api/worldconquest'
STATS = 'https://foxholestats.com/index.php?map=Conquest_Total&days=999&slim=1'
MAX_HTML = 24 * 1024 * 1024
MAX_JSON = 1024 * 1024
HTTP_TIMEOUT = 6
MAX_FEED_AGE = 20 * 60
MAX_MAP_AGE = 60 * 60
CLOCK_SLACK = 120
START_COVERAGE = 60 * 60
BUILD_SITE, SCORCHED = 4, 16
TEAMS = {'WARDENS', 'COLONIALS'}
BASE = {45: 'relic', 46: 'relic', 47: 'relic', 56: 'town', 57: 'town', 58: 'town'}
KINDS = {33: 'depot', 52: 'seaport', 88: 'aircraft-depot'}
TIER = {56: 1, 57: 2, 58: 3}
BUILD = {'Taken', 'Built'}
LOSS = {'Lost', 'Nuked', 'Reset'}
START = 'Under Construction'
INDUSTRY = ('depot', 'seaport')
# Names and image/icon codes are shared by FoxholeStats events and named map items.
SUFFIX = re.compile(r' (?:Town Base T[123]|Relic Base|Storage Facility|Storage Depot|Seaport|Aircraft Depot)$')
EVENT = re.compile(
    r"<li data-iconType='(\d+)' class='[^']*' title='\[(\d+)\]'>"
    r"<span class='\w+'><img src='images/MapIcons/cache/[^']+\.png'\s*/>([^<]*)</span>"
    r"<span class='\w+'>\s*Game Day (\d+),\s*"
    r"<span[^>]*class='time'>(\d+)</span>"
)
ACTION = re.compile(r'^(.*?) was (Taken|Built|Lost|Nuked|Reset|Under Construction|Upgraded to T[23]) by (\w+)$')
PAGE_WAR = re.compile(r'World Conquest\s+(\d+)\b([^<]*(?:<br\s*/?>[^<]*)?)', re.I)
STATE = re.compile(r'\bvar jsStates\s*=\s*(\[.*?\]);\s*\n')
REGION_ID = re.compile(r'[A-Za-z][A-Za-z0-9]{0,49}')


class Unavailable(Exception):
    def __init__(self, reason):
        super().__init__(reason)
        self.reason = reason


@dataclass(frozen=True)
class Event:
    ts: int
    id: int
    code: int
    region: str
    site: str
    verb: str
    actor: str

    @property
    def key(self):
        return self.ts, self.id


@dataclass(frozen=True)
class Marker:
    code: int
    team: str
    flags: int
    x: float
    y: float

    @property
    def operational(self):
        return self.team in TEAMS and not self.flags & (BUILD_SITE | SCORCHED)


def iso(ts):
    return datetime.fromtimestamp(ts, timezone.utc).isoformat(timespec='seconds').replace('+00:00', 'Z')


def payload(number, as_of, sites=(), reason=None, *, available=False):
    out = {'warNumber': number, 'asOf': iso(as_of), 'status': 'ok' if available else 'unavailable', 'sites': list(sites)}
    if reason:
        out['reason'] = reason
    return out


def war_interval(war):
    # Require all three fields explicitly; missing end/winner is not a live signal.
    number = war.get('warNumber')
    start = war.get('conquestStartTime')
    end = war.get('conquestEndTime')
    winner = war.get('winner')
    if (type(number) is not int or number < 1 or not isinstance(war.get('warId'), str) or not war['warId']
            or 'conquestStartTime' not in war or 'conquestEndTime' not in war
            or (start is not None and (type(start) is not int or start <= 0))
            or (end is not None and (type(end) is not int or start is None or end <= start))
            or winner not in TEAMS | {'NONE'}
            or (end is None and (winner in TEAMS or war.get('resistanceStartTime') is not None))):
        raise Unavailable('war-data-invalid')
    return start / 1000 if start is not None else None, end / 1000 if end is not None else None


def read_limited(path, max_bytes):
    with path.open('rb') as stream:
        data = stream.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise ValueError(f'{path}: file exceeds size limit')
    return data


def fetch(url, max_bytes):
    # Bound response sizes and keep a timeout even when the remote sends slowly.
    deadline = monotonic() + HTTP_TIMEOUT
    req = Request(url, headers={'User-Agent': 'foxhole-dashboard (Able infrastructure snapshot)', 'Accept-Encoding': 'identity'})
    with urlopen(req, timeout=HTTP_TIMEOUT) as response:
        if response.status != 200 or not response.headers.get('Date'):
            raise ValueError('missing upstream response metadata')
        date = parsedate_to_datetime(response.headers['Date']).timestamp()
        if not -CLOCK_SLACK <= time() - date <= MAX_FEED_AGE:
            raise ValueError('stale upstream response')
        blocks = []
        size = 0
        while (block := response.read1(65536)):
            size += len(block)
            if size > max_bytes or monotonic() > deadline:
                raise ValueError('upstream size/time limit exceeded')
            blocks.append(block)
        return b''.join(blocks)


def fetch_war():
    try:
        war = json.loads(fetch(f'{API}/war', MAX_JSON))
        war_interval(war)
        return war
    except (OSError, HTTPException, ValueError, TypeError, AttributeError) as err:
        raise Unavailable('war-source-unavailable') from err


def parse_page(page, number, start, as_of, *, replay=False):
    # The full current page displays the World Conquest number, unlike the
    # historical archive route. Reject unknown pages rather than guess war ID.
    banners = PAGE_WAR.findall(page)
    if {war for war, _ in banners} != {str(number)}:
        raise Unavailable('event-war-unverified')
    if not replay and any('resistance mode' in label.lower() for _, label in banners):
        raise Unavailable('war-completed')
    state = STATE.search(page)
    try:
        states = json.loads(state[1])
        total, = (row for row in states if row['mapName'] == 'Conquest_Total')
        updated = int(total['time'])
        if abs((int(total['day']) - 1) * 3600 - (updated - start)) > 3600:
            raise ValueError('invalid elapsed hour')
    except (ValueError, TypeError, KeyError, IndexError) as err:
        raise Unavailable('event-feed-unverified') from err
    if updated < as_of - (0 if replay else MAX_FEED_AGE) or (not replay and updated > as_of + CLOCK_SLACK):
        raise Unavailable('event-feed-stale')
    events = []
    seen = set()
    first = float('inf')
    for row in EVENT.finditer(page):
        code, eid, label, day, ts = row.groups()
        code, eid, day, ts = map(int, (code, eid, day, ts))
        if not start <= ts <= as_of or day <= 0 or abs((day - 1) * 3600 - (ts - start)) > 3600:
            continue
        first = min(first, ts)
        if eid in seen or code not in BASE and code not in KINDS:
            continue
        seen.add(eid)
        match = ACTION.fullmatch(' '.join(unescape(label).split()))
        if not match:
            continue
        what, verb, actor = match.groups()
        region, sep, name = what.partition(' - ')
        site = SUFFIX.sub('', name)
        if sep and site and site != name:
            events.append(Event(ts, eid, code, region, site, verb, actor.upper()))
    if first > start + START_COVERAGE:
        raise Unavailable('event-history-incomplete')
    return events, None if replay else states


def clean(events):
    """Discard short same-icon Taken/Lost region-flip echoes as in the timing model."""
    previous = {}
    dropped = set()
    ordered = sorted(events, key=lambda e: e.key)
    for event in ordered:
        prev = previous.get(event.code)
        if (prev and prev.verb in BUILD and event.verb == 'Lost' and event.actor == prev.actor
                and event.ts - prev.ts <= 120):
            dropped.update((prev.id, event.id))
        previous[event.code] = event
    return [e for e in ordered if e.id not in dropped]


def active_capture(series):
    """Last unbroken eligible hold (the original anchor survives tier changes)."""
    since = previous_owner = owner = None
    initial_neutral = bool(series and series[0].code not in {57, 58} and
                           series[0].verb in BUILD | {START} and series[0].actor in TEAMS)
    attempts = set()
    for index, e in enumerate(series):
        team = e.actor
        if e.verb in LOSS:
            if e.verb == 'Lost' and e.code in TIER:
                # Lost T1 and Upgraded to T2 sometimes describe one operation.
                nearby = [b for b in series[index + 1:index + 4] if b.ts <= e.ts + 120]
                if (any(TIER.get(b.code, 0) > TIER[e.code] and b.actor == team and
                        (b.verb.startswith('Upgraded') or b.verb in BUILD) for b in nearby)
                        and not any(b.actor in TEAMS - {team} for b in nearby)):
                    continue
            if previous_owner is None and team in TEAMS and team not in attempts:
                previous_owner = team
            attempts.discard(team)
            if team == owner or team == 'SOMEONE':
                owner = since = None
            continue
        if team not in TEAMS:
            continue
        if e.verb == START:
            attempts.add(team)
            if owner and team != owner:
                owner = since = None
        elif e.code in {57, 58} or e.verb.startswith('Upgraded'):
            if owner != team:
                since = None
            owner = previous_owner = team
            attempts.discard(team)
        elif e.verb in BUILD and owner != team:
            if previous_owner is None and initial_neutral:
                since = ('neutral', e)
            elif previous_owner is not None and previous_owner != team:
                since = ('flip', e)
            else:
                since = None  # Same-side retake or ambiguous initial ownership.
            owner = previous_owner = team
            attempts.clear()
    return since


def asset_state(series, cap):
    """Return (already usable at/after capture, latest event)."""
    owner = None
    prior_completion_or_loss = False
    construction = set()
    for e in series:
        if e.key >= cap.key:
            if owner == cap.actor or (e.verb in BUILD and e.actor == cap.actor):
                return True, series[-1]
            if (e.verb in LOSS and e.actor == cap.actor and not prior_completion_or_loss
                    and e.actor not in construction):
                # The initial friendly asset was already operating; only its loss was logged.
                return True, series[-1]
        if e.verb in BUILD:
            owner = e.actor
            construction.clear()
            prior_completion_or_loss = True
        elif e.verb in LOSS:
            if e.actor in {owner, 'SOMEONE'}:
                owner = None
            construction.discard(e.actor)
            prior_completion_or_loss = True
        elif e.verb == START:
            construction.add(e.actor)
    return owner == cap.actor, series[-1] if series else None


def roster_keys(path, before_war):
    kind_names = {'Storage Depot': 'depot', 'Seaport': 'seaport', 'Aircraft Depot': 'aircraft-depot'}
    keys = set()
    with path.open(newline='', encoding='utf-8') as handle:
        for row in csv.DictReader(handle):
            if int(row['war']) >= before_war:
                continue
            for kind in row['available_types'].split('; '):
                if kind in kind_names:
                    keys.add((name_key(row['region']), name_key(row['site']), kind_names[kind]))
    return keys


def name_key(s):
    return ' '.join(s.casefold().replace('’', "'").split())


def site_key(region, site):
    return name_key(region), name_key(site)


def marker(item):
    code, team, flags, x, y = (item[k] for k in ('iconType', 'teamId', 'flags', 'x', 'y'))
    if (type(code) is not int or team not in TEAMS | {'NONE'} or type(flags) is not int or flags < 0
            or not (0 <= x <= 1 and 0 <= y <= 1)):
        raise ValueError('invalid map item')
    return Marker(code, team, flags, x, y)


def named_markers(states):
    markers = defaultdict(lambda: defaultdict(list))
    for row in states:
        map_name, region, section = row['mapName'], row['displayName'], row['mapItems']
        if not section or not region or not REGION_ID.fullmatch(map_name):
            continue
        for item in section['mapItems']:
            if item['iconType'] not in BASE and item['iconType'] not in KINDS:
                continue
            name = item.get('name', '')
            site = SUFFIX.sub('', name)
            if site and name != site:
                markers[site_key(region, site)][map_name].append(marker(item))
    return markers


def find_candidates(events, start, as_of, *, markers=None, roster=None):
    """Pure point-in-time selection. None markers denotes event-only historical replay."""
    groups = defaultdict(list)
    for e in events:
        if start <= e.ts <= as_of:
            groups[site_key(e.region, e.site)].append(e)
    for key, rows in groups.items():
        rows = clean(rows)
        bases = {b: [e for e in rows if BASE.get(e.code) == b] for b in ('town', 'relic')}
        map_name = None
        map_items = []
        if markers is not None:
            regions = markers.get(key, {})
            if len(regions) != 1:
                continue
            map_name, map_items = next(iter(regions.items()))
        for base, base_events in bases.items():
            capture = active_capture(base_events)
            if not capture:
                continue
            cohort, cap = capture
            base_markers = [m for m in map_items if BASE.get(m.code) == base]
            if markers is not None and (len(base_markers) != 1 or not base_markers[0].operational
                                        or base_markers[0].team != cap.actor):
                continue
            for kinds in (INDUSTRY, ('aircraft-depot',)):
                if kinds == INDUSTRY and base != 'town':
                    continue
                if kinds != INDUSTRY and (all(bases.values()) or len({BASE[m.code] for m in map_items if m.code in BASE}) > 1):
                    continue  # Ambiguous parent for an airfield.
                asset_events = {kind: [e for e in rows if KINDS.get(e.code) == kind] for kind in kinds}
                assets = [m for m in map_items if KINDS.get(m.code) in kinds]
                status = {kind: asset_state(series, cap) for kind, series in asset_events.items()}
                # Industry is timed until the first operational depot OR seaport.
                if any(s[0] for s in status.values()) or any(m.operational and m.team == cap.actor for m in assets):
                    continue
                for kind in sorted(kinds):
                    latest = status[kind][1]
                    candidates = [m for m in assets if KINDS[m.code] == kind]
                    if markers is None:
                        if not latest or (roster is not None and (*key, kind) not in roster):
                            continue
                        if not ((latest.verb in LOSS and latest.actor in TEAMS) or
                                (latest.verb == START and latest.actor == cap.actor)):
                            continue
                        # A loss after this capture by the other side cannot validate
                        # the capture if the asset was explicitly built by that side meanwhile.
                        if any(e.key >= cap.key and e.verb in BUILD for e in asset_events[kind]):
                            continue
                    elif (len(candidates) != 1 or candidates[0].flags & SCORCHED or
                          (candidates[0].team != 'NONE' and not
                           (candidates[0].team == cap.actor and candidates[0].flags & BUILD_SITE))):
                        continue
                    site = {'region': cap.region, 'site': cap.site, 'faction': cap.actor,
                            'kind': kind, 'cohort': cohort, 'base': base, 'capturedAt': iso(cap.ts)}
                    yield site, map_name, base_markers + assets


def fetch_map(map_name, start):
    try:
        data = json.loads(fetch(f'{API}/maps/{map_name}/dynamic/public', MAX_JSON))
        updated = data['lastUpdated'] / 1000
        if updated < start or not -CLOCK_SLACK <= time() - updated <= MAX_MAP_AGE:
            return None
        return [marker(m) for m in data['mapItems'] if m['iconType'] in BASE or m['iconType'] in KINDS]
    except (OSError, HTTPException, ValueError, TypeError, KeyError, AttributeError):
        return None


def map_confirms(named, official):
    for old in named:
        # Exact source positions, with tolerance for JSON float rounding: never
        # substitute the closest structure to a town label.
        same = [m for m in official if m.code == old.code and math.hypot(m.x - old.x, m.y - old.y) < 0.00001]
        if len(same) != 1 or (same[0].team, same[0].flags) != (old.team, old.flags):
            return False
    return True


def site_order(site):
    return site['region'].casefold(), site['site'].casefold(), site['kind']


def refresh():
    number = None
    try:
        war = fetch_war()
        number = war['warNumber']
        start, end = war_interval(war)
        if end is not None:
            return payload(number, time(), reason='war-completed')
        if start is None or time() < start:
            return payload(number, time(), reason='war-not-started')
        try:
            page = fetch(STATS, MAX_HTML).decode('utf-8')
        except (OSError, HTTPException, ValueError) as err:
            raise Unavailable('event-source-unavailable') from err
        as_of = time()
        events, states = parse_page(page, number, start, as_of)
        try:
            markers = named_markers(states)
        except (AttributeError, ValueError, TypeError, KeyError) as err:
            raise Unavailable('named-map-invalid') from err
        if not markers:
            raise Unavailable('named-map-unavailable')
        candidates = list(find_candidates(events, start, as_of, markers=markers))
        maps = sorted({m for _, m, _ in candidates})
        if len(maps) > 64:
            raise Unavailable('region-limit-exceeded')
        with ThreadPoolExecutor(max_workers=8) as pool:
            official = dict(zip(maps, pool.map(lambda m: fetch_map(m, start), maps)))
        if fetch_war() != war:
            raise Unavailable('war-changed-during-refresh')
        sites = [site for site, m, items in candidates
                 if official[m] is not None and map_confirms(items, official[m])]
        partial = len(sites) != len(candidates)
        if partial and not sites:
            raise Unavailable('no-candidates-map-confirmed')
        return payload(number, time(), sorted(sites, key=site_order),
                       'partial-map-confirmation' if partial else None, available=True)
    except Unavailable as err:
        return payload(number, time(), reason=err.reason)


def replay(war, page, as_of, roster=None):
    start, end = war_interval(war)
    number = war['warNumber']
    if start is None or as_of < start or (end is not None and as_of >= end):
        return payload(number, as_of, reason='outside-conquest')
    try:
        events, _ = parse_page(page, number, start, as_of, replay=True)
        sites = [s for s, _, _ in find_candidates(events, start, as_of, roster=roster)]
        return payload(number, as_of, sorted(sites, key=site_order), 'historical-event-replay', available=True)
    except Unavailable as err:
        return payload(number, as_of, reason=err.reason)


def utc_timestamp(value):
    try:
        dt = datetime.fromisoformat(value)
        if dt.utcoffset() is not None:
            return dt.timestamp()
    except ValueError:
        pass
    raise argparse.ArgumentTypeError('use an ISO timestamp with a timezone offset (e.g. Z)')


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent, delete=False) as staged:
        temp = Path(staged.name)
        try:
            json.dump(data, staged, ensure_ascii=False, separators=(',', ':'))
            staged.write('\n')
            staged.close()
            temp.chmod(0o644)
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--as-of', type=utc_timestamp)
    parser.add_argument('--war', type=Path, help='official war JSON for replay')
    parser.add_argument('--events', type=Path, help='saved full FoxholeStats page for replay')
    parser.add_argument('--roster', type=Path, help='optional prior-war capture spells used to confirm replay site names')
    parser.add_argument('--output', type=Path, help=f'default live output: {PUBLIC.relative_to(ROOT)}')
    args = parser.parse_args()
    if args.as_of is not None:
        if not (args.war and args.events and args.output) or args.output.resolve() == PUBLIC.resolve():
            parser.error('replay requires --war, --events and --output outside the live feed')
        try:
            war = json.loads(read_limited(args.war, MAX_JSON))
            war_interval(war)
            roster = roster_keys(args.roster, war['warNumber']) if args.roster else None
            data = replay(war, read_limited(args.events, MAX_HTML).decode('utf-8'), args.as_of, roster)
        except (OSError, ValueError, TypeError, KeyError, AttributeError, Unavailable) as err:
            parser.error(str(err))
    else:
        if args.war or args.events or args.roster:
            parser.error('--war, --events and --roster require --as-of')
        data = refresh()
    output = args.output or PUBLIC
    write_json(output, data)
    print(f'{output}: {data["status"]}, {len(data["sites"])} sites ({data.get("reason", "verified")})', file=sys.stderr)


if __name__ == '__main__':
    main()
