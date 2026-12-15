import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'
import { readRoutingGraph } from '../../src/war-map/routing-graph.mjs'
import { routeWaypoints } from '../../src/war-map/routing-solver.mjs'

const read = p => JSON.parse(readFileSync(new URL(`../../public/map/${p}.json`, import.meta.url)))
const atlas = read('atlas'), raw = read('road-world/graph')
const manifest = read('bridges/manifest'), audit = read('bridges/audit')
const before = readRoutingGraph(raw, atlas)
const strict = audit.actors.filter(a => a.status === 'connector')
const approximate = audit.actors.filter(a => a.status === 'approximate-connector')
const withBridges = edges => readRoutingGraph({ ...raw, edges: [...raw.edges, ...edges.map(edge => ({ ...edge, bridge: true }))] }, atlas)
const legacy = withBridges(strict.map(a => a.edge))
const after = withBridges(manifest.edges)
const profile = after.profiles.find(a => a.id === 'truck-loaded')

test('bridge additions do not alter any native road, add nodes or fabricate a border', () => {
  assert.equal(manifest.schemaVersion, 1)
  assert.equal(manifest.atlasBuild, atlas.source.buildId)
  assert.equal(manifest.steamBuild, '27156687')
  assert.equal(manifest.nodes, undefined)
  assert.deepEqual(after.edges.slice(0, before.edges.length), before.edges)
  assert.deepEqual(after.nodes, before.nodes)
  assert.deepEqual(after.access, before.access)
  assert.equal(strict.length, 39)
  assert.equal(new Set(strict.map(a => a.region)).size, 23)
  assert.equal(approximate.length, 70)
  const connectors = [...strict, ...approximate]
  assert.deepEqual(manifest.edges, connectors.map(a => a.edge))
  assert.equal(new Set(connectors.map(a => a.region)).size, 35)
  assert.equal(new Set(manifest.edges.flatMap(e => [e.from, e.to])).size, 2 * manifest.edges.length)
  for (const { region, edge, approaches, maxGrade, class: kind, status } of connectors) {
    assert.match(kind, /^BP(?:Drawbridge[ABC]|ConcreteBridge)_C$/)
    assert.equal(edge.kind, 'road')
    assert.equal(edge.borderCrossings, undefined)
    assert.ok(edge.metres > 7 && edge.metres <= 216)
    for (const [k, key] of ['from', 'to'].entries()) {
      const p = approaches[k]
      assert.equal(edge[key], `${region}:road:${p.node}`)
      const native = before.incident.get(edge[key]).filter(e => e.kind === 'road' && !e.borderCrossings)
      if (status === 'connector') {
        assert.equal(native.length, 1)
        assert.ok(Math.abs(p.xyzCm[1]) <= 100 && p.facing >= .94)
        assert.ok(p.inboardMetres >= 0 && Math.abs(p.deckDeltaMetres) <= 1)
      } else {
        assert.ok(native.length >= p.roadDegree && p.roadDegree >= 1)
        assert.ok(Math.abs(p.xyzCm[1]) <= 200 && p.facing >= (p.roadDegree > 1 ? .94 : .90))
        assert.ok(p.apronMetres >= 0 && p.apronMetres <= 5 && Math.abs(p.deckDeltaMetres) <= 2)
        assert.equal(p.inboardMetres < 0, p.apronMetres > 0)
        if (Math.abs(p.deckDeltaMetres) > 1.8) assert.ok(p.facing >= .97 && Math.abs(p.xyzCm[1]) <= 100)
      }
    }
    assert.ok(approaches[0].xyzCm[0] < 0 && approaches[1].xyzCm[0] > 0)
    assert.ok(maxGrade <= .34)
  }
  assert.ok(approximate.some(a => a.approaches.some(p => p.roadDegree > 1)))
  assert.ok(approximate.some(a => a.approaches.some(p => p.apronMetres > 0)))
  assert.ok(approximate.some(a => a.approaches.some(p => Math.abs(p.xyzCm[1]) > 100)))
})

test.each([
  ['Acrithia C', [[1166.99282, 1054.66052], [1186.76670, 1061.82907]], 230.74, false],
  ['Clahstra A', [[1309.11422, 665.71020], [1319.05929, 664.94623]], 109.01, false],
  ['Deadlands B', [[1009.06300, 612.33144], [1003.39880, 615.93056]], 73.66, false],
  ['Viper Pit concrete', [[1168.88640, 371.37034], [1172.69046, 376.12242]], 66.85, true],
])('%s can use the authored bridge in both directions', (_label, points, metres, detour) => {
  const stops = points.map(point => ({ point, fraction: 1 }))
  const old = routeWaypoints(before, profile, stops)
  if (detour) assert.ok(old.metres > 2500)
  else assert.match(old.issue, /no path/)
  for (const marks of [stops, [...stops].reverse()]) {
    const result = routeWaypoints(after, profile, marks)
    assert.equal(result.issue, undefined)
    assert.ok(Math.abs(result.metres - metres) < .02)
    assert.equal(result.borders, 0)
  }
})

test.each([
  ['Deadlands west junction', [[941.71060, 597.86055], [941.06947, 604.26123]], 70.88, 0],
  ['Deadlands southeast deck', [[1037.68275, 640.54219], [1030.49088, 636.58572]], 89.99, 0],
  ['Deadlands east A', [[1052.03019, 625.41815], [1048.88923, 632.15408]], 81.74, 0],
  ['Loch Mor concrete', [[823.45977, 689.45645], [830.76148, 691.03969]], 82.52, 0],
  ['Linn of Mercy concrete aprons', [[896.01973, 496.48792], [897.90574, 488.84165]], 86.77, 2000],
  ['Callahan’s Passage previously connected', [[933.17150, 434.21244], [934.64423, 429.29785]], 56.40, 56.39],
])('%s has a same-hex truck route in both directions', (_label, points, metres, baselineMin) => {
  const stops = points.map(point => ({ point, fraction: 1 }))
  const old = routeWaypoints(legacy, profile, stops)
  if (baselineMin) assert.ok(old.metres > baselineMin)
  else assert.match(old.issue, /no path/)
  for (const marks of [stops, [...stops].reverse()]) {
    const result = routeWaypoints(after, profile, marks)
    assert.equal(result.issue, undefined)
    assert.ok(Math.abs(result.metres - metres) < .02)
    assert.equal(result.borders, 0)
  }
})
