import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getStore } from '@netlify/blobs'
import history from '../netlify/functions/history.mjs'
import sample from '../netlify/functions/sample-casualties.mjs'
import { base } from '../src/war-map/war-api.mjs'
import { DAY_MS, decodeDay, encodeDay, hasExtendedMarkers } from '../src/war-map/history-codec.mjs'

vi.mock('@netlify/blobs', () => ({ getStore: vi.fn() }))

const start = 1_800_000_000_000
const identity = { warId: 'native', warNumber: 143, anchorMs: start }
const hex = 'DeadLandsHex'
const marker = { x: 0.123456789, y: 1, iconType: 58, teamId: 'WARDENS', flags: 4 }
const markers = { [hex]: [[marker.x, marker.y, 58, 'WARDENS', 4]], West: [] }
const regions = { [hex]: [9, 3], West: [0, 7] }
const index = 'history-v1/index'
const request = (query = '?index=1', options) => history(new Request('https://example.org/.netlify/functions/history' + query, options))
const dayRequest = (day = 0, war = 143) => request(`?war=${war}&day=${day}`)
let db, api, docs, now, set

beforeEach(() => {
  now = start + 500
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  docs = new Map()
  let version = 0
  set = async (key, data, condition) => {
    const present = docs.get(key)
    if (present ? condition.onlyIfMatch !== present.etag : !condition.onlyIfNew) return { modified: false }
    docs.set(key, { data: structuredClone(data), etag: String(++version) })
    return { modified: true }
  }
  db = {
    get: vi.fn(async key => structuredClone(docs.get(key)?.data ?? null)),
    getWithMetadata: vi.fn(async key => structuredClone(docs.get(key) ?? null)),
    setJSON: vi.fn(set),
  }
  getStore.mockReturnValue(db)
  api = {
    war: { warId: identity.warId, warNumber: 143, conquestStartTime: start },
    maps: ['HomeRegionC', hex, 'West', 'HomeRegionW'],
    [`warReport/${hex}`]: { wardenCasualties: 9, colonialCasualties: 3 },
    'warReport/West': { wardenCasualties: 0, colonialCasualties: 7 },
    [`maps/${hex}/dynamic/public`]: { lastUpdated: now, mapItems: [marker, { ...marker, iconType: 9 }] },
    'maps/West/dynamic/public': { lastUpdated: now, mapItems: [] },
  }
  vi.stubGlobal('fetch', vi.fn(async url => Response.json(api[url.slice(base.length)])))
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.clearAllMocks() })

it('stores public observations by native day, keeps prior wars and never rewrites an unchanged index', async () => {
  const first = now
  await sample()
  expect(fetch.mock.calls.map(([url]) => url.slice(base.length))).toEqual([
    'war', 'maps', `warReport/${hex}`, 'warReport/West', `maps/${hex}/dynamic/public`, 'maps/West/dynamic/public', 'maps', 'war',
  ])
  for (const [url, options] of fetch.mock.calls) {
    expect(url.startsWith(base)).toBe(true)
    expect(options).toMatchObject({ redirect: 'error', credentials: 'omit' })
    expect(options.headers).toBeUndefined()
  }
  const writes = () => db.setJSON.mock.calls.filter(([key]) => key === index).length
  expect(writes()).toBe(1)
  now += 300000
  api['warReport/West'].wardenCasualties = 42
  await sample()
  expect(writes()).toBe(1)
  const active = await dayRequest()
  const raw = await active.json()
  expect(raw.rows[1]).toEqual([300500, [1, 42, 7], []])
  expect(decodeDay(raw)).toEqual([
    { at: first, regions, markers }, { at: now, regions: { ...regions, West: [42, 7] }, markers },
  ])
  expect(active.headers.get('netlify-cdn-cache-control')).toMatch(/durable.*s-maxage=300$/)
  now = start + 2 * DAY_MS
  await sample()
  expect(writes()).toBe(2)
  expect(decodeDay(await (await dayRequest(2)).json())).toEqual([{ at: now, regions: { ...regions, West: [42, 7] }, markers }])
  expect((await dayRequest(1)).status).toBe(204)
  now += DAY_MS
  api.war = { warId: 'next', warNumber: 144, conquestStartTime: now }
  await sample()
  expect(writes()).toBe(3)
  expect(docs.get('able').data.samples).toHaveLength(1)
  expect((await dayRequest(0, 144)).status).toBe(200)
  const archived = await dayRequest()
  expect(archived.headers.get('netlify-cdn-cache-control')).toMatch(/s-maxage=31536000/)
  expect(await archived.json()).toEqual(raw)
  const response = await request()
  expect(await response.json()).toEqual({ schemaVersion: 1, wars: [
    { ...identity, days: [0, 2] }, { warId: 'next', warNumber: 144, anchorMs: now, days: [0] },
  ] })
  expect(response.headers.get('netlify-cdn-cache-control')).toMatch(/durable.*s-maxage=300$/)
  expect(response.headers.get('netlify-vary')).toBe('query')
  expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin')
  expect(getStore).toHaveBeenCalledWith(expect.objectContaining({ name: 'site-casualties-v1', consistency: 'strong' }))
})

