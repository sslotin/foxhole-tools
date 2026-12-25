import { afterEach, expect, it, vi } from 'vitest'
import { localMap } from './local-map.mjs'
import { chartIdentity, nativeRegion, parsePage } from './live-charts.mjs'
import { regionalHistory } from './live-overview.mjs'
import { refreshMap } from '../parser/scripts/refresh-map.mjs'

vi.mock('../parser/scripts/refresh-map.mjs', () => ({ refreshMap: vi.fn() }))
vi.mock('node:fs/promises', () => ({ readFile: vi.fn(async () => JSON.stringify(snapshot)) }))

const now = Date.parse('2026-12-14T09:00:00Z')
const snapshot = { schemaVersion: 1, warId: 'able-id', warNumber: 143, phase: 'Conquest', shard: 'Able', capturedAt: new Date(now).toISOString(),
  regions: { DeadLandsHex: { casualties: { wardens: 20, colonials: 7 } } } }
function service() {
  vi.useFakeTimers({ toFake: ['Date'], now })
  const endpoints = {}
  localMap().configureServer({ config: { root: '.', publicDir: 'public', logger: { warn: vi.fn() } },
    middlewares: { use(path, handle) { endpoints[path] = handle } } })
  expect(Object.keys(endpoints)).toEqual(['/map/live.json'])
  return async () => {
    let body
    await endpoints['/map/live.json']({ method: 'GET', url:'/' }, { setHeader() {}, end(text) { body = JSON.parse(text) } })
    return body
  }
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks() })

it('refreshes only the marker snapshot, without sampling counters or supplementing rates from history', async () => {
  const read = service(), native = Promise.withResolvers()
  vi.stubGlobal('fetch', vi.fn())
  refreshMap.mockReturnValue(native.promise)
  expect(await read()).toMatchObject({ ...snapshot, updating:false, nextRefreshAt:now + 960_000 })
  vi.setSystemTime(now + 960_000)
  expect(await read()).toMatchObject({ ...snapshot, updating:true })
  expect(refreshMap).toHaveBeenCalledWith(expect.objectContaining({ includeReports:false }))
  native.resolve({ ...snapshot, capturedAt:new Date(Date.now()).toISOString(), regions:{DeadLandsHex:{}} })
  await vi.waitFor(async () => expect((await read()).updating).toBe(false))
  expect(fetch).not.toHaveBeenCalled()
  expect(refreshMap).toHaveBeenCalledTimes(1)
})

// Offline import tools still parse saved pages, independently of Vite.
const anchorMs = now - 3600_000
function reportedCharts(page, map = snapshot, start = anchorMs, region = null) {
  const identity = chartIdentity(map, start)
  return identity && parsePage(page, map, identity, region)?.charts
}
const labels = ['Time', 'Warden Players', 'Collie Players', 'Warden Captures', 'Collie Captures', 'Warden Casualties',
  'Collie Casualties', 'Warden Casualty Rate', null, 'Collie Casualty Rate', null]
const columns = labels.map((name, i) => name ? `data1.addColumn('${i ? 'number' : 'datetime'}', '${name}');`
  : "data1.addColumn({type: 'string', role: 'tooltip'});").join('\n')
const sample = (ms, rate = '0') => `data1.addRow([new Date(${ms}),0,0,202,223,55555,44444,${rate},'tooltip',311,'tooltip',8,]);`
const observations = ['World Conquest 143', columns, sample(now - 3601_000), sample(now - 1800_000, 'null'), sample(now), sample(now + 1000)].join('\n')

it('verifies war identity, native conquest start and chart column order, clipping at the map capture', () => {
  const result = reportedCharts(observations)
  expect(result.graph).toEqual([[now / 1000 - 1800, 202, 223, null, 311, 55555, 44444], [now / 1000, 202, 223, 0, 311, 55555, 44444]])
  for (const html of [observations.replace('143', '142'), observations + ' World Conquest 142',
    observations.replace('Warden Casualty Rate', 'Warden Casualties'), observations + sample(now),
    observations.replace(sample(now), sample(now, '-1')), observations.replace(sample(now), '')]) {
    expect(reportedCharts(html)).toBeUndefined()
  }
  for (const patch of [{ warId: '' }, { shard: 'Baker' }, { phase: 'Resistance' }]) {
    expect(reportedCharts(observations, { ...snapshot, ...patch })).toBeUndefined()
  }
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
  ].join(''))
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
  ].join(''))
  expect(result.sites[0].lostBy).toEqual({ [t-40]:'WARDENS' })
  expect(result.map).toEqual([[t-40,0,null],[t-10,0,'COLONIALS']])
})

