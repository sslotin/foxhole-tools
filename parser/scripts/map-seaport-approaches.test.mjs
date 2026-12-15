import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'
import { readRoutingGraph } from '../../src/war-map/routing-graph.mjs'
import { routeFrom, routeGoals, routeTree } from '../../src/war-map/routing-solver.mjs'

const read = name => JSON.parse(readFileSync(new URL(`../../public/map/${name}`, import.meta.url)))
const atlas = read('atlas.json')
const snapshot = read('snapshot.json')
const manifest = read('water-routing/manifest.json')
const approaches = read('water-routing/approaches.json')
const shard = region => read(`water-routing/${manifest.regions[region]}`)
const marker = a => snapshot.regions[a.region].mapItems.find(m =>
  m.iconType === 52 && m.x === a.x && m.y === a.y)

test('waterside access references exact observed markers and existing connected water nodes', () => {
  assert.deepEqual(Object.keys(approaches).sort(), ['access', 'atlasBuild', 'schemaVersion'])
  assert.equal(approaches.schemaVersion, 1)
  assert.equal(approaches.atlasBuild, atlas.source.buildId)
  assert.equal(approaches.atlasBuild, manifest.atlasBuild)
  const observed = Object.values(snapshot.regions).flatMap(r => r.mapItems ?? []).filter(m => m.iconType === 52)
  assert.equal(approaches.access.length, observed.length)
  assert.equal(observed.length, 59)
  const keys = new Set()
  const cache = new Map()
  for (const a of approaches.access) {
    assert.deepEqual(Object.keys(a).sort(), ['approach', 'iconType', 'node', 'region', 'x', 'y'])
    assert.equal(a.approach, 'waterside')
    assert.equal(a.iconType, 52)
    assert.ok(marker(a))
    const key = `${a.region}/${a.x}/${a.y}`
    assert.ok(!keys.has(key))
    keys.add(key)
    if (!cache.has(a.region)) cache.set(a.region, shard(a.region))
    const raw = cache.get(a.region)
    assert.equal(raw.region, a.region)
    assert.ok(a.node.startsWith(`${a.region}:surface:`))
    assert.ok(raw.nodes.some(n => n.id === a.node))
    assert.ok(raw.edges.some(e => e.kind === 'water' && e.vehicles.includes('freighter') &&
      e.vehicles.includes('barge') && [e.from, e.to].includes(a.node)))
  }
})

// A loaded shard supplies the whole route, including the last node. Access adds no edge to the icon.
function routeToStop(a) {
  const raw = shard(a.region)
  const graph = readRoutingGraph(raw, atlas)
  const e = raw.edges.find(e => e.from === a.node || e.to === a.node)
  const from = e.from === a.node ? e.to : e.from
  for (const id of ['freighter', 'barge']) {
    const profile = graph.profiles.find(p => p.id === id)
    const plan = routeFrom({ node: from, point: graph.nodes.get(from) },
      routeTree(graph, profile, routeGoals(graph, profile, [{ node: a.node }])))
    assert.ok(plan.seconds > 0)
    assert.deepEqual(plan.shape.at(-1), graph.nodes.get(a.node))
  }
}

test('coastal, inland and raised river ports all have water-only stops', () => {
  const named = new Map(approaches.access.map(a => [marker(a).name, a]))
  for (const name of ['Integrum Seaport', 'The Conclave Seaport', 'Eidolo Seaport', "Light's End Seaport"]) {
    assert.ok(named.has(name), name)
    routeToStop(named.get(name))
  }
  for (const name of ['Lochan Berth Seaport', 'Ashtown Seaport', "Pan's Villa Seaport", 'The Iris Seaport']) {
    assert.ok(named.has(name), name)
    routeToStop(named.get(name))
  }
})

test('Integrum to Eidolo uses an explicit crossing and ends at the published waterside node', () => {
  const named = new Map(approaches.access.map(a => [marker(a).name, a]))
  const from = named.get('Integrum Seaport')
  const to = named.get('Eidolo Seaport')
  const regions = [from.region, to.region]
  const shards = regions.map(shard)
  const portalIDs = new Set(manifest.portals.filter(p => regions.includes(p.region)).map(p => p.id))
  const crossings = manifest.links.filter(e => e.borderCrossings && portalIDs.has(e.from) && portalIDs.has(e.to))
    .map(e => ({ ...e, kind: 'water', vehicles: ['freighter', 'barge'] }))
  const graph = readRoutingGraph({ ...shards[0], nodes: shards.flatMap(s => s.nodes),
    edges: [...shards.flatMap(s => s.edges), ...crossings] }, atlas)
  const profile = graph.profiles.find(p => p.id === 'freighter')
  const plan = routeFrom({ node: from.node, point: graph.nodes.get(from.node) },
    routeTree(graph, profile, routeGoals(graph, profile, [{ node: to.node }])))
  assert.equal(plan.borders, 1)
  assert.deepEqual(plan.shape[0], graph.nodes.get(from.node))
  assert.deepEqual(plan.shape.at(-1), graph.nodes.get(to.node))
})
