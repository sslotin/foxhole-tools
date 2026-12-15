import { readFile } from 'node:fs/promises'
import { afterEach, expect, it, vi } from 'vitest'
import { localMap, reportedCharts, reportedRates } from './local-map.mjs'
import { refreshMap } from '../parser/scripts/refresh-map.mjs'

vi.mock('../parser/scripts/refresh-map.mjs', () => ({ refreshMap: vi.fn() }))
vi.mock('node:fs/promises', () => ({ readFile: vi.fn(async path => JSON.stringify(path.endsWith('able-v1.json') ? cache : snapshot)) }))

const now = Date.parse('2026-12-14T09:00:00Z')
const snapshot = { schemaVersion: 1, warId: 'able-id', warNumber: 143, phase: 'Conquest', shard: 'Able', capturedAt: new Date(now).toISOString(),
  regions: { DeadLandsHex: { casualties: { wardens: 20, colonials: 7 } } } }
const region = { mapName: 'DeadLandsHex', time: String(now / 1000 - 120), wardenCasualties: '20', colonialCasualties: '7', wardenRate: '0', colonialRate: '3' }
function page(rows = [region], at = now) {
  return `World Conquest 143\nvar jsStates = ${JSON.stringify([{ mapName: 'Conquest_Total', time: String(at / 1000) }, ...rows])};\n`
}
function service() {
  vi.useFakeTimers({ toFake: ['Date'], now })
  const endpoints = {}
  localMap().configureServer({ config: { root: '.', publicDir: 'public', logger: { warn: vi.fn() } },
    middlewares: { use(path, handle) { endpoints[path] = handle } } })
  return async (path = '/map/live.json', url = '/') => {
    let body
    await endpoints[path]({ method: 'GET', url }, { setHeader() {}, end(text) { body = JSON.parse(text) } })
    return body
  }
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks() })

it('uses only fresh, unambiguous reported rates with matching Able identity and both counters', () => {
  expect(reportedRates(page(), snapshot, now)).toEqual({ DeadLandsHex: { source: 'FoxholeStats', at: now - 120_000, wardens: 0, colonials: 3 } })
  for (const patch of [{ wardenRate: '' }, { colonialRate: '-1' }, { wardenCasualties: '19' }, { colonialCasualties: '8' },
    { time: String(now / 1000 - 3601) }, { time: String(now / 1000 + 1) }, { mapName: 'Other' }]) {
    expect(reportedRates(page([{ ...region, ...patch }]), snapshot, now)).toBeUndefined()
  }
  for (const text of [page().replace('143', '142'), page([region, region]), page([region], now - 3_601_000), 'missing']) {
    expect(reportedRates(text, snapshot, now)).toBeUndefined()
  }
  expect(reportedRates(page(), { ...snapshot, phase: 'Resistance' }, now)).toBeUndefined()
})

it('serves the current snapshot while secondary and native requests run; never mixes their rates', async () => {
  const read = service(), stats = Promise.withResolvers(), native = Promise.withResolvers()
  const fetch = vi.fn(() => stats.promise)
  vi.stubGlobal('fetch', fetch)
  refreshMap.mockReturnValue(native.promise)
  expect(await read()).toMatchObject({ ...snapshot, updating: true, nextRefreshAt: now + 960_000 })
  expect((await read()).reportedRates).toBeUndefined()
  stats.resolve(new Response(page()))
  await vi.waitFor(async () => expect((await read()).reportedRates?.DeadLandsHex.wardens).toBe(0))
  vi.setSystemTime(now + 960_000)
  expect(await read()).toMatchObject({ ...snapshot, updating: true })
  native.resolve({ ...snapshot, capturedAt: new Date(Date.now()).toISOString(),
    regions: { DeadLandsHex: { ...snapshot.regions.DeadLandsHex, casualtyRate: { wardens: 5, colonials: 0, since: now, at: Date.now() } } } })
  await vi.waitFor(async () => expect((await read()).updating).toBe(false))
  const fresh = await read()
  expect(fresh.reportedRates).toBeUndefined()
  expect(fresh.regions.DeadLandsHex.casualtyRate.wardens).toBe(5)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(refreshMap).toHaveBeenCalledTimes(1)
})

it('keeps totals and the normal refresh schedule when the optional source fails', async () => {
  const read = service()
  vi.stubGlobal('fetch', vi.fn(async () => { throw Error('offline') }))
  await read()
  await vi.waitFor(async () => expect(await read()).toMatchObject({ ...snapshot, updating: false, nextRefreshAt: now + 960_000 }))
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(refreshMap).not.toHaveBeenCalled()
})

const cache = { schemaVersion: 1, war: JSON.stringify(['able-id', 143, now - 3600_000, null, null, 'Conquest']) }
const labels = ['Time', 'Warden Players', 'Collie Players', 'Warden Captures', 'Collie Captures', 'Warden Casualties',
  'Collie Casualties', 'Warden Casualty Rate', null, 'Collie Casualty Rate', null]
