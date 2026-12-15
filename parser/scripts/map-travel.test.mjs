import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'
import { gzipSync } from 'node:zlib'
import { ownedDestinations, readRoutingGraph } from '../../src/war-map/routing-graph.mjs'
import { routeFrom, routeGoals, routeSourceTree, routeTo, routeTree, routeWaypoints, snapPoint } from '../../src/war-map/routing-solver.mjs'

const read = name => readFileSync(new URL(`../../public/map/${name}`, import.meta.url))
const atlas = JSON.parse(read('atlas.json'))
const manifest = JSON.parse(read('travel/manifest.json'))
const fixture = file => {
  const data = read(`travel/${file}`)
  const raw = JSON.parse(data)
  assert.ok(gzipSync(data).length <= 120 * 1024)
  assert.ok(raw.edges.length <= 13_000)
  return { raw, graph: readRoutingGraph(raw, atlas) }
}
const world = (region, x, y) => {
  const r = atlas.regions.find(row => row.id === region)
  return [r.cx + x * atlas.geometry.hexWidth / 2184, r.cy + y * atlas.geometry.hexHeight / 1890]
}
function plan(graph, profile, from, to) {
  const goals = routeGoals(graph, profile, [{ node: to }])
  assert.equal(goals.length, 1)
  assert.ok(graph.nodes.has(from))
  return routeFrom({ node: from, point: graph.nodes.get(from) }, routeTree(graph, profile, goals))
}

test('travel assets are opt-in, bounded and compatible with the matching atlas', () => {
  assert.equal(manifest.schemaVersion, 1)
  assert.equal(manifest.atlasBuild, atlas.source.buildId)
  assert.deepEqual(manifest.regions, {
    SableportHex: { land: 'land.json' }, AshFieldsHex: { land: 'land.json' },
    OarbreakerHex: { water: 'coast.json' }, FishermansRowHex: { water: 'coast.json' },
    WestgateHex: { land: 'westgate.json' }, DeadLandsHex: { land: 'deadlands.json' },
    CallahansPassageHex: { land: 'callahans-passage.json' }
  })
  for (const file of new Set(Object.values(manifest.regions).flatMap(Object.values))) fixture(file)
})

test('loaded truck routes from Ash Fields to existing verified Barronhome access', () => {
  const { graph, raw } = fixture(manifest.regions.AshFieldsHex.land)
  const base = JSON.parse(read('roads/SableportHex.json'))
  const access = raw.access.slice(0, 1).map(a => ({ ...a, node: a.node.slice('SableportHex:road:'.length) }))
  assert.deepEqual(access, base.access)
  assert.equal(raw.edges.filter(e => e.borderCrossings === 1 && e.kind === 'road').length, 3)
  const from = 'AshFieldsHex:surface:200,-560', to = raw.access[0].node
  const profile = graph.profiles.find(p => p.id === 'truck-loaded')
  assert.equal(profile.speed.road.mps, 14.22)
  assert.equal(profile.speed.terrain.mps, 3.46)
  assert.equal(profile.speed.road.quality, 'estimate')
  const result = plan(graph, profile, from, to)
  assert.equal(result.borders, 1)
  const waypoints = [[718.31502, 899.47506], [728.20518, 819.07997]].map(point => ({ point, fraction: 1 }))
  const way = routeWaypoints(graph, profile, waypoints)
  assert.equal(way.borders, 1)
  assert.ok(Math.abs(way.seconds - 130.76) < .02)
  const unloaded = plan(graph, graph.profiles.find(p => p.id === 'truck-empty'), from, to)
  assert.ok(result.seconds > unloaded.seconds)
  assert.equal(snapPoint(graph, world('SableportHex', -600, 300), profile), null)
})