it('extends a legacy day in place and preserves exact status deltas from the same public poll', async () => {
  const icons = [11, 27, 28, 33, 35, 52, 53, 84, 88, 97, 12, 17, 18, 19, 34, 39, 51, 89,
    20, 21, 23, 32, 38, 40, 61, 62, 75]
  await sample()
  const legacy = await (await dayRequest()).json()
  const items = icons.map((iconType, i) => ({ ...marker, iconType, x: i / 32, flags: i, teamId: i % 2 ? 'NONE' : 'COLONIALS' }))
  const layer = api['maps/West/dynamic/public']
  layer.mapItems = [...items, { ...marker, iconType: 91 }, { ...marker, iconType: 92 }]
  now += 300000
  await sample()
  layer.mapItems.reverse()
  now += 300000
  await sample()
  layer.mapItems.pop()
  layer.mapItems[2] = { ...items.at(-1), teamId: 'WARDENS', flags: 16 }
  now += 300000
  await sample()
  expect(fetch).toHaveBeenCalledTimes(4 * 8)
  const raw = await (await dayRequest()).json()
  expect(raw.rows[0]).toEqual(legacy.rows[0])
  expect(raw.rows[2][2]).toEqual([])
  const rows = decodeDay(raw)
  expect(rows.map(row => hasExtendedMarkers(row.markers))).toEqual([false, true, true, true])
  expect(rows[1].markers.West).toEqual(items.map(m => [m.x, m.y, m.iconType, m.teamId, m.flags]))
  expect(rows[3].markers.West).toEqual([...rows[1].markers.West.slice(1, -1), [items.at(-1).x, 1, 75, 'WARDENS', 16]])
  expect(rows[3].markers[hex]).toEqual(markers[hex])
})

it('falls back across the whole roster, retains base and storage evidence, then resumes full coverage', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const extra = { ...marker, iconType: 35 }
  api[`maps/${hex}/dynamic/public`].mapItems.push(extra)
  const west = api['maps/West/dynamic/public']
  west.mapItems = [{ ...marker, iconType: 33 }]
  await sample()
  now += 300000
  west.mapItems.push(...Array(256).fill(extra))
  await sample()
  now += 300000
  west.mapItems.pop()
  await sample()
  const rows = decodeDay(await (await dayRequest()).json())
  expect(rows.map(row => hasExtendedMarkers(row.markers))).toEqual([true, false, true])
  expect(rows[1].markers).toEqual({ ...markers, West: [[marker.x, 1, 33, 'WARDENS', 4]] })
  expect(rows[2].markers.West).toHaveLength(256)
  expect(rows[2].markers[hex]).toEqual(rows[0].markers[hex])
})

it('reserves room for counters and legacy markers after repeated full reseeds exhaust the extended budget', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await sample()
  const day = [...docs.entries()].find(([key]) => key !== 'able' && key !== index)[1]
  const extra = Array(199).fill([0.3, 0.4, 35, 'NONE', 0])
  const full = { ...markers, West: extra }
  const prior = Array.from({ length: 240 }, (_, i) => ({
    at: start + i * 300000, regions, markers: i % 2 ? null : full,
  }))
  day.data = encodeDay({ ...identity, day: 0 }, prior) // 120 × 200 insertions
  now = start + 240 * 300000
  api['maps/West/dynamic/public'].mapItems.push({ ...marker, iconType: 35 })
  api['warReport/West'].wardenCasualties++
  await sample()
  const rows = decodeDay(await (await dayRequest()).json())
  expect(rows).toHaveLength(241)
  expect(rows.at(-3).markers).toEqual(full)
  expect(rows.at(-2).markers).toBeNull()
  expect(rows.at(-1)).toEqual({ at: now, regions: { ...regions, West: [1, 7] }, markers })
})

it('never repoints a cached war number to a different identity or conquest clock', async () => {
  await sample()
  const first = await (await dayRequest()).json()
  now += 300000
  db.setJSON.mockClear()
  api.war.warId = 'conflict'
  await sample()
  api.war.warId = identity.warId
  api.war.conquestStartTime = now
  await sample()
  expect(db.setJSON).not.toHaveBeenCalled()
  expect(await (await dayRequest()).json()).toEqual(first)
})

