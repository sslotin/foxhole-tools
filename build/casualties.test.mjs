import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getStore } from '@netlify/blobs'
import { base } from '../src/war-map/war-api.mjs'
import sample, { config } from '../netlify/functions/sample-casualties.mjs'
import casualties from '../netlify/functions/casualties.mjs'

vi.mock('@netlify/blobs', () => ({ getStore: vi.fn() }))

const now = 1_800_000_000_000
const minute = 60_000
const war = { warId: 'able', warNumber: 143, conquestStartTime: now - 180 * minute }
const regions = { West: [0, 3], East: [2, 1] }
const url = 'https://example.test/.netlify/functions/casualties'
const get = () => casualties(new Request(url))
const history = times => ({ warId: 'able', warNumber: 143, anchorMs: war.conquestStartTime,
  samples: times.map(at => ({ at, regions })) })
let db, stored, api

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(now)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  stored = null
  db = {
    get: vi.fn(async () => stored),
    getWithMetadata: vi.fn(async key => key === 'able' && stored ? { data: stored, etag: 'version' } : null),
    setJSON: vi.fn(async (key, data) => {
      if (key === 'able') stored = data
      return { modified: true }
    }),
  }
  getStore.mockReturnValue(db)
  api = {
    war: [war, war], maps: [['HomeRegionC', 'West', 'East'], ['East', 'West']],
    'maps/East/dynamic/public': [new Response(null, { status: 503 })],
    'maps/West/dynamic/public': [{ lastUpdated: now, mapItems: [] }],
    'warReport/West': [{ wardenCasualties: 0, colonialCasualties: 3 }],
    'warReport/East': [{ wardenCasualties: 2, colonialCasualties: 1 }],
  }
  vi.stubGlobal('fetch', vi.fn(async url => {
    const result = api[url.slice(base.length)].shift()
    return result instanceof Response ? result : Response.json(result)
  }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

it('still collects direct Able counters and serves them from durable CDN cache when a dynamic layer fails', async () => {
  expect(config.schedule).toBe('*/5 * * * *')
  await sample()
  expect(getStore).toHaveBeenCalledWith(expect.objectContaining({ name: 'site-casualties-v1', consistency: 'strong' }))
  expect(db.setJSON).toHaveBeenCalledWith('able', history([now]), { onlyIfNew: true })
  const response = await get()
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual(history([now]))
  expect(response.headers.get('netlify-cdn-cache-control')).toMatch(/durable.*s-maxage=300/)
  expect(response.headers.get('netlify-vary')).toBe('query')
  expect(db.get).toHaveBeenCalledWith('able', { type: 'json' })
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(
    ['war', 'maps', 'warReport/East', 'warReport/West', 'maps/East/dynamic/public', 'maps/West/dynamic/public', 'maps', 'war'].map(path => base + path))
  expect(db.setJSON.mock.calls[1][1].rows[0][2]).toBeNull()
  for (const [, options] of fetch.mock.calls) expect(options).toMatchObject({ redirect: 'error', credentials: 'omit' })
})

it('rejects parameters and writes without contacting the store or upstream', async () => {
  expect((await casualties(new Request(url + '?url=test'))).status).toBe(400)
  expect((await casualties(new Request(url, { method: 'POST' }))).status).toBe(405)
  expect(getStore).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it('serves no data for absent or expired samples and does not cache storage failures', async () => {
  expect((await get()).status).toBe(204)
  stored = history([now - 121 * minute])
  expect((await get()).status).toBe(204)
  db.get.mockRejectedValueOnce(new Error('private'))
  const response = await get()
  expect(response.status).toBe(503)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(await response.text()).not.toContain('private')
  expect(db.setJSON).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it('rotates at two hours and writes conditionally against the observed version', async () => {
  const keep = [now - 120 * minute, now - 5 * minute]
  stored = history([keep[0] - 1, ...keep])
  await sample()
  expect(db.setJSON).toHaveBeenCalledWith('able', history([...keep, now]), { onlyIfMatch: 'version' })
})

it('bounds closely spaced samples even within the window', async () => {
  const times = Array.from({ length: 26 }, (_, i) => now - (26 - i) * minute)
  stored = history(times)
  await sample()
  expect(stored).toEqual(history([...times.slice(1), now]))
})

it('starts fresh for a new conquest', async () => {
  stored = { ...history([now - minute]), warId: 'older', warNumber: 142, anchorMs: 1 }
  await sample()
  expect(stored).toEqual(history([now]))
})

it.each(['duplicate', 'older war', 'resistance', 'rollover', 'anchor change', 'phase change', 'map change'])('skips %s', async reason => {
  stored = history([now - minute])
  if (reason === 'duplicate') stored = history([now])
  if (reason === 'older war') stored.warNumber++
  if (reason === 'resistance') api.war[0] = { ...war, resistanceStartTime: now }
  if (reason === 'rollover') api.war[1] = { ...war, warId: 'new' }
  if (reason === 'anchor change') api.war[1] = { ...war, conquestStartTime: now }
  if (reason === 'phase change') api.war[1] = { ...war, conquestEndTime: now }
  if (reason === 'map change') api.maps[1] = ['West']
  await sample()
  expect(db.setJSON).not.toHaveBeenCalled()
})

it.each([new Response(null, { status: 503 }), { wardenCasualties: 2 }, { wardenCasualties: -1, colonialCasualties: 3 }])('never writes a partial or invalid poll (%#)', async report => {
  stored = history([now - minute])
  api['warReport/West'] = [report]
  await expect(sample()).rejects.toThrow()
  expect(db.setJSON).not.toHaveBeenCalled()
})

it('reserves time to commit the rolling seed if a dynamic request stalls', async () => {
  const deadline = new AbortController()
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(new AbortController().signal).mockReturnValueOnce(deadline.signal)
  const upstream = fetch.getMockImplementation()
  fetch.mockImplementation(async (url, options) => {
    if (!url.endsWith('East/dynamic/public')) return upstream(url, options)
    deadline.abort()
    options.signal.throwIfAborted()
  })
  await sample()
  expect(timeout.mock.calls[0][0] - timeout.mock.calls[1][0]).toBeGreaterThanOrEqual(5000)
  expect(stored).toEqual(history([now]))
})

it('bounds retries by the same deadline as report collection', async () => {
  const deadline = new AbortController()
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal)
  db.getWithMetadata.mockImplementationOnce(() => {
    deadline.abort(new Error('deadline'))
    return new Promise(() => {})
  })
  await expect(sample()).rejects.toThrow('deadline')
  expect(timeout.mock.calls[0][0]).toBeLessThan(30_000)
  expect(db.setJSON).not.toHaveBeenCalled()
})
