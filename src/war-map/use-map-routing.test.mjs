import { readFileSync } from 'node:fs'
import { effectScope, nextTick, shallowRef } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { bundledRouting } from './bundled-routing.mjs'
import { point as atlasPoint } from './model.mjs'
import { maxWaypoints, useMapRouting } from './use-map-routing.mjs'

const read = path => JSON.parse(readFileSync(new URL(`../../public${path}`, import.meta.url), 'utf8'))
const atlas = read('/map/atlas.json')
const response = data => ({ ok: true, json: async () => data })
const localFetch = vi.fn(async path => response(read(path)))
const region = (id, sites = []) => ({ id, name: atlas.regions.find(row => row.id === id).name, sites })
const arrival = { ...read('/map/travel/land.json').access[0], teamId: 'WARDENS', name: 'Barronhome' }
const ash = { region: 'AshFieldsHex', point: [725.64103, 890.31077] }
const sable = { region: 'SableportHex', point: [728.20518, 819.07997] }
const oarbreaker = { region: 'OarbreakerHex', point: [277.47253, 670.82603] }
const fish = { region: 'FishermansRowHex', point: [328.57143, 652.03923] }
let scope
function controller({ fetcher = localFetch, sites = [arrival] } = {}) {
  vi.stubGlobal('requestAnimationFrame', callback => setTimeout(callback, 0))
  vi.stubGlobal('cancelAnimationFrame', clearTimeout)
  const faction = shallowRef('WARDENS'), snapshot = shallowRef({ warNumber: 142 })
  const rows = shallowRef([region(sable.region, sites)])
  scope = effectScope()
  const routes = scope.run(() => useMapRouting({ atlas: shallowRef(atlas), rows, snapshot, faction, fetcher }))
  return { ...routes, faction, rows, snapshot }
}
afterEach(() => { scope?.stop(); vi.unstubAllGlobals(); vi.clearAllMocks() })

it('loads only manifest-indexed graphs, reuses a shared pilot, and uses roads outside the pilot', async () => {
  const loader = bundledRouting(atlas, localFetch)
  expect(localFetch).not.toHaveBeenCalled()
  const [a, b] = await Promise.all([loader.forRegion(ash.region, 142), loader.forRegion(sable.region, 142)])
  expect(a[0].graph).toBe(b[0].graph)
  expect(await loader.forRegion('ViperPitHex', 142)).toMatchObject([{ mode: 'land', path: '/map/roads/ViperPitHex.json' }])
  expect(await loader.forRegion(oarbreaker.region, 142)).toMatchObject([{ mode: 'water', path: '/map/travel/coast.json' }])
  expect(await loader.forRegion('NotAnAtlasRegion', 142)).toEqual([])
  expect(localFetch.mock.calls.map(([path]) => path).sort()).toEqual([
    '/map/roads/manifest.json', '/map/travel/manifest.json', '/map/travel/land.json', '/map/bridges/manifest.json', '/map/roads/ViperPitHex.json', '/map/travel/coast.json',
    '/map/terrain-routing/manifest.json',
  ].sort())
  loader.dispose()
})

it('falls back to indexed native roads on invalid travel data without upgrading regional coverage', async () => {
  const fetcher = vi.fn(async path => response(path === '/map/travel/land.json' ? { schemaVersion: 1 } : read(path)))
  const loader = bundledRouting(atlas, fetcher)
  expect(await loader.forRegion(ash.region, 142)).toMatchObject([{ path: '/map/roads/AshFieldsHex.json' }])
  expect(await loader.forRegion(sable.region, 142)).toMatchObject([{ path: '/map/roads/SableportHex.json' }])
  expect(fetcher.mock.calls.filter(([path]) => path === '/map/travel/land.json')).toHaveLength(1)
  loader.dispose()
})

it('hovers only compatible, exact friendly storage and refreshes on faction or ownership changes', async () => {
  const routes = controller()
  routes.updateHover(ash)
  await expect.poll(() => routes.hoverDrawing.value?.timeLabel).toMatch(/Barronhome.*\d+m \d+s · Dunne Transport/)
  expect(routes.drawing.value).toBeNull()
  const graph = read('/map/travel/land.json')
  const origin = graph.nodes.find(n => n.id === arrival.node)
  const drawing = routes.hoverDrawing.value
  expect(drawing.shape[0]).toEqual([origin.x,origin.y])
  expect(drawing.etas.map(e => e.id)).toEqual(['truck-empty'])
  expect(drawing.rail).toBe(false)
  routes.faction.value = 'COLONIALS'
  expect(routes.hoverDrawing.value).toBeNull()
  for (const patch of [{ x: arrival.x + .00001 }, { flags: 4 }, { flags: 16 }]) {
    routes.rows.value = [region(sable.region, [{ ...arrival, teamId: 'COLONIALS', ...patch }])]
    expect(routes.hoverDrawing.value).toBeNull()
  }
  routes.rows.value = [region(sable.region, [{ ...arrival, teamId: 'COLONIALS' }])]
  expect(routes.hoverDrawing.value).not.toBeNull()
  routes.updateHover(null)
  expect(routes.hoverDrawing.value).toBeNull()
})

