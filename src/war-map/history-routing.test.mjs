import { readFileSync } from 'node:fs'
import { effectScope, nextTick, shallowRef } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { historyOrigins, historyRouting } from './history-routing.mjs'
import { nativeSiteIndex, nativeSites } from './subregions.mjs'
import { regionsIndex } from './model.mjs'
import { sourceKey } from './routing-graph.mjs'
import { useMapRouting } from './use-map-routing.mjs'

const read = path => JSON.parse(readFileSync(new URL(`../../public${path}`, import.meta.url)))
const atlas = read('/map/atlas.json')
const region = 'AcrithiaHex'
const site = nativeSites(region).find(s => s.name === 'Patridia')
const quay = read('/map/water-routing/approaches.json').access.find(a => a.region === region)
const report = { ...site, owner:'WARDENS', at:5 }
const history = (sites = [], cursor = 5) => ({ atlas, observations:new Map([[region,{sites}]]), shard:'able', warNumber:132, cursor })
const context = (...args) => historyRouting(atlas,history(...args))

it('requires a modern active Able footprint, including matching region centers', () => {
  const moved = { ...atlas.regions[0], cx:1 }
  for (const change of [{ shard:'charlie' }, { warNumber:131 }, { atlas:null },
    { atlas:{ ...atlas, regions:atlas.regions.slice(1) } },
    ...[moved, { ...atlas.regions[0], status:'disabled' }, { ...atlas.regions[0], status:'unknown' }]
      .map(first => ({ atlas:{ ...atlas, regions:[first, ...atlas.regions.slice(1)] } }))]) {
    expect(historyRouting(atlas,{ ...history(), ...change })).toEqual({ snapshot:null, rows:[] })
  }
  expect(context().rows).toHaveLength(53)
})

it('reuses control across clock ticks, keeping graph access out of reports and using the same rows in the worker', () => {
  const first = context([report]), next = context([{ ...report }], 10)
  expect(next.snapshot).toBe(first.snapshot)
  expect(next.rows).toBe(first.rows)
  expect(first.rows.flatMap(r => r.sites).every(s => [45,56].includes(s.iconType))).toBe(true)
  const rows = regionsIndex(atlas,structuredClone(first.snapshot))
  const origins = historyOrigins(rows,[sourceKey(quay)])
  expect(origins[0].sites).toMatchObject([{ iconType:52, teamId:'WARDENS', name:expect.stringMatching(/Approximate seaport site.*area control/) }])
  const flip = context([{ ...report, owner:'COLONIALS' }])
  expect(historyOrigins(flip.rows,[sourceKey(quay)])[0].sites[0].teamId).toBe('COLONIALS')
  expect(context([report],4).snapshot).not.toBe(flip.snapshot)
})

it('never reaches past an unreported, ambiguous, lost, future or neutral area to another friendly base', () => {
  const other = { ...nativeSites(region)[0], owner:'WARDENS', at:1 }
  for (const reports of [[], [report, report], [{ ...report, owner:null, wasTeam:'WARDENS' }],
    [{ ...report, at:6 }], [{ ...report, region:'DeadLandsHex' }], [{ ...report, owner:'NONE' }], [{ ...report, coordinates:other.coordinates }]]) {
    const { rows } = context([other,...reports])
    expect(historyOrigins(rows,[sourceKey(quay)])).toEqual([])
  }
})

it('uses only the same anchored opening cell until a report supersedes it, including explicit losses', () => {
  const opening = { ...site, id:'opening-7', owner:'COLONIALS' }
  const origin = (sites, source = opening) => {
    const { rows } = historyRouting(atlas, { ...history(sites), openingSites:[source], anchors:nativeSiteIndex })
    return historyOrigins(rows,[sourceKey(quay)])[0]?.sites[0].teamId
  }
  expect(origin([])).toBe('COLONIALS')
  expect(origin([], { ...opening, region:'DeadLandsHex' })).toBeUndefined()
  expect(origin([], { ...opening, coordinates:{ x:.5, y:.5 } })).toBeUndefined()
  expect(origin([], { ...opening, at:6 })).toBeUndefined()
  expect(origin([report])).toBe('WARDENS')
  for (const owner of ['NONE',null]) expect(origin([{ ...report, owner }])).toBeUndefined()
  expect(origin([{ ...report, coordinates:null, owner:null }])).toBeUndefined()
})

