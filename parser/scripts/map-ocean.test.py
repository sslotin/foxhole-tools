"""Recheck ocean overlays against the published regional topology, without the PAK."""
from collections import defaultdict
from pathlib import Path
from runpy import run_path
import unittest

survey = run_path(str(Path(__file__).with_name('map-ocean.py')))
load, water = survey['load'], survey['water']
folder = survey['ROOT'] / 'public/map/water-routing'


class Ocean(unittest.TestCase):
    def test_exact_costs_including_fallback_regions(self):
        data = load(folder.parent / 'ocean.json')
        manifest = load(folder / 'manifest.json')
        self.assertEqual(data['atlasBuild'], manifest['atlasBuild'])
        # Rebaking only the water shards can leave a valid-looking but stale overlay.
        expected = {}
        for name in {p['region'] for p in data['portals']}:
            shard = load(folder / manifest['regions'][name])
            nodes = {p['id']: p for p in shard['nodes']}
            added = []
            for p in data['portals']:
                if p['region'] == name:
                    self.assertEqual(nodes[p['id']] | {'region': name}, p)
                    added.append(p['id'])
            old = [p['id'] for p in manifest['portals'] if p['region'] == name]
            adj = defaultdict(list)
            for e in shard['edges']:
                a, b, w = e['from'], e['to'], round(e['metres'] * 100)
                adj[a].append((b, w))
                adj[b].append((a, w))
            for i, a in enumerate(added):
                for b, cm in water['shortest'](adj, a, old + added[i+1:]).items():
                    expected[a, b] = cm / 100
        self.assertEqual(len(expected), len(data['links']))
        self.assertEqual(expected, {(e['from'], e['to']): e['metres'] for e in data['links']})


if __name__ == '__main__':
    unittest.main()