it('chooses by ETA across both verified factions in neutral mode, and honors a selected faction', async () => {
  const [col, warden] = read('/map/roads/RedRiverHex.json').access.map(({ region, ...site }, node) => ({ ...site, node }))
  const red = region('RedRiverHex', [
    { ...col, name: 'Faster depot', teamId: 'COLONIALS' },
    { ...warden, name: 'Slower depot', teamId: 'WARDENS' },
  ])
  const { cx, cy } = atlas.regions.find(row => row.id === red.id)
  const fetcher = async path => {
    const raw = read(path)
    if (path === '/map/roads/RedRiverHex.json') {
      raw.nodes = [{ id: 'start', x: cx, y: cy }, { id: 0, x: cx + 5, y: cy }, { id: 1, x: cx - 1, y: cy }]
      raw.edges = [{ from: 'start', to: 0, kind: 'road', metres: 50 }, { from: 'start', to: 1, kind: 'road', metres: 100 }]
      raw.access = [col, warden].map(site => ({ ...site, region: red.id }))
    }
    return response(raw)
  }
  const routes = controller({ fetcher })
  routes.rows.value = [red]
  routes.faction.value = ''
  routes.updateHover({ point: [cx, cy], region: red.id })
  await expect.poll(() => routes.hoverDrawing.value?.timeLabel).toMatch(/Faster depot/)
  routes.faction.value = 'WARDENS'
  expect(routes.hoverDrawing.value?.timeLabel).toMatch(/Slower depot/)
  routes.faction.value = 'COLONIALS'
  expect(routes.hoverDrawing.value?.timeLabel).toMatch(/Faster depot/)
})

it('picks the quickest depot separately per vehicle in the permitted direction', async () => {
  const redId = 'RedRiverHex'
  const { cx, cy } = atlas.regions.find(row => row.id === redId)
  const access = read('/map/roads/RedRiverHex.json').access.slice(0, 2).map((entry, node) => ({ ...entry, node }))
  const fetcher = async path => {
    const raw = read(path)
    if (path === '/map/roads/RedRiverHex.json') {
      raw.nodes = [{ id: 'target', x: cx, y: cy }, { id: 0, x: cx + 7, y: cy }, { id: 1, x: cx - 3.4, y: cy }]
      raw.coverage.terrain = { status: 'partial', note: 'fixture' }
      raw.edges = [{ from: 0, to: 'target', kind: 'road', metres: 70, oneWay: true },
        { from: 1, to: 'target', kind: 'terrain', metres: 35, oneWay: true }]
      raw.access = access
    }
    return response(raw)
  }
  const routes = controller({ fetcher })
  routes.rows.value = [region(redId, access.map((entry, i) => ({ ...entry, name: i ? 'Hill depot' : 'Road depot', teamId: 'WARDENS' })))]
  routes.updateHover({ point: [cx, cy], region: redId })
  await expect.poll(() => routes.hoverDrawing.value?.etas).toMatchObject([{ id:'truck-empty', depot:'Road depot · Red River' }])
  expect(routes.hoverDrawing.value.shape).toEqual([[cx+7,cy],[cx,cy]])
  routes.landVehicle.value = 'walk'
  await nextTick()
  expect(routes.hoverDrawing.value.etas).toMatchObject([{ id:'walk', depot:'Hill depot · Red River' }])
  expect(routes.hoverDrawing.value.shape).toEqual([[cx-3.4,cy],[cx,cy]])
})

it('keeps grid snapping usable at deep zoom', async () => {
  const routes = controller()
  routes.updateHover({ ...ash, point:[ash.point[0]+.24,ash.point[1]+.15], fraction: 1e-6 })
  await expect.poll(() => routes.hoverDrawing.value?.timeLabel).toMatch(/Barronhome/)
})

it('does not re-show a hover after leaving while a graph is being read', async () => {
  let release
  const delayed = new Promise(resolve => { release = resolve })
  const fetcher = vi.fn(path => path.endsWith('land.json') ? delayed : localFetch(path))
  const routes = controller({ fetcher })
  routes.updateHover(ash)
  await expect.poll(() => fetcher.mock.calls.some(([path]) => path.endsWith('land.json'))).toBe(true)
  routes.updateHover(null)
  release(response(read('/map/travel/land.json')))
  await delayed
  expect(routes.hoverDrawing.value).toBeNull()
  expect(routes.status.value).toBe('')
})

