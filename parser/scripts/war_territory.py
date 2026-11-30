#!/usr/bin/env python3
"""Build Able territory trajectories and refresh an as-of territory snapshot."""
from __future__ import annotations

import argparse
from bisect import bisect_right
import gzip
import json
from pathlib import Path
import re
from urllib.request import Request, urlopen

from war_activity import API_ERRORS, ROOT, get_json, iso, parse_timestamp, phase, utc_ms, war_fields, write_json

ARCHIVE = ROOT / 'parser/data/war-territory.json.gz'
PLOT = ROOT / 'src/war-dashboard/territory-history.json'
OUTPUT = ROOT / 'public/war/territory.json'
URL = 'https://foxholestats.com/index.php?map=Conquest_Total&days=999'
MAX_BYTES = 16 * 1024 * 1024
MAX_GAP = 35 * 60_000
HOUR = 3_600_000
OPENING = 6 * HOUR
SCHEMA = 1
ROW = re.compile(r"data1\.addRow\(\[new Date\((\d{13})\),[^,\r\n]*,[^,\r\n]*,\s*(\d{1,5})\s*,\s*(\d{1,5})\s*,")
SELECTED = re.compile(r"<option\b[^>]*\bselected=['\"]selected['\"][^>]*>\s*WC(\d+)\**\s*</option>")
MAP = re.compile(r'window\.location\.href\s*=\s*"/index\.php\?map=Conquest_Total&days=')


def bounded_chart(stream):
    data = stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError('FoxholeStats chart exceeded size limit')
    return data.decode('utf8', errors='replace')


def file_chart(path):
    with path.open('rb') as stream:
        return bounded_chart(stream)


def live_chart():
    with urlopen(Request(URL, headers={'User-Agent': 'Foxhole war territory dashboard/1.0'}), timeout=8) as response:
        return bounded_chart(response)


def chart_rows(text, number, cutoff=None, end=None):
    selected = SELECTED.search(text)
    if not (selected and int(selected[1]) == number and MAP.search(text)
            and "data1.addColumn('number', 'Warden Captures');//3" in text
            and "data1.addColumn('number', 'Collie Captures');//4" in text):
        raise ValueError(f'unverified Able Conquest_Total chart for WC{number}')
    limit = min(t for t in (end, cutoff, float('inf')) if t is not None)
    values = {}
    for row in ROW.finditer(text):
        stamp, warden, colonial = map(int, row.groups())
        if stamp <= limit:
            values[stamp] = (warden, colonial)
    return [(t, *values[t]) for t in sorted(values)]


def capture_series(rows):
    """Retain the raw clock; availability is evaluated using no later rows."""
    peak = 0
    valid = []
    for stamp, warden, colonial in rows:
        total = warden + colonial
        peak = max(peak, total)
        # A full-war peak can misclassify legitimate later changes in the denominator.
        opening = stamp - rows[0][0] <= OPENING
        valid.append((stamp, warden, colonial, total > 0 and (not opening or total * 100 >= peak * 98)))
    return valid


def observation_at(rows, target, *, require_reached=True):
    if not rows or require_reached and rows[-1][0] < target:
        return None
    index = bisect_right(rows, target, key=lambda row: row[0]) - 1
    if index < 0:
        return None
    stamp, warden, colonial, valid = rows[index]
    if not valid or target - stamp > MAX_GAP:
        return None
    return warden, colonial


