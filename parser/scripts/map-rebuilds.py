#!/usr/bin/env python3
"""Join the pinned Able WC142 event log with the bundled historical map."""

import argparse
import json
from collections import defaultdict
from hashlib import sha256
from pathlib import Path

from war_infrastructure import (find_candidates, named_markers, parse_page, payload,
                                position_site, site_order, utc_timestamp, war_interval, write_json)

ROOT = Path(__file__).resolve().parents[2]
EVENTS_SHA256 = '2e98375f19674f2327414905360477d408eb005938ca6e1da6692c82b572416f'


def rebuilds(atlas, capture, war, page):
    start, end = war_interval(war)
    t = utc_timestamp(capture['capturedAt'])
    if capture['shard'] != 'Able' or capture['warNumber'] != war['warNumber'] or not start <= t < end:
        raise ValueError('capture and event war do not match')
    names = {r['id']: r['name'] for r in atlas['regions']}
    events, _ = parse_page(page, war['warNumber'], start, t, replay=True)
    by_region = defaultdict(list)
    for event in events:
        by_region[event.region].append(event)
    sites = []
    for region_id, region in capture['regions'].items():
        name = names[region_id]
        # The archive has staggered marker times. Never look past this region's capture.
        observed = region['lastUpdated'] / 1000
        if not start <= observed <= t:
            continue
        markers = named_markers([{'mapName': region_id, 'displayName': name, 'mapItems': region}])
        for site, rid, points in find_candidates(by_region[name], start, observed, markers=markers):
            sites.append(position_site(site, rid, points, observed))
    return {**payload(war['warNumber'], t, sorted(sites, key=site_order), available=True), 'historical': True}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--research', type=Path, default=ROOT / 'tmp/industry-timing')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    page = (args.research / 'WC142.html').read_bytes()
    if sha256(page).hexdigest() != EVENTS_SHA256:
        raise ValueError('unexpected WC142 event archive bytes')
    load = lambda path: json.loads(path.read_text())
    write_json(args.output, rebuilds(load(ROOT / 'public/map/atlas.json'),
                                    load(ROOT / 'public/map/snapshot.json'),
                                    load(args.research / 'wc142-war.json'), page.decode()))


if __name__ == '__main__':
    main()