const columns = labels.map((name, i) => name ? `data1.addColumn('${i ? 'number' : 'datetime'}', '${name}');`
  : "data1.addColumn({type: 'string', role: 'tooltip'});").join('\n')
const sample = (ms, rate = '0') => `data1.addRow([new Date(${ms}),0,0,202,223,55555,44444,${rate},'tooltip',311,'tooltip',8,]);`
const observations = [page(), columns, sample(now - 3601_000), sample(now - 1800_000, 'null'), sample(now), sample(now + 1000)].join('\n')

it('verifies war identity, native conquest start and chart column order, clipping at the map capture', () => {
  const map = snapshot
  const result = reportedCharts(observations, map, cache)
  expect(result.graph).toEqual([[now / 1000 - 1800, 202, 223, null, 311, 55555, 44444], [now / 1000, 202, 223, 0, 311, 55555, 44444]])
  for (const html of [observations.replace('143', '142'), observations + ' World Conquest 142',
    observations.replace('Warden Casualty Rate', 'Warden Casualties'), observations + sample(now),
    observations.replace(sample(now), sample(now, '-1')), observations.replace(sample(now), '')]) {
    expect(reportedCharts(html, map, cache)).toBeUndefined()
  }
  for (const patch of [{ warId: 'old-id' }, { shard: 'Baker' }, { phase: 'Resistance' }]) {
    expect(reportedCharts(observations, { ...map, ...patch }, cache)).toBeUndefined()
  }
})

it('serves charts only for the displayed snapshot and shares the cold-start request', async () => {
  const read = service()
  vi.stubGlobal('fetch', vi.fn(async () => new Response(observations)))
  const charts = (war, at) => read('/map/live-charts.json', `/?${new URLSearchParams({ war, at })}`)
  expect(await charts('other', snapshot.capturedAt)).toEqual({ available: false })
  expect(await charts(snapshot.warId, 'older')).toEqual({ available: false })
  expect(fetch).not.toHaveBeenCalled()
  await read()
  expect(await charts(snapshot.warId, snapshot.capturedAt)).toEqual(reportedCharts(observations, snapshot, cache))
  expect(fetch).toHaveBeenCalledTimes(1)
})

const link = '<a class="mapLink" href="./?map=DeadLandsHex&days=999">Deadlands</a>'
const report = (id, t, { code = 56, team = 'WARDENS', icon = 'TownBaseTier1Warden', day = 1,
  text = 'The Plaza Town Base T1 was Taken by Wardens' } = {}) =>
  `<li data-iconType='${code}' class='' title='[${id}]'><span class='${team}'><img src='images/MapIcons/cache/MapIcon${icon}.png' /> Deadlands -  ${text}</span><span class='${team}'> Game Day ${day},  <span style='font-weight:normal;' class='time'>${t}</span> </span></li>`

it('replays only confirmed ownership changes, merging tiers and resolving ties in feed order', () => {
  const t = now / 1000
  const relic = report(3, t - 10, { code: 45, team: 'COLONIALS', icon: 'RelicBaseColonial',
    text: 'Lion&#039;s Head Relic Base was Taken by Colonials' })
  const result = reportedCharts(observations + link + [
    report(5, t, { day: 2, code: 58, icon: 'TownBaseTier3', text: 'The Plaza Town Base T3 was Lost by Wardens' }),
    report(4, t, { day: 2 }), relic, relic, report(1, t - 3600),
  ].join(''), snapshot, cache)
  expect(result).toMatchObject({ anchorMs: now - 3600_000, regions: [{ id: 'DeadLandsHex', name: 'Deadlands' }],
    sites: [{ region: 0, name: 'The Plaza', kind: 'town' }, { region: 0, name: "Lion's Head", kind: 'relic' }],
    map: [[t - 3600, 0, 'WARDENS'], [t - 10, 1, 'COLONIALS'], [t, 0, null]] })
})

it('retains the prior faction on loss and accepts a matching tier upgrade but not construction as control', () => {
  const t = now / 1000
  const upgrade = { code:57, icon:'TownBaseTier2Colonial', team:'COLONIALS', text:'The Plaza Town Base T2 was Upgraded to T2 by Colonials' }
  const result = reportedCharts(observations + link + [
    report(1, t-40, { icon:'TownBaseTier1', text:'The Plaza Town Base T1 was Lost by Wardens' }),
    report(2, t-30, { text:'The Plaza Town Base T1 was Under Construction by Wardens' }),
    report(3, t-20, { ...upgrade, text:upgrade.text.replace('to T2', 'to T3') }),
    report(4, t-10, upgrade),
  ].join(''), snapshot, cache)
  expect(result.sites[0].lostBy).toEqual({ [t-40]:'WARDENS' })
  expect(result.map).toEqual([[t-40,0,null],[t-10,0,'COLONIALS']])
})

