import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import atlas from '../../public/map/atlas.json' with { type: 'json' }
import capture from '../../public/map/snapshot.json' with { type: 'json' }
import manifest from '../../public/map/roads/manifest.json' with { type: 'json' }
import { readRoutingGraph } from './routing-graph.mjs'
import { insideHex } from './geometry.mjs'
import { routeBetween, routeWaypoints, snapPoint } from './routing-solver.mjs'
import { bundledRouting } from './bundled-routing.mjs'

const read = id => JSON.parse(readFileSync(new URL(`../../public/map/roads/${id}.json`, import.meta.url)))

it('pins bundled access to actual map markers and uses only in-region road geometry', () => {
  expect(Object.keys(manifest)).toHaveLength(43)
  for (const [id, size] of Object.entries(manifest)) {
    const region = atlas.regions.find(r => r.id === id)
    const raw = read(id), graph = readRoutingGraph(raw, atlas)
    expect(graph.edges).toHaveLength(size)
    expect(graph.edges.every(e => e.kind === 'road' && e.borderCrossings === 0 &&
      e.shape.every(p => insideHex(p, region, atlas.geometry.hexRadius + .00001)))).toBe(true)
    for (const access of raw.access) {
      expect(access.region).toBe(id)
      expect(capture.regions[id].mapItems.some(m => m.iconType === access.iconType && m.x === access.x && m.y === access.y)).toBe(true)
    }
  }
})

it('routes across the dam and around its parapet to Checkpoint Bua without leaving the hex', async () => {
  const loader = bundledRouting(atlas, async path => ({ ok:true, json:async () =>
    JSON.parse(readFileSync(new URL(`../../public${path}`, import.meta.url))) }))
  try {
    const { graph } = (await loader.forMapRegion('MarbanHollow',143)).at(-1)
    const truck = graph.profiles.find(p => p.id === 'truck-empty')
    const at = id => snapPoint(graph, graph.nodes.get(`MarbanHollow:road:${id}`), truck)
    const base = snapPoint(graph,[1177.382172,503.540001],truck)
    const route = routeBetween(graph,truck,at(12526),base)
    expect(route).toMatchObject({bridge:true,borders:0})
    expect(route.metres).toBeGreaterThan(400) // the short direct chord crosses a wall
    expect(route.metres).toBeLessThan(450)
    for (const [a,b] of [[12517,12518],[12534,12535]]) {
      const leg = routeBetween(graph,truck,at(a),at(b))
      expect(leg).toMatchObject({bridge:true,borders:0})
      expect(leg.metres).toBeLessThan(30)
    }
  } finally { loader.dispose() }
})

it('routes two positions along a real Deadlands road without an invented connector', () => {
  const graph = readRoutingGraph(read('DeadLandsHex'), atlas)
  const profile = graph.profiles.find(p => p.id === 'truck-empty')
  const road = graph.edges.find(e => e.metres > 100)
  const route = routeWaypoints(graph, profile, [road.shape[0], road.shape.at(-1)].map(point => ({ point })))
  expect(route.seconds).toBeGreaterThan(0)
  expect(route.shape[0]).toEqual(road.shape[0])
  expect(route.shape.at(-1)).toEqual(road.shape.at(-1))
  expect(route.borders).toBe(0)
})