it('plans ordered clicks in each mode with an explicit border delay, never across disconnected graphs', async () => {
  const routes = controller()
  routes.addWaypoint(ash)
  routes.addWaypoint(sable)
  await routes.addWaypoint(ash)
  expect(routes.status.value).toMatch(/Dunne Transport.*2 border crossings included/)
  const points = routes.drawing.value.waypoints
  expect(points).toHaveLength(3)
  expect(points[0]).toEqual(points[2])
  expect(routes.drawing.value.shape[0]).toEqual(routes.drawing.value.shape.at(-1))
  const accepted = routes.drawing.value
  await routes.addWaypoint(fish)
  expect(routes.status.value).toMatch(/No verified connection|outside the covered paths/)
  expect(routes.drawing.value).toBe(accepted)
  await routes.addWaypoint(sable)
  expect(routes.drawing.value.waypoints).toHaveLength(4)
  expect(routes.issue.value).toBe('')
  routes.clearWaypoints()
  expect(routes.drawing.value).toBeNull()
  routes.addWaypoint(oarbreaker)
  await routes.addWaypoint(fish)
  expect(routes.status.value).toMatch(/freighter.*1 border crossing included/)
  expect(routes.drawing.value.etas.map(e => e.id)).toEqual(['freighter'])
  const sailing = routes.drawing.value
  routes.compareMode.value = 'water'
  await expect.poll(() => routes.comparison.value?.pending).toBe(false)
  const times = routes.comparison.value.times
  expect(Object.keys(times)).toEqual(['freighter','barge','motorboat','water:LandingCraftW'])
  expect(routes.drawing.value).toBe(sailing)
  routes.compareMode.value = false
  for (const id of Object.keys(times)) {
    routes.waterVehicle.value = id
    await nextTick()
    expect(routes.drawing.value.etas).toMatchObject([{ id, time:times[id] }])
  }
  expect(routes.comparison.value).toBeNull()
  routes.clearWaypoints()
  routes.updateHover(fish)
  await expect.poll(() => routes.status.value).toBe('No connected water route from a linked friendly seaport.')
  expect(routes.hoverDrawing.value).toBeNull()
  routes.addWaypoint(fish)
  routes.snapshot.value = { warNumber: 143 }
  await expect.poll(() => routes.drawing.value).toBeNull()
})

it('draws just the next leg but previews total travel time through all waypoints', async () => {
  const routes = controller()
  await routes.addWaypoint(sable)
  const first = routes.drawing.value
  routes.updateHover(ash)
  await expect.poll(() => routes.hoverDrawing.value?.extension).toBe(true)
  expect(routes.hoverDrawing.value.shape[0]).toEqual(first.waypoints[0])
  expect(routes.hoverDrawing.value.etas[0].borders).toBe(1)
  expect(routes.drawing.value).toBe(first)
  await routes.addWaypoint(ash)
  const committed = routes.drawing.value
  routes.updateHover(sable)
  await expect.poll(() => routes.hoverDrawing.value?.shape[0]).toEqual(committed.waypoints[1])
  expect(routes.drawing.value).toBe(committed)
  const preview = routes.hoverDrawing.value.etas[0].time
  expect(preview).not.toEqual(committed.etas[0].time)
  await routes.addWaypoint(sable)
  expect(routes.drawing.value.etas[0].time).toBe(preview)
  await routes.undoWaypoint()
  expect(routes.drawing.value.etas[0].time).toBe(committed.etas[0].time)
  routes.updateHover(null)
  expect(routes.hoverDrawing.value).toBeNull()
})

it('undoes one accepted waypoint, not a rejected click, and supports a new branch', async () => {
  const routes = controller()
  await routes.addWaypoint(sable)
  const first = routes.drawing.value
  await routes.addWaypoint(ash)
  const pair = routes.drawing.value
  await routes.addWaypoint(sable)
  await routes.addWaypoint({ ...sable, point:[696.337,764.76] })
  expect(routes.issue.value).toMatch(/mountain/)
  await routes.undoWaypoint()
  expect(routes.issue.value).toBe('')
  expect(routes.drawing.value).toEqual(pair)
  await routes.undoWaypoint()
  expect(routes.drawing.value).toEqual(first)
  await routes.addWaypoint(ash)
  expect(routes.drawing.value).toEqual(pair)
  await routes.undoWaypoint()
  await routes.undoWaypoint()
  expect(routes.drawing.value).toBeNull()
  expect(routes.editing.value).toBe(false)
})