it.each(['Someone', 'Colonials'])('retains the first explicit destruction timestamp reported by %s', actor => {
  const t = now / 1000, team = actor.toUpperCase()
  const result = reportedCharts(observations + link + [
    report(1, t-40),
    report(2, t-30, { team, icon:'TownBaseTier1', text:`The Plaza Town Base T1 was Nuked by ${actor}` }),
    report(3, t-20, { team:'SOMEONE', icon:'TownBaseTier1Someone', text:'The Plaza Town Base T1 was Taken by Someone' }),
  ].join(''))
  expect(result.sites[0].scorchedAt).toBe(t-30)
  expect(result.map).toEqual([[t-40,0,'WARDENS'],[t-30,0,null]])
})

it.each([
  [33, 'Storage Facility', 'StorageFacility'],
  [17, 'Refinery', 'Manufacturing'],
])('adds only the first matching %i completion per hold without changing map observations', (code, suffix, image) => {
  const t = now / 1000
  const asset = (id, offset, verb = 'Taken') => report(id, t-offset, { code,
    icon:`${image}${verb === 'Lost' ? '' : 'Warden'}`, text:`The Plaza ${suffix} was ${verb} by Wardens` })
  const loss = (id, offset) => report(id, t-offset, { icon:'TownBaseTier1', text:'The Plaza Town Base T1 was Lost by Wardens' })
  const result = reportedCharts(observations + link + [
    report(1,t-90), asset(2,89,'Under Construction'), asset(3,88), asset(4,88,'Lost'),
    asset(5,84), report(6,t-80,{code:57,icon:'TownBaseTier2Warden',text:'The Plaza Town Base T2 was Upgraded to T2 by Wardens'}),
    asset(7,70,'Lost'), asset(8,60), loss(9,50), report(10,t-45), asset(11,44),
    asset(12,40,'Lost'), loss(13,40), report(14,t-38), asset(15,38),
  ].reverse().join(''))
  expect(result.map).toHaveLength(6)
  expect(result.storage).toEqual([[t-84,0,code,'WARDENS',t-90], [t-38,0,code,'WARDENS',t-38]])
})

it('rejects off-clock, unplaced, conflicting and inconsistent map reports without losing chart rows', () => {
  const t = now / 1000
  const exact = anchorMs + 544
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
  const parse = html => reportedCharts(html, snapshot, anchorMs, 'DeadLandsHex')
  expect(parse(liveRegion)).toEqual({ source: 'FoxholeStats', warId: snapshot.warId, warNumber: 143, shard: 'Able',
    capturedAt: snapshot.capturedAt, start: now / 1000 - 3600, anchorMs: now - 3600_000, region: 'DeadLandsHex',
    graph: [[now / 1000 - 1800, 5, 6, null, 311, 18, 16], [now / 1000, 5, 6, 0, 311, 18, 16]] })
  for (const html of [observations, liveRegion.replace('ABLE', 'BAKER'), liveRegion.replace('999', 'WC143'),
    liveRegion.replace('WC143', 'WC142'), liveRegion.replace('map=DeadLandsHex', 'map=Conquest_Total'),
    liveRegion + `<option selected='selected' value='999'>WC143</option>`, liveRegion.replace('Collie Captures', 'Other'),
    liveRegion.replaceAll('5,6,18,16', '-1,6,18,16')]) expect(parse(html)).toBeUndefined()
})

it('admits only a native region', () => {
  expect(nativeRegion(snapshot, 'DeadLandsHex')).toBe(true)
  for (const id of ['', 'OtherHex', 'constructor', 'DeadLandsHex%26days=1', 'DeadLandsHex&region=OtherHex']) {
    expect(nativeRegion(snapshot, id)).toBe(false)
  }
})

