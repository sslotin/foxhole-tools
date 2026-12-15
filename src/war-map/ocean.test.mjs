import { readFileSync } from 'node:fs'
import { it, expect } from 'vitest'
import { oceanOverlay } from './ocean.mjs'
import { createWaterRouting } from './routing-water.mjs'
import { routeThrough } from './routing-solver.mjs'

const read = path => JSON.parse(readFileSync(new URL(`../../public${path}`, import.meta.url)))
const atlas = read('/map/atlas.json'), data = read('/map/ocean.json')
const active = new Set(atlas.regions.map(r => r.id))
const lanes = roster => oceanOverlay(data, atlas, roster).links.filter(l => l.ocean)

it('uses only the first active native face on each coast, not every possible island pairing', () => {
  const roster = new Set(active)
  const pairs = () => [...new Set(lanes(roster).map(l => l.ocean.names.join('/')))].sort()
  expect(pairs()).toEqual(['The Oarbreaker Isles/Lykos Isle'])
  expect(lanes(roster)).toHaveLength(6)
  roster.delete('OarbreakerHex')
  expect(pairs()).toEqual(["Fisherman's Row/Lykos Isle", 'Stema Landing/Lykos Isle'])
  roster.delete('LykosIsleHex')
  expect(pairs()).toEqual(["Fisherman's Row/Godcrofts", 'Stema Landing/Tempest Island'])
  for (const id of ['FishermansRowHex','StemaLandingHex','GodcroftsHex','TempestIslandHex']) roster.delete(id)
  expect(pairs()).toEqual(['Westgate/Stlican Shelf'])
  roster.delete('WestgateHex')
  expect(pairs()).toEqual([])
})

it('rejects a stale atlas, a misplaced border or a made-up sailing cost', () => {
  expect(oceanOverlay({...data, atlasBuild:'other'}, atlas)).toBeNull()
  const broken = structuredClone(data)
  for (const group of broken.groups) for (const row of group.lanes) {
    if (row.depart[1] > 600) row.arrive = row.depart
    else row.metres += 1
  }
  expect(oceanOverlay(broken, atlas).portals).toHaveLength(0)
})

it('sails both ways on every full-map ocean lane with one border delay, not the atlas chord', async () => {
  const router = createWaterRouting(atlas, read, active)
  const points = new Map(data.portals.map(p => [p.id, { region:p.region, point:[p.x,p.y] }]))
  for (const lane of lanes(active)) {
    const trip = [points.get(lane.from),points.get(lane.to)]
    const {graph} = await router.forTrip(trip)
    expect(graph.waterRegions.size).toBe(2)
    for (const profile of graph.profiles) {
      const snaps = trip.map(p => graph.waterRegions.get(p.region).snapWater(p.point,profile))
      for (const reverse of [false,true]) {
        const route = routeThrough(graph,profile,reverse ? [...snaps].reverse() : snaps)
        expect(route.borders).toBe(1)
        expect(route.metres).toBe(lane.metres)
        expect(route.seconds).toBeCloseTo(lane.metres/profile.speed.water.mps + 10, 7)
        expect(route.ocean[0].names).toEqual(reverse ? [...lane.ocean.names].reverse() : lane.ocean.names)
      }
    }
  }
})