it('hovers from an eligible waterside stop until the first waypoint is selected', async () => {
  const id = 'OarbreakerHex'
  const site = read('/map/snapshot.json').regions[id].mapItems.find(s => s.name === 'Integrum Seaport')
  const stop = read('/map/water-routing/approaches.json').access.find(a => a.region === id && a.x === site.x && a.y === site.y)
  const { x,y } = read(`/map/water-routing/${id}.json`).nodes.find(n => n.id === stop.node)
  const routes = controller()
  routes.rows.value = [region(id,[site])]
  routes.updateHover(oarbreaker)
  await expect.poll(() => routes.hoverDrawing.value?.timeLabel, {timeout:8000}).toMatch(/Integrum Seaport.*freighter/)
  expect(routes.hoverDrawing.value.shape[0]).toEqual([x,y])
  expect(routes.hoverDrawing.value.etas.map(e => e.id)).toEqual(['freighter'])
  expect(routes.waypoints.value).toHaveLength(0)
  routes.faction.value = 'COLONIALS'
  await expect.poll(() => routes.status.value).toBe('No connected water route from a linked friendly seaport.')
  expect(routes.hoverDrawing.value).toBeNull()
  routes.faction.value = ''
  await expect.poll(() => routes.hoverDrawing.value?.timeLabel).toMatch(/Integrum Seaport/)
  await routes.addWaypoint(oarbreaker)
  const start = routes.drawing.value.waypoints[0]
  routes.updateHover(fish)
  await expect.poll(() => routes.hoverDrawing.value?.extension).toBe(true)
  expect(routes.hoverDrawing.value.shape[0]).toEqual(start)
  expect(routes.hoverDrawing.value.etas[0].depot).toBeUndefined()
})

it('previews water continuation across intermediate hexes, not a road or storage route', async () => {
  const routes = controller()
  const godcrofts = { region:'GodcroftsHex',point:[1545.05495,509.99274] }
  const wresta = { region:'WrestaHex',point:[1548.71795,702.44283] }
  await routes.addWaypoint(godcrofts)
  routes.updateHover(wresta)
  // The added Endless Shore corridor beats the old two-border route via Tempest alone.
  await expect.poll(() => routes.hoverDrawing.value?.etas[0], {timeout:8000}).toMatchObject({ id:'freighter', borders:3 })
  expect(routes.hoverDrawing.value.shape[0]).toEqual(routes.drawing.value.waypoints[0])
  expect(routes.waypoints.value).toHaveLength(1)
  await routes.addWaypoint(wresta)
  expect(routes.drawing.value.etas.map(e => e.id)).toEqual(['freighter'])
  expect(routes.drawing.value.etas[0].borders).toBe(3)
})

it('splits the ocean route on both legs when returning through the same exit', async () => {
  const routes = controller(), data = read('/map/ocean.json')
  const { fromNode, toNode } = data.groups[0].lanes[0]
  const [a,b] = [fromNode,toNode].map(id => {
    const {region,x,y} = data.portals.find(p => p.id === id)
    return { region, point:[x,y] }
  })
  for (const point of [a,b,a]) await routes.addWaypoint(point)
  const drawing = routes.drawing.value
  expect(drawing.ocean).toContain('The Oarbreaker Isles → Lykos Isle')
  expect(drawing.ocean).toContain('Lykos Isle → The Oarbreaker Isles')
  expect(drawing.breaks).toHaveLength(2)
  expect(drawing.etas.map(e => e.borders)).toEqual([2])
  expect(drawing.etas[0].metres).toBeCloseTo(2*data.groups[0].lanes[0].metres)
})

function port(name) {
  const snapshot = read('/map/snapshot.json')
  const match = s => s.name === `${name} Seaport` && s.iconType === 52
  const region = atlas.regions.find(r => snapshot.regions[r.id]?.mapItems.some(match))
  const storage = snapshot.regions[region.id].mapItems.find(match)
  return { region:region.id, point:atlasPoint(region,storage,atlas.geometry.hexRadius), storage }
}

// Use a shifted fixture, not a real port that a later survey can connect.
function unlinkedPort() {
  const p = port('Ashtown')
  return { ...p, storage:{ ...p.storage, x:p.storage.x + .0001 } }
}