test('dry grids reach each audited storage access; ports and air depot end on authored roads', () => {
  const snapshot = JSON.parse(read('snapshot.json'))
  const routeOrigins = {
    SableportHex: 'SableportHex:surface:0,0',
    AshFieldsHex: 'AshFieldsHex:surface:400,-120',
    WestgateHex: 'WestgateHex:surface:240,-160'
  }
  const expected = {
    'land.json': {
      'Barronhome Storage Facility': 'SableportHex:road:350:4',
      'Cinderwick Storage Facility': 'SableportHex:use-approach:27',
      "Light's End Seaport": 'SableportHex:road:13154',
      'Electi Storage Facility': 'AshFieldsHex:use-approach:64',
      'Ashtown Seaport': 'AshFieldsHex:road:10372',
      'The Ashfort Aircraft Depot': 'AshFieldsHex:road:10497'
    },
    'westgate.json': { 'Kingstone Storage Facility': 'WestgateHex:use-approach:201' }
  }
  for (const [file, access] of Object.entries(expected)) {
    const { graph, raw } = fixture(file)
    const profile = graph.profiles.find(p => p.id === 'truck-loaded')
    assert.equal(raw.access.length, Object.keys(access).length)
    for (const row of raw.access) {
      const marker = snapshot.regions[row.region].mapItems.find(site =>
        site.iconType === row.iconType && site.x === row.x && site.y === row.y)
      assert.equal(row.node, access[marker?.name])
      // Ashtown serves a separate dry component without a route to Barronhome.
      const from = marker.name === 'Ashtown Seaport' ? 'AshFieldsHex:surface:-200,520' : routeOrigins[row.region]
      assert.ok(plan(graph, profile, from, row.node)?.seconds > 0, marker.name)
      if (marker.name === 'Ashtown Seaport') assert.equal(plan(graph, profile, from, access['Barronhome Storage Facility']), null)
      assert.deepEqual(Object.keys(row).sort(), ['iconType', 'node', 'region', 'x', 'y']) // no baked ownership
      const region = { id: row.region, sites: [marker] }
      assert.equal(ownedDestinations(graph, [region], 'COLONIALS', [row.iconType]).goals[0]?.node, row.node)
      assert.equal(ownedDestinations(graph, [region], 'WARDENS', [row.iconType]).goals.length, 0)
      const approaches = raw.edges.filter(e => e.to === row.node || e.from === row.node)
      if (row.node.includes(':use-approach:')) {
        assert.equal(approaches.length, 1)
        assert.ok(approaches[0].kind === 'terrain' && approaches[0].metres <= 12)
      }
      if (row.iconType !== 33) {
        assert.ok(row.node.includes(':road:'))
        assert.equal(approaches.filter(e => e.kind === 'road').length, 1)
      }
    }
    assert.ok(raw.edges.every(e => e.kind === 'road' || e.kind === 'terrain'))
    if (file === 'westgate.json') assert.ok(raw.edges.every(e => !e.borderCrossings))
  }
})

test('central shards support dry routes from audited storage to named hover landmarks', () => {
  const snapshot = JSON.parse(read('snapshot.json'))
  const cases = [
    ['DeadLandsHex', 'COLONIALS', 'The Pits Relic Base', 'The Pits Aircraft Depot', 'DeadLandsHex:road:17825', 28.40],
    ['DeadLandsHex', 'COLONIALS', 'Brine Glen Town Base T3', 'Brine Glen Storage Facility', 'DeadLandsHex:use-approach:95', 15.17],
    ['CallahansPassageHex', 'WARDENS', 'Lochan Berth Town Base T3', 'Lochan Berth Seaport', 'CallahansPassageHex:road:17925', 19.20],
  ]
  for (const [region, faction, landmark, storage, access, seconds] of cases) {
    const { graph, raw } = fixture(manifest.regions[region].land)
    const profile = graph.profiles.find(p => p.id === 'truck-loaded')
    const { name } = atlas.regions.find(row => row.id === region)
    const sites = snapshot.regions[region].mapItems
    const regionSites = [{ id: region, name, sites }]
    const goals = ownedDestinations(graph, regionSites, faction, [33, 52, 88]).goals
    assert.equal(goals.find(goal => goal.label.startsWith(`${storage} ·`))?.node, access)
    const tree = routeSourceTree(graph, profile, routeGoals(graph, profile, goals))
    const { x, y } = sites.find(site => site.name === landmark)
    const point = world(region, 2184 * (x - .5), 1890 * (y - .5))
    const snapped = snapPoint(graph, point, profile)
    assert.ok(snapped, landmark)
    const route = routeTo(snapped, tree)
    assert.equal(route?.label, `${storage} · ${name}`)
    assert.ok(Math.abs(route.seconds - seconds) < .02)
    assert.equal(route.borders, 0)
    assert.deepEqual(route.shape[0], graph.nodes.get(access))
    assert.equal(snapPoint(graph, world(region, 0, 0), profile), null)
    assert.ok(raw.edges.every(e => !e.borderCrossings && ['road', 'terrain'].includes(e.kind)))
    if (storage !== 'Brine Glen Storage Facility') {
      const spur = graph.incident.get(access).filter(e => e.kind === 'road')
      assert.equal(spur.length, 1)
    }
  }
})

