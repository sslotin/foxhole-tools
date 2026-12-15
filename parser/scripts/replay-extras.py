#!/usr/bin/env python3
"""Derive small chart, historical research and regional overlays offline."""
import argparse
from collections import defaultdict
import csv
from hashlib import sha256
import json
from pathlib import Path
import re
from statistics import NormalDist, mean, stdev
from war_forecast_bands import band, hours, TRACKS

ROOT = Path(__file__).resolve().parents[2]
FIRST_DONOR, LAST_DONOR = 108, 126
MAX_REGION_INPUT = 3 * 1024 * 1024


def comparison(wars):
    out = {}
    for w in wars:
        start = w['graph'][0][0]
        rows = []
        # One observed point per 3 h; preserve missing intervals, including explicit nulls.
        for t, a, b, _, _ in w['graph']:
            y = round(1000 * a / (a + b)) if a is not None and b is not None and a + b else None
            age = t - start
            if not rows or y is None or rows[-1][1] is None or age // 10800 != rows[-1][0] // 10800:
                rows.append([age, y])
        out[w['id']] = rows
    return out


def timing(sample):
    values = list(sample)
    return {**band(values), 'sd': round(stdev(values), 3) if len(values) >= 2 else None}


def absolute_timing(sample):
    values = list(sample)
    mu = mean(values)
    # Sample standard deviation (n−1), matching NormalDist.from_samples.
    sigma = stdev(values) if len(values) > 1 else 0
    normal = NormalDist(mu, sigma)
    fitted = {f'p{p}': round(normal.inv_cdf(p / 100) if sigma else mu, 3) for p in (5, 50, 95)}
    return {**timing(values), 'fitted': fitted}


def historical_tech(rows):
    times = defaultdict(dict)
    for row in rows:
        war, track, tier = int(row['war']), TRACKS.get(row['track']), int(row['tier'])
        elapsed = hours(row['elapsed_hours'])
        if FIRST_DONOR <= war <= LAST_DONOR and track and row['status'] == 'ok' and elapsed is not None:
            prior = times[track, tier].setdefault(war, elapsed)
            if prior != elapsed:
                raise ValueError(f'conflicting {track} row {tier} time in WC{war}')
    return [dict(track=track, tier=tier, **absolute_timing(d.values()), previous=timing(
        h - prior[war] for war, h in d.items() if war in prior and prior[war] <= h
    ) if (prior := times.get((track, tier - 1))) else None) for (track, tier), d in sorted(times.items())]


def tech_starts(sources, wars, root=ROOT):
    clock = {}
    for source in sources:
        id_ = f'{source["shard"]}-{source["war"]}'
        start = source.get('startMs')
        war = wars.get(id_)
        evidence = source.get('startEvidence')
        if not (war and source['shard'] == 'able' and source['war'] > LAST_DONOR and evidence):
            continue
        raw = (root / evidence['archive']).read_bytes()
        if sha256(raw).hexdigest() != evidence['sha256']:
            raise ValueError(f'{id_}: exact start source hash mismatch')
        recorded = json.loads(raw)
        if (type(start) is not int or start <= 0 or (start + 999) // 1000 > war['startAt']
                or recorded.get('warNumber') != source['war'] or recorded.get('conquestStartTime') != start
                or evidence['url'] != 'https://war-service-live.foxholeservices.com/api/worldconquest/war'):
            raise ValueError(f'{id_}: exact start does not match the replay and its Able War API capture')
        clock[id_] = start
    return clock


def regional_rows(page, region, war, expected, fields):
    if f'window.location.href = "/index.php?map={region}&days=' not in page or \
       re.findall(r"<option selected='selected' value='WC\d+'>(WC\d+)\**</option>", page) != [f'WC{war}'] or \
       "<a class='active' href=\"https://foxholestats.com/\">ABLE" not in page:
        raise ValueError(f'{region}: page does not match Able #{war}')
    columns = re.findall(r"data1\.addColumn\('number', '([^']+)'\);", page)
    if columns[:8] != ['Warden Players', 'Collie Players', 'Warden Captures', 'Collie Captures',
                       'Warden Casualties', 'Collie Casualties', 'Warden Casualty Rate', 'Collie Casualty Rate']:
        raise ValueError(f'{region}: unknown chart columns')
    by_time = {}
    for raw, rest in re.findall(r'data1\.addRow\(\[new Date\((\d+)\),([^\r\n]{1,2048}?)\]\);', page):
        t, subseconds = divmod(int(raw), 1000)
        if t not in expected:
            continue
        cols = rest.split(',')
        if subseconds or len(cols) < 10 or t in by_time:
            raise ValueError(f'{region}: malformed or duplicate row')
        values = [cols[i].strip() for i in fields]
        if any(not (s.isascii() and s.isdecimal()) and s not in ('', 'null') for s in values):
            raise ValueError(f'{region}: invalid chart figure')
        by_time[t] = [t, *[int(s) if s not in ('', 'null') else None for s in values]]
    # Outage rows (both aggregate counts null) may be absent from region charts.
    # Ignore all unmatched samples, including later rows of a partial replay.
    out = []
    for t, counts in expected.items():
        if counts == [None, None]:
            out.append([t] + [None] * len(fields))
        elif t in by_time:
            out.append(by_time[t])
        else:
            raise ValueError(f'{region}: no observation at aggregate sample {t}')
    return out


def write(path, result):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(result, ensure_ascii=False, separators=(',', ':')) + '\n')


def regional_overview(war_id, times, regional):
    return {'war': war_id, 'times': list(times),
            'regions': {region: [row[1:] for row in rows] for region, rows in regional.items()}}