it('prices two explicit seaport transfers with the faction default truck, omitting quayside gaps', async () => {
  const routes = controller(), a = port('Integrum'), b = port('Eidolo')
  const start = {region:a.region,point:[224.35897,740.47463]}
  routes.faction.value = 'COLONIALS'
  await routes.addWaypoint(start)
  await routes.addWaypoint(a)
  const ordinaryETA = routes.drawing.value.etas[0]
  expect(ordinaryETA).toMatchObject({id:'land:TruckC', vehicle:'R-1 Hauler'})
  routes.landVehicle.value = 'flatbed'
  routes.waterLogi.value = true
  await nextTick()
  await routes.addWaypoint(unlinkedPort())
  expect(routes.issue.value).toBe('This seaport has no verified water-side stop.')
  await routes.addWaypoint(start)
  await routes.addWaypoint(a)
  expect(routes.drawing.value.etas).toEqual([ordinaryETA])
  expect(routes.drawing.value.instruction).toContain('arrival seaport')
  await routes.addWaypoint(a)
  expect(routes.issue.value).toContain('different arrival seaport')
  expect(routes.waypoints.value).toHaveLength(2)
  routes.updateHover(b)
  await expect.poll(() => routes.hoverDrawing.value?.etas.map(e => e.id)).toEqual(['freighter'])
  const toPort = routes.hoverDrawing.value.etas[0].time
  await routes.addWaypoint(b)
  expect(routes.drawing.value.etas[0].time).toBe(toPort)
  const target = {region:b.region,point:[385.34799,620.88065]}
  routes.updateHover(target)
  await expect.poll(() => routes.hoverDrawing.value?.etas[0]).toMatchObject({id:'land:TruckC', vehicle:'R-1 Hauler'})
  const toTarget = routes.hoverDrawing.value.etas[0].time
  await routes.addWaypoint(target)
  expect(routes.drawing.value.etas[0].time).toBe(toTarget)
  expect(routes.issue.value).toBe('')
  const { landShapes,shape,waypoints,etas } = routes.drawing.value
  expect(waypoints).toHaveLength(4)
  expect(landShapes).toHaveLength(2)
  expect(landShapes[0].at(-1)).not.toEqual(shape[0])
  expect(landShapes[1][0]).not.toEqual(shape.at(-1))
  expect(etas.map(e => e.id)).toEqual(['freighter'])
  const ferry = etas[0].cost
  routes.waterVehicle.value = 'barge'
  await nextTick()
  const barge = routes.drawing.value.etas[0].cost
  expect(ferry).toMatchObject({crates:85,runs:6,craneSeconds:100})
  expect(barge).toMatchObject({crates:30,runs:2,craneSeconds:0})
  expect(barge.landSeconds).toBeGreaterThan(50)
  expect(ferry.landSeconds).toBe(barge.landSeconds)
  // Both vessels follow the same refined corridor, including two border waits.
  const sailing = speed => 2997.31 / speed + 20
  expect(ferry.sailingSeconds).toBeCloseTo(sailing(6.2),1)
  expect(barge.sailingSeconds).toBeCloseTo(sailing(5.5),1)
  expect(ferry.seconds).toBeCloseTo(6*barge.landSeconds + sailing(6.2) + 100,1)
  expect(barge.seconds).toBeCloseTo(2*barge.landSeconds + sailing(5.5),1)
  await routes.undoWaypoint()
  expect(routes.drawing.value.landShapes).toHaveLength(1)
  await routes.undoWaypoint()
  expect(routes.drawing.value.instruction).toContain('arrival seaport')
  expect(routes.drawing.value.etas).toEqual([ordinaryETA])
  await routes.addWaypoint(b)
  expect(routes.drawing.value.etas.map(e => e.id)).toEqual(['barge'])
})

it('keeps enough slots for the sailing instead of trapping water logi on a truck-only route', async () => {
  const routes = controller(), a = port('Integrum'), b = port('Eidolo')
  routes.waterLogi.value = true
  await nextTick()
  const truck = {region:a.region,point:[224.35897,740.47463]}
  for (let i=0; i<maxWaypoints-2; i++) await routes.addWaypoint(truck)
  await routes.addWaypoint(truck)
  expect(routes.issue.value).toContain('two seaports')
  expect(routes.waypoints.value).toHaveLength(maxWaypoints - 2)
  await routes.addWaypoint(a)
  await routes.addWaypoint(b)
  expect(routes.drawing.value.etas[0].cost.crates).toBe(85)
  expect(routes.drawing.value.instruction).toMatch(/12 waypoint limit/)
})

it('uses exact waterside stops and leaves an unlinked seaport out of the sailing route', async () => {
  const routes = controller()
  const access = read('/map/water-routing/approaches.json').access
  const start = port('Integrum'), end = port('Eidolo')
  const arrival = access.find(row => row.region === end.region && row.x === end.storage.x && row.y === end.storage.y)
  const { x,y } = read(`/map/water-routing/${end.region}.json`).nodes.find(n => n.id === arrival.node)
  await routes.addWaypoint(start)
  await routes.addWaypoint(end)
  const accepted = routes.drawing.value
  expect(accepted.waypoints[1]).toEqual([x,y])
  // Via Stema is faster even after both crossings; the direct seam is also connected.
  expect(accepted.etas[0]).toMatchObject({ id:'freighter', borders:2 })
  await routes.addWaypoint(unlinkedPort())
  expect(routes.issue.value).toBe('This seaport has no verified water-side stop.')
  expect(routes.drawing.value).toBe(accepted)
})

it('rejects mountain clicks without dropping the previous waypoint or snapping onto nearby routes', async () => {
  const routes = controller()
  await routes.addWaypoint(sable)
  const committed = routes.drawing.value
  const mountain = { ...ash, point:[718.31502,899.47506] }
  await routes.addWaypoint(mountain)
  expect(routes.issue.value).toBe('Impassable mountain terrain.')
  expect(routes.drawing.value).toBe(committed)
  routes.updateHover(mountain)
  await expect.poll(() => routes.hoverDrawing.value).toBeNull()
  await routes.addWaypoint(ash)
  expect(routes.drawing.value.waypoints).toHaveLength(2)
})

