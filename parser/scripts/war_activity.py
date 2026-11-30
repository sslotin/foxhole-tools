#!/usr/bin/env python3
"""Refresh the Able war clock and rolling per-hex deaths/hour.

Run about every ten minutes, keeping the private state file between runs. The
first run cannot infer an hour of deaths from lifetime totals. Offline replays
can instead use saved official war state and verified FoxholeStats charts.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from http.client import HTTPException
import json
from pathlib import Path
import re
import sys
import tempfile
import time
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / 'public/war/activity.json'
STATE = ROOT / 'tmp/war-activity/samples.json'
API = 'https://war-service-live.foxholeservices.com/api/worldconquest'
CHART_SOURCE = 'https://foxholestats.com/'
OFFICIAL_METHOD = 'official-war-report-counter-delta'
HISTORICAL_METHOD = 'foxholestats-regional-chart-counter-delta'
MINUTE = 60_000
MIN_WINDOW, WINDOW, MAX_WINDOW = (m * MINUTE for m in (45, 60, 80))
MIN_POLL = 5 * MINUTE
STALE_AFTER = 25 * MINUTE
CHART_LAG = 35 * MINUTE
MAX_REGIONS = 100
MAX_SAMPLES = 32
JSON_LIMIT = 256 * 1024
CHART_LIMIT = 4 * 1024 * 1024
REGION = re.compile(r'[A-Za-z][A-Za-z0-9]{0,63}')
CHART_WAR = re.compile(r'<option\b[^>]*\bselected=["\']selected["\'][^>]*>\s*WC(\d+)\s*</option>')
CHART_REGION = re.compile(r'window\.location\.href\s*=\s*"/index\.php\?map=([A-Za-z0-9]+)&days=')
CHART_MAPS = re.compile(r'\bdata-map="([A-Za-z0-9]+)"')
CHART_ROW = re.compile(r'data1\.addRow\(\[new Date\((\d{1,13})\),\s*(?:[^,\r\n]*,){4}\s*(\d{1,12})\s*,\s*(\d{1,12})\s*,')
API_ERRORS = (OSError, HTTPException, ValueError, KeyError)


class StaleResponse(ValueError):
    pass


def utc_ms():
    return time.time_ns() // 1_000_000


def iso(value):
    if value is None:
        return None
    precision = 'milliseconds' if value % 1000 else 'seconds'
    return datetime.fromtimestamp(value / 1000, timezone.utc).isoformat(timespec=precision).replace('+00:00', 'Z')


def nonnegative(value):
    return type(value) is int and 0 <= value < 10**13


def is_region(value):
    return (isinstance(value, str) and REGION.fullmatch(value)
            and not value.lower().startswith('homeregion'))


def war_fields(payload):
    if not isinstance(payload, dict):
        raise ValueError('missing war state')
    number, war_id = payload.get('warNumber'), payload.get('warId')
    start, end, resistance = (payload[key] for key in (
        'conquestStartTime', 'conquestEndTime', 'resistanceStartTime'))
    if (not nonnegative(number) or not number or not isinstance(war_id, str) or not war_id
            or any(t is not None and (not nonnegative(t) or not t) for t in (start, end, resistance))
            or end is not None and (start is None or end < start)
            or resistance is not None and (end is None or resistance < end)
            or end is None and payload.get('winner') in ('WARDENS', 'COLONIALS')):
        raise ValueError('invalid war state')
    return {'key': [war_id, number, start], 'number': number, 'start': start,
            'end': end, 'resistance': resistance}


def phase(war, now):
    if war['resistance'] is not None and now >= war['resistance']:
        return 'resistance'
    if war['end'] is not None and now >= war['end']:
        return 'ended'
    if war['start'] is None or now < war['start']:
        return 'scheduled'
    return 'active'


def get_json(path, clock=utc_ms):
    url = f'{API}/{path}'
    request = Request(url, headers={'Accept': 'application/json', 'User-Agent': 'Foxhole war activity dashboard/1.0'})
    with urlopen(request, timeout=4) as response:
        raw = response.read(JSON_LIMIT + 1)
        if len(raw) > JSON_LIMIT:
            raise ValueError('official response exceeded size limit')
        if int(response.headers.get('Age', '0')) * 1000 > 2 * MINUTE:
            raise StaleResponse(f'official response too old: {path}')
        if response.headers.get('Date'):
            date = parsedate_to_datetime(response.headers['Date']).timestamp() * 1000
            if clock() - date > 2 * MINUTE:
                raise StaleResponse(f'official response too old: {path}')
        return json.loads(raw)


def report_counts(report):
    if not isinstance(report, dict):
        raise ValueError('missing map report')
    counts = [report.get(key) for key in ('wardenCasualties', 'colonialCasualties', 'dayOfWar')]
    if not all(map(nonnegative, counts)):
        raise ValueError('invalid report counters')
    return counts


def collect_maps(get):
    maps = get('maps')
    if not isinstance(maps, list) or not 0 < len(maps) <= MAX_REGIONS:
        raise ValueError('invalid official map list')
    regions = sorted({name for name in maps if is_region(name)})
    if not regions:
        raise ValueError('no eligible official maps')

    def fetch(name):
        try:
            return name, report_counts(get(f'warReport/{name}')), None
        except API_ERRORS as error:
            return name, None, error

    with ThreadPoolExecutor(max_workers=12) as pool:
        reports = list(pool.map(fetch, regions))
    counts = {name: count for name, count, _ in reports if count is not None}
    failures = {name: error for name, _, error in reports if error is not None}
    return regions, counts, failures


def valid_samples(state, war, now):
    if not isinstance(state, dict) or state.get('war') != war['key'] or not isinstance(state.get('samples'), list):
        return []
    by_time = {}
    for item in state['samples'][-MAX_SAMPLES:]:
        if not isinstance(item, dict):
            continue
        stamp, counts = item.get('time'), item.get('counts')
        if not nonnegative(stamp) or not war['start'] <= stamp <= now or not isinstance(counts, dict):
            continue
        by_time[stamp] = {'time': stamp, 'counts': {
            region: values for region, values in counts.items() if is_region(region)
            and isinstance(values, list) and len(values) == 3 and all(map(nonnegative, values))
        }}
    return [by_time[stamp] for stamp in sorted(by_time)]


def payload(war, as_of, status, method=OFFICIAL_METHOD):
    return {'shard': 'Able', 'warNumber': war['number'] if war else None,
            'startTime': iso(war['start']) if war else None, 'endTime': iso(war['end']) if war else None,
            'asOf': iso(as_of), 'warStatus': phase(war, as_of) if war else 'unavailable',
            'casualties': [], 'coverage': {'status': status, 'method': method,
                'unit': 'deaths/hour', 'windowStart': None, 'windowEnd': None, 'windowMinutes': None,
                'expectedRegions': None, 'measuredRegions': 0}}


def interval(samples, latest):
    return min((sample for sample in samples if MIN_WINDOW <= latest - sample['time'] <= MAX_WINDOW),
               key=lambda sample: (abs(latest - sample['time'] - WINDOW), sample['time']), default=None)


def rate(region, first, last, elapsed):
    return {'region': region, 'warden': round((last[0] - first[0]) * WINDOW / elapsed, 1),
            'colonial': round((last[1] - first[1]) * WINDOW / elapsed, 1)}


def apply_measurements(result, rows, start, end, expected, excluded):
    result['casualties'] = sorted(rows, key=lambda row: row['region'])
    result['coverage'].update(status=('ok' if len(rows) == expected else 'partial' if rows else 'unavailable'),
                              windowStart=iso(start), windowEnd=iso(end),
                              windowMinutes=round((end - start) / MINUTE, 2),
                              measuredRegions=len(rows), expectedRegions=expected, excluded=excluded)


def measure_live(result, samples, regions, failures):
    latest = samples[-1]
    current_time = latest['time']
    previous = interval(samples[:-1], current_time)
    coverage = result['coverage']
    coverage.update(expectedRegions=len(regions), sampleTime=iso(current_time))
    if not previous:
        coverage['status'] = ('stale' if current_time - samples[0]['time'] > MAX_WINDOW else 'warming-up')
        return
    rows, excluded = [], {}
    window = [sample for sample in samples if previous['time'] <= sample['time'] <= current_time]
    for name in regions:
        first, last = previous['counts'].get(name), latest['counts'].get(name)
        if first is None or last is None:
            excluded[name] = 'stale' if isinstance(failures.get(name), StaleResponse) else 'missing'
            continue
        observed = [sample['counts'][name] for sample in window if name in sample['counts']]
        if any(any(a > b for a, b in zip(old, new)) for old, new in zip(observed, observed[1:])):
            excluded[name] = 'counter-reset'
            continue
        rows.append(rate(name, first, last, current_time - previous['time']))
    apply_measurements(result, rows, previous['time'], current_time, len(regions), excluded)
    if excluded and all(reason == 'stale' for reason in excluded.values()):
        coverage['status'] = 'partial' if rows else 'stale'


def live(get, state, previous_output=None, clock=utc_ms):
    """Collect one snapshot; do not mix readings across war identity/phase."""
    def unavailable(error):
        result = payload(None, None, 'stale' if isinstance(error, StaleResponse) else 'unavailable')
        if isinstance(previous_output, dict) and previous_output.get('historical') is not True:
            for key in ('warNumber', 'startTime', 'endTime', 'asOf'):
                result[key] = previous_output.get(key)
        result['checkedAt'] = iso(clock())
        return result, state

    try:
        war = war_fields(get('war'))
    except API_ERRORS as error:
        return unavailable(error)
    now = clock()
    status = phase(war, now)
    if status != 'active':
        return payload(war, now, status), {}
    samples = valid_samples(state, war, now)
    if samples and now - samples[-1]['time'] < MIN_POLL and isinstance(previous_output, dict):
        coverage = previous_output.get('coverage')
        if (previous_output.get('warNumber') == war['number'] and previous_output.get('warStatus') == 'active'
                and previous_output.get('startTime') == iso(war['start'])
                and isinstance(coverage, dict) and coverage.get('method') == OFFICIAL_METHOD
                and coverage.get('sampleTime') == iso(samples[-1]['time'])):
            return {**previous_output, 'asOf': iso(now)}, state

    try:
        regions, counts, failures = collect_maps(get)
    except API_ERRORS as error:
        return payload(war, now, 'stale' if isinstance(error, StaleResponse) else 'unavailable'), state
    sample_time = (now + clock()) // 2
    try:
        confirmed = war_fields(get('war'))
    except API_ERRORS as error:
        return unavailable(error)
    checked = clock()
    confirmed_status = phase(confirmed, checked)
    if confirmed_status != 'active':
        return payload(confirmed, checked, confirmed_status), {}
    if confirmed['key'] != war['key']:
        return payload(confirmed, checked, 'warming-up'), {}
    if checked - sample_time > STALE_AFTER or not counts:
        status = 'stale' if counts or all(isinstance(e, StaleResponse) for e in failures.values()) else 'unavailable'
        result = payload(confirmed, checked, status)
        result['coverage']['expectedRegions'] = len(regions)
        return result, state

    result = payload(confirmed, checked, 'warming-up')
    result['coverage']['maxAgeMinutes'] = STALE_AFTER // MINUTE
    samples = [s for s in samples if s['time'] < sample_time]
    samples.append({'time': sample_time, 'counts': counts})
    measure_live(result, samples, regions, failures)
    retained = [sample for sample in samples if sample_time - sample['time'] <= MAX_WINDOW + 2 * MIN_POLL]
    return result, {'war': confirmed['key'], 'samples': retained[-MAX_SAMPLES:]}


def read_bounded(path, limit):
    with path.open('rb') as stream:
        raw = stream.read(limit + 1)
    if len(raw) > limit:
        raise ValueError(f'file exceeded size limit: {path}')
    return raw


def read_json(path, default=None):
    try:
        return json.loads(read_bounded(path, JSON_LIMIT))
    except (OSError, ValueError):
        return default


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf8', dir=path.parent, delete=False) as stream:
        pending = Path(stream.name)
        try:
            json.dump(data, stream, ensure_ascii=False, separators=(',', ':'))
            stream.write('\n')
            stream.close()
            pending.chmod(0o644)
            pending.replace(path)
        finally:
            pending.unlink(missing_ok=True)


def read_regional_chart(text, region, war, cutoff):
    header = CHART_WAR.search(text)
    selected = CHART_REGION.search(text)
    if not (header and int(header[1]) == war['number'] and selected and selected[1] == region
            and "data1.addColumn('number', 'Warden Casualties');//5" in text
            and "data1.addColumn('number', 'Collie Casualties');//6" in text):
        raise ValueError('unverified region, war or chart columns')
    rows = {}
    for stamp, warden, colonial in CHART_ROW.findall(text):
        stamp = int(stamp)
        if war['start'] <= stamp <= cutoff:
            counts = [int(warden), int(colonial)]
            if stamp in rows and rows[stamp] != counts:
                raise ValueError('conflicting chart rows')
            rows[stamp] = counts
    if not rows or min(rows) - war['start'] > 2 * WINDOW:
        raise ValueError('chart does not cover official war start')
    samples = [{'time': stamp, 'counts': rows[stamp]} for stamp in sorted(rows)]
    return {name for name in CHART_MAPS.findall(text) if is_region(name)}, samples


def replay(war, cutoff, charts):
    status = phase(war, cutoff)
    result = payload(war, cutoff, 'unavailable' if status == 'active' else status, HISTORICAL_METHOD)
    result.update(historical=True, sources={'clock': f'{API}/war', 'casualties': CHART_SOURCE})
    # A completed war's endpoint is not yet known at a replay instant during play.
    if result['endTime'] is not None and war['end'] > cutoff:
        result['endTime'] = None
    if status != 'active':
        return result
    maps, observed, excluded = set(), {}, {}
    for path in sorted(charts.glob('*.html')):
        name = path.stem
        if not is_region(name) or not (name.endswith('Hex') or name == 'MarbanHollow'):
            continue
        try:
            chart_maps, samples = read_regional_chart(read_bounded(path, CHART_LIMIT).decode('utf8'), name, war, cutoff)
        except (ValueError, OSError):
            excluded[name] = 'missing-or-unverified'
            continue
        maps.update(chart_maps)
        latest = samples[-1]
        if cutoff - latest['time'] > CHART_LAG:
            excluded[name] = 'stale'
            continue
        first = interval(samples[:-1], latest['time'])
        if first is None:
            excluded[name] = 'missing-baseline'
            continue
        window = [sample['counts'] for sample in samples if sample['time'] >= first['time']]
        if any(any(a > b for a, b in zip(old, new)) for old, new in zip(window, window[1:])):
            excluded[name] = 'counter-reset'
            continue
        observed[name] = (first, latest)
    maps.update(observed)
    if not observed:
        if excluded and all(reason == 'stale' for reason in excluded.values()):
            result['coverage']['status'] = 'stale'
        result['coverage'].update(expectedRegions=len(maps) or None, excluded=excluded)
        return result
    # A single exact period keeps the rates comparable across the displayed regions.
    periods = [(first['time'], last['time']) for first, last in observed.values()]
    start, end = max(set(periods), key=lambda period: (periods.count(period), period[1], period[0]))
    rows = []
    for name, (first, last) in observed.items():
        if (first['time'], last['time']) == (start, end):
            rows.append(rate(name, first['counts'], last['counts'], end - start))
        else:
            excluded[name] = 'different-chart-window'
    for name in sorted(maps - observed.keys()):
        excluded.setdefault(name, 'missing-or-unverified')
    apply_measurements(result, rows, start, end, len(maps), excluded)
    return result


def parse_timestamp(value):
    parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if parsed.utcoffset() is None:
        raise ValueError('replay timestamp must include a UTC offset')
    return round(parsed.timestamp() * 1000)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, help='feed path (default: public/war/activity.json)')
    parser.add_argument('--state', type=Path, default=STATE, help='private rolling counter samples')
    parser.add_argument('--replay-at', help='replay as-of time with UTC offset')
    parser.add_argument('--replay-war', type=Path, help='saved official Able /war response')
    parser.add_argument('--replay-charts', type=Path, help='saved FoxholeStats pages named by official map ID')
    args = parser.parse_args(argv)
    output = args.output or OUTPUT
    if output.resolve() == args.state.resolve():
        parser.error('output and private state must use different paths')
    if args.replay_at or args.replay_war or args.replay_charts:
        if not (args.replay_at and args.replay_war and args.replay_charts and args.output
                and output.resolve() != OUTPUT.resolve()):
            parser.error('replay requires --replay-at, --replay-war, --replay-charts and a separate --output')
        try:
            result = replay(war_fields(read_json(args.replay_war)), parse_timestamp(args.replay_at), args.replay_charts)
        except (ValueError, KeyError) as error:
            parser.error(str(error))
    else:
        state = read_json(args.state, {})
        result, new_state = live(get_json, state, read_json(output))
        if new_state != state:
            write_json(args.state, new_state)
    write_json(output, result)
    coverage = result['coverage']
    print(f"Able WC{result['warNumber']}: {result['warStatus']} as of {result['asOf']}; "
          f"casualties {coverage['status']} ({coverage['measuredRegions']}/{coverage['expectedRegions']} regions)")
    return 0


if __name__ == '__main__':
    sys.exit(main())