let scope
function controller() {
  const snapshot = shallowRef(context().snapshot), rows = shallowRef(context().rows)
  const fetcher = vi.fn(async path => ({ ok:true, json:async () => read(path) }))
  scope = effectScope()
  const routes = scope.run(() => useMapRouting({ atlas:shallowRef(atlas), snapshot, rows, faction:shallowRef('WARDENS'), fetcher }))
  const seek = reports => {
    const next = context(reports)
    snapshot.value = next.snapshot
    rows.value = next.rows
    return nextTick()
  }
  return { ...routes, seek, fetcher }
}
afterEach(() => { scope?.stop(); vi.unstubAllGlobals() })

it('routes points without origins, preserving selected rail and water quotes when area control changes', async () => {
  const routes = controller()
  await routes.addWaypoint({ region:'GutterHex', point:[367.03297,348.70123] })
  await routes.addWaypoint({ region:'KuuraStrandHex', point:[367.03297,344.11909] })
  expect(routes.drawing.value.etas[0]).toMatchObject({ id:'truck-empty', time:'0m 25s' })
  routes.landVehicle.value = 'big-train-forward'
  await nextTick()
  const rail = routes.drawing.value
  expect(rail.etas[0]).toMatchObject({ id:'big-train-forward', time:'0m 16s' })
  await routes.seek([report])
  expect(routes.drawing.value).toBe(rail)
  routes.clearWaypoints()
  routes.waterVehicle.value = 'barge'
  await routes.addWaypoint({ region:'OarbreakerHex', point:[277.47253,670.82603] })
  await routes.addWaypoint({ region:'FishermansRowHex', point:[328.57143,652.03923] })
  const sailing = routes.drawing.value
  expect(sailing.etas[0]).toMatchObject({ id:'barge', borders:1 })
  await routes.seek([])
  expect(routes.drawing.value).toBe(sailing)
  expect(routes.fetcher.mock.calls.filter(([url]) => url.endsWith('/transit.json'))).toHaveLength(1)
})

it('previews from linked sites in the current cell only and drops them immediately on loss', async () => {
  vi.stubGlobal('requestAnimationFrame', callback => setTimeout(callback, 0))
  vi.stubGlobal('cancelAnimationFrame', clearTimeout)
  const routes = controller()
  const town = { ...nativeSites(region).find(s => s.name === 'Thetus Ring'), at:5, owner:'WARDENS' }
  await routes.seek([town])
  routes.updateHover({ region, point:[1131.68498,1009.90476] })
  await expect.poll(() => routes.hoverDrawing.value?.timeLabel, {timeout:3000}).toMatch(/Approximate storage depot site.*Dunne Transport/)
  routes.landVehicle.value = 'big-train-forward'
  await expect.poll(() => routes.hoverDrawing.value?.rail).toBe(true)
  await routes.seek([{ ...town, owner:null }])
  expect(routes.hoverDrawing.value).toBeNull()
  await routes.seek([report])
  routes.updateHover({ region, point:[1153.663,1064.8905] })
  await expect.poll(() => routes.hoverDrawing.value?.timeLabel, {timeout:3000}).toMatch(/Approximate seaport site.*freighter/)
  await routes.seek([{ ...report, owner:'COLONIALS' }])
  expect(routes.hoverDrawing.value).toBeNull()
  await expect.poll(() => routes.status.value).toMatch(/No connected water route/)
})