it('rejects off-network clicks, then still accepts the next valid point and bounds the queue', async () => {
  const routes = controller()
  await routes.addWaypoint(ash)
  const accepted = routes.drawing.value
  await routes.addWaypoint({ ...sable, point: [0, 0] })
  expect(routes.issue.value).toMatch(/outside the covered paths/)
  expect(routes.drawing.value).toBe(accepted)
  const attempts = Array.from({ length: maxWaypoints + 3 }, () => routes.addWaypoint(sable))
  await Promise.all(attempts)
  expect(routes.waypoints.value).toHaveLength(maxWaypoints)
  expect(routes.drawing.value.shape.length).toBeGreaterThan(1)
  expect(routes.drawing.value.instruction).toMatch(/12 waypoint limit/)
})

it('adds a storage marker by its exact access node, not by snapping its icon', async () => {
  const routes = controller()
  const selected = { ...sable, point: [0, 0], storage: arrival }
  await routes.addWaypoint(selected)
  const { x, y } = read('/map/travel/land.json').nodes.find(n => n.id === arrival.node)
  expect(routes.drawing.value.waypoints).toEqual([[x,y]])
  await routes.addWaypoint({ ...selected, storage: { ...arrival, flags: 4 } })
  expect(routes.issue.value).toMatch(/no usable linked entrance/)
  await routes.addWaypoint(ash)
  expect(routes.drawing.value.shape[0]).toEqual([x,y])
  expect(routes.drawing.value.etas).toHaveLength(1)
})

it('uses the baked world road network after clicks in independently covered regions', async () => {
  const routes = controller()
  const first = { region: 'CallahansPassageHex', point: [1004.60065, 423.65661] }
  const end = { region: 'DeadLandsHex', point: [925.30847, 574.81180] }
  await routes.addWaypoint(first)
  expect(routes.waypoints.value).toHaveLength(1)
  expect(localFetch.mock.calls.filter(([path]) => path.endsWith('/road-world/graph.json'))).toHaveLength(1)
  await routes.addWaypoint(end)
  const route = routes.drawing.value
  expect(route?.waypoints).toHaveLength(2)
  expect(route.etas[0]).toMatchObject({ id:'truck-empty', borders:2 })
  expect(route.metres).toBeGreaterThan(3000)
  expect(route.directions.at(-1)?.text).toBe('Reach waypoint 2')
  expect(localFetch.mock.calls.filter(([path]) => path.endsWith('/road-world/graph.json'))).toHaveLength(1)
})

it('uses world roadside origins for ordinary hover and clicks outside the old pilot hexes', async () => {
  const id = 'CallumsCapeHex', world = read('/map/road-world/graph.json')
  const stop = world.access.find(a => a.region === id && a.approach === 'roadside' && Math.abs(a.x - .6) < .1)
    ?? world.access.find(a => a.region === id && a.approach === 'roadside')
  const { x, y } = world.nodes.find(n => n.id === stop.node)
  const routes = controller({ fetcher:async path => path === '/map/terrain-routing/manifest.json' ? response(null) : localFetch(path) })
  routes.rows.value = [region(id, [{ ...stop, name:'Test depot', teamId:'WARDENS' }])]
  const target = { region:id, point:[x + 3, y], roadLimit:12 }
  routes.updateHover(target)
  await expect.poll(() => routes.hoverDrawing.value?.timeLabel).toMatch(/Test depot \(roadside\)/)
  expect(routes.hoverDrawing.value.shape[0]).toEqual([x,y])
  await routes.addWaypoint({ ...target, point:[x + 2, y + 3], storage:stop })
  expect(routes.drawing.value.waypoints).toEqual([[x,y]])
})

it('routes on an authored bridge overlay between road nodes and rejects a stale overlay', async () => {
  const id = 'DeadLandsHex', { cx, cy } = atlas.regions.find(r => r.id === id), atlasBuild = atlas.source.buildId
  let includeBridge = true
  const graph = read('/map/road-world/graph.json')
  graph.nodes = [0,1,7,8].map(x => ({ id:`road:${x}`, x:cx+x, y:cy }))
  graph.edges = [[0,1],[7,8]].map(([a,b]) => ({ from:`road:${a}`, to:`road:${b}`, kind:'road', metres:10 }))
  graph.access = []
  const fetcher = async path => response(path === '/map/bridges/manifest.json' ? {
    schemaVersion:1, atlasBuild:includeBridge ? atlasBuild : 'stale', edges:[{ from:'road:1', to:'road:7', kind:'road', metres:60 }],
  } : path === '/map/road-world/graph.json' ? graph : read(path))
  // Use only the road-world in this fixture: the real Deadlands grid is independent.
  const fetch = path => path.startsWith('/map/roads/') || path.startsWith('/map/travel/') ? response(null) : fetcher(path)
  const first = controller({ fetcher:fetch }), click = (c,x) => c.addWaypoint({ region:id, point:[cx+x,cy] })
  await click(first,0); await click(first,8)
  expect(first.drawing.value).toMatchObject({ bridge:true, metres:80 })
  scope.stop()
  includeBridge = false
  const stale = controller({ fetcher:fetch })
  await click(stale,0); await click(stale,8)
  expect(stale.waypoints.value).toHaveLength(1)
  expect(stale.issue.value).toMatch(/No connected route/)
})

