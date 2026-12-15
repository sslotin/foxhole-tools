import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'
import { readRoutingGraph, sourceKey } from '../../src/war-map/routing-graph.mjs'
import { routeSourceTree, routeTo, routeWaypoints, snapPoint } from '../../src/war-map/routing-solver.mjs'

const read = name => JSON.parse(readFileSync(new URL(`../../public/map/${name}.json`, import.meta.url)))
const atlas = read('atlas')
const manifest = read('road-world/manifest')
const audit = read('road-world/crossings')
const storage = read('road-world/storage')
const raw = read('road-world/graph')
const graph = readRoutingGraph(raw, atlas)
const splitRegion = id => id.split(':')[0]

function edgeKey({ from, to }) {
  return JSON.stringify([from, to])
}

test('world graph retains exact regional endpoints, edge weights, and original access', () => {
  const local = read('roads/manifest')
  assert.deepEqual(manifest, { schemaVersion: 1, atlasBuild: atlas.source.buildId, regions: Object.keys(local) })
  assert.deepEqual(new Set(raw.nodes.map(n => splitRegion(n.id))), new Set(manifest.regions))
  const native = { edges: [], nodes: [], access: [] }
  for (const region of manifest.regions) {
    const base = read(`roads/${region}`)
    const id = node => `${region}:road:${node}`
    native.nodes.push(...base.nodes.map(n => ({ ...n, id: id(n.id) })))
    native.edges.push(...base.edges.map(e => ({ ...e, from: id(e.from), to: id(e.to) })))
    native.access.push(...base.access.map(a => ({ ...a, node: id(a.node) })))
  }
  assert.deepEqual(raw.nodes.slice(0, native.nodes.length), native.nodes)
  assert.deepEqual(raw.access.filter(a => a.approach === undefined), native.access)
  const inserted = new Set(raw.nodes.filter(n => n.id.includes(':road-storage:')).map(n => n.id))
  const storageNodes = new Set(storage.stops.map(r => r.node))
  for (const id of inserted) assert.ok(id.includes(':road-storage:') && storageNodes.has(id) && graph.incident.get(id).length === 2)
  let j = 0, split = 0
  for (const base of native.edges) {
    if (!inserted.has(raw.edges[j].to)) {
      assert.deepEqual(raw.edges[j++], base)
      continue
    }
    let next = base.from, cents = 0
    do {
      const edge = raw.edges[j++]
      assert.equal(edge.from, next)
      assert.equal(edge.kind, base.kind)
      assert.equal(edge.borderCrossings, undefined)
      cents += Math.round(edge.metres * 100)
      next = edge.to
    } while (inserted.has(next))
    assert.equal(next, base.to)
    assert.equal(cents, Math.round(base.metres * 100))
    split++
  }
  assert.equal(split, storage.splitEdgeCount)
  assert.equal(j, native.edges.length + inserted.size)
  assert.equal(raw.coverage.road.status, 'partial')
  assert.ok(graph.edges.every(e => e.kind === 'road' && e.metres > 0))
})

test('roadside access uses exact public marker keys and eligible native positions', () => {
  const markers = Object.entries(read('snapshot').regions).flatMap(([region, row]) => row.mapItems.map(a => sourceKey({ ...a, region })))
  const known = new Set(markers)
  const lookup = new Map(atlas.regions.map(r => [r.id, r]))
  const approaches = raw.access.filter(a => a.approach === 'roadside')
  assert.equal(approaches.length, storage.stops.length)
  assert.ok(approaches.length >= 100)
  assert.equal(new Set(approaches.map(a => a.region)).size, manifest.regions.length)
  assert.equal(new Set(approaches.map(sourceKey)).size, approaches.length)
  for (const [i, stop] of storage.stops.entries()) {
    const { region, node, nativePointCm: [x, y], horizontalMetres, gradeDeltaMetres } = stop
    assert.deepEqual(approaches[i], { region, iconType: stop.iconType, x: stop.x, y: stop.y, node, approach: 'roadside' })
    assert.ok(known.has(sourceKey(stop)))
    assert.ok(graph.access.get(sourceKey(stop)).has(node))
    assert.ok(horizontalMetres >= 0 && horizontalMetres <= storage.maxHorizontalMetres)
    assert.ok(gradeDeltaMetres >= 0 && gradeDeltaMetres <= storage.maxGradeDeltaMetres)
    assert.ok(Number.isInteger(stop.nativeSegment) && Number.isInteger(stop.nativeSample) && stop.fraction >= 0 && stop.fraction < 1)
    const { cx, cy } = lookup.get(region), { hexHeight, hexWidth } = atlas.geometry
    const actual = graph.nodes.get(node)
    assert.ok(Math.hypot(actual[0] - (cx + x / 218400 * hexWidth), actual[1] - (cy + y / 189000 * hexHeight)) < 0.000008)
    assert.equal(splitRegion(node), region)
  }
})

