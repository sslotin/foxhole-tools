import { effectScope, nextTick, shallowRef, watch } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { useBackgroundRouting } from './use-background-routing.mjs'
import { routingSession } from './routing-session.mjs'
import { historyRouting } from './history-routing.mjs'
import { nativeSites } from './subregions.mjs'
import { regionsIndex } from './model.mjs'
import { readFileSync } from 'node:fs'

const read = path => JSON.parse(readFileSync(new URL(`../../public${path}`, import.meta.url), 'utf8'))
const atlas = read('/map/atlas.json')
const region = 'RedRiverHex', { cx, cy } = atlas.regions.find(row => row.id === region)
const location = { region, point:[cx, cy] }
const raw = read(`/map/roads/${region}.json`)
const depot = { ...raw.access[0], teamId:'WARDENS', name:'Depot', node:1 }
const graph = { ...raw, access:[depot], nodes:[{id:1, x:cx+1, y:cy}, {id:2, x:cx, y:cy}],
  edges:[{from:1, to:2, kind:'road', metres:10}] }
let scope
function start() {
  const fetcher = vi.fn(async path => ({ ok:path.startsWith('/map/roads/'),
    json:async () => path.endsWith('manifest.json') ? { [region]:1 } : graph }))
  vi.stubGlobal('fetch', fetcher)
  vi.stubGlobal('requestAnimationFrame', callback => setTimeout(callback, 0))
  vi.stubGlobal('cancelAnimationFrame', clearTimeout)
  const queue = [], terminate = vi.fn()
  let worker
  vi.stubGlobal('Worker', class {
    constructor() { worker = this }
    postMessage(data) { queue.push(structuredClone(data)) }
    terminate = terminate
  })
  scope = effectScope()
  const faction = shallowRef('WARDENS')
  const snapshot = shallowRef({ warNumber:143, regions:{ [region]:{ mapItems:[depot] } } })
  const state = { atlas:shallowRef(atlas), rows:shallowRef(regionsIndex(atlas, snapshot.value)), snapshot, faction }
  const routes = scope.run(() => useBackgroundRouting(state))
  const post = data => worker.onmessage?.({ data:structuredClone(data) })
  const receive = scope.run(() => routingSession(post))
  async function deliver() {
    await nextTick()
    while (queue.length) { receive(queue.shift()); await nextTick() }
  }
  return { routes, queue, worker, post, deliver, terminate, fetcher, faction, snapshot }
}
afterEach(() => { scope.stop(); vi.unstubAllGlobals() })

it('sends display data only, keeps the atlas across refreshes and invalidates storage selection', async () => {
  const { routes, deliver, queue, fetcher, snapshot, faction, terminate } = start()
  await deliver()
  expect(fetcher).not.toHaveBeenCalled()
  routes.updateHover(location)
  await deliver()
  await expect.poll(() => routes.hoverDrawing.value?.timeLabel).toMatch(/Depot/)
  expect(routes.hoverDrawing.value).not.toHaveProperty('graph')
  faction.value = 'COLONIALS'
  await deliver()
  expect(routes.hoverDrawing.value).toBeNull()
  snapshot.value = { ...snapshot.value, regions:{ [region]:{ mapItems:[{...depot, teamId:'COLONIALS'}] } } }
  await nextTick()
  expect(Object.keys(queue[0].inputs)).toEqual(['snapshot'])
  await deliver()
  await expect.poll(() => routes.hoverDrawing.value?.timeLabel).toMatch(/Depot/)
  expect(fetcher.mock.calls.filter(([url]) => url.endsWith(`${region}.json`))).toHaveLength(1)
  scope.stop()
  expect(terminate).toHaveBeenCalledOnce()
})

it('prices the open list top down without replacing the route, and discards canceled quotes', async () => {
  const { routes, deliver, post, queue } = start()
  await deliver()
  routes.addWaypoint(location)
  routes.addWaypoint({ region, point:[cx+1, cy] })
  await deliver()
  await expect.poll(() => routes.queued.value).toBe(0)
  expect(routes.comparison.value).toBeNull()
  const original = routes.drawing.value
  expect(original.etas).toMatchObject([{ id:'truck-empty', vehicle:'Dunne Transport', time:'0m 1s' }])
  const order = []
  scope.run(() => watch(routes.comparison, result => {
    if (result?.pending) order.push(Object.keys(result.times))
  }))
  routes.compareMode.value = 'land'
  await nextTick()
  const version = queue.at(-1).version
  await deliver()
  await expect.poll(() => order.length).toBeGreaterThan(3)
  expect(order.slice(0,4)).toEqual([[],['truck-empty'],['truck-empty','flatbed'],['truck-empty','flatbed','walk']])
  expect(routes.comparison.value.times).not.toHaveProperty('truck-loaded')
  expect(routes.comparison.value.times['truck-empty']).toBe(original.etas[0].time)
  expect(routes.drawing.value).toEqual(original)
  routes.compareMode.value = false
  await deliver()
  post({ version, comparison:{ mode:'land', times:{ flatbed:'stale' } } })
  expect(routes.comparison.value).toBeNull()
  routes.landVehicle.value = 'flatbed'
  await deliver()
  expect(routes.drawing.value.etas).toMatchObject([{ id:'flatbed' }])
  expect(routes.drawing.value.waypoints).toEqual(original.waypoints)
})

