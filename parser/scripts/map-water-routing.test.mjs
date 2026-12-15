import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'
import { routeBetween } from '../../src/war-map/routing-solver.mjs'
import { createWaterRouting } from '../../src/war-map/routing-water.mjs'

const read = file => JSON.parse(readFileSync(new URL(`../../public/map/${file}`, import.meta.url)))
const atlas = read('atlas.json')
const water = createWaterRouting(atlas, path => read(path.slice('/map/'.length)))
const waypoint = id => {
  const region = id.split(':')[0]
  const { x, y } = read(`water-routing/${region}.json`).nodes.find(n => n.id === id)
  return { region, point: [x,y] }
}

const run = async (start, end, regions, borders) => {
  const points = [start, end].map(waypoint)
  const { graph } = await water.forTrip(points)
  assert.deepEqual([...graph.waterRegions.keys()].sort(), [...regions].sort())
  assert.deepEqual(graph.profiles.map(p => p.id), ['freighter', 'barge', 'motorboat'])
  assert.deepEqual(graph.profiles.find(p => p.id === 'motorboat').speed.water, {
    mps: 8, quality: 'cap', source: 'U68 Motorboat: MaxSwimSpeed',
  })
  const results = graph.profiles.map(p => {
    const [from, to] = points.map(({region, point}) => graph.waterRegions.get(region).snapWater(point,p))
    assert.ok(from && to)
    const route = routeBetween(graph, p, from, to)
    assert.equal(route?.borders, borders)
    assert.ok(Math.abs(route.seconds - route.metres / p.speed.water.mps - borders * 10) < 1e-8)
    assert.deepEqual(route.shape[0], points[0].point)
    assert.deepEqual(route.shape.at(-1), points[1].point)
    return route.metres
  })
  assert.ok(results.every(metres => Math.abs(metres - results[0]) < 1e-8))
  return results[0]
}

test('Oarbreaker to Fisherman’s Row uses an explicit wet portal, not nearest-region nodes', async () => {
  const metres = await run('OarbreakerHex:surface:320,-240', 'FishermansRowHex:surface:-840,40',
    ['OarbreakerHex', 'FishermansRowHex'], 1)
  assert.ok(850 < metres && metres < 1_100)
  const r = atlas.regions.find(r => r.id === 'OarbreakerHex')
  const point = [r.cx + 600 * atlas.geometry.hexWidth / 2184, r.cy + 200 * atlas.geometry.hexHeight / 1890]
  assert.equal(await water.forTrip([{ region: r.id, point }]), null)
})

test('east coast: the shorter route now uses Endless Shore as well as Tempest Island', async () => {
  const metres = await run('GodcroftsHex:surface:-600,840', 'WrestaHex:surface:-560,-840',
    ['GodcroftsHex', 'TempestIslandHex', 'WrestaHex', 'EndlessShoreHex'], 3)
  assert.ok(2_400 < metres && metres < 3_000)
})

test('known-depth inland river crosses between The Drowned Vale and Shackled Chasm', async () => {
  const metres = await run('DrownedValeHex:surface:-200,760', 'ShackledChasmHex:surface:-160,-920',
    ['DrownedValeHex', 'ShackledChasmHex'], 1)
  assert.ok(Math.abs(metres - 240.17) < .02)
})