test('native roadside starts provide forward truck paths in multiple hexes', () => {
  const profile = graph.profiles.find(p => p.id === 'truck-loaded')
  const fixtures = [
    ['CallumsCapeHex', [723.16138, 271.32506]],
    ['AcrithiaHex', [1108.18767, 1000.66052]],
    ['TerminusHex', [1232.82660, 914.76288]],
  ]
  for (const [region, point] of fixtures) {
    const sources = raw.access.filter(a => a.region === region && a.approach === 'roadside')
      .map(a => ({ position: { node: a.node, point: graph.nodes.get(a.node) }, label: a.node }))
    const hover = snapPoint(graph, point, profile)
    assert.ok(hover)
    const route = routeTo(hover, routeSourceTree(graph, profile, sources))
    assert.ok(route?.metres > 100 && route.metres < 1000, region)
    assert.deepEqual(route.shape[0], graph.nodes.get(route.label))
    assert.equal(route.borders, 0)
  }
})

test('all added region crossings are strict authored links on adjacent hexes', () => {
  const edges = new Map(raw.edges.filter(e => e.borderCrossings).map(e => [edgeKey(e), e]))
  const regions = new Map(atlas.regions.map(r => [r.id, r]))
  const hexNeighbours = new Set(['0,1', '0,-1', '1,0', '1,-1', '-1,0', '-1,1'])
  assert.equal(edges.size, audit.crossingCount)
  assert.equal(graph.nodes.size, audit.nodeCount)
  assert.equal(graph.edges.length, audit.edgeCount)
  const baseEdgeCount = Object.values(read('roads/manifest')).reduce((a, b) => a + b, 0)
  const clipped = audit.pairs.flatMap(pair => pair.links).reduce((n, link) => n + link.clipped.filter(Boolean).length, 0)
  const inserted = raw.nodes.filter(n => n.id.includes(':road-storage:')).length
  assert.equal(graph.edges.length, baseEdgeCount + audit.crossingCount + clipped + inserted)
  for (const { regions: [a, b], links } of audit.pairs) {
    const u = regions.get(a).grid, v = regions.get(b).grid
    assert.ok(hexNeighbours.has(`${v.q - u.q},${v.r - u.r}`))
    for (const link of links) {
      const [from, to] = link.nodes
      const edge = edges.get(edgeKey({ from, to }))
      assert.ok(edge && edge.borderCrossings === 1 && edge.kind === 'road' && edge.metres <= .81)
      assert.deepEqual([splitRegion(from), splitRegion(to)], [a, b])
      assert.ok(link.clipped.some(Boolean))
      assert.ok(link.endpointGapMetres <= 3 && link.portalGapMetres <= .75 && link.directionDot <= -.85)
      assert.ok(Math.max(link.endpointDeltaZMetres, link.portalDeltaZMetres) <= .3)
      edges.delete(edgeKey(edge))
    }
  }
  assert.equal(edges.size, 0)
  const pilot = audit.pairs.find(({ regions }) => regions.join(',') === 'AshFieldsHex,SableportHex')
  assert.deepEqual(pilot.links.map(row => row.segments), [[[157, -1], [3, 0]], [[160, -1], [4, 0]], [[404, 0], [318, 0]]])
})

test('a loaded truck can use a two-border road path in either direction', () => {
  const profile = graph.profiles.find(p => p.id === 'truck-loaded')
  const points = [[1004.60065, 423.65661], [925.30847, 574.81180]].map(point => ({ point, fraction: 1 }))
  const forward = routeWaypoints(graph, profile, points)
  const reverse = routeWaypoints(graph, profile, points.toReversed())
  assert.equal(forward.issue, undefined)
  assert.equal(reverse.issue, undefined)
  assert.equal(forward.borders, 2)
  assert.equal(reverse.borders, forward.borders)
  assert.ok(Math.abs(forward.seconds - 286.423) < .01)
  assert.ok(Math.abs(forward.seconds - reverse.seconds) < .0001)
  const borders = graph.edges.filter(edge => edge.borderCrossings && edge.shape.every(p => forward.shape.includes(p)))
  assert.deepEqual(borders.map(e => [splitRegion(e.from), splitRegion(e.to)]), [
    ['CallahansPassageHex', 'LinnMercyHex'], ['DeadLandsHex', 'LinnMercyHex'],
  ])
})