it('clears immediately and ignores results that were already in flight on Escape', async () => {
  const { routes, post, deliver, queue } = start()
  await deliver()
  routes.addWaypoint(location)
  const version = queue.at(-1).version
  expect(routes.editing.value).toBe(true)
  routes.clearWaypoints()
  post({ version, view:{ editing:true, drawing:{ waypoints:[location.point] } } })
  expect(routes.editing.value).toBe(false)
  expect(routes.drawing.value).toBeNull()
  await deliver()
  expect(routes.waypoints.value).toEqual([])
})

it('keeps rapid clicks ordered, blocks undo while queued, and restores the accepted prefix after a worker error', async () => {
  const { routes, deliver, queue, worker } = start()
  await deliver()
  const other = { region, point:[cx+1, cy] }
  routes.addWaypoint(location)
  routes.addWaypoint(other)
  routes.undoWaypoint()
  expect(queue.map(m => m.action)).toEqual(['addWaypoint', 'addWaypoint'])
  await deliver()
  await expect.poll(() => routes.queued.value).toBe(0)
  expect(routes.drawing.value.waypoints).toEqual([location.point,other.point])
  routes.undoWaypoint()
  await deliver()
  await expect.poll(() => routes.drawing.value?.waypoints).toEqual([location.point])
  worker.onerror({ preventDefault:vi.fn() })
  await nextTick()
  await expect.poll(() => routes.drawing.value?.waypoints).toEqual([location.point])
  routes.clearWaypoints()
  await nextTick()
  expect(routes.drawing.value).toBeNull()
})

it('does not resurrect a pending click if Escape wins the worker fallback race', async () => {
  const { routes, worker, fetcher } = start()
  routes.addWaypoint(location)
  worker.onerror({ preventDefault:vi.fn() })
  routes.clearWaypoints()
  await nextTick()
  await nextTick()
  expect(routes.waypoints.value).toEqual([])
  expect(routes.queued.value).toBe(0)
  expect(fetcher).not.toHaveBeenCalled()
})

it('replays a click made while a module worker fails to start', async () => {
  const { routes, worker } = start()
  routes.addWaypoint(location)
  worker.onerror({ preventDefault:vi.fn() })
  await expect.poll(() => routes.drawing.value?.waypoints).toEqual([location.point])
})

it('seeks without stale storage or losing accepted waypoints in the worker and its fallback', async () => {
  const { routes, snapshot, deliver, worker, queue, fetcher } = start()
  const seek = (owner, cursor) => {
    const sites = nativeSites(region).map(s => ({ ...s, at:1, owner }))
    const observations = new Map([[region,{sites}]])
    snapshot.value = historyRouting(atlas,{ atlas, shard:'able', warNumber:143, cursor, observations }).snapshot
  }
  seek('WARDENS',1)
  await deliver()
  routes.updateHover(location)
  await deliver()
  await expect.poll(() => routes.hoverDrawing.value?.timeLabel).toMatch(/Approximate storage depot site/)
  seek('WARDENS',2)
  await nextTick()
  expect(queue).toHaveLength(0)
  seek(null,3)
  await nextTick()
  expect(routes.hoverDrawing.value).toBeNull()
  await deliver()
  expect(routes.hoverDrawing.value).toBeNull()
  routes.addWaypoint(location)
  routes.addWaypoint({ region, point:[cx+1, cy] })
  await deliver()
  await expect.poll(() => routes.queued.value).toBe(0)
  const accepted = routes.drawing.value
  expect(accepted.waypoints).toHaveLength(2)
  seek('COLONIALS',4)
  await deliver()
  expect(routes.drawing.value).toEqual(accepted)
  expect(fetcher.mock.calls.filter(([url]) => url.endsWith(`${region}.json`))).toHaveLength(1)
  worker.onerror({ preventDefault:vi.fn() })
  await nextTick()
  await expect.poll(() => routes.drawing.value).toEqual(accepted)
  seek(null,5)
  await nextTick()
  expect(routes.drawing.value).toEqual(accepted)
})