it('rejects off-clock, unplaced, conflicting and inconsistent map reports without losing chart rows', () => {
  const t = now / 1000
  const exact = { ...cache, war: cache.war.replace(now - 3600_000, now - 3600_000 + 544) }
  const original = reportedCharts(observations, snapshot, exact)
  expect(original.anchorMs).toBe(now - 3600_000 + 544)
  expect(original.map).toBeUndefined()
  const valid = report(1, t)
  for (const fragment of [valid, link.replace('999', 'WC142') + valid, link.replace('DeadLandsHex', 'UnknownHex') + valid,
    link + valid + report(1, t - 1), link + report(1, t + 1, { day: 2 }), link + report(1, t - 3600),
    link + report(1, t, { day: 2 }), link + report(1, t, { day: 0 }), link + valid.replace('by Wardens', 'by Colonials'),
    link + valid.replace("'WARDENS'> Game", "'COLONIALS'> Game"), link + valid.replace('Taken', 'Under Construction'),
    link + valid.replace('Tier1Warden', 'Tier1Colonial'), link + valid.replace('T1 was', 'T2 was')]) {
    expect(reportedCharts(observations + fragment, snapshot, exact)).toEqual(original)
  }
  expect(reportedCharts(observations + link + valid, snapshot, exact).map).toEqual([[t, 0, 'WARDENS']])
})

const liveRegion = `<a class='active' href="https://foxholestats.com/">ABLE</a>
window.location.href = "/index.php?map=DeadLandsHex&days="+this.value+"";
<option selected='selected' value='999'>WC143</option>
${observations.replaceAll('202,223,55555,44444', '5,6,18,16')}`

it('takes only live Able regional captures and reported hourly rates within the native conquest clock', () => {
  const parse = html => reportedCharts(html, snapshot, cache, 'DeadLandsHex')
  expect(parse(liveRegion)).toEqual({ source: 'FoxholeStats', warId: snapshot.warId, warNumber: 143, shard: 'Able',
    capturedAt: snapshot.capturedAt, start: now / 1000 - 3600, anchorMs: now - 3600_000, region: 'DeadLandsHex',
    graph: [[now / 1000 - 1800, 5, 6, null, 311, 18, 16], [now / 1000, 5, 6, 0, 311, 18, 16]] })
  for (const html of [observations, liveRegion.replace('ABLE', 'BAKER'), liveRegion.replace('999', 'WC143'),
    liveRegion.replace('WC143', 'WC142'), liveRegion.replace('map=DeadLandsHex', 'map=Conquest_Total'),
    liveRegion + `<option selected='selected' value='999'>WC143</option>`, liveRegion.replace('Collie Captures', 'Other'),
    liveRegion.replaceAll('5,6,18,16', '-1,6,18,16')]) expect(parse(html)).toBeUndefined()
})

it('admits only a single native region and keeps the shared world request separate', async () => {
  const read = service()
  vi.stubGlobal('fetch', vi.fn(async url => new Response(url.includes('map=DeadLandsHex') ? liveRegion : observations)))
  const charts = suffix => read('/map/live-charts.json', `/?war=${snapshot.warId}&at=${snapshot.capturedAt}${suffix}`)
  for (const id of ['', 'OtherHex', 'constructor', 'DeadLandsHex%26days=1', 'DeadLandsHex&region=OtherHex']) {
    expect(await charts(`&region=${id}`)).toEqual({ available: false })
  }
  expect(fetch).not.toHaveBeenCalled()
  await read()
  const [a, b] = await Promise.all([charts('&region=DeadLandsHex'), charts('&region=DeadLandsHex')])
  expect(a).toEqual(reportedCharts(liveRegion, snapshot, cache, 'DeadLandsHex'))
  expect(b).toEqual(a)
  expect(await charts('')).toEqual(reportedCharts(observations, snapshot, cache))
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://foxholestats.com/index.php?map=Conquest_Total&days=999',
    'https://foxholestats.com/index.php?map=DeadLandsHex&days=999'])
})

const overview = '/map/live-overview.json'
const query = `/?war=${snapshot.warId}&at=${snapshot.capturedAt}`

