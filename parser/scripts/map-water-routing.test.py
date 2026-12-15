#!/usr/bin/env python3
"""Validate the shipped water assets and all exact same-region portal weights."""

from base64 import b64decode
from collections import defaultdict, Counter
from gzip import compress
from itertools import combinations
import json
from math import dist, isfinite
from pathlib import Path
import unittest

from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra

ROOT = Path(__file__).resolve().parents[2] / 'public/map'
DIR = ROOT / 'water-routing'


def load(path):
    with path.open() as f:
        return json.load(f)


def atlas_pixel(n):
    half = int(n) + .5
    return round(half if abs(n-half) <= .00005 else n)


class WaterRouting(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.manifest = load(DIR / 'manifest.json')
        cls.atlas = load(ROOT / 'atlas.json')
        cls.cells = {r['id']:r for r in cls.atlas['regions']}
        cls.portals = {p['id']:p for p in cls.manifest['portals']}

    def test_graph_contract_and_geometry(self):
        m = self.manifest
        self.assertEqual(set(m), {'schemaVersion','atlasBuild','regions','portals','links'})
        self.assertEqual(m['schemaVersion'], 1)
        self.assertEqual(m['atlasBuild'], self.atlas['source']['buildId'])
        self.assertLess(len(compress((DIR/'manifest.json').read_bytes())), 24_576)
        self.assertEqual(len(self.portals), len(m['portals']))
        self.assertEqual(set(DIR.glob('*.json')) - {DIR/'approaches.json'},
                         {DIR/f for f in (*m['regions'].values(), 'manifest.json')})
        connections = Counter()
        for e in m['links']:
            self.assertTrue(isfinite(e['metres']) and e['metres'] > 0)
            a,b = (self.portals[e[k]] for k in ('from','to'))
            self.assertNotEqual(a,b)
            connections[a['id'],b['id']] += 1
            self.assertNotIn((b['id'],a['id']), connections)
            if a['region'] == b['region']:
                self.assertEqual(set(e), {'from','to','metres'})
            else:
                self.assertEqual(set(e), {'from','to','metres','borderCrossings'})
                self.assertEqual(e['borderCrossings'], 1)
                self.assertEqual(a['id'].split(':')[2].split(',')[0], b['region'])
                self.assertEqual(b['id'].split(':')[2].split(',')[0], a['region'])
                p,q = (self.cells[n['region']]['grid'] for n in (a,b))
                self.assertIn((q['q']-p['q'], q['r']-p['r']), {(0,1),(0,-1),(1,0),(1,-1),(-1,0),(-1,1)})
                chord = dist((a['x'],a['y']),(b['x'],b['y'])) * 1890 / self.atlas['geometry']['hexHeight']
                self.assertAlmostEqual(e['metres'], chord, delta=.03)
                self.assertAlmostEqual(e['metres'], 36, delta=.03)
        self.assertTrue(all(n == 1 for n in connections.values()))
        self.assertEqual(Counter(x[k] for x in m['links'] if x.get('borderCrossings') for k in ('from','to')),
                         Counter(self.portals.keys()))

    def test_all_observed_ports_share_one_component_without_cross_ocean_links(self):
        approaches = load(DIR / 'approaches.json')['access']
        self.assertEqual(len(approaches), 59)
        adjacency = defaultdict(list)
        for file in self.manifest['regions'].values():
            for e in load(DIR/file)['edges']:
                adjacency[e['from']].append(e['to'])
                adjacency[e['to']].append(e['from'])
        for e in self.manifest['links']:
            if e.get('borderCrossings'):
                adjacency[e['from']].append(e['to'])
                adjacency[e['to']].append(e['from'])
        queue = [approaches[0]['node']]
        reached = set(queue)
        for n in queue:
            for target in adjacency[n]:
                if target not in reached:
                    reached.add(target)
                    queue.append(target)
        self.assertEqual([a for a in approaches if a['node'] not in reached], [])

    def test_shards_and_exact_transit_costs(self):
        by_region = defaultdict(list)
        for p in self.portals.values():
            by_region[p['region']].append(p)
        same_region = defaultdict(dict)
        for e in self.manifest['links']:
            if not e.get('borderCrossings'):
                a,b = e['from'],e['to']
                same_region[self.portals[a]['region']][tuple(sorted((a,b)))] = round(e['metres']*100)
        for region,filename in self.manifest['regions'].items():
            with self.subTest(region=region):
                raw = (DIR/filename).read_bytes()
                g = json.loads(raw)
                self.assertEqual(filename, f'{region}.json')
                self.assertEqual(g['region'], region)
                self.assertEqual(g['atlasBuild'], self.manifest['atlasBuild'])
                self.assertEqual(g['schemaVersion'], 1)
                self.assertEqual(g['coverage']['water']['status'], 'partial')
                self.assertEqual(g['access'], [])
                self.assertEqual([g['speeds'][k]['water']['mps'] for k in ('freighter','barge')], [6.2,5.5])
                self.assertLess(len(compress(raw)), 120*1024)
                self.assertLessEqual(len(g['edges']), 11000)
                nodes = {p['id']:i for i,p in enumerate(g['nodes'])}
                self.assertEqual(len(nodes), len(g['nodes']))
                self.assertTrue(all(n.startswith(region+':') for n in nodes))
                curr = self.cells[region]
                mask = b64decode(g['wetMask'], validate=True)
                self.assertEqual(len(mask), 129_248)
                self.assertEqual(mask[-1] >> ((1093*946) % 8), 0)
                for n in g['nodes']:
                    x,y = (n['x']-curr['cx'])/100, (n['y']-curr['cy'])/self.atlas['geometry']['hexHeight']
                    self.assertLessEqual(abs(y), .5000001)
                    self.assertLessEqual(abs(x)+abs(y), 1.0000001)
                    idx = atlas_pixel((1890*y+945)/2)*1093+atlas_pixel((1092*x+1092)/2)
                    self.assertTrue(mask[idx//8] & (1 << (idx%8)), n['id'])
                from_, to, costs = [], [], []
                for e in g['edges']:
                    self.assertEqual(set(e), {'from','to','kind','metres','vehicles'})
                    self.assertEqual(e['kind'], 'water')
                    self.assertEqual(e['vehicles'], ['freighter','barge'])
                    self.assertGreater(e['metres'], 0)
                    a,b = (nodes[e[k]] for k in ('from','to'))
                    self.assertNotEqual(a,b)
                    from_.append(a); to.append(b); costs.append(round(e['metres']*100))
                self.assertEqual(len(from_), len({tuple(sorted(x)) for x in zip(from_,to)}))
                for p in by_region[region]:
                    self.assertEqual({k:p[k] for k in ('id','x','y')}, g['nodes'][nodes[p['id']]])
                ids = sorted(p['id'] for p in by_region[region])
                if not ids:
                    continue
                graph = csr_matrix((costs,(from_,to)),shape=(len(nodes),len(nodes)))
                distances = dijkstra(graph, directed=False, indices=[nodes[n] for n in ids])
                result = {(a,b):distances[i,nodes[b]] for (i,a),(_,b) in combinations(enumerate(ids),2)
                          if isfinite(distances[i,nodes[b]])}
                self.assertEqual(result, same_region[region])


if __name__ == '__main__':
    unittest.main()
