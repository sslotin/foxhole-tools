import { readFile } from 'node:fs/promises'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { eventsHandler, shareHandler } from '../../netlify/functions/_shared/handlers.mjs'
import { validScanCSV, validShare } from '../../netlify/functions/_shared/validation.mjs'
import { columnStats } from '../reports/frontline-stats.mjs'
import { EVENT_LIMIT } from '../../netlify/functions/_shared/http.mjs'
import { isShareId, SHARE_ALPHABET, SHARE_ID_LENGTH } from '../../netlify/functions/_shared/share-id.mjs'
import { createShare, getShare, sendEvent } from './services.mjs'
import { serializeState } from '../facility-calc/state.mjs'

const base = 'http://127.0.0.1/.netlify/functions/'
const userId = 'c2bc0d77-e8a7-4a6b-aab5-6d3bc8909b3b'
const baseCsv = await readFile(new URL('../../parser/examples/u68_base.csv', import.meta.url), 'utf8')
const stockCsv = await readFile(new URL('../../parser/examples/u68_stockpile.csv', import.meta.url), 'utf8')
const calc = serializeState({ desired: [{ codeName:'Bandages', qty:2 }], selectedRecipes: {} })
const store = (db = new Map()) => ({
  db,
  get: async key => db.get(key) ?? null,
  setJSON: async (key, value) => ({ modified: !db.has(key) && !!db.set(key, value) }),
})
const request = (path, data, headers = {}) => new Request(base + path, data === undefined ? { headers } : {
  method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(data),
})
const scan = { hex:'Kalokai', subhex:'Baccae Ridge', stockpileType:'Town Base', stockpileName:'Public',
  coords:null, savedAt:2, exportedAt:null, items:{}, war:'143', shard:'Able' }
const common = { warden:true, order:['Bandages', null, null, 'Shirt'], targetShirts:200 }
const frontline = {
  targets:[{ ...scan, latestAt:3 }], sources:[{ ...scan, war:'142', subhex:'Other', savedAt:1,
    exportedAt:'2026.12.08-17.00.00', items:{ Bandages:1 } }], profileName:'default', editing:false,
  profile:{ ...common, hiddenItems:[], zero:{ Shirt:false }, formulas:{ Shirt:'1 +\n2' },
    shortNames:{ Shirt:'shirts' }, stats:columnStats() },
}
const depot = { ...scan, stockpileType:'Seaport', coords:'X: 0.1 Y: 0.2', items:{ 'Bandages-crated':8 } }
const midline = {
  targets:[depot], sources:[{ ...depot, stockpileName:'Reserve' }], profileName:'Custom', editing:true,
  shoppingList:{ Bandages:8 }, autofillCount:9999, transfer:false,
  profile:{ ...common, targetShirtCrates:20, hiddenCrates:[], hideZero:true, hideFiltered:false,
    filters:[{ name:'medical', codes:['Bandages'] }], targets:{ Bandages:0 } },
}

afterEach(() => vi.unstubAllGlobals())

it('accepts quoted two-column exports but not extra columns in scan events', () => {
  const quoted = stockCsv.replace(/^(.+),(.+)$/gm, '"$1","$2"').replace('Seaport - Public', 'Seaport - Reserve, West')
  expect(validScanCSV(quoted)).toBe(true)
  expect(validScanCSV(stockCsv.replace('Seaport - Public', 'Seaport - Reserve, West'))).toBe(true)
  expect(validScanCSV(stockCsv.replace(',', ',extra,'))).toBe(false)
  expect(validScanCSV(quoted.replace('Reserve, West', 'Reserve","West'))).toBe(false)
  expect(validScanCSV(stockCsv.replace(',0\n', ',extra,0\n'))).toBe(false)
  expect(validScanCSV(quoted.replace(',"0"\n', ',"1.5"\n'))).toBe(false)
})