it('starts regional history only on a matching overview request, sharing parsed charts and leaving missing values null', async () => {
  const read = service()
  const html = liveRegion.replace('5,6,18,16,null', '5,6,0,null,null')
  vi.stubGlobal('fetch', vi.fn(async () => new Response(html)))
  for (const url of [query.replace('able-id', 'old'), query.replace('2026', '2025'), `${query}&war=old`, `${query}&region=DeadLandsHex`]) {
    expect(await read(overview, url)).toEqual({ available: false })
  }
  readFile.mockResolvedValueOnce(JSON.stringify({ ...cache, war: cache.war.replace('able-id', 'old') }))
  expect(await read(overview, query)).toEqual({ available: false })
  expect(fetch).not.toHaveBeenCalled()
  const charts = await read('/map/live-charts.json', `${query}&region=DeadLandsHex`)
  expect(charts).toEqual(reportedCharts(html, snapshot, cache, 'DeadLandsHex'))
  expect(await read(overview, query)).toEqual({ source: 'FoxholeStats', warId: snapshot.warId, warNumber: 143, shard: 'Able',
    capturedAt: snapshot.capturedAt, start: now / 1000 - 3600, anchorMs: now - 3600_000, pending: false,
    regions: { DeadLandsHex: [[now / 1000 - 1800, 0, null, null, 311], [now / 1000, 18, 16, 0, 311]] } })
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('returns immediately, bounds parallelism, shares in-flight work and finishes with partial coverage on errors', async () => {
  const names = ['DeadLandsHex', 'BHex', 'CHex', 'DHex', 'EHex']
  readFile.mockResolvedValueOnce(JSON.stringify({ ...snapshot, regions: Object.fromEntries(names.map(name => [name, {}])) }))
  const read = service(), requests = new Map()
  vi.stubGlobal('fetch', vi.fn(url => {
    const request = Promise.withResolvers()
    requests.set(new URL(url).searchParams.get('map'), request)
    return request.promise
  }))
  for (const result of await Promise.all([read(overview, query), read(overview, query)])) {
    expect(result).toMatchObject({ pending: true, regions: {} })
  }
  expect(fetch).toHaveBeenCalledTimes(3)
  const chart = read('/map/live-charts.json', `${query}&region=DeadLandsHex`)
  requests.get('DeadLandsHex').resolve(new Response(liveRegion))
  expect(await chart).toEqual(reportedCharts(liveRegion, snapshot, cache, 'DeadLandsHex'))
  const partial = await read(overview, query)
  expect(partial.pending).toBe(true)
  expect(Object.keys(partial.regions)).toEqual(['DeadLandsHex'])
  expect(fetch).toHaveBeenCalledTimes(4)
  requests.get('BHex').reject(Error('offline'))
  requests.get('CHex').resolve(new Response(liveRegion)) // mismatched region
  requests.get('DHex').resolve(new Response('', { status: 503 }))
  await vi.waitFor(() => expect(requests.has('EHex')).toBe(true))
  requests.get('EHex').resolve(new Response(liveRegion.replaceAll('DeadLandsHex', 'EHex')))
  await vi.waitFor(async () => expect((await read(overview, query)).pending).toBe(false))
  const done = await read(overview, query)
  expect(done.regions).toEqual({ ...partial.regions, EHex: partial.regions.DeadLandsHex })
  expect(fetch).toHaveBeenCalledTimes(5)
})

it('carries forward recent rows without retiming them, refetching when the next sample is due', async () => {
  const read = service()
  vi.stubGlobal('fetch', vi.fn(async () => new Response(liveRegion)))
  await read(overview, query)
  await vi.waitFor(async () => expect((await read(overview, query)).pending).toBe(false))
  const first = await read(overview, query)
  async function advance(minutes) {
    vi.setSystemTime(now + minutes * 60_000)
    const capturedAt = new Date(Date.now()).toISOString()
    refreshMap.mockResolvedValueOnce({ ...snapshot, capturedAt, regions: { DeadLandsHex: { casualtyRate: {} } } })
    await read()
    await vi.waitFor(async () => expect((await read()).capturedAt).toBe(capturedAt))
    expect(await read(overview, query)).toEqual({ available: false })
    return read(overview, query.replace(snapshot.capturedAt, capturedAt))
  }
  expect(await advance(16)).toEqual({ ...first, capturedAt: new Date(now + 960_000).toISOString() })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(await advance(32)).toMatchObject({ pending: true, regions: {} })
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('aborts superseded requests and discards queued work on a new capture', async () => {
  readFile.mockResolvedValueOnce(JSON.stringify({ ...snapshot, regions: { AHex: {}, BHex: {}, CHex: {}, DHex: {} } }))
  const read = service()
  vi.stubGlobal('fetch', vi.fn((url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })))
  expect((await read(overview, query)).pending).toBe(true)
  vi.setSystemTime(now + 960_000)
  refreshMap.mockResolvedValueOnce({ ...snapshot, capturedAt: new Date(Date.now()).toISOString(), phase: 'Resistance' })
  await read()
  await vi.waitFor(async () => expect((await read()).phase).toBe('Resistance'))
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(fetch.mock.calls.every(([, options]) => options.signal.aborted)).toBe(true)
  expect(await read(overview, query)).toEqual({ available: false })
})