const identity = chartIdentity(snapshot, anchorMs)
it('shares parsed regional charts and leaves missing values null', async () => {
  const html = liveRegion.replace('5,6,18,16,null', '5,6,0,null,null')
  const load = vi.fn(async region => parsePage(html, snapshot, identity, region))
  const history = regionalHistory(identity, ['DeadLandsHex'], load)
  expect(load).not.toHaveBeenCalled()
  const charts = await history.chart('DeadLandsHex')
  expect(charts).toEqual(reportedCharts(html, snapshot, anchorMs, 'DeadLandsHex'))
  expect(history.overview()).toEqual({ source: 'FoxholeStats', warId: snapshot.warId, warNumber: 143, shard: 'Able',
    capturedAt: snapshot.capturedAt, start: now / 1000 - 3600, anchorMs: now - 3600_000, pending: false,
    regions: { DeadLandsHex: [[now / 1000 - 1800, 0, null, null, 311], [now / 1000, 18, 16, 0, 311]] } })
  expect(load).toHaveBeenCalledTimes(1)
})

it('returns immediately, bounds parallelism, shares in-flight work and finishes with partial coverage on errors', async () => {
  const names = ['DeadLandsHex', 'BHex', 'CHex', 'DHex', 'EHex']
  const map = { ...snapshot, regions: Object.fromEntries(names.map(name => [name, {}])) }
  const requests = new Map()
  const load = vi.fn(async region => {
    const request = Promise.withResolvers()
    requests.set(region, request)
    const html = await request.promise
    return html && parsePage(html, map, identity, region)
  })
  const history = regionalHistory(identity, names, load)
  for (const result of [history.overview(), history.overview()]) {
    expect(result).toMatchObject({ pending: true, regions: {} })
  }
  expect(load).toHaveBeenCalledTimes(3)
  const chart = history.chart('DeadLandsHex')
  requests.get('DeadLandsHex').resolve(liveRegion)
  expect(await chart).toEqual(reportedCharts(liveRegion, snapshot, anchorMs, 'DeadLandsHex'))
  const partial = history.overview()
  expect(partial.pending).toBe(true)
  expect(Object.keys(partial.regions)).toEqual(['DeadLandsHex'])
  expect(load).toHaveBeenCalledTimes(4)
  requests.get('BHex').reject(Error('offline'))
  requests.get('CHex').resolve(liveRegion) // mismatched region
  requests.get('DHex').resolve(undefined)
  await vi.waitFor(() => expect(requests.has('EHex')).toBe(true))
  requests.get('EHex').resolve(liveRegion.replaceAll('DeadLandsHex', 'EHex'))
  await vi.waitFor(() => expect(history.overview().pending).toBe(false))
  expect(history.overview().regions).toEqual({ ...partial.regions, EHex: partial.regions.DeadLandsHex })
  expect(load).toHaveBeenCalledTimes(5)
})

it('carries forward recent rows without retiming them, refetching when the next sample is due', async () => {
  const load = vi.fn(async region => parsePage(liveRegion, snapshot, identity, region))
  const history = regionalHistory(identity, ['DeadLandsHex'], load)
  await history.chart('DeadLandsHex')
  const first = history.overview()
  function advance(minutes, patch = {}) {
    const capturedAt = new Date(now + minutes * 60_000).toISOString()
    return regionalHistory({ ...identity, capturedAt, ...patch }, ['DeadLandsHex'], load, history.reports).overview()
  }
  expect(advance(16)).toEqual({ ...first, capturedAt: new Date(now + 960_000).toISOString() })
  expect(load).toHaveBeenCalledTimes(1)
  expect(advance(32)).toMatchObject({ pending: true, regions: {} })
  expect(advance(16, { warId:'other' })).toMatchObject({ pending: true, regions: {} })
  expect(advance(16, { anchorMs:anchorMs + 1 })).toMatchObject({ pending: true, regions: {} })
  expect(load).toHaveBeenCalledTimes(4)
})

it('aborts superseded requests and discards queued work on a new capture', async () => {
  const load = vi.fn((region, signal) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  }))
  const history = regionalHistory(identity, ['AHex','BHex','CHex','DHex'], load)
  expect(history.overview().pending).toBe(true)
  const queued = history.chart('DHex')
  history.stop()
  expect(await queued).toBeUndefined()
  expect(load).toHaveBeenCalledTimes(3)
  expect(load.mock.calls.every(([, signal]) => signal.aborted)).toBe(true)
  expect(history.overview()).toMatchObject({ pending:false, regions:{} })
})
