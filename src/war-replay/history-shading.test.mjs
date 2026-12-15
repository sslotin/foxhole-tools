import { expect, it } from 'vitest'
import { historyShading } from './history-shading.mjs'
import { mapAt } from './model.mjs'

const centre = { id: 'A', cx: 0, cy: 0 }
const east = { id: 'B', cx: 150, cy: Math.sqrt(3) * 50 }
const anchor = (id, x, region = 'A') => ({ id, name: id, region, kind: 'town', coordinates: { x, y: .5 } })
const opening = (site, owner) => ({ ...site, id: `opening-${site.id}`, owner })
const a = anchor('a', .25), b = anchor('b', .5), c = anchor('c', .75)
function shade(sites, layout, observations = new Map(), regions = [centre]) {
  const atlas = { geometry: { hexRadius: 100 }, regions }
  return historyShading(atlas, Map.groupBy(sites, s => s.region), observations, layout)
}

it('keys configured shading by geometry identity without creating an observation or reusing anchor ownership', () => {
  const observations = new Map()
  const stale = { ...a, owner: 'COLONIALS' }
  const estimates = shade([stale, b, c], [opening(a, 'WARDENS'), opening(b, 'NONE')], observations)
  expect([...estimates]).toEqual([['a', 'warden']])
  expect(observations.size).toBe(0)
  expect(stale.owner).toBe('COLONIALS')
  expect(shade([stale, b], undefined).size).toBe(0)
  // The atlas has a trailing space in Lachesis' Tally; the event log does not.
  const padded = { ...a, name:"Lachesis' Tally " }
  const loss = mapAt([{ ...padded, name:padded.name.trim(), observations:[[1, null]] }], 1)
  expect(shade([padded, b], [opening(padded, 'WARDENS')], loss).size).toBe(0)
})

it('uses only reports through the cursor and never reinstates an opening after a loss', () => {
  const layout = [opening(a, 'COLONIALS'), opening(c, 'WARDENS')]
  const events = [{ ...a, observations: [[10, 'WARDENS'], [20, null], [30, 'COLONIALS']] }]
  const at = cursor => shade([a, b, c], layout, mapAt(events, cursor))
  expect([...at(9)]).toEqual([['a', 'colonial'], ['c', 'warden']])
  expect([...at(10)]).toEqual([['c', 'warden'], ['b', 'warden']])
  expect([...at(20)]).toEqual([['c', 'warden']])
  expect(at(30).has('b')).toBe(false)
  expect(at(9).get('a')).toBe('colonial')
})

it('keeps losses and explicit unclaimed positions clear even between agreeing neighbors', () => {
  const layout = [opening(a, 'WARDENS'), opening(c, 'WARDENS')]
  expect(shade([a, b, c], [...layout, opening(b, 'NONE')]).has('b')).toBe(false)
  for (const owner of [null, 'NONE']) {
    const observations = mapAt([{ ...b, observations: [[1, owner]] }], 1)
    expect(shade([a, b, c], [...layout, opening(b, 'COLONIALS')], observations).has('b')).toBe(false)
  }
  expect(shade([a, b, c], [...layout, opening(b, null)]).get('b')).toBe('warden')
})

it('requires local agreement including ties, without counting duplicate reports as support', () => {
  const close = anchor('close', .375)
  const layout = [opening(a, 'COLONIALS'), opening(close, 'COLONIALS'), opening(c, 'WARDENS')]
  expect(shade([a, b, c, close], layout).has('b')).toBe(false)
  const reports = mapAt([a, a].map(site => ({ ...site, observations: [[1, 'WARDENS']] })), 1)
  expect(shade([a, b, c], [opening(c, 'WARDENS')], reports).has('b')).toBe(false)
})

it('does not count clipped or coincident anchors as independent neighbors', () => {
  const outside = { ...a, seed: { x: 0, y: 0 } }
  const layout = [opening(a, 'COLONIALS'), opening(c, 'COLONIALS')]
  expect(shade([outside, b, c], layout).has('b')).toBe(false)
  const overlapping = { ...c, seed: a.coordinates }
  expect(shade([a, b, overlapping], layout).size).toBe(0)
})

it('restricts proximity to active adjacent regions and never chains proximity estimates', () => {
  const next = anchor('next', .5, 'B'), far = anchor('far', .875, 'B')
  const other = { id: 'C', cx: 300, cy: 0 }, beyond = anchor('beyond', .25, 'C')
  const sites = [b, c, next, far, beyond]
  const layout = [opening(b, 'WARDENS'), opening(c, 'WARDENS')]
  const estimates = shade(sites, layout, new Map(), [centre, east, other])
  expect(estimates.get('next')).toBe('warden')
  expect(estimates.has('far')).toBe(false)
  expect(estimates.has('beyond')).toBe(false)
  for (const status of ['disabled', 'unknown']) {
    expect(shade(sites, layout, new Map(), [{ ...centre, status }, east]).size).toBe(0)
    expect(shade(sites, layout, new Map(), [centre, { ...east, status }]).has('next')).toBe(false)
  }
})