test('WC143 Deadlands hover uses the Salt Farms roadside when Brine Glen and The Pits are neutral', () => {
  const region = 'DeadLandsHex'
  const { graph, raw } = fixture(manifest.regions[region].land)
  const { name } = atlas.regions.find(row => row.id === region)
  const profile = graph.profiles.find(p => p.id === 'truck-loaded')
  // Ownership observed 2026-12-11T12:47:32.439Z; marker identities are pinned in snapshot.json.
  const sites = JSON.parse(read('snapshot.json')).regions[region].mapItems
    .filter(site => [33, 88].includes(site.iconType))
    .map(site => ({ ...site, teamId: /Brine Glen|The Pits/.test(site.name) ? 'NONE' : 'WARDENS' }))
  const entrances = ['WARDENS', 'COLONIALS'].flatMap(team =>
    ownedDestinations(graph, [{ id: region, name, sites }], team, [33, 88]).goals)
  const node = 'DeadLandsHex:road:17762'
  const label = 'The Salt Farms Storage Facility · Deadlands'
  assert.deepEqual(entrances, [{ node, label }])
  assert.deepEqual(raw.access.find(a => a.node === node), { node, region, iconType: 33, x: .5104546, y: .86039317 })
  assert.equal(graph.incident.get(node).filter(e => e.kind === 'road').length, 2)
  const tree = routeSourceTree(graph, profile, routeGoals(graph, profile, entrances))
  const [x, y] = [992.613054, 626.617087] // The Pits Relic Base
  for (const dx of [-3, 0, 3]) for (const dy of [-3, 0, 3]) {
    const snap = snapPoint(graph, [x + dx, y + dy], profile)
    assert.ok(snap)
    const route = routeTo(snap, tree)
    assert.equal(route?.label, label)
    assert.deepEqual(route.shape[0], graph.nodes.get(node))
    if (!dx && !dy) assert.ok(Math.abs(route.seconds - 47.55) < .02)
  }
})

test('open-water graph crosses the ocean seam but never gets a storage arrival or lands on an island', () => {
  const { graph, raw } = fixture(manifest.regions.OarbreakerHex.water)
  assert.deepEqual(raw.access, [])
  assert.ok(raw.edges.every(e => e.kind === 'water'))
  assert.equal(raw.edges.filter(e => e.borderCrossings === 1).length, 5)
  const profile = graph.profiles.find(p => p.id === 'freighter')
  assert.equal(profile.speed.water.mps, 6.2)
  const result = plan(graph, profile, 'OarbreakerHex:surface:320,-240', 'FishermansRowHex:surface:-760,520')
  assert.equal(result.borders, 1)
  assert.ok(Math.abs(result.seconds - 122.67) < .02)
  const waypoints = [[277.47253, 670.82603], [328.57143, 652.03923]].map(point => ({ point, fraction: 1 }))
  const way = routeWaypoints(graph, profile, waypoints)
  assert.equal(way.borders, 1)
  assert.ok(Math.abs(way.seconds - 121.34) < .02)
  // Inland on The Oarbreaker Isles' east landmass: no water snap or coast connector.
  assert.equal(snapPoint(graph, world('OarbreakerHex', 600, 200), profile), null)
  assert.equal(snapPoint(graph, world('OarbreakerHex', 328, -240), graph.profiles.find(p => p.id === 'walk')), null)
})