describe('shares', () => {
  it('stores permanent shares and keeps previously dated snapshots readable only in the correct mode', async () => {
    const db = store()
    const share = shareHandler({ store: () => db })
    for (const [mode, data] of [['calc', calc], ['frontline', frontline], ['midline', midline]]) {
      const created = await share(request('share', { mode, data }))
      expect(created.status).toBe(201)
      const { id } = await created.json()
      expect(isShareId(id)).toBe(true)
      expect(id).toHaveLength(5)
      expect(db.db.get(id)).toEqual({ mode, data })
      db.db.get(id).expiresAt = 1
      const loaded = await share(request(`share?mode=${mode}&id=${id}`))
      expect(await loaded.json()).toEqual({ mode, data })
      expect(loaded.headers.get('cache-control')).toBe('no-store')
    }
    const [id] = db.db.keys()
    expect(db.db.size).toBe(3)
    expect((await share(request(`share?mode=midline&id=${id}`))).status).toBe(404)
    db.db.delete(id)
    expect((await share(request(`share?mode=calc&id=${id}`))).status).toBe(404)
    expect((await share(request(`share?id=${id}`))).status).toBe(400)
    expect((await share(request('share?mode=calc&id=7kX0r'))).status).toBe(400)
    expect((await share(request(`share?mode=calc&id=${id}&id=${id}`))).status).toBe(400)
  })

  it('uses five Base58 characters and keeps retrying atomic collisions', async () => {
    expect(new Set(SHARE_ALPHABET).size).toBe(58)
    expect(SHARE_ALPHABET.length ** SHARE_ID_LENGTH).toBe(656_356_768)
    expect(isShareId('7kX3r')).toBe(true)
    for (const char of '0OIl') expect(isShareId(`7kX3${char}`)).toBe(false)
    const db = store()
    const put = vi.spyOn(db, 'setJSON')
    for (let i = 0; i < 6; i++) put.mockResolvedValueOnce({ modified: false })
    const share = shareHandler({ store: () => db })
    const created = await share(request('share', { mode: 'calc', data: calc }))
    expect(created.status).toBe(201)
    const { id } = await created.json()
    expect(put).toHaveBeenCalledTimes(7)
    expect(put.mock.calls.every(([, , options]) => options?.onlyIfNew === true)).toBe(true)
    expect([...db.db.keys()]).toEqual([id])
  })

  it('allows only a boolean crate display preference alongside the whole target count', () => {
    const valid = extra => validShare({ mode:'calc', data:{ ...calc, desired:[{ codeName:'RifleAmmo', qty:40, ...extra }] } })
    expect(valid({})).toBe(true)
    expect(valid({ inCrates:true })).toBe(true)
    expect(valid({ inCrates:false })).toBe(true)
    expect(valid({ inCrates:'false' })).toBe(false)
    expect(valid({ inCrates:true, qty:0.5 })).toBe(false)
    expect(valid({ inCrates:true, extra:1 })).toBe(false)
  })

  it('rejects invalid mode-specific payloads and unrelated fields before touching storage', async () => {
    const share = shareHandler({ store: () => { throw new Error('must not use storage') } })
    for (const data of [
      { mode: 'calc', data: { ...calc, desired: [{ codeName: 'one', qty: 0 }] } },
      { mode: 'calc', data: { ...calc, active: true } },
      { mode: 'calc', data: { ...calc, desired: [] } },
      { mode: 'midline', data: frontline },
      { mode: 'midline', data: { ...midline, shoppingList:{ Bandages:10000 } } },
      { mode: 'midline', data: { ...midline, targets:[{ ...depot, raw:stockCsv }] } },
      { mode: 'frontline', data: { ...frontline, scans: [{ raw: baseCsv }] } },
      { mode: 'frontline', data: { ...frontline, targets: [] } },
      { mode: 'frontline', data: { targets:[{ site:'Town Base', at:2 }], sources:[], items:{ Bandages:1 } } },
      { mode: 'tech', data: {} },
    ]) expect((await share(request('share', data))).status).toBe(422)
    expect((await share(request('share', { mode: 'calc', data: calc }, { origin: 'https://other.invalid' }))).status).toBe(403)
    expect((await share(request('share', { mode: 'calc', data: calc }, { 'sec-fetch-site': 'cross-site' }))).status).toBe(403)
  })
})