it('combines dry ground in two waypoint regions with the shared road and bridge route', async () => {
  const ids = ['DeadLandsHex','LinnMercyHex'], { cx,cy } = atlas.regions.find(r => r.id === ids[0])
  const stops = ids.map((region,i) => ({ region, road:`${region}:road:test`, grid:`${region}:surface:0,0`, x:cx+10*i }))
  const [a,b] = stops, graph = read('/map/road-world/graph.json'), atlasBuild = atlas.source.buildId
  graph.nodes = stops.flatMap(p => [{ id:p.road, x:p.x, y:cy }, { id:p.road+':lead', x:p.x+1, y:cy }])
  graph.edges = stops.map(p => ({ from:p.road,to:p.road+':lead',kind:'road',metres:11 }))
  graph.access = [{ region:a.region, iconType:33, x:.5,y:.5,node:a.road }]
  const manifest = { schemaVersion:1, atlasBuild, regions:Object.fromEntries(ids.map(id => [id,`${id}.json`])) }
  const overlays = new Map(stops.map(p => [`/map/terrain-routing/${p.region}.json`, {
    schemaVersion:1, atlasBuild, region:p.region, nodes:[{ id:p.grid,x:p.x,y:cy+5 }],
    edges:[{ from:p.grid,to:p.road,kind:'terrain',metres:55 }],
  }]))
  const fetcher = vi.fn(async path => response(path === '/map/road-world/graph.json' ? graph :
    path === '/map/terrain-routing/manifest.json' ? manifest : overlays.get(path) ??
    (path === '/map/bridges/manifest.json' ? { schemaVersion:1, atlasBuild, edges:[{ from:a.road,to:b.road,kind:'road',metres:110 }] } :
      path.startsWith('/map/travel/') || path.startsWith('/map/roads/') ? null : read(path))))
  const routes = controller({ fetcher })
  routes.rows.value = [region(a.region,[{ ...graph.access[0],name:'Fixture depot',teamId:'WARDENS' }])]
  const points = [a,b].map(p => ({ region:p.region, point:[p.x,cy+5] }))
  routes.updateHover(points[1])
  await expect.poll(() => routes.hoverDrawing.value?.timeLabel).toMatch(/Fixture depot/)
  expect(routes.hoverDrawing.value).toMatchObject({ bridge:true, terrain:true, metres:165 })
  await routes.addWaypoint(points[0]); await routes.addWaypoint(points[1])
  expect(routes.drawing.value).toMatchObject({ bridge:true, terrain:true, metres:220, waypoints:points.map(p => p.point) })
  expect(routes.drawing.value.etas[0]).toMatchObject({ id:'truck-empty', time:'0m 38s' })
  expect(fetcher.mock.calls.filter(([url]) => url === `/map/terrain-routing/${b.region}.json`)).toHaveLength(1)
})

it('loads the optional mapped-road overlay once and removes it when toggled off', async () => {
  const routes = controller()
  expect(routes.roadLayer.value).toBe('')
  expect(localFetch).not.toHaveBeenCalled()
  routes.showRoads.value = true
  await vi.waitFor(() => expect(routes.roadLayer.value.startsWith('M')).toBe(true))
  routes.showRoads.value = false
  await nextTick()
  expect(routes.roadLayer.value).toBe('')
  routes.showRoads.value = true
  await vi.waitFor(() => expect(routes.roadLayer.value.startsWith('M')).toBe(true))
  expect(localFetch.mock.calls.filter(([path]) => path.endsWith('/road-world/graph.json'))).toHaveLength(1)
})

it('can switch accepted waypoints from fastest time to shortest road without mistaking distance for ETA', async () => {
  const region = 'RedRiverHex', { cx, cy } = atlas.regions.find(row => row.id === region)
  const fetcher = async path => {
    const raw = read(path)
    if (path === `/map/roads/${region}.json`) {
      raw.nodes = [{ id:'start', x:cx, y:cy }, { id:'end', x:cx+6, y:cy }, { id:'detour', x:cx+3, y:cy-6 }]
      raw.edges = [{ from:'start',to:'end',kind:'road',metres:70,borderCrossings:2 },
        { from:'start',to:'detour',kind:'road',metres:70 }, { from:'detour',to:'end',kind:'road',metres:70 }]
      raw.access = []
    }
    return response(raw)
  }
  const routes = controller({ fetcher })
  await routes.addWaypoint({ region, point:[cx,cy] })
  await routes.addWaypoint({ region, point:[cx+6,cy] })
  expect(routes.drawing.value.etas).toMatchObject([{ id:'truck-empty', metres:140, time:'0m 8s', borders:0 }])
  routes.shortest.value = true
  await nextTick()
  expect(routes.drawing.value.etas).toMatchObject([{ id:'truck-empty', metres:70, time:'0m 24s', borders:2 }])
  expect(routes.drawing.value.waypoints).toHaveLength(2)
})