it('preserves complete counters on invalid or partial layers and reseeds the next map', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const first = now
  await sample()
  now += 300000
  api['maps/West/dynamic/public'].mapItems.push({ ...marker, flags: -1 })
  api['warReport/West'].wardenCasualties = 3
  await sample()
  const second = { at: now, regions: { ...regions, West: [3, 7] }, markers: null }
  now += 300000
  api['maps/West/dynamic/public'].mapItems = []
  const upstream = fetch.getMockImplementation()
  fetch.mockImplementation(async url => url.endsWith('West/dynamic/public')
    ? Response.json(api['maps/West/dynamic/public'], { status: 206 }) : upstream(url))
  await sample()
  const third = { ...second, at: now }
  now += 300000
  fetch.mockImplementation(upstream)
  await sample()
  const rows = decodeDay(await (await dayRequest()).json())
  expect(rows).toEqual([{ at: first, regions, markers }, second, third, { ...third, at: now, markers }])
  expect(docs.get('able').data.samples).toEqual(rows.map(({ at, regions }) => ({ at, regions })))
})

it('can start a day with counters even when a layer exceeds the marker budget', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  api['maps/West/dynamic/public'].mapItems = Array(257).fill(marker)
  await sample()
  expect(decodeDay(await (await dayRequest()).json())).toEqual([{ at: now, regions, markers: null }])
})

it('bounds concurrent official requests and does not mix a changing roster', async () => {
  const names = Array.from({ length: 53 }, (_, i) => `Map${i}`)
  let pending = 0, peak = 0, polls = 0
  fetch.mockImplementation(async url => {
    peak = Math.max(peak, ++pending)
    await Promise.resolve()
    pending--
    const path = url.slice(base.length)
    if (path === 'maps') return Response.json(++polls === 1 ? names : names.slice(1))
    return Response.json(api[path] ?? (path.startsWith('warReport/') ? api['warReport/West'] : api['maps/West/dynamic/public']))
  })
  await sample()
  expect(peak).toBe(10)
  expect(fetch).toHaveBeenCalledTimes(110)
  expect(db.setJSON).not.toHaveBeenCalled()
})

it('merges concurrent day and index winners and never overwrites a newer seed', async () => {
  let race = true
  db.setJSON.mockImplementation(async (key, data, condition) => {
    if (key === index && !docs.has(key)) {
      await set(key, { schemaVersion: 1, wars: [{ ...identity, warNumber: 142, days: [9] }] }, condition)
    } else if (key !== 'able' && key !== index && race) {
      race = false
      await set(key, encodeDay({ ...identity, day: 0 }, [{ at: start, regions, markers }]), condition)
    }
    return set(key, data, condition)
  })
  await sample()
  expect(decodeDay(await (await dayRequest()).json()).map(row => row.at)).toEqual([start, now])
  expect((await (await request()).json()).wars.map(w => w.warNumber)).toEqual([142, 143])
  now -= 1
  db.setJSON.mockClear()
  await sample()
  expect(db.setJSON).not.toHaveBeenCalled()
})

it('repairs an interrupted index write without losing the committed sample', async () => {
  db.setJSON.mockImplementation(async (key, ...args) => {
    if (key === index) throw Error('interrupted')
    return set(key, ...args)
  })
  await expect(sample()).rejects.toThrow('interrupted')
  expect((await request()).status).toBe(204)
  db.setJSON.mockImplementation(set)
  now += 300000
  await sample()
  expect(decodeDay(await (await dayRequest()).json())).toHaveLength(2)
})

it('only allows canonical same-origin reads, without sending anything upstream', async () => {
  expect((await request('', { method: 'POST' })).status).toBe(405)
  expect((await request('?index=1', { headers: { origin: 'https://other.example' } })).status).toBe(403)
  expect((await request('?index=1', { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
  for (const query of ['', '?index=0', '?index=1&index=1', '?region=West', '?war=143', '?war=1&day=0&',
    '?day=0&war=1', '?war=1&day=1&day=2', '?war=1&day=01', '?war=01&day=0', '?war=0&day=0', '?war=1&day=-1',
    '?war=1&day=1000', '?war=1000000&day=0', '?war=%31&day=0', '?war=../&day=0', '?index=1&url=/able']) {
    expect((await request(query)).status, query).toBe(400)
  }
  expect(getStore).not.toHaveBeenCalled()
  expect((await request()).status).toBe(204)
  expect((await dayRequest()).status).toBe(204)
  expect(db.setJSON).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it('never returns or caches mismatched blobs, arbitrary metadata or storage errors', async () => {
  await sample()
  const day = [...docs.entries()].find(([key]) => key !== 'able' && key !== index)[1].data
  day.warId = 'private'
  for (const fail of [() => {}, () => { docs.get(index).data.extra = 'private' }, () => db.get.mockRejectedValue(Error('private'))]) {
    fail()
    const response = await dayRequest()
    expect(response.status).toBe(503)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.has('netlify-cdn-cache-control')).toBe(false)
    expect(await response.text()).not.toContain('private')
  }
})