describe('report workspace validation', () => {
  const baseValid = changes => validShare({ mode:'frontline', data:{ ...frontline, ...changes } })
  const stockValid = changes => validShare({ mode:'midline', data:{ ...midline, ...changes } })

  it('requires only the selected workspace, exact scan fields and safe numeric item maps', () => {
    expect(baseValid({ sources:[], targets:[{ ...scan, war:'unverified' }] })).toBe(true)
    for (const change of [{ profileName:' ' }, { profileName:'x'.repeat(41) }, { editing:1 }, { profiles:[] },
      { settings:{} }, { transfer:false }, { sources:[scan, scan] }, { targets:[scan, scan] }]) {
      expect(baseValid(change)).toBe(false)
    }
    for (const change of [{ id:'private' }, { report:{} }, { isStockpile:false }, { raw:'csv' }, { savedAt:-1 },
      { latestAt:0.1 }, { exportedAt:'2026-01-01' }, { shard:'' }, { war:123 }, { coords:0 }, { items:{ Shirt:-1 } },
      { items:{ Shirt:1.5 } }, { items:{ Shirt:{ count:0 } } }, { items:{ ['__proto__']:1 } }]) {
      expect(baseValid({ targets:[{ ...scan, ...change }] })).toBe(false)
    }
    for (const [mode, data] of [['frontline', frontline], ['midline', midline]]) {
      for (const path of [[], ['profile'], ['targets', 0]]) {
        const object = path.reduce((value, key) => value[key], data)
        for (const field of Object.keys(object)) {
          if (['latestAt', 'war', 'shard'].includes(field)) continue
          const copy = structuredClone(data)
          delete path.reduce((value, key) => value[key], copy)[field]
          expect(validShare({ mode, data:copy }), field).toBe(false)
        }
      }
    }
  })

  it('bounds normalized profiles, including all stat slots and multiline formulas', () => {
    for (const change of [{ warden:1 }, { order:['Shirt', null, 'Shirt'] }, { order:Array(801).fill(null) },
      { hiddenItems:['Shirt','Shirt'] }, { zero:{ Shirt:0 } }, { formulas:{ Shirt:'x'.repeat(241) } },
      { shortNames:{ Shirt:'a\nb' } }, { stats:[] }, { targets:{} }, { targetShirts:10001 },
      ...[{ text:'', formula:'x'.repeat(1025) }, { text:'', formula:'', extra:1 }].map(slot =>
        ({ stats:[slot, ...columnStats().slice(1)] }))]) {
      expect(baseValid({ profile:{ ...frontline.profile, ...change } })).toBe(false)
    }
    for (const change of [{ targetShirtCrates:1001 }, { targets:{ Shirt:0.5 } }, { hideFiltered:0 },
      { hiddenCrates:['constructor'] }, { filters:[{ name:'test', codes:['Shirt','Shirt'] }] },
      { filters:Array(33).fill(midline.profile.filters[0]) }, { formulas:{} }]) {
      expect(stockValid({ profile:{ ...midline.profile, ...change } })).toBe(false)
    }
  })

  it('allows either role without a plan, but no ambiguous or conflicting stockpiles', () => {
    const targets = Array.from({ length:80 }, (_, i) => ({ ...depot, stockpileName:`Reserve ${i}` }))
    expect(stockValid({ targets, sources:[], shoppingList:{} })).toBe(true)
    expect(stockValid({ targets:[], shoppingList:{}, autofillCount:0 })).toBe(true)
    expect(stockValid({ sources:[{ ...depot, coords:'Other' }] })).toBe(true)
    for (const change of [{ targets }, { targets:[], sources:[] }, { transfer:1 }, { autofillCount:10000 },
      { shoppingList:{ Shirt:0.5 } }, { sources:[depot] }, { sources:[{ ...depot, coords:null }] },
      { targets:[{ ...depot, latestAt:3 }] }, { targets:[{ ...depot, war:'142' }] },
      { sources:[{ ...depot, stockpileName:'Other', shard:'Baker' }] }]) {
      expect(stockValid(change)).toBe(false)
    }
  })
})

