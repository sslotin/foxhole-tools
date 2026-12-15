"""Extract dated Able victory-town observations from pinned FoxholeStats live pages."""
import argparse
from collections import Counter
from hashlib import sha256
from html import unescape
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / 'public/replay/victory.json'
# WC, file under tmp/foxholestats, SHA-256, aggregate UTC second, target, W, C
PAGES = (
    (139, '999_full.html', '4b85faacefd395ae88dc18f124f0a5527977a59df2af616ba890635dc9401a23',
     1787165401, 32, 16, 23),
    (142, 'chart_pages/999.html', '3fb641d10d1d5d3acf6afc2939720f11bb8c1f114dc33fcf5b96117719ec9f88',
     1793459701, 34, 21, 22),
    (143, 'live_999_refresh.html', 'a84d9aee1a295af15cf99814674951984abae443445bedf501a5fdd88dd372f6',
     1796701502, 34, 21, 20),
)
TEAMS = {'W': 'WARDENS', 'C': 'COLONIALS'}
TIERS = {56: 1, 57: 2, 58: 3}


def extract(page, regions, war, at, target, wardens, colonials):
    shard = re.findall(r'''<a class='active' href="https://([^/]+)/">(\w+)</a>''', page)
    selected = re.findall(r"<option selected='selected' value='(999|WC\d+)'>(WC\d+)\**</option>", page)
    if shard != [('foxholestats.com', 'ABLE')] or selected != [('999', f'WC{war}')]:
        raise ValueError(f'Expected live Able WC{war}')
    states, = re.findall(r'\bvar jsStates\s*=\s*(\[.*?\]);\s*\n', page)
    world, *maps = json.loads(states)
    if world['mapName'] != 'Conquest_Total' or int(world['time']) != at:
        raise ValueError(f'WC{war}: wrong aggregate time or scope')
    if len(maps) != len(regions) or {m['mapName'] for m in maps} != regions:
        raise ValueError(f'WC{war}: incomplete region roster')
    required, = re.findall(r'var victoryTownsTotal = (\d+) - state\.scorchedVictoryTowns;', page)
    if int(required) - int(world['scorchedVictoryTowns']) != target:
        raise ValueError(f'WC{war}: target mismatch')

    # Mirror formatVictory, independently of the named markers in regional map data.
    scoreboard = Counter(TEAMS[item['T']] for icon in TIERS
                         for item in world['captures'].get(str(icon), []) if item['F'] & 1)
    towns = []
    for region in maps:
        for item in region['mapItems']['mapItems']:
            if not item['flags'] & 1:
                continue
            name = ' '.join(unescape(item['name']).split())
            suffix = f" Town Base T{TIERS[item['iconType']]}"
            if not name.endswith(suffix) or name == suffix or item['flags'] & 0x10:
                raise ValueError(f'WC{war}: unexpected victory marker {name}')
            towns.append([region['mapName'], name.removesuffix(suffix), item['teamId']])
    if len({(region, name) for region, name, _ in towns}) != len(towns):
        raise ValueError(f'WC{war}: duplicate victory town')
    if scoreboard != Counter(WARDENS=wardens, COLONIALS=colonials) or scoreboard != Counter(t[2] for t in towns):
        raise ValueError(f'WC{war}: victory counts disagree')
    return {'at': at, 'target': target, 'towns': sorted(towns)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    regions = {r['id'] for r in json.loads((ROOT / 'public/map/atlas.json').read_bytes())['regions']}
    wars = {}
    for war, filename, digest, *expected in PAGES:
        raw = (ROOT / 'tmp/foxholestats' / filename).read_bytes()
        if sha256(raw).hexdigest() != digest:
            raise ValueError(f'WC{war}: changed source {filename}')
        wars[f'able-{war}'] = extract(raw.decode(), regions, war, *expected)
    data = (json.dumps({'schemaVersion': 1, 'wars': wars}, separators=(',', ':'), ensure_ascii=False) + '\n').encode()
    if args.check:
        if OUTPUT.read_bytes() != data:
            raise SystemExit('Stale victory replay data')
    else:
        OUTPUT.write_bytes(data)


if __name__ == '__main__':
    main()