def regional_archive(war, regions, archive, fields, counts_slice):
    id_, number = war['id'], war['war']
    if war['shard'] != 'able':
        raise ValueError(f'{id_}: regional source contract is verified for Able only')
    expected = {r[0]: r[counts_slice] for r in war['graph']}
    if not expected or sorted(expected) != [r[0] for r in war['graph']]:
        raise ValueError(f'{id_}: aggregate samples not strictly increasing')
    hashes, regional = {}, {}
    for region in regions:
        with (archive / f'{region}.html').open('rb') as f:
            content = f.read(MAX_REGION_INPUT + 1)
        if len(content) > MAX_REGION_INPUT:
            raise ValueError(f'{id_}/{region}: archive page exceeds input budget')
        rows = regional_rows(content.decode(), region, number, expected, fields)
        hashes[region] = sha256(content).hexdigest()
        regional[region] = rows
    source = {'war': id_, 'url': f'https://foxholestats.com/index.php?map={{id}}&days=WC{number}', 'sha256': hashes}
    return source, expected, regional


def regional_bundle(war, regions, archive):
    id_ = war['id']
    source, expected, regional = regional_archive(war, regions, archive, (4, 5, 6, 8), slice(3, 5))
    for i, (t, counts) in enumerate(expected.items()):
        if counts == [None, None]:
            continue
        for column, count in enumerate(counts, 1):
            values = [rows[i][column] for rows in regional.values()]
            if any(v is None for v in values) or sum(values) != count:
                raise ValueError(f'{id_}/{t}: regional casualty reports do not match aggregate')
    return source, regional_overview(id_, expected, regional), regional


def verify_control(war_id, expected, regional):
    for i, (t, counts) in enumerate(expected.items()):
        if counts == [None, None]:
            continue
        pairs = [rows[i][1:] for rows in regional.values()]
        if any(None in pair for pair in pairs):
            raise ValueError(f'{war_id}/{t}: incomplete regional control')
        totals = list(map(sum, zip(*pairs)))
        if totals == counts:
            continue
        # The opening WC137 charts disagree. No evidence identifies which regions are wrong.
        if (war_id, t, counts, totals) != ('able-137', 1783442521, [157, 158], [191, 187]):
            raise ValueError(f'{war_id}/{t}: regional control {totals} does not match aggregate {counts}')
        for rows in regional.values():
            rows[i] = [t, None, None]


def generate_control(replay, archive, output):
    regions = [r['id'] for r in load(ROOT / 'public/map/atlas.json')['regions']]
    result = {region: {} for region in regions}
    for number in range(135, 143):
        id_ = f'able-{number}'
        war = load(replay / f'{id_}.json')
        published = replay / 'regions' / id_
        overview = load(published / 'overview.json')
        if (war['id'] != id_ or war['war'] != number or overview['war'] != id_
                or set(overview['regions']) != set(regions)
                or overview['times'] != [r[0] for r in war['graph']]):
            raise ValueError(f'{id_}: regional overview does not match replay')
        source, expected, regional = regional_archive(war, regions, archive / id_, (2, 3), slice(1, 3))
        if source != load(published / 'sources.json'):
            raise ValueError(f'{id_}: local regional archive bytes differ from the pinned sources')
        verify_control(id_, expected, regional)
        for region, rows in regional.items():
            result[region][id_] = rows
    for region, wars in result.items():
        write(output / 'regions/control' / f'{region}.json', {'schemaVersion': 1, 'id': region, 'wars': wars})


def load(path):
    return json.loads(path.read_text())


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--replay-dir', type=Path, default=ROOT / 'public/replay')
    p.add_argument('--replay-sources', type=Path, default=Path(__file__).with_name('replay-sources.json'))
    p.add_argument('--regions', type=Path, help='local archive root containing <war id>/<region id>.html directories')
    p.add_argument('--control-only', action='store_true', help='derive only pinned WC135–142 regional control')
    p.add_argument('--output-dir', type=Path, default=ROOT / 'public/replay')
    args = p.parse_args()
    if args.control_only:
        if not args.regions:
            p.error('--control-only requires --regions')
        generate_control(args.replay_dir, args.regions, args.output_dir)
        return
    wars = {w['id']: load(args.replay_dir / w['file']) for w in load(args.replay_dir / 'manifest.json')['wars']}
    with (ROOT / 'tmp/warden-tech/unlocks.csv').open() as f:
        write(args.output_dir / 'comparison.json', {'series': comparison(wars.values()),
              'wardenTech': {'donorRange': [FIRST_DONOR, LAST_DONOR], 'rows': historical_tech(csv.DictReader(f)),
                             'startsMs': tech_starts(load(args.replay_sources), wars)}})
    if not args.regions:
        return
    regions = [r['id'] for r in load(ROOT / 'public/map/atlas.json')['regions']]
    supports = {}
    for id_, war in wars.items():
        archive = args.regions / id_
        if not archive.is_dir():
            continue
        source, overview, regional = regional_bundle(war, regions, archive)
        published = args.replay_dir / 'regions' / id_ / 'sources.json'
        if published.exists() and source != load(published):
            raise ValueError(f'{id_}: local regional archive bytes differ from the pinned sources')
        out = args.output_dir / 'regions' / id_
        for region, rows in regional.items():
            write(out / f'{region}.json', {'id': region, 'war': id_, 'rows': rows})
        write(out / 'overview.json', overview)
        write(out / 'sources.json', source)
        supports[id_] = {'startAt': overview['times'][0], 'endAt': overview['times'][-1],
                         'sampleCount': len(overview['times']), 'regionCount': len(regional)}
    write(args.output_dir / 'regions' / 'manifest.json', {'schemaVersion': 1, 'wars': supports})


if __name__ == '__main__':
    main()