describe('events', () => {
  it('records browser headers, the trusted request IP and server UTC time without exposing reads', async () => {
    const db = store()
    const events = eventsHandler({ store: () => db, now: () => 0 })
    const pages = ['/data', '/base', '/stock'].map(path => ({ type: 'page', userId, path }))
    const scan = { type: 'scan', userId, raw: stockCsv }
    const headers = { 'user-agent':'Test/1.0', 'accept-language':'de-AT,de;q=0.9,en;q=0.7',
      'sec-ch-ua':'"Chromium";v="140"', 'sec-ch-ua-platform':'"Linux"', 'sec-ch-ua-mobile':'?0' }
    for (const event of [...pages, scan]) {
      const submitted = await events(request('events', event, {
        origin: 'http://127.0.0.1', 'x-forwarded-for': '203.0.113.11', 'x-nf-client-connection-ip': '203.0.113.12',
        ...headers, authorization: 'Bearer not-stored', cookie: 'private=1', referer: 'http://127.0.0.1/stock/b9Q2m',
      }), { ip: '192.0.2.3' })
      expect(submitted.status).toBe(204)
      expect(await submitted.text()).toBe('')
    }
    expect([...db.db.values()]).toEqual([...pages, scan].map(event => ({ ...event, timestamp: '1970-01-01T00:00:00.000Z', ip: '192.0.2.3', headers })))
    expect([...db.db.keys()].every(key => key.startsWith('1970-01-01/'))).toBe(true)
    expect((await events(request('events'))).status).toBe(405)
    expect((await events(request('events', pages[0], { 'x-forwarded-for': '203.0.113.11' }))).status).toBe(503)
  })

  it('omits absent browser headers, limits their size and refuses body-supplied headers', async () => {
    const db = store()
    const events = eventsHandler({ store: () => db })
    const page = { type:'page', userId, path:'/about' }
    const context = { ip:'::1' }
    expect((await events(request('events', { ...page, headers:{} }), context)).status).toBe(422)
    expect((await events(request('events', page), context)).status).toBe(204)
    expect((await events(request('events', page, { 'User-Agent':'a'.repeat(800) }), context)).status).toBe(204)
    expect([...db.db.values()].map(row => row.headers)).toEqual([{}, { 'user-agent':'a'.repeat(512) }])
  })

  it('refuses incomplete CSVs, unrelated data, non-label URLs and oversized JSON', async () => {
    const events = eventsHandler({ store: () => { throw new Error('must not use storage') } })
    for (const path of ['/data/Cloth', '/map', '/stock/b9Q2m', '/calc?q=code']) {
      expect((await events(request('events', { type: 'page', userId, path }))).status).toBe(422)
    }
    for (const raw of ['items,count\nfoo,123', baseCsv.replace(/,0\n/, ',42extra\n'), baseCsv.replace(/,0\n/, ',no-number\n')]) {
      expect((await events(request('events', { type: 'scan', userId, raw }))).status).toBe(422)
    }
    expect((await events(request('events', { type: 'scan', userId, raw: baseCsv, ip: '1.2.3.4' }))).status).toBe(422)
    expect((await events(request('events', { type: 'scan', userId, raw: 'x'.repeat(EVENT_LIMIT) }))).status).toBe(413)
    expect((await events(new Request(base + 'events', {
      method: 'POST', body: 'x', headers: { 'content-length': String(EVENT_LIMIT + 1), 'content-type': 'application/json' },
    }))).status).toBe(413)
  })
})

it('rejects empty or wrong-mode responses instead of opening a broken preview', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(null))
    .mockResolvedValueOnce(Response.json({ mode:'calc', data:calc }))
  vi.stubGlobal('fetch', fetch)
  for (const mode of ['calc', 'frontline']) await expect(getShare(mode, 'xY123')).rejects.toThrow('Invalid shared view')
  expect(fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal)
  fetch.mockResolvedValueOnce(Response.json({ id:'invalid link' }))
  await expect(createShare('calc', calc)).rejects.toThrow('Invalid share link')
})

it('browser adapters use only same-origin relative URLs with no referrer and surface service errors', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ id: 'xY123' }, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ mode: 'calc', data: calc }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json({ error: 'Share not found' }, { status: 404 }))
  vi.stubGlobal('fetch', fetch)
  expect(await createShare('calc', calc)).toEqual({ id: 'xY123' })
  expect(await getShare('calc', 'x/y')).toEqual({ mode: 'calc', data: calc })
  expect(await sendEvent({ type: 'page', userId, path: '/' })).toBeUndefined()
  await expect(getShare('midline', 'x')).rejects.toThrow('Share not found')
  await expect(sendEvent({ type: 'scan', userId, raw: 'not a CSV' })).rejects.toThrow('Invalid event data')
  expect(fetch.mock.calls.map(([url, opts]) => [url, opts.method ?? 'GET', opts.mode, opts.referrerPolicy])).toEqual([
    ['/.netlify/functions/share', 'POST', 'same-origin', 'no-referrer'],
    ['/.netlify/functions/share?mode=calc&id=x%2Fy', 'GET', 'same-origin', 'no-referrer'],
    ['/.netlify/functions/events', 'POST', 'same-origin', 'no-referrer'],
    ['/.netlify/functions/share?mode=midline&id=x', 'GET', 'same-origin', 'no-referrer'],
  ])
})