it('falls back to the local grid and roads if a transit node moved between builds', async () => {
  const id = 'DeadLandsHex', stop = `${id}:surface:-240,-160`
  const loader = bundledRouting(atlas, async path => {
    const data = read(path)
    if (path.endsWith('/transit.json')) data.nodes.find(n => n.id === stop).x += 1
    return response(data)
  })
  const { graph } = (await loader.forMapRegion(id,142)).at(-1)
  expect(graph.nodes.get(stop)).toEqual([978.02198,591.55492])
  expect(graph.nodes.get(`${id}:deck:BPDrawbridge2_124:0`)).toBeUndefined()
  expect(graph.terrainMasks.has(id)).toBe(true)
  expect(graph.edges.some(e => e.kind === 'road')).toBe(true)
  loader.dispose()
})

it('routes from Abandoned Ward over a surveyed deck with dry approaches, not a road spline', async () => {
  const routes = controller(), region = 'DeadLandsHex'
  const storage = read('/map/terrain-routing/approaches.json').access.find(a => a.node === `${region}:surface:-200,0`)
  await routes.addWaypoint({ region, storage, point:[980.6,606.5] })
  await routes.addWaypoint({ region, point:[978.02198,591.55492] })
  expect(routes.issue.value).toBe('')
  expect(routes.drawing.value).toMatchObject({ bridge:true,terrain:true })
  expect(routes.drawing.value.metres).toBeGreaterThan(180)
})

it('times a dry border exactly once and only loads the two requested grids', async () => {
  const routes = controller()
  await routes.addWaypoint({ region:'GutterHex', point:[367.03297,348.70123] })
  await routes.addWaypoint({ region:'KuuraStrandHex', point:[367.03297,344.11909] })
  expect(routes.drawing.value.etas).toMatchObject([{ id:'truck-empty', borders:1, metres:50.31,time:'0m 25s' }])
  for (const [id,time] of [['big-train-forward','0m 16s'],['small-train-forward','0m 23s']]) {
    routes.landVehicle.value = id
    await nextTick()
    expect(routes.drawing.value.etas).toMatchObject([{ id,borders:1,time }])
  }
  expect(localFetch.mock.calls.filter(([url]) => url.endsWith('/transit.json'))).toHaveLength(1)
  expect(localFetch.mock.calls.filter(([url]) => /terrain-routing\/.+Hex\.json$/.test(url))).toHaveLength(2)
})

it('includes only the large train on a surveyed railway span and removes it in road-only mode', async () => {
  const routes = controller(), region = 'DeadLandsHex'
  routes.landVehicle.value = 'big-train-forward'
  await routes.addWaypoint({ region, point:[993.600928,614.2531932] })
  await routes.addWaypoint({ region, point:[990.79389994,610.51700318] })
  const rail = routes.drawing.value.etas.filter(e => e.id.includes('train'))
  expect(rail).toMatchObject([{ id:'big-train-forward',metres:51.01,time:'0m 6s' }])
  expect(routes.drawing.value.bridge).toBe(true)
  routes.shortest.value = true
  await nextTick()
  expect(routes.drawing.value?.etas.some(e => e.id.includes('train')) ?? false).toBe(false)
})

it('keeps the short Isawa frontage local, excluding the gap to the quay from distance and time', async () => {
  const routes = controller(), region = 'GodcroftsHex'
  const ports = read('/map/terrain-routing/approaches.json').access.filter(a => a.region === region && a.iconType === 52)
  await routes.addWaypoint({ region, storage:ports.find(p => p.gapMetres > 0), point:[1613,396] })
  expect(routes.drawing.value.quayGap).toBe(12.7)
  await routes.addWaypoint({ region, point:[1607.50916,390.94861] })
  expect(routes.drawing.value).toMatchObject({ metres:28.15,terrain:true })
  await routes.addWaypoint({ region, storage:ports.find(p => !p.gapMetres), point:[1553,461] })
  expect(routes.issue.value).toContain('No connected route')
  expect(routes.waypoints.value).toHaveLength(2)
})

it('clear does not let an outstanding click resurrect a route', async () => {
  let release
  const delayed = new Promise(resolve => { release = resolve })
  const fetcher = vi.fn(path => path.endsWith('land.json') ? delayed : localFetch(path))
  const routes = controller({ fetcher })
  const click = routes.addWaypoint(ash)
  await expect.poll(() => fetcher.mock.calls.some(([path]) => path.endsWith('land.json'))).toBe(true)
  routes.clearWaypoints()
  release(response(read('/map/travel/land.json')))
  await click
  expect(routes.drawing.value).toBeNull()
  expect(routes.editing.value).toBe(false)
})