def plot_points(rows):
    """Last observation in each display bin; rank queries use full precision."""
    if not rows:
        return []
    first = rows[0][0]
    points = []
    old_bucket = None
    previous = None
    for stamp, warden, colonial in rows:
        valid = warden + colonial > 0
        if not valid or previous is not None and stamp - previous > MAX_GAP:
            if points and points[-1] is not None:
                points.append(None)
            old_bucket = None
        if valid:
            elapsed = stamp - first
            bucket = elapsed // (HOUR // 2 if elapsed < 72 * HOUR else 6 * HOUR)
            bucket = (elapsed < 72 * HOUR, bucket)
            point = [elapsed // 1000, round(10000 * warden / (warden + colonial))]
            if bucket == old_bucket:
                points[-1] = point
            else:
                points.append(point)
            old_bucket = bucket
        previous = stamp
    if points and points[-1] is None:
        points.pop()
    return points


def compare(target, charts, age, history_through):
    below = tied = n = ended_before = missing = 0
    for raw in charts:
        if not raw:
            missing += 1
            continue
        target_stamp = raw[0][0] + age
        if raw[-1][0] < target_stamp:
            ended_before += 1
            continue
        obs = observation_at(capture_series(raw), target_stamp)
        if obs is None:
            missing += 1
            continue
        warden, colonial = obs
        # Exact rational equality, not a comparison of rounded display percentages.
        difference = warden * sum(target) - target[0] * (warden + colonial)
        below += difference < 0
        tied += difference == 0
        n += 1
    return {'ageSeconds': age // 1000, 'historyThroughWar': history_through,
            'n': n, 'below': below, 'tied': tied, 'endedOrUnobservedBeforeAge': ended_before,
            'missingAtAge': missing, 'percentile': 100 * (below + tied / 2) / n if n else None}


def snapshot(war, now, archive, get_chart):
    number = war['number']
    status = phase(war, now)
    result = {'schema': SCHEMA, 'asOf': iso(now), 'warNumber': number, 'warStatus': status,
              'status': 'inactive', 'point': None, 'series': [], 'sameAge': None, 'vsOpenings': None}
    if status != 'active':
        return result
    try:
        # Clamp before any quality filtering, plotting, or rank calculation.
        rows = chart_rows(get_chart(), number, now)
    except API_ERRORS:
        rows = []
    if not rows or not war['start'] - HOUR <= rows[0][0] <= war['start'] + 3 * HOUR:
        return dict(result, status='unavailable')
    stamp = rows[-1][0]
    counts = observation_at(capture_series(rows), stamp)
    result.update(status='stale' if now - stamp > MAX_GAP else 'unavailable',
                  series=plot_points(rows), chartStart=iso(rows[0][0]))
    if not counts or stamp < war['start'] or now - stamp > MAX_GAP:
        return result
    age = stamp - rows[0][0]
    earlier = []
    history_through = max((i for i in archive if i < number), default=0)
    for i in range(1, history_through + 1):
        raw = archive.get(i, [])
        # An entire reference war must already be historical at the replay cutoff.
        earlier.append(raw if raw and raw[-1][0] < war['start'] else [])
    result.update(status='ok', point={'observedAt': iso(stamp), 'ageSeconds': age // 1000,
                                     'warden': counts[0], 'colonial': counts[1]},
                  sameAge=compare(counts, earlier, age, history_through),
                  vsOpenings=compare(counts, earlier, OPENING, history_through))
    return result


def build_archive(directory, ended_chart, ended_war):
    archive = {}
    for file in sorted(directory.glob('WC*.html')):
        if re.fullmatch(r'WC\d+', file.stem):
            number = int(file.stem[2:])
            rows = chart_rows(file_chart(file), number)
            if rows:
                archive[number] = rows
    if ended_chart:
        war = war_fields(json.loads(ended_war.read_text()))
        if not war['end'] or war['end'] > utc_ms():
            raise ValueError('appended war must have officially ended')
        rows = chart_rows(file_chart(ended_chart), war['number'], end=war['end'])
        if not rows or not war['start'] - HOUR <= rows[0][0] <= war['start'] + 3 * HOUR:
            raise ValueError('missing or mismatched ended war chart')
        archive[war['number']] = rows
    if not archive:
        raise ValueError('no historical chart observations')
    packed = {}
    plot = {}
    for number, rows in sorted(archive.items()):
        first = rows[0][0]
        packed[number] = [first, [[t - first, w, c] for t, w, c in rows]]
        plot[number] = [rows[-1][0], plot_points(rows)]
    return packed, plot


def read_archive(path):
    with gzip.open(path, 'rt') as file:
        archive = json.load(file)
    return {int(n): [(first + dt, w, c) for dt, w, c in rows] for n, (first, rows) in archive.items()}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=OUTPUT)
    parser.add_argument('--archive', type=Path, default=ARCHIVE, help='compact ranking archive')
    parser.add_argument('--build-archive', type=Path, metavar='CHART_DIR', help='directory of archived WC<number>.html charts')
    parser.add_argument('--plot-output', type=Path, default=PLOT)
    parser.add_argument('--ended-chart', type=Path, help='append a verified chart for a recently ended war')
    parser.add_argument('--ended-war', type=Path, help='saved official state to bound --ended-chart')
    parser.add_argument('--replay-at', help='as-of timestamp with UTC offset')
    parser.add_argument('--replay-war', type=Path, help='saved official war state')
    parser.add_argument('--replay-chart', type=Path, help='saved FoxholeStats Conquest_Total page')
    args = parser.parse_args(argv)
    try:
        if args.build_archive:
            if bool(args.ended_chart) != bool(args.ended_war):
                parser.error('--ended-chart and --ended-war are required together')
            packed, plot = build_archive(args.build_archive, args.ended_chart, args.ended_war)
            args.archive.parent.mkdir(parents=True, exist_ok=True)
            args.archive.write_bytes(gzip.compress(json.dumps(packed, separators=(',', ':')).encode(), mtime=0))
            write_json(args.plot_output, plot)
            print(f'Able: {len(packed)} historical wars')
            return
        archive = read_archive(args.archive)
        if args.replay_at or args.replay_war or args.replay_chart:
            if not (args.replay_at and args.replay_war and args.replay_chart and args.output.resolve() != OUTPUT):
                parser.error('replay requires --replay-at, --replay-war, --replay-chart and a separate --output')
            war = war_fields(json.loads(args.replay_war.read_text()))
            now = parse_timestamp(args.replay_at)
            result = snapshot(war, now, archive, lambda: file_chart(args.replay_chart))
            if result['status'] != 'ok':
                parser.error(f'no usable replay territory: {result["status"]}')
        else:
            war = war_fields(get_json('war'))
            result = snapshot(war, utc_ms(), archive, live_chart)
        write_json(args.output, result)
        print(f'Able WC{result["warNumber"]}: territory {result["status"]} as of {result["asOf"]}')
    except API_ERRORS as error:
        parser.error(str(error))


if __name__ == '__main__':
    main()
