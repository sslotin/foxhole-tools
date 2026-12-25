// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import VehicleSelect from '../war-map/VehicleSelect.vue'
import ReplayMap from './ReplayMap.vue'
import WarReplay from './WarReplay.vue'
import { liveChartUrl, liveOverviewUrl, readLiveCharts, readLiveOverview } from './live-charts.mjs'
import { frozenIndex, historyIndex } from './use-war-history.mjs'
import { encodeDay } from '../war-map/history-codec.mjs'
import { nativeSites } from '../war-map/subregions.mjs'
import { readOpening } from './openings.mjs'
import { ATLAS_URL, INDEX_URL, casualtySnapshot, readIndex, readOverview, readRegionalRows, readWar, replayTech, timestamp } from './model.mjs'

vi.mock('../war-map/WarMap.vue', () => ({ default: {
  name: 'TestCurrentMap', emits: ['capture'], props: { visible:Boolean, providedAtlas:Object, history:Object, recorded:Object, ages:Object, vehicleTarget:Object, unified:Boolean, minimal:Boolean },
  components: { VehicleSelect },
  template: `<div class="test-current-map">
    <Teleport v-if="vehicleTarget" :to="vehicleTarget">
      <VehicleSelect label="land" /><VehicleSelect label="naval" />
    </Teleport>
  </div>`,
} }))

const startAt = 1_700_000_000, endAt = startAt + 72 * 3600
const region = { id: 'DeadLandsHex', name: 'Deadlands', cx: 100, cy: 100 }
const atlas = { schemaVersion: 1, geometry: { width: 200, height: 200, hexRadius: 100 }, regions: [region] }
const nativeRegion = { ...region, cy: Math.sqrt(3) * 50 }
const nativeAtlas = { ...atlas, geometry: { ...atlas.geometry, height: nativeRegion.cy * 2 }, regions: [nativeRegion] }
const entry = shard => ({ id: `${shard}-20`, shard, war: 20, label: 'WC20', file: `${shard}-20.json`, startAt, endAt })
const able = entry('able'), charlie = entry('charlie')
const shards = [{ id: 'able', name: 'Able' }, { id: 'charlie', name: 'Charlie' }]
const regionalIndex = '/replay/regions/manifest.json'
const openingIndex = '/replay/openings/manifest.json'
const ableGeography = '/replay/geography/able.json', shardGeography = '/replay/geography/shards.json'
const manifest = { schemaVersion: 1, shards, wars: [able, charlie] }
const ableLayouts = { schemaVersion: 1, eras: [{ firstWar: 1, lastWar: 143, shape: 'square', label: 'Able footprint', regions: [{ id: region.id }], complete: false }] }
const nativeLayouts = { ...ableLayouts, eras: [{ ...ableLayouts.eras[0], shape: 'hex' }] }
const nativeFrame = { [ATLAS_URL]: nativeAtlas, [ableGeography]: nativeLayouts }
const shardLayouts = { schemaVersion: 1, wars: { [charlie.id]: { label: 'Charlie footprint', regions: [{ id: region.id }], complete: false } } }
const at = offset => new Date((startAt + offset) * 1000).toISOString().replace('.000Z', 'Z')
const capture = ({ file, ...e }) => ({ schemaVersion: 1, ...e, regions: [{ id: region.id, name: region.name }],
  sites: [{ region: 0, name: `${e.shard} base`, kind: 'town' }, { region: 0, name: 'Later fort', kind: 'relic' }],
  map: [[startAt + 10, 0, 'WARDENS'], [startAt + 30, 0, null], [startAt + 50, 1, 'COLONIALS']],
  graph: [[startAt + 20, 2, 1, 0, 3], [startAt + 40, null, null, null, null], [startAt + 50, 999, 9, 10, 11]],
})
const json = raw => ({ ok: true, json: async () => raw })
let wrapper
const currentMap = { war: 'WC143', at: at(7200), snapshot: {
  shard: 'Able', phase: 'Conquest', warId: 'native-war-id', warNumber: 143, anchorMs:startAt*1000-750, capturedAt: at(7200), regions:{ [region.id]:{} },
} }
const liveCharts = { ...currentMap.snapshot, source: 'FoxholeStats', start: startAt,
  graph: [[startAt, 210, 220, null, null, 0, 0], [startAt + 6500, 213, 217, 3904, 4056, 123321, 1012345]] }
const currentHistory = { ...liveCharts, anchorMs:startAt * 1000 - 750,
  regions:[region], sites:[{ region:0, name:'Abandoned Ward', kind:'town' }],
  map:[[startAt + 30, 0, 'WARDENS'], [startAt + 7000, 0, null], [startAt + 7201, 0, 'COLONIALS']] }
const currentFiles = { ...nativeFrame, [liveChartUrl(currentMap)]: currentHistory }

it('times a refinery from the last capture even after the same faction restores the town', async () => {
  const t = startAt
  await load({war:able, offset:7300}, {
    '/replay/able-20.json':{...capture(able), map:[[t+5,0,'WARDENS'],[t+30,0,'COLONIALS'],
      [t+7100,0,null],[t+7200,0,'COLONIALS'],[t+7400,0,'WARDENS']]},
    '/replay/storage.json':{schemaVersion:1, wars:{[able.id]:[
      [t+20,0,33,'WARDENS',t+5],[t+7290,0,17,'COLONIALS',t+7200]]}},
  })
  const refinery = '.recent-events li[title*="built the refinery"]'
  expect(wrapper.get(refinery).get('img').attributes('src')).toContain('MapIconManufacturing-colonial')
  expect(wrapper.get(refinery).attributes('title')).toContain('Completed 2h 1m after the last base capture.')
  expect(wrapper.get(refinery).get('small').text()).toBe('<1m')
  expect(wrapper.find('.recent-events li[title*="built the storage depot"]').exists()).toBe(false)
  await timeline().setValue(String(t+7500))
  expect(wrapper.get(refinery).attributes('title')).toContain('2h 1m after the last base capture')
  expect(wrapper.get(refinery).get('small').text()).toBe('3m')
  await timeline().setValue(String(t+7289))
  expect(wrapper.find(refinery).exists()).toBe(false)
})

it('keeps the recent strip below the timeline and rewinds captures, construction and casualty signals', async () => {
  const sidecar = rows => ({ schemaVersion:1, wars:{ [able.id]:rows } })
  await load({war:able, offset:100}, {
    '/replay/able-20.json':{...capture(able),
      sites:capture(able).sites.map((site, i) => ({...site, x:.45+i*.1, y:.5})),
      map:[[startAt+5,0,'WARDENS'],[startAt+5,1,'WARDENS'],[startAt+10,0,null],[startAt+15,0,'WARDENS'],[startAt+25,0,'COLONIALS']]},
    '/replay/storage.json':sidecar([[startAt+30,0,52,'COLONIALS',startAt+25]]),
    '/replay/civil-wars.json':sidecar([[startAt+40,region.id,'WARDENS',[[startAt+40,1800,29,1],[startAt+7240,9000,156,3]]]]),
    '/replay/victory.json':sidecar({towns:[[region.id,'able base','WARDENS']]}),
  })
  const rows = () => wrapper.findAll('.recent-events li')
  expect(wrapper.get('.map-timeline + .recent-events').attributes('tabindex')).toBe('0')
  expect(rows()).toHaveLength(3)
  expect(rows()[0].get('svg').findAll('circle')).toHaveLength(2)
  expect(rows()[0].text()).toContain('Deadlands')
  expect(rows()[0].attributes('title')).toBe(`Suspected Warden civil war in Deadlands\n29 Warden casualties against 1 Colonial during a ~0.5h window\n${timestamp(startAt+40)}`)
  expect(rows()[1].attributes('title')).toContain('Colonials built the seaport at able base, Deadlands')
  expect(rows()[2].attributes('title')).toContain('victory town at able base, Deadlands, previously held by the Wardens')
  expect(rows()[0].classes()).toContain('warden')
  expect(rows()[1].classes()).toContain('colonial')
  for (const row of rows()) {
    expect(row.get('small').text()).toBe('1m')
    expect(row.text()).not.toMatch(/civil war|built|taken|ago/)
  }
  const highlighted = () => wrapper.findAll('.history-surface .subhex.highlight')
  for (const [i,row] of rows().entries()) {
    await row.trigger('pointerenter')
    expect(highlighted()).toHaveLength(i === 0 ? 2 : 1)
    await row.trigger('pointerleave')
    expect(highlighted()).toHaveLength(0)
  }
  await rows()[0].trigger('pointerenter')
  await timeline().setValue(String(startAt+40+2*3600+3*60))
  expect(rows()[0].get('small').text()).toBe('2h 3m')
  expect(rows()[0].attributes('title')).toContain('156 Warden casualties against 3 Colonial during a ~2.5h window')
  expect(rows()[1].get('img').attributes('src')).toContain('MapIconSeaport-colonial')
  expect(rows()[2].get('b').text()).toBe('★')
  await timeline().setValue(String(startAt+40+86400-1))
  expect(rows()).toHaveLength(1)
  await timeline().setValue(String(startAt+40+86400))
  expect(rows()).toHaveLength(0)
  expect(highlighted()).toHaveLength(0)
  await timeline().setValue(String(startAt+29))
  expect(rows()).toHaveLength(1)
  await timeline().setValue(String(startAt+20))
  expect(rows()).toHaveLength(0)
  await timeline().setValue(String(startAt+10))
  expect(rows()).toHaveLength(1)
  expect(rows()[0].get('.last-owner.warden').text()).toBe('*')
  expect(rows()[0].get('b').text()).toBe('★')
  expect(rows()[0].attributes('title')).toBe(`The Wardens lost control of the victory town at able base, Deadlands.\n${timestamp(startAt+10)}`)
  await rows()[0].trigger('pointerenter')
  expect(highlighted()).toHaveLength(1)
  await timeline().setValue(String(startAt+15))
  expect(rows()).toHaveLength(0)
  expect(highlighted()).toHaveLength(0)
})

it('marks only repeat captures beside the victory star, preserving hover and individual events', async () => {
  await load({war:able, offset:100}, {
    '/replay/able-20.json':{...capture(able), sites:[{...capture(able).sites[0], x:.45,y:.5}],
      map:[[startAt+5,0,'WARDENS'],[startAt+10,0,'COLONIALS'],[startAt+20,0,'WARDENS'],[startAt+30,0,'COLONIALS']]},
    '/replay/victory.json':{schemaVersion:1, wars:{[able.id]:{towns:[[region.id,'able base','WARDENS']]}}},
  })
  const rows = () => wrapper.findAll('.recent-events li')
  expect(rows()).toHaveLength(3)
  const latest = rows()[0]
  expect(latest.get('.symbol .repeat').text()).toBe('x2')
  expect(latest.get('b').text()).toBe('★')
  expect(latest.attributes('title')).toContain('The Colonials took the victory town for the 2nd time at able base, Deadlands')
  expect(latest.attributes('aria-label')).toBe(latest.attributes('title'))
  expect(wrapper.findAll('.recent-events .repeat')).toHaveLength(1)
  await latest.trigger('pointerenter')
  expect(wrapper.findAll('.history-surface .subhex.highlight')).toHaveLength(1)
  await timeline().setValue(String(startAt+29))
  expect(rows()).toHaveLength(2)
  expect(wrapper.find('.recent-events .repeat').exists()).toBe(false)
  expect(wrapper.find('.history-surface .subhex.highlight').exists()).toBe(false)
})

it('shows the war-wide ordinal of each relic capture even after earlier cards expire', async () => {
  const map = Array.from({length:43}, (_,i) => [startAt+10+i*3600,1,i%2 ? 'WARDENS' : 'COLONIALS'])
  await load({war:able,offset:42*3600+10}, { '/replay/able-20.json':{...capture(able),map} })
  const rows = wrapper.findAll('.recent-events li')
  expect(rows).toHaveLength(24)
  for (const [i,ordinal] of [[0,'21st'],[16,'13th'],[18,'12th'],[20,'11th']]) {
    expect(rows[i].get('.repeat').text()).toBe(`x${parseInt(ordinal)}`)
    expect(rows[i].attributes('title')).toContain(`The Colonials took the relic base for the ${ordinal} time`)
  }
  await timeline().setValue(String(startAt+6*3600+10))
  expect(wrapper.get('.recent-events li').attributes('title')).toContain('took the relic base for the 3rd time')
})
const warMap = () => wrapper.getComponent({ name: 'TestCurrentMap' })
const projection = () => warMap().props('history')
const replay = () => wrapper.getComponent(ReplayMap)
const sites = () => replay().props('observations').get(region.id)?.sites ?? []
const war = () => wrapper.get('select[aria-label="war"]')
const shard = () => wrapper.get('select[aria-label="shard"]')
const timeline = () => wrapper.get('.map-timeline input')
const cursor = () => timeline().element.valueAsNumber
async function selectWar(id) {
  await war().setValue(id)
  await flushPromises()
}
async function showCapture(value = currentMap) {
  warMap().vm.$emit('capture', value)
  await flushPromises()
}
async function zoomToSites(direction) {
  // In this one-hex fixture the reports sit 10% off-center, outside the 8× viewport.
  for (const key of ['+', '+', direction, '+']) await wrapper.get('.history-surface').trigger('keydown', { key })
}
const button = (text) => wrapper.findAll('button').find(b => b.text() === text)
const step = (key = 'ArrowRight') => timeline().trigger('keydown', { key })
async function load({ war: entry, offset } = {}, responses = {}) {
  const frozen = Object.hasOwn(responses,liveChartUrl(currentMap)) ? [{ id:'able-143', war:143, shard:'able',
    warId:currentMap.snapshot.warId, anchorMs:currentHistory.anchorMs, regions:[region.id], startAt, endAt:startAt+7200 }] : []
  const defaults = { [frozenIndex]:{ schemaVersion:1, wars:frozen }, [historyIndex]:{ schemaVersion:1,wars:[] },
    [INDEX_URL]: manifest, [ATLAS_URL]: atlas, [ableGeography]: ableLayouts, [shardGeography]: shardLayouts,
    '/replay/able-20.json': capture(able), '/replay/charlie-20.json': capture(charlie) }
  const fetch = vi.fn(async (path, { signal }) => {
    const response = Object.hasOwn(responses, path) ? responses[path] : defaults[path]
    return json(await (typeof response === 'function' ? response(signal) : response))
  })
  vi.stubGlobal('fetch', fetch)
  wrapper = mount(WarReplay)
  await flushPromises()
  if (entry) {
    if (shard().element.value !== entry.shard) {
      await shard().setValue(entry.shard)
      await flushPromises()
    }
    if (war().element.value !== entry.id) await selectWar(entry.id)
    if (offset != null) await timeline().setValue(String(entry.startAt + offset))
  }
  return fetch
}
afterEach(() => {
  wrapper?.unmount()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
  history.replaceState(null, '', '/')
})

it('waits for capture without adopting an unrelated archive clock, but allows an explicit war selection', async () => {
  const fetch = await load()
  const provider = warMap().vm
  expect(warMap().props('visible')).toBe(true)
  expect(projection()).toBeUndefined()
  expect(wrapper.find('.map-timeline input').exists()).toBe(false)
  expect(wrapper.findAll('.graph')).toHaveLength(2)
  expect(war().find('option[value="present"]').exists()).toBe(false)
  expect(fetch.mock.calls.some(([url]) => url.endsWith(able.file))).toBe(false)
  await selectWar(able.id)
  expect(warMap().vm).toBe(provider)
  expect(warMap().props('visible')).toBe(false)
  expect(replay().props('minimal')).toBe(true)
  expect(wrapper.get('.map-help').text()).not.toContain('waypoint')
  expect(cursor()).toBe(endAt)
  expect(fetch.mock.calls.filter(([url]) => url.endsWith(able.file))).toHaveLength(1)
  await showCapture()
  expect(war().element.value).toBe(able.id)
  expect(cursor()).toBe(endAt)
})

it('remembers a dismissed hotkey list, but not an automatically collapsed one', async () => {
  const key = 'foxhole.map.hotkeys'
  const toggle = () => wrapper.get('.map-help summary').trigger('click')
  const open = () => wrapper.get('.map-help').element.open
  await load()
  expect(open()).toBe(false)
  expect(wrapper.get('.map-help summary').text()).toBe('hotkeys')
  expect(localStorage.getItem(key)).toBeNull()
  await toggle()
  expect(open()).toBe(true)
  expect(wrapper.get('.map-help summary').text()).toBe('hotkey')
  await toggle()
  expect(localStorage.getItem(key)).toBe('hidden')
  wrapper.unmount()
  await load()
  expect(open()).toBe(false)
  await toggle()
  expect(open()).toBe(true)
  expect(localStorage.getItem(key)).toBeNull()
})

it('uses only matching observations at or before the pinned snapshot when live data is unavailable', async () => {
  await load()
  const snapshot = { historical:true, shard:'Able', warNumber:20, capturedAt:at(25) }
  await showCapture({ war:'WC20', at:at(25), snapshot })
  expect(wrapper.text()).toContain('Live unavailable · showing historical snapshot')
  const help = wrapper.get('.map-help')
  expect(help.findAll('dt, dd').map(el => el.text())).toEqual([
    'LMB click', 'ruler/waypoint', 'RMB click', 'delete waypoint', 'type', 'search', 'esc', 'reset',
  ])
  expect(wrapper.get('.graph .warden strong').text()).toBe('2')
  expect(wrapper.get('.graphs').text()).not.toContain('999')
  expect(cursor()).toBe(startAt + 25)
  await timeline().setValue(String(startAt + 50))
  expect(wrapper.text()).not.toContain('Live unavailable')
  expect(wrapper.get('.graph .warden strong').text()).toBe('999')
  await timeline().trigger('keydown', { key:'End' })
  expect(cursor()).toBe(endAt)
  await timeline().setValue(String(startAt + 25))
  await shard().setValue('charlie')
  await flushPromises()
  await shard().setValue('able')
  await flushPromises()
  expect(cursor()).toBe(endAt)
})

it('does not borrow reports from another war when the pinned snapshot has no archive', async () => {
  await load()
  await showCapture({ war:'WC21', at:at(25), snapshot:{ historical:true, shard:'Able', capturedAt:at(25), warNumber:21 } })
  expect(wrapper.findAll('.graph')).toHaveLength(2)
  expect(wrapper.get('.graph .warden strong').text()).toBe('—')
})

it('keeps chart-only observations inspectable without enabling seeks or borrowing another timeline', async () => {
  const fetch = await load({}, { [liveChartUrl(currentMap)]: liveCharts })
  await showCapture()
  expect(wrapper.get('.graphs').text()).toContain('wardens 213')
  expect(wrapper.get('.graphs').text()).toContain('wardens 3904 (123,321 total)')
  expect(wrapper.get('.graphs').text()).toContain('colonials 4056 (1,012,345 total)')
  const [control, rates] = wrapper.findAll('.graphs svg')
  control.element.getBoundingClientRect = () => ({ left: 0, width: 100 })
  await control.trigger('pointerdown', { clientX: 30 })
  await control.trigger('pointerup', { clientX: 30 })
  await control.trigger('click', { clientX: 30 })
  await control.trigger('keydown', { key: 'Enter' })
  expect(control.attributes('aria-label')).not.toContain('seek')
  expect(wrapper.get('.readout').text()).not.toContain('seek')
  await control.trigger('keydown', { key: '+' })
  expect(control.attributes('viewBox')).toBe(rates.attributes('viewBox'))
  expect(location.search).toBe('')
  expect(war().element.value).toBe('able-143')
  expect(wrapper.find('.map-timeline input').exists()).toBe(false)
  await selectWar(able.id)
  expect(wrapper.get('.graphs').text()).toContain('wardens 999')
  expect(fetch.mock.calls.filter(([url]) => url.endsWith(able.file))).toHaveLength(1)
  await step('End')
  expect(war().element.value).toBe(able.id)
  await selectWar('able-143')
  expect(wrapper.get('.graphs').text()).toContain('wardens 213')
  expect(location.search).toBe('')
})

it('loads current hex activity only on rewind and keeps partial results until the next batch arrives', async () => {
  vi.useFakeTimers({ toFake:['setTimeout','clearTimeout'] })
  const path = liveOverviewUrl(currentMap)
  const rows = [[startAt+5,200,125,18,40],[startAt+4000,217,139,0,0],[startAt+4100,220,140,null,null]]
  const report = { ...liveCharts, anchorMs:currentHistory.anchorMs, regions:{[region.id]:rows}, pending:true }
  let requests = 0
  await load({}, { ...currentFiles, [path]:() => ({...report,pending:++requests === 1}) })
  await showCapture()
  await vi.advanceTimersByTimeAsync(500)
  expect(requests).toBe(0)
  expect(wrapper.get('select[aria-label="hex"] option').text()).toBe('World')
  const seek = async offset => timeline().setValue(String(startAt + offset))
  await seek(100)
  await vi.advanceTimersByTimeAsync(200)
  const counts = () => projection().casualties.regions[region.id]
  expect(projection().hasRegional).toBe(true)
  expect(counts()).toEqual([{wardens:200,colonials:125},{wardens:18,colonials:40}])
  await seek(3900)
  expect(counts()).toEqual([{wardens:200,colonials:125},null])
  await seek(4000)
  expect(counts()[1]).toEqual({wardens:0,colonials:0})
  await seek(4100)
  expect(counts()[1]).toBeNull()
  await seek(0)
  expect(counts()).toBeUndefined()
  await vi.advanceTimersByTimeAsync(5000)
  expect(requests).toBe(2)
  await step('End')
  expect(projection()).toBeUndefined()
  await seek(100)
  await vi.advanceTimersByTimeAsync(3000)
  expect(requests).toBe(2)
  expect(counts()[1]).toEqual({wardens:18,colonials:40})
})

it('rejects mismatched clocks, foreign hexes and future reports in a live batch', () => {
  const entry = readLiveCharts(currentHistory, currentMap).entry
  const valid = { ...liveCharts, anchorMs:currentHistory.anchorMs, pending:false, regions:{} }
  for (const patch of [{anchorMs:entry.anchorMs+1},{warId:'other'}, {regions:{WrongHex:[[startAt,1,1,1,1]]}},
    {regions:{[region.id]:[[startAt+7201,1,1,1,1]]}}, {regions:{[region.id]:[[startAt,1,1,-1,1]]}}]) {
    expect(() => readLiveOverview({...valid,...patch}, currentMap, entry)).toThrow()
  }
})

function directCapture(second) {
  const capturedAt = at(second)
  const record = { mapItems:[{ iconType:56, teamId:'WARDENS', flags:0 }, { iconType:45, teamId:'COLONIALS', flags:4 }],
    casualties:{ wardens:second, colonials:12345 } }
  return { ...currentMap, at:capturedAt, snapshot:{ ...currentMap.snapshot, capturedAt,
    anchorMs:currentHistory.anchorMs, regions:{ [region.id]:record } } }
}

it('follows direct captures, graphs and rewinds tab observations on a static host without chart endpoints', async () => {
  const fetch = await load({}, { ...nativeFrame, '/replay/comparison.json':{ wardenTech:{ donorRange:[108,126],
    rows:[{ track:'aluminum',tier:3,mid:36,low:30,high:40,sd:1,n:6 }] } } })
  const first = directCapture(7300)
  await showCapture(first)
  const tick = wrapper.get('.ticks button')
  expect(tick.attributes('aria-label')).toContain(timestamp(startAt + 36 * 3600 - 1))
  expect(tick.attributes('aria-disabled')).toBe('true')
  await showCapture(directCapture(7360))
  await showCapture(directCapture(7363))
  expect(cursor()).toBe(startAt + 7363)
  expect(timeline().element.min).toBe(String(startAt + 7300))
  expect(parseFloat(wrapper.get('.slider-lane').element.style.getPropertyValue('--available'))).toBeGreaterThan(30)
  expect(wrapper.get('.time-label strong:last-child').text()).toBe(at(7363))
  expect(wrapper.get('.time-label .duration').text()).toBe('0d 2h 2m')
  expect(wrapper.get('.graphs').text()).toContain('wardens — (7363 total)')
  expect(wrapper.get('.graphs').text()).toContain('colonials — (12,345 total)')
  expect(wrapper.get('.graph .warden strong').text()).toBe('1')
  expect(wrapper.get('.graph .colonial strong').text()).toBe('0')
  await step('Home')
  expect(warMap().props('recorded')).toEqual(first.snapshot)
  expect(wrapper.get('.time-label strong:last-child').text()).toBe(timestamp(startAt + 7300))
  expect(wrapper.get('.graphs').text()).toContain('wardens — (7300 total)')
  await step('End')
  expect(warMap().props('recorded')).toBeUndefined()
  expect(fetch.mock.calls.some(([url]) => url.includes('/map/live-'))).toBe(false)
})

it('shows a just-observed capture immediately, then times the loss and reversal between checkpoints', async () => {
  const site = nativeSites(region.id).find(s => s.name === 'Abandoned Ward')
  const poll = async (second, teamId) => {
    const tab = directCapture(second)
    tab.snapshot.regions[region.id].mapItems = [{ ...site.coordinates, iconType:56, teamId, flags:0 }]
    await showCapture(tab)
    return warMap().props('ages')
  }
  await load({}, currentFiles)
  // The dated Wardens loss before opening the tab proves a preceding holder.
  const cards = () => wrapper.findAll('.recent-events li')
  expect((await poll(7300,'COLONIALS')).times.get(site.id)).toBe(startAt+7300)
  expect(cards()).toHaveLength(1)
  expect(cards()[0].get('small').text()).toBe('<1m')
  const neutral = await poll(7303,'NONE')
  expect(neutral.lastOwners.get(site.id)).toBe('COLONIALS')
  expect(neutral.losses.get(site.id)).toBe(startAt+7303)
  expect(cards()).toHaveLength(2)
  expect(cards()[0].get('.last-owner.colonial').text()).toBe('*')
  expect(cards()[0].attributes('title')).toContain('The Colonials lost control')
  expect((await poll(7306,'NONE')).losses.get(site.id)).toBe(startAt+7303)
  expect((await poll(7309,'WARDENS')).times.get(site.id)).toBe(startAt+7309)
  expect(cards()).toHaveLength(2)
  expect(cards()[0].classes()).toContain('warden')
  await poll(7360,'WARDENS')
  expect(cards().map(row => row.get('small').text())).toEqual(['<1m','1m'])
  await timeline().setValue(String(startAt+7308))
  expect(cards()[0].get('.last-owner.colonial').text()).toBe('*')
  await timeline().setValue(String(startAt+7309))
  expect(wrapper.find('.recent-events .neutral').exists()).toBe(false)
  await timeline().setValue(String(startAt+7300))
  expect(cards()).toHaveLength(1)
  expect(warMap().props('ages').times.get(site.id)).toBe(startAt+7300)
})

it('rewinds unresolved losses from poll evidence even after the full tab frames expire', async () => {
  const site = nativeSites(region.id).find(s => s.name === 'Abandoned Ward')
  await load({}, { ...currentFiles, [liveChartUrl(currentMap)]:{ ...currentHistory,
    map:[[startAt+6600,0,'WARDENS'],[startAt+6700,0,null],[startAt+7000,0,'COLONIALS']] } })
  for (const [second, teamId] of [[6704,'NONE'],[6760,'COLONIALS'],[15000,'COLONIALS']]) {
    const tab = directCapture(second)
    tab.snapshot.regions[region.id].mapItems = [{ ...site.coordinates, iconType:56, teamId, flags:0 }]
    await showCapture(tab)
  }
  const cards = async second => {
    await timeline().setValue(String(startAt+second))
    expect(warMap().props('recorded')).toBeUndefined()
    return wrapper.findAll('.recent-events li').map(row => row.attributes('title'))
  }
  const loss = [expect.stringContaining('The Wardens lost control')]
  expect(await cards(6759)).toEqual(loss)
  expect(await cards(6820)).toEqual([expect.stringContaining(timestamp(startAt+6760))])
  expect(await cards(7000)).toEqual(await cards(6760))
  expect(await cards(6700)).toEqual(loss)
})

it('shows earlier sampler incidents even when only tab observations are seekable', async () => {
  await load({}, nativeFrame)
  const tab = directCapture(7300)
  tab.snapshot.reportSeed = [
    { at:(startAt+3600)*1000, regions:{ [region.id]:[10,2] } },
    { at:(startAt+5400)*1000, regions:{ [region.id]:[45,3] } },
  ]
  await showCapture(tab)
  const next = directCapture(7360)
  next.snapshot.reportSeed = tab.snapshot.reportSeed
  await showCapture(next)
  await step('Home')
  expect(cursor()).toBe(startAt + 7300)
  expect(wrapper.get('.recent-events li').attributes('title')).toContain('35 Warden casualties against 1 Colonial')
})

it('rewinds the current war from cached history without replacing direct counts or requesting all regions', async () => {
  const tab = directCapture(7300)
  const url = liveChartUrl(tab)
  expect(url).toBe('/replay/frozen/able-143/world.json')
  expect(liveChartUrl(tab,region.id)).toBe(`/replay/frozen/able-143/${region.id}.json`)
  expect(liveOverviewUrl(tab)).toBe('/replay/frozen/able-143/overview.json')
  const fetch = await load({}, { ...nativeFrame,[url]:currentHistory })
  await showCapture(tab)
  await showCapture(directCapture(7303))
  expect(timeline().attributes('min')).toBe(String(startAt))
  expect(cursor()).toBe(startAt + 7303)
  expect(wrapper.get('.graphs').text()).toContain('wardens — (7303 total)')
  await timeline().setValue(String(startAt + 6600))
  expect(projection().observations.get(region.id).sites).toMatchObject([{name:'Abandoned Ward',owner:'WARDENS'}])
  expect(wrapper.get('.graphs').text()).toContain('wardens 3904 (123,321 total)')
  expect(projection().hasRegional).toBe(false)
  await step('End')
  expect(projection()).toBeUndefined()
  expect(fetch.mock.calls.filter(([url]) => url.includes('/functions/history'))).toHaveLength(1)
  await showCapture(directCapture(8300))
  expect(timeline().attributes('min')).toBe(String(startAt))
  expect(cursor()).toBe(startAt+8300)
})

it('binds cached world and hex history to the native conquest clock and cuts off future rows', () => {
  const charts = directCapture(7200)
  const newer = { ...currentHistory, capturedAt:at(7210), graph:[...currentHistory.graph,[startAt+7201,1,1,9,9,9,9]] }
  const world = readLiveCharts(newer,charts)
  expect(world.entry.rewind.mapTimes).toEqual([startAt+30,startAt+7000])
  expect(world.graph).toEqual(currentHistory.graph)
  expect(readLiveCharts({...newer,region:region.id},charts,region.id).graph).toEqual(currentHistory.graph)
  for (const patch of [{warId:'other'}, {anchorMs:currentHistory.anchorMs+1}, {start:startAt-1}, {capturedAt:'invalid'}]) {
    expect(() => readLiveCharts({...newer,...patch},charts)).toThrow()
  }
  expect(liveChartUrl(charts,'ForeignHex')).toBeNull()
})

it('reveals cached world, map, overview and hex observations as the live clock catches up', async () => {
  vi.useFakeTimers({ toFake:['setTimeout','clearTimeout'] })
  const world = liveChartUrl(currentMap), file = liveChartUrl(currentMap,region.id), overview = liveOverviewUrl(currentMap)
  const local = { ...liveCharts, region:region.id, graph:[[startAt,1,1,10,20,20,30],
    [startAt+6500,2,0,9,0,99,100],[startAt+6900,3,0,15,2,150,110]] }
  const fetch = await load({}, { ...currentFiles,
    [world]:{...currentHistory,graph:[...currentHistory.graph,[startAt+6900,215,215,33,44,124000,1013000]]},
    [file]:local, [overview]:{ ...liveCharts, pending:false, regions:{ [region.id]:[[startAt+6400,99,100,9,0],[startAt+6900,150,110,15,2]] } },
  })
  await showCapture(directCapture(6200)) // Only one archived row is visible so far.
  expect(timeline().attributes('min')).not.toBe(String(startAt))
  await showCapture(directCapture(6600))
  await timeline().setValue(String(startAt+6500))
  expect(projection().observations.get(region.id).sites[0].owner).toBe('WARDENS')
  const hex = wrapper.get('select[aria-label="hex"]')
  await hex.setValue(region.id)
  await vi.advanceTimersByTimeAsync(250)
  expect(wrapper.get('.graphs').text()).toContain('wardens 9 (99 total)')
  expect(projection().casualties.regions[region.id][0].wardens).toBe(99)
  await step('End')
  await showCapture(directCapture(7100)) // The last map event is between graph rows.
  await timeline().setValue(String(startAt+7050))
  await vi.advanceTimersByTimeAsync(250)
  expect(projection().observations.get(region.id).sites[0].owner).toBeNull()
  expect(projection().casualties.regions[region.id][0].wardens).toBe(150)
  expect(wrapper.get('.graphs').text()).toContain('wardens 15 (150 total)')
  await hex.setValue('')
  expect(wrapper.get('.graphs').text()).toContain('wardens 33 (124,000 total)')
  for (const path of [world,file,overview]) expect(fetch.mock.calls.filter(([url]) => url === path)).toHaveLength(1)
})

it('keeps frozen reports off the live map and graph while the sampler warms up', async () => {
  vi.useFakeTimers({ toFake:['setTimeout','clearTimeout'] })
  const fetch = await load({}, currentFiles)
  await showCapture(directCapture(7300))
  await showCapture(directCapture(7303))
  await vi.advanceTimersByTimeAsync(500)
  expect(fetch.mock.calls.some(([url]) => url === liveOverviewUrl(currentMap))).toBe(false)
  expect(wrapper.get('.graphs').text()).toContain('wardens — (7303 total)')
})

it('waits for the native clock after a marker-only seed, then loads frozen history just once', async () => {
  const fetch = await load({}, currentFiles)
  await showCapture({ ...currentMap, snapshot:{ ...currentMap.snapshot, capturedAt:at(7100), anchorMs:null } })
  expect(fetch.mock.calls.some(([url]) => url === liveChartUrl(currentMap))).toBe(false)
  await showCapture(directCapture(7300))
  await showCapture(directCapture(7303))
  expect(cursor()).toBe(startAt + 7303)
  expect(timeline().attributes('min')).toBe(String(startAt))
  expect(fetch.mock.calls.filter(([url]) => url === liveChartUrl(currentMap))).toHaveLength(1)
  await timeline().setValue(String(startAt+6600))
  expect(wrapper.get('.graphs').text()).toContain('wardens 3904 (123,321 total)')
  expect(warMap().props('recorded')).toBeUndefined()
})

it('rewinds the current war on its native clock, preserving reported rates and the capture endpoint', async () => {
  const fetch = await load({}, { ...currentFiles,
    '/replay/comparison.json':{ wardenTech:{ donorRange:[108,126], rows:[1,3].map(tier =>
      ({ track:'aluminum',tier,mid:tier,low:0,high:4,sd:1,n:6 })) } } })
  await showCapture()
  const slider = timeline()
  expect(slider.element.max).toBe(String(startAt + 7200))
  const provider = warMap().vm
  expect(projection()).toBeUndefined()
  expect(cursor()).toBe(startAt + 7200)
  expect(war().findAll('option[value="able-143"]')).toHaveLength(1)
  expect(war().text()).not.toMatch(/present|history/i)
  expect(wrapper.findAll('.ticks button')).toHaveLength(2)
  await wrapper.get('.ticks [aria-disabled="true"]').trigger('click')
  expect(cursor()).toBe(startAt + 7200)
  expect(wrapper.get('.graphs svg').attributes('viewBox')).toBe('0 0 1000 100')
  await wrapper.get('.ticks button').trigger('click')
  expect(slider.element.valueAsNumber).toBe(startAt + 3599)
  expect(warMap().vm).toBe(provider)
  expect(warMap().props('visible')).toBe(true)
  expect(wrapper.findComponent(ReplayMap).exists()).toBe(false)
  expect(projection()).toMatchObject({ warNumber:143, shard:'able', cursor:startAt + 3599, useNativeSeeds:true })
  expect(projection().observations.get(region.id).sites).toMatchObject([{ name:'Abandoned Ward', owner:'WARDENS' }])
  expect(wrapper.get('.graphs').text()).not.toContain('3904')
  expect(wrapper.get('.graphs').text()).toContain('wardens — (0 total)')
  await slider.setValue(String(startAt + 6500))
  expect(wrapper.get('.graphs').text()).toContain('3904 (123,321 total)')
  await step('Home')
  expect(projection().observations.size).toBe(0)
  await step('End')
  expect(projection()).toBeUndefined()
  expect(warMap().vm).toBe(provider)
  await step('ArrowLeft')
  expect(projection().observations.get(region.id).sites).toMatchObject([{ owner:null, wasTeam:'WARDENS', at:startAt + 7000 }])
  expect(war().element.value).toBe('able-143')
  expect(fetch.mock.calls.some(([url]) => url.endsWith('/able-143.json'))).toBe(false)
})

it('merges a matching archive entry into one war and keeps a dated cursor pinned across captures', async () => {
  const w = { ...able, war:143, id:'able-143', file:'able-143.json', label:'WC143' }
  const files = { ...currentFiles, [INDEX_URL]:{ ...manifest, wars:[w, able] } }
  const fetch = await load({}, files)
  await showCapture()
  const refresh = seconds => showCapture(directCapture(seconds))
  await refresh(7300)
  expect(cursor()).toBe(startAt + 7300)
  expect(projection()).toBeUndefined()
  await timeline().setValue(String(startAt + 40))
  await refresh(7400)
  expect(cursor()).toBe(startAt + 40)
  expect(projection().observations.get(region.id).sites).toMatchObject([{ owner:'WARDENS' }])
  expect(war().findAll('option').map(o => o.element.value)).toEqual([w.id, able.id])
  await step('End')
  expect(cursor()).toBe(startAt + 7400)
  expect(location.search).toBe('')
  expect(fetch.mock.calls.some(([url]) => url.endsWith(w.file))).toBe(false)
})

it('stitches a frozen prefix to sampled days, capping both at the browser clock and keeping later direct totals', async () => {
  const tab = directCapture(9000)
  const identity = { warId:tab.snapshot.warId, warNumber:143, anchorMs:tab.snapshot.anchorMs }
  const day = '/.netlify/functions/history?war=143&day=0'
  const samples = [7250,7550,7850,8150,8450,8750,9050].map((s,i) => ({
    at:(startAt+s)*1000, regions:{[region.id]:[123321+i*10,1012345+i]}, markers:{[region.id]:[]},
  }))
  const files = { ...currentFiles, [historyIndex]:{schemaVersion:1,wars:[{...identity,days:[0]}]},
    [day]:encodeDay({...identity,day:0},samples) }
  const fetch = await load({},files)
  await showCapture(tab)
  await showCapture(directCapture(9003))
  expect(fetch.mock.calls.filter(([url]) => url === day)).toHaveLength(1)
  expect(timeline().attributes('min')).toBe(String(startAt))
  expect(wrapper.get('.graphs').text()).toContain('wardens — (9003 total)')
  await timeline().setValue(String(startAt+8900))
  expect(wrapper.get('.graphs').text()).toContain('123,371 total')
  expect(projection().casualties.regions[region.id][0].wardens).toBe(123371)
  await timeline().setValue(String(startAt+6600))
  expect(wrapper.get('.graphs').text()).toContain('123,321 total')
  files[day] = null
  await showCapture(directCapture(9400))
  expect(cursor()).toBe(startAt+6600)
  expect(projection().observations.get(region.id).sites[0].owner).toBe('WARDENS')
})

it('loads current opening data after capture; End stays within the selected war', async () => {
  const file = '/replay/openings/able-143.json'
  const fetch = await load({}, { ...currentFiles,
    [openingIndex]:{ schemaVersion:1, wars:{ 'able-143':{ file:'able-143.json' } } },
    [file]:{ ...opening, warId:'able-143' } })
  expect(fetch.mock.calls.some(([url]) => url === file)).toBe(false)
  await showCapture()
  await timeline().setValue(String(startAt + 40))
  expect(projection().openingSites).toHaveLength(3)
  expect(cursor()).toBe(startAt + 40)
  expect(projection().cursor).toBe(cursor())
  await selectWar(able.id)
  expect(cursor()).toBe(endAt)
  await step('Home')
  await step('End')
  expect(cursor()).toBe(endAt)
  expect(war().element.value).toBe(able.id)
  await selectWar('able-143')
  expect(cursor()).toBe(startAt + 7200)
  expect(location.search).toBe('')
  expect(projection()).toBeUndefined()
  expect(warMap().props('visible')).toBe(true)
})

it('keeps frozen and native-only wars selectable after rollover without borrowing the live roster or positions', async () => {
  const identity = { warId:'new-id', warNumber:144, anchorMs:currentHistory.anchorMs }
  const base = nativeSites(region.id).find(s => s.kind === 'town')
  const sample = (s,team) => ({ at:(startAt+s)*1000, regions:{[region.id]:[s,s+10]},
    markers:{[region.id]:[[base.coordinates.x,base.coordinates.y,56,team,0]]} })
  const day = '/.netlify/functions/history?war=144&day=0'
  const fetch = await load({}, { ...currentFiles, [historyIndex]:{schemaVersion:1,wars:[{...identity,days:[0]}]},
    [day]:encodeDay({...identity,day:0},[sample(100,'WARDENS'),sample(400,'COLONIALS')]) })
  const tab = directCapture(7200)
  await showCapture({...tab,war:'WC145',snapshot:{...tab.snapshot,warNumber:145,warId:'next-id'}})
  expect(war().findAll('option').map(o=>o.element.value)).toEqual(['able-145','able-144','able-143','able-20'])
  expect(fetch.mock.calls.some(([url]) => url === day)).toBe(false)
  await selectWar('able-144')
  expect(cursor()).toBe(startAt+400)
  expect(projection().observations.get(region.id).sites[0]).toMatchObject({name:base.name,owner:'COLONIALS',takenAt:startAt+400})
  expect(projection().casualties.regions[region.id][0].wardens).toBe(400)
  await timeline().setValue(String(startAt+100))
  expect(projection().observations.get(region.id).sites[0].owner).toBe('WARDENS')
  expect(wrapper.find('.recent-events li').exists()).toBe(false)
  await selectWar('able-143')
  expect(cursor()).toBe(startAt+7200)
  expect(projection().observations.get(region.id).sites[0].name).toBe('Abandoned Ward')
  expect(fetch.mock.calls.filter(([url]) => url === day)).toHaveLength(1)
})

it('does not replace a later selection when current-war events arrive late', async () => {
  const delayed = Promise.withResolvers()
  await load({}, { ...nativeFrame, [liveChartUrl(currentMap)]:delayed.promise })
  await showCapture()
  expect(wrapper.find('.map-timeline input').exists()).toBe(false)
  await war().setValue(able.id)
  delayed.resolve(currentHistory)
  await flushPromises()
  expect(war().element.value).toBe(able.id)
  expect(cursor()).toBe(endAt)
})

it('does not silently substitute an archive when the capture fails', async () => {
  const fetch = await load()
  await showCapture(null)
  expect(warMap().props('visible')).toBe(true)
  expect(wrapper.find('.map-timeline input').exists()).toBe(false)
  expect(fetch.mock.calls.some(([url]) => url.endsWith('-20.json'))).toBe(false)
  await selectWar(able.id)
  expect(cursor()).toBe(endAt)
})

it('drops stale observations when the displayed war changes and rejects mismatched reports', async () => {
  const delayed = Promise.withResolvers()
  const next = { ...currentMap, war: 'WC144', snapshot: { ...currentMap.snapshot, warId: 'new-id', warNumber: 144 } }
  await load({}, { [liveChartUrl(currentMap)]: delayed.promise, [liveChartUrl(next)]: liveCharts })
  await showCapture()
  await showCapture(next)
  delayed.resolve(liveCharts)
  await flushPromises()
  expect(war().element.value).toBe('able-144')
  expect(wrapper.findAll('.graph')).toHaveLength(2)
  expect(wrapper.get('.graphs').text()).not.toContain('213')
  expect(wrapper.find('.map-timeline input').exists()).toBe(false)
})

it('keeps five selectors, timeline and two world plots in the sidebar across map changes', async () => {
  await load({}, currentFiles)
  await showCapture()
  const provider = warMap().vm
  for (const id of ['able-143', 'able-20', 'able-143']) {
    if (war().element.value !== id) await selectWar(id)
    expect(warMap().vm).toBe(provider)
    const side = wrapper.get('.replay-side')
    expect(side.findAll('select').map(el => el.attributes('aria-label'))).toEqual(['shard', 'war', 'hex'])
    expect(side.findAll('[role="combobox"]')).toHaveLength(2)
    expect(side.findAll('.graph h3').map(h => h.text())).toEqual(['territory', 'casualties'])
    expect(side.find('.graph .observed').exists()).toBe(false)
    expect(warMap().props()).toMatchObject({ unified:true, minimal:true })
    expect(side.get('.map-timeline input').element).toBe(timeline().element)
    expect(shard().element.value).toBe('able')
    expect(war().element.value).toBe(id)
    expect(wrapper.find('.chart-source, .map-inspector, .replay-inspector, .opening-toolbar, .region-caption, .geography-note, .map-side-actions').exists()).toBe(false)
    expect(side.find('h1, h2, details, button:not([role="combobox"]):not(.ticks button):not(.playback)').exists()).toBe(false)
    expect(side.text()).not.toMatch(/Modern terrain:|RDZ: approximate|watch FoxholeStats replay|Archive sources|present|history/i)
  }
})

it('selects a shard’s newest war at its end, without a separate current option', async () => {
  await load({}, currentFiles)
  await showCapture()
  await shard().setValue('charlie')
  await flushPromises()
  expect(war().element.value).toBe(charlie.id)
  expect(cursor()).toBe(endAt)
  await shard().setValue('able')
  await flushPromises()
  expect(war().element.value).toBe('able-143')
})

it('shares the timeline window across both graphs without changing map time from the left handle', async () => {
  await load({war:able})
  const left = () => wrapper.get('input[aria-label="Graph start"]')
  const windows = () => wrapper.findAll('.graphs svg').map(s => s.attributes('viewBox'))
  const span = endAt - startAt
  await left().setValue(String(startAt + span/4))
  expect(cursor()).toBe(endAt)
  expect(windows()).toEqual(['250 0 750 100','250 0 750 100'])
  await timeline().setValue(String(startAt + span/2))
  expect(windows()).toEqual(['250 0 250 100','250 0 250 100'])
  await left().trigger('keydown',{ key:'Home' })
  await left().trigger('keydown',{ key:'ArrowRight' })
  expect(left().element.valueAsNumber).toBe(startAt + 10)
  expect(cursor()).toBe(startAt + span/2)
  await step('Home')
  expect(left().element.valueAsNumber).toBe(startAt)
  await step('End')
  await left().setValue(String(startAt + 50))
  await shard().setValue('charlie')
  await flushPromises()
  expect(left().element.valueAsNumber).toBe(startAt)
  expect(windows()).toEqual(['0 0 1000 100','0 0 1000 100'])
})

it('seeks the same cursor for map and graphs; hides future sites, records losses and keeps missing graph rows missing', async () => {
  const fetch = await load({ war: able, offset: 0 })
  expect(fetch.mock.calls.map(c => c[0])).toEqual(expect.arrayContaining([ATLAS_URL, INDEX_URL, '/replay/able-20.json', regionalIndex, openingIndex, ableGeography]))
  expect(wrapper.get('.playback').attributes('aria-label')).toBe('play')
  await wrapper.get('.hex').trigger('click')
  expect(sites()).toEqual([])
  expect(wrapper.find('.series').exists()).toBe(false)
  await step()
  expect(sites()).toMatchObject([{ name:'able base', owner:'WARDENS' }])
  expect(wrapper.get('.values').text()).toContain('wardens —')
  await step()
  expect(wrapper.get('.values').text()).toContain('wardens 2')
  expect(wrapper.findAll('.values')[1].text()).toContain('wardens —') // no earlier report for a rate
  const oldPath = wrapper.get('.series').attributes('d')
  await step()
  expect(sites()).toMatchObject([{ owner:null, wasTeam:'WARDENS' }])
  await step()
  expect(wrapper.get('.values').text()).toContain('wardens —')
  expect(wrapper.get('.series').attributes('d')).toBe(oldPath)
  await step()
  expect(sites().map(s => s.name)).toEqual(['able base', 'Later fort'])
  expect(wrapper.get('.values').text()).toContain('wardens 999')
  expect(wrapper.get('.series').attributes('d').match(/M/g)).toHaveLength(2)
  await step('ArrowLeft')
  expect(sites().map(s => s.name)).toEqual(['able base'])
  expect(cursor()).toBe(startAt + 40)
  expect(location.href).toBe(`${location.origin}/`)
  expect(wrapper.emitted('navigation')).toBeUndefined()
})

it('places only observed sites with valid coordinates in the selected region', async () => {
  const raw = capture(able)
  raw.sites[0] = { ...raw.sites[0], x: .6, y: .5 }
  raw.sites[1] = { ...raw.sites[1], x: 1.1, y: .5 }
  await load({ war: able, offset: 0 }, { '/replay/able-20.json': raw })
  await wrapper.get('.hex').trigger('click')
  await zoomToSites('ArrowRight')
  expect(wrapper.find('.history-surface .site').exists()).toBe(false)
  await step()
  expect(wrapper.get('.history-surface .site').attributes('transform')).toContain('translate(120,100)')
  await wrapper.get('.history-surface .site').trigger('click')
  expect(sites()).toMatchObject([{ name:'able base', owner:'WARDENS' }])
  expect(wrapper.find('.hex-outline.active,.subhex.highlight').exists()).toBe(false)
  const slider = wrapper.get('input[type="range"]')
  await slider.setValue(String(startAt + 50))
  expect(sites()).toMatchObject([{ owner:null, wasTeam:'WARDENS' }, { name:'Later fort', coordinates:null }])
  expect(wrapper.findAll('.history-surface .site')).toHaveLength(1)
  await slider.trigger('keydown', { key: 'Home' })
  expect(wrapper.find('.history-surface .site').exists()).toBe(false)
  expect(wrapper.findAll('.history-surface')).toHaveLength(1)
})

const opening = {
  schemaVersion: 1, warId: able.id, kind: 'configured', basis: 'sites', at: null,
  sites: [
    { region: region.id, name: 'able base', kind: 'town', x: .4, y: .5, owner: 'COLONIALS' },
    { region: region.id, name: 'Later fort', kind: 'relic', x: .6, y: .5, owner: 'WARDENS' },
    { region: region.id, name: 'Neutral site', kind: 'town', x: .5, y: .4, owner: 'NONE' },
  ],
}
const withOpening = raw => ({ [openingIndex]: { schemaVersion: 1, wars: { [able.id]: { file: able.file } } },
  [`/replay/openings/${able.file}`]: raw })

it('accepts pinned archived images, not general Wayback URLs', () => {
  const base = { ...opening, basis: 'image', sites: [] }
  const url = 'https://web.archive.org/web/20210607190942id_/https://media.discordapp.net/attachments/543912869683789824/851536191093473312/War77.png'
  const reddit = 'https://web.archive.org/web/20210326200433id_/https://i.redd.it/example.png'
  for (const image of [url, reddit]) expect(readOpening({ ...base, image }, able, [region]).image).toBe(image)
  for (const image of [url.replace('media.discordapp.net', 'example.com'), url.replace('id_/', '/'), `${url}?query=1`]) {
    expect(() => readOpening({ ...base, image }, able, [region])).toThrow('Invalid opening image')
  }
})

it('uses undated estimates only for shading, never as reported sites or a separate view', async () => {
  await load({ war: able, offset: 0 }, withOpening(opening))
  expect(wrapper.findAll('.hex .subhex.unknown')).toHaveLength(3)
  expect(wrapper.findAll('.hex .subhex.estimated')).toHaveLength(2)
  expect(wrapper.find('.hex-fill.colonial, .hex-fill.warden').exists()).toBe(false)
  expect(button('opening map')).toBeUndefined()
  await zoomToSites('ArrowLeft')
  expect(sites()).toEqual([])
  expect(wrapper.findAll('.history-surface .site')).toHaveLength(0)
  await step()
  expect(sites()).toMatchObject([{ name:'able base', owner:'WARDENS' }])
  expect(wrapper.findAll('.history-surface .site')).toHaveLength(1)
  expect(wrapper.findAll('.hex .subhex.warden')).toHaveLength(1)
  expect(wrapper.findAll('.hex .subhex.unknown')).toHaveLength(2)
  expect(wrapper.findAll('.hex .subhex.estimated')).toHaveLength(1)
})

it('does not show a timed baseline early and replaces it with later site events including losses', async () => {
  await load({ war: able, offset: 0 }, withOpening({ ...opening, kind: 'observed', at: startAt + 5 }))
  expect(wrapper.findAll('.hex .subhex')).toHaveLength(0)
  await step()
  expect(wrapper.findAll('.hex .subhex.colonial')).toHaveLength(1)
  await step()
  expect(wrapper.findAll('.hex .subhex.colonial')).toHaveLength(0)
  expect(wrapper.findAll('.hex .subhex.warden')).toHaveLength(2)
  await wrapper.get('input[type="range"]').setValue(String(startAt + 30))
  expect(wrapper.findAll('.hex .subhex.warden')).toHaveLength(1)
  expect(wrapper.findAll('.hex .subhex.unknown')).toHaveLength(1)
  expect(wrapper.get('.hex .subhex.unknown').classes()).toContain('contested')
  expect(sites()).toContainEqual(expect.objectContaining({ name: 'able base', owner: null, wasTeam: 'WARDENS' }))
})

it('excludes the ten new regions only on the pre-Airborne Able atlas', async () => {
  const added = { ...region, id: 'WrestaHex', name: 'Wresta', cx: 300 }
  await load({ war: able }, {
    [ATLAS_URL]: { ...atlas, regions: [region, added] },
    [INDEX_URL]: { ...manifest, historicalGeography: { airborne: { shard: 'able', firstWar: 132, introducedRegions: [added.id] } } },
  })
  expect(wrapper.text()).not.toContain('Wresta')
  await shard().setValue('charlie')
  await flushPromises()
  expect(wrapper.text()).toContain('Wresta')
})

it('does not back-project a published image or replace the dated timeline', async () => {
  const image = 'https://foxhole.wiki.gg/images/0/00/Old_opening.png'
  await load({ war: able }, withOpening({ ...opening, basis: 'image', image, sites: [] }))
  expect(wrapper.find('.opening-image').exists()).toBe(false)
  expect(button('opening map')).toBeUndefined()
  expect(cursor()).toBe(endAt)
  expect(sites()).toHaveLength(2)
})

it('keeps both plots but only draws verified series in a charts-only older war', async () => {
  const old = { ...able, capabilities: { map: false, captures: true, casualties: false } }
  await load({ war: able }, { [INDEX_URL]: { ...manifest, wars: [old] }, '/replay/able-20.json': { ...capture(old), map: [] },
    [ableGeography]: { schemaVersion: 1, eras: [{ firstWar: 10, lastWar: 29, shape: 'square', regions: [] }] } })
  expect(warMap().props('visible')).toBe(false)
  expect(wrapper.find('.replay-map').exists()).toBe(false)
  expect(wrapper.findAll('.graph')).toHaveLength(2)
  expect(wrapper.findAll('.graph')[0].text()).toContain('999')
  expect(wrapper.findAll('.graph')[1].find('.series').exists()).toBe(false)
})

it('breaks graph paths across long sampling gaps without discarding the last readout', async () => {
  const raw = capture(able)
  raw.graph = [0, 3600, 7201].map(n => [startAt + n, n, 1, 0, 1])
  await load({ war: able, offset: 7200 }, { '/replay/able-20.json': raw })
  expect(wrapper.get('.values').text()).toContain('wardens 3600')
  expect(wrapper.get('.series').attributes('d').match(/M/g)).toHaveLength(1)
  await step()
  expect(wrapper.get('.series').attributes('d').match(/M/g)).toHaveLength(2)
})

it('plays continuously at four hours per second, hides both notes and stops at the last observation', async () => {
  await load({ war:able })
  vi.useFakeTimers({ toFake:['performance','requestAnimationFrame','cancelAnimationFrame'] })
  const toggle = () => wrapper.get('.playback').trigger('click')
  const notes = () => wrapper.findAll('.map-note').map(n => n.element.style.display)
  expect(notes()).toEqual(['',''])
  await toggle()
  expect(cursor()).toBe(startAt)
  expect(notes()).toEqual(['none','none'])
  await vi.advanceTimersByTimeAsync(16)
  expect(cursor()).toBe(startAt + 230)
  expect(sites()[0].owner).toBeNull()
  await vi.advanceTimersByTimeAsync(224)
  expect(cursor()).toBe(startAt + 3456)
  await toggle()
  expect(notes()).toEqual(['',''])
  await vi.advanceTimersByTimeAsync(1008)
  expect(cursor()).toBe(startAt + 3456)
  await toggle()
  await vi.advanceTimersByTimeAsync(16)
  expect(cursor()).toBe(startAt + 3456 + 230)
  await timeline().setValue(String(endAt-300))
  expect(wrapper.get('.playback').attributes('aria-label')).toBe('play')
  await toggle()
  await vi.advanceTimersByTimeAsync(48)
  expect(cursor()).toBe(endAt)
  expect(wrapper.get('.playback').attributes('aria-label')).toBe('play')
  expect(notes()).toEqual(['',''])
})

it('cancels playback on a war change and when leaving the map', async () => {
  await load({ war:able, offset:120 })
  vi.useFakeTimers({ toFake:['performance','requestAnimationFrame','cancelAnimationFrame'] })
  await wrapper.get('.playback').trigger('click')
  await shard().setValue('charlie')
  await flushPromises()
  await vi.advanceTimersByTimeAsync(64)
  expect(cursor()).toBe(endAt)
  expect(wrapper.get('.playback').attributes('aria-label')).toBe('play')
  await wrapper.get('.playback').trigger('click')
  wrapper.unmount()
  wrapper = null
  expect(vi.getTimerCount()).toBe(0)
})

it('keeps the slider and charts together beside the map with one playback control', async () => {
  await load({ war: able })
  const slider = wrapper.get('input[type="range"]')
  const value = () => slider.element.valueAsNumber
  expect(value()).toBe(endAt)
  const side = wrapper.get('.replay-side')
  expect(side.get('.map-timeline input').element).toBe(slider.element)
  expect(side.get('.graphs').exists()).toBe(true)
  expect(side.findAll('.map-timeline button, .map-timeline select')).toHaveLength(1)
  await slider.setValue(String(startAt + 5))
  expect(value()).toBe(startAt + 5)
  expect(wrapper.get('.values').text()).toContain('wardens —')
  await slider.trigger('keydown', { key: 'End' })
  expect(value()).toBe(endAt)
  expect(slider.attributes('aria-valuetext')).toBe(timestamp(endAt))
  expect(side.get('.map-timeline input').element).toBe(slider.element)
})

it('never renders a response from another selection, even if it resolves after a shard switch', async () => {
  let resolveAble
  const delayedAble = new Promise(resolve => { resolveAble = resolve })
  const fetch = await load({ war: able }, { '/replay/able-20.json': delayedAble })
  await shard().setValue('charlie')
  await flushPromises()
  expect(fetch.mock.calls.find(c => c[0] === '/replay/able-20.json')[1].signal.aborted).toBe(true)
  await wrapper.get('.hex').trigger('click')
  expect(sites()[0].name).toBe('charlie base')
  resolveAble(capture(able))
  await flushPromises()
  expect(sites().map(s => s.name)).toEqual(['charlie base','Later fort'])
  await shard().setValue('able')
  await flushPromises()
  await step('Home')
  expect(wrapper.get('input[type="range"]').element.valueAsNumber).toBe(startAt)
  expect(sites()).toEqual([])
})

it('ignores a cancelled layout when a previous shard resolves late and reloads it on return', async () => {
  const delayed = Promise.withResolvers()
  const fetch = await load({ war: able }, { [ableGeography]: delayed.promise })
  await shard().setValue('charlie')
  await flushPromises()
  const surface = wrapper.get('.history-surface').element
  expect(fetch.mock.calls.find(([url]) => url === ableGeography)[1].signal.aborted).toBe(true)
  delayed.resolve(ableLayouts)
  await flushPromises()
  expect(wrapper.find('.history-surface').element).toBe(surface)
  expect(replay().props('atlas').history.label).toBe('Charlie footprint')
  await shard().setValue('able')
  await flushPromises()
  expect(replay().props('atlas').history.label).toBe('Able footprint')
  expect(fetch.mock.calls.filter(([url]) => url.includes('/geography/')).map(([url]) => url)).toEqual([ableGeography, shardGeography, ableGeography])
})

it('finishes one same-war location request even when scrubbing across the live endpoint', async () => {
  const delayed = Promise.withResolvers(), war = 'able-143', file = `${war}.json`
  const path = `/replay/resources/${file}`
  const fetch = await load({}, { ...currentFiles,
    [ATLAS_URL]:{...nativeAtlas, iconTypes:{20:{category:'resource'}, 35:{category:'base'}}},
    '/replay/resources/manifest.json':{schemaVersion:1,wars:{[war]:{file,resources:1,industry:0,worldSites:1}}},
    [path]:delayed.promise })
  const tab = directCapture(7300)
  tab.snapshot.regions[region.id].mapItems.push({iconType:20,x:.5,y:.5,teamId:'WARDENS',flags:16})
  await showCapture(tab)
  const loads = () => fetch.mock.calls.filter(([url]) => url === path)
  expect(loads()).toHaveLength(0)
  const slider = timeline().element
  expect(wrapper.get('.replay-side').classes()).toContain('live')
  await timeline().setValue(String(startAt+50))
  await flushPromises()
  // Changing the grid to flex on the first input ends a native Chromium drag.
  expect(wrapper.get('.replay-side').classes()).toContain('live')
  expect(timeline().element).toBe(slider)
  expect(projection().positions.get(region.id).map(s => s.iconType)).toEqual([20])
  await step('End')
  expect(projection()).toBeUndefined()
  expect(loads()[0][1].signal.aborted).toBe(false)
  delayed.resolve({schemaVersion:1,war,regions:{[region.id]:[[.5,.5,20],[.45,.5,35]]}})
  await flushPromises()
  await timeline().setValue(String(startAt+100))
  expect(projection().positions.get(region.id).map(s => s.iconType)).toEqual([20,35])
  expect(loads()).toHaveLength(1)
})

it('does not leak delayed resource positions or terrain across shard switches', async () => {
  const delayed = Promise.withResolvers()
  const paths = { [region.id]:'/replay/terrain/0123456789abcdef.webp' }
  const url = '/replay/resources/able-20.json'
  const fetch = await load({war:able},{ ...nativeFrame,
    '/replay/terrain/manifest.json':{schemaVersion:1,wars:{[able.id]:paths}},
    '/replay/resources/manifest.json':{schemaVersion:1,wars:{[able.id]:{file:able.file,resources:1,industry:0}}},
    [url]:delayed.promise })
  expect(replay().props('terrain')).toEqual(paths)
  await shard().setValue('charlie')
  await flushPromises()
  expect(fetch.mock.calls.find(([path])=>path===url)[1].signal.aborted).toBe(true)
  delayed.resolve({schemaVersion:1,war:able.id,regions:{[region.id]:[[.5,.5,20]]}})
  await flushPromises()
  expect(replay().props('terrain')).toBeFalsy()
  expect(replay().props('positions')).toBeFalsy()
})

it('never substitutes modern regions on a failed footprint request, and retries only geography at the same time', async () => {
  const delayed = Promise.withResolvers()
  const responses = { [shardGeography]: delayed.promise }
  const fetch = await load({ war: charlie, offset: 20 }, responses)
  delayed.reject(new Error('offline'))
  await flushPromises()
  expect(wrapper.find('.replay-map').exists()).toBe(false)
  expect(wrapper.get('.graphs').text()).toContain('wardens 2')
  fetch.mockClear()
  responses[shardGeography] = shardLayouts
  await button('Retry').trigger('click')
  await flushPromises()
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([shardGeography])
  expect(replay().props('atlas').history.label).toBe('Charlie footprint')
  expect(sites()[0].name).toBe('charlie base')
  expect(cursor()).toBe(startAt + 20)
})

it('does not silently retry or display a modern fallback when a historical layout is invalid', async () => {
  const invalid = { regions: [{ id: 'NotInAtlas' }] }
  const fetch = await load({ war: charlie }, { [shardGeography]: { schemaVersion: 1, wars: { [charlie.id]: invalid } } })
  await shard().setValue('able')
  await flushPromises()
  expect(replay().props('atlas').history.label).toBe('Able footprint')
  await shard().setValue('charlie')
  await flushPromises()
  expect(wrapper.find('.history-surface').exists()).toBe(false)
  expect(warMap().props('visible')).toBe(false)
  expect(wrapper.get('.empty-map').text()).toContain('No verified region positions')
  expect(fetch.mock.calls.filter(([url]) => url === shardGeography)).toHaveLength(1)
})

it('rejects cross-shard responses instead of displaying the wrong war', async () => {
  await load({ war: charlie }, { '/replay/charlie-20.json': capture(able) })
  expect(war().element.value).toBe(charlie.id)
  expect(wrapper.find('.history-surface').exists()).toBe(false)
  expect(button('Retry')).toBeDefined()
  expect(wrapper.find('input[type="range"]').exists()).toBe(false)
})

it('filters malformed, out-of-war observations and nonlocal war file paths', () => {
  const bad = { ...manifest, wars: [{ ...able, file: '../map/snapshot.json' }, charlie] }
  expect(readIndex(bad).wars).toEqual([charlie])
  const raw = capture(able)
  raw.map.push([startAt - 1, 0, 'COLONIALS'], [endAt + 1, 0, 'WARDENS'])
  raw.graph.push([endAt + 1, 0, 0, 0, 0])
  const war = readWar(raw, able)
  expect(war.sites[0].observations).toEqual([[startAt + 10, 'WARDENS'], [startAt + 30, null]])
  expect(war.graph).toHaveLength(3)
})

it('renders historically disabled hexes differently from unreported active hexes and never paints their sites', async () => {
  const active = { id: 'CallahansPassageHex', name: "Callahan’s Passage", cx: 250, cy: 186.6 }
  const removed = { id: 'OnyxHex', name: 'Onyx', cx: 400, cy: 100 }
  await load({ war: charlie, offset: 10 }, {
    [ATLAS_URL]: { ...atlas, regions: [region, active, removed] },
    [shardGeography]: { schemaVersion: 1, wars: { [charlie.id]: { label: 'Charlie opening footprint', complete: true, regions: [
      { id: region.id, status: 'disabled' }, { id: active.id, status: 'active' },
    ] } } },
  })
  expect(replay().props('atlas').history.label).toBe('Charlie opening footprint')
  expect(wrapper.findAll('.hex')).toHaveLength(2)
  const disabled = wrapper.get('.hex.disabled')
  expect(disabled.attributes('aria-label')).toBe('Deadlands: Disabled')
  expect(wrapper.get('.hex.active .hex-fill').classes()).toContain('missing')
  expect(wrapper.find('.hex .subhex').exists()).toBe(false)
  await disabled.trigger('click')
  expect(sites()).toEqual([])
  expect(wrapper.text()).not.toContain('Onyx')
})

it('never projects early reports onto a later hex map', async () => {
  await load({ war: able, offset: 10 }, {
    [ableGeography]: { schemaVersion: 1, eras: [{ firstWar: 10, lastWar: 29, shape: 'square', label: 'Square maps', regions: [] }] },
  })
  expect(warMap().props('visible')).toBe(false)
  expect(wrapper.find('.replay-map').exists()).toBe(false)
  expect(cursor()).toBe(startAt + 10)
  expect(wrapper.text()).not.toContain('Later fort')
})

it('starts search from the map keyboard, highlights hexes and located cells, and never lists future sites', async () => {
  const raw = capture(able)
  raw.sites[0] = { ...raw.sites[0], x: .75, y: .5 }
  await load({ war: able, offset: 10 }, { '/replay/able-20.json': raw })
  const input = wrapper.get('input[type=search]')
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'd' }))
  await wrapper.vm.$nextTick()
  expect(input.element.value).toBe('d')
  await input.trigger('keydown', { key: 'Enter' })
  expect(wrapper.find('.hex .search-match').exists()).toBe(false)
  expect(wrapper.find('.hex .subhex.highlight').exists()).toBe(true)
  await input.setValue('Later fort')
  expect(wrapper.get('.results').text()).toContain('no matching')
  await input.setValue('able base'); await input.trigger('keydown', { key: 'Enter' })
  await flushPromises()
  expect(wrapper.get('select[aria-label="hex"]').element.value).toBe('')
  expect(input.element.value).toBe('')
  expect(wrapper.find('.subhex.highlight').exists()).toBe(true)
  expect(wrapper.find('.hex .search-match').exists()).toBe(false)
})

it('switches both graphs to the chosen hex without moving the map, time or URL, including missing counts', async () => {
  const previous = { ...able, war:19, id:'able-19', file:'able-19.json' }
  const t = startAt + 5
  const file = `/replay/regions/control/${region.id}.json`
  const fetch = await load({war:able, offset:25}, { ...casualtyData,
    [INDEX_URL]:{ ...manifest, wars:[able, previous, charlie] },
    '/replay/comparison.json':{ series:{ 'able-19':[[0,700],[1,800]], 'charlie-20':[[0,500]] } },
    [file]:{ schemaVersion:1, id:region.id, wars:{ 'able-20':[[t,4,0],[t+25,null,null]], 'able-19':[[t,2,2],[t+1,3,1]] } },
    [overviewFile]:{ war:able.id, times:[t,t+25], regions:{[region.id]:[[200,400,29,0],[202,401,36,9]]} },
  })
  const labels = () => wrapper.findAll('.graph > .values strong').map(n => n.text())
  const hex = wrapper.get('select[aria-label="hex"]'), surface = wrapper.get('.history-surface').element
  expect(wrapper.findAll('.war-choices select').map(s => s.attributes('aria-label'))).toEqual(['shard','war','hex'])
  expect(fetch.mock.calls.some(([url]) => url === file)).toBe(false)
  expect(wrapper.findAll('.ghost')).toHaveLength(1)
  const world = wrapper.get('.ghost').attributes('d')
  await hex.setValue(region.id)
  await flushPromises()
  expect(labels()).toEqual(['4','0','29','0'])
  expect(wrapper.get('.graphs').text()).toContain('wardens 29 (200 total)')
  expect(wrapper.get('.ghost').attributes('d')).not.toBe(world)
  expect(wrapper.get('.history-surface').element).toBe(surface)
  expect(replay().props('region')).toBeFalsy()
  expect(cursor()).toBe(startAt + 25)
  expect(location.search).toBe('')
  await timeline().setValue(String(t + 25))
  expect(labels()).toEqual(['—','—','36','9'])
  await hex.setValue('')
  expect(labels().slice(0,2)).toEqual(['2','1'])
})

it('uses only verified same-hex live samples and never substitutes the world feed', async () => {
  const file = liveChartUrl(currentMap, region.id)
  const local = { ...liveCharts, region:region.id, graph:[[startAt,1,1,10,20,20,30],[startAt+6500,2,0,9,0,9999,10000]] }
  expect(() => readLiveCharts(local, currentMap)).toThrow()
  expect(() => readLiveCharts(liveCharts, currentMap, region.id)).toThrow()
  expect(liveChartUrl(currentMap, 'OtherHex')).toBeNull()
  await load({}, { ...currentFiles, [file]:local })
  await showCapture()
  const hex = wrapper.get('select[aria-label="hex"]')
  await hex.setValue(region.id)
  expect(wrapper.get('.graph .warden strong').text()).toBe('—')
  await vi.waitFor(() => expect(wrapper.get('.graph .warden strong').text()).toBe('2'))
  expect(wrapper.findAll('.graph > .values strong').map(n => n.text())).toEqual(['2','0','9','0'])
  expect(wrapper.get('.graphs').text()).toContain('wardens 9 (9999 total)')
  expect(wrapper.get('.graphs').text()).toContain('colonials 0 (10,000 total)')
  await step('Home')
  expect(wrapper.findAll('.graph > .values strong').map(n => n.text())).toEqual(['1','1','10','20'])
  await hex.setValue('')
  expect(wrapper.get('.graph .warden strong').text()).toBe('210')
})

it('uses only the regional overview for labels, never for a hover or selection chart', async () => {
  const rows = [[7,3,200,300], [4567,3,600,700]]
  const fetch = await load({ war: able, offset: 10 }, {
    ...casualtyData,
    [overviewFile]: { war:able.id, times:[startAt+5,startAt+60], regions:{ [region.id]:rows } },
  })
  const readouts = () => wrapper.findAll('.casualty-count > tspan').map(n => n.text())
  expect(readouts()).toEqual(['200/h 300/h', '+50%', '7 3'])
  await wrapper.get('.hex').trigger('pointerenter')
  await wrapper.get('.hex').trigger('click')
  await timeline().setValue(String(startAt + 60))
  expect(wrapper.findAll('.graph')).toHaveLength(2)
  expect(wrapper.get('.graphs').text()).toContain('wardens 999')
  expect(readouts()).toEqual(['600/h 700/h', '+17%', '4567 3'])
  expect(wrapper.find('.frontline').exists()).toBe(true)
  await timeline().setValue(String(startAt + 4000))
  expect(readouts()).toEqual(['—', '4567 3'])
  expect(wrapper.find('.frontline').exists()).toBe(false)
  await shard().setValue('charlie')
  await flushPromises()
  expect(replay().props('hasRegional')).toBe(false)
  expect(readouts()).toEqual([])
  expect(fetch.mock.calls.filter(([url]) => url.startsWith('/replay/regions/able-20/')).map(([url]) => url)).toEqual([overviewFile])
})

it('projects mapped Airborne archives through WarMap, including cursor-bounded regional labels', async () => {
  const w = { ...able, war:132, id:'able-132', file:'able-132.json' }
  const overview = { war:w.id, times:[startAt + 5], regions:{ [region.id]:[[7,3,200,300]] } }
  await load({ war: w, offset: 10 }, {
    ...nativeFrame, [INDEX_URL]:{ ...manifest, wars:[w] }, [`/replay/${w.file}`]:capture(w),
    [regionalIndex]:{ schemaVersion:1, wars:{ [w.id]:{} } }, [`/replay/regions/${w.id}/overview.json`]:overview,
  })
  expect(warMap().props('visible')).toBe(true)
  expect(warMap().props('providedAtlas')).toBe(nativeAtlas)
  expect(wrapper.findComponent(ReplayMap).exists()).toBe(false)
  expect(projection()).toMatchObject({ warNumber:132, shard:'able', useNativeSeeds:true, hasRegional:true,
    cursor:startAt + 10, casualties:casualtySnapshot(overview, startAt + 10) })
  expect(projection().observations.get(region.id).sites).toMatchObject([{ owner:'WARDENS' }])
  await step('Home')
  expect(projection().casualties).toBeNull()
  expect(projection().observations.size).toBe(0)
})

it.each([[131, nativeFrame], [132, { [ableGeography]:nativeLayouts }]])('keeps WC%s on the historical surface when era or map frame differs', async (number, frame) => {
  const w = { ...able, war:number, id:`able-${number}`, file:`able-${number}.json` }
  await load({ war: w }, { ...frame, [INDEX_URL]:{ ...manifest, wars:[w] }, [`/replay/${w.file}`]:capture(w) })
  expect(warMap().props('visible')).toBe(false)
  expect(replay().props('minimal')).toBe(true)
  expect(sites()).toHaveLength(2)
})

it('shows an immediate estimated unlock tooltip from an exact eligible Able war clock', async () => {
  const w = { ...able, war: 143, id: 'able-143', file: 'able-143.json' }
  const data = { donorRange:[108,126], startsMs:{[w.id]:(startAt - 11) * 1000}, rows:[{
    track:'aluminum',tier:2,mid:35,sd:2,low:33,high:40,n:14,previous:{mid:20,sd:1,low:18,high:22,n:12},
    fitted:{p5:32.7,p50:36,p95:39.3},
  }] }
  await load({ war: w }, {
    [INDEX_URL]: { ...manifest, wars: [w] }, '/replay/able-143.json': capture(w),
    '/replay/comparison.json': { wardenTech: data },
  })
  const tick = wrapper.get('.ticks button')
  expect(tick.attributes('aria-label')).toContain('Aluminum T2 · estimated unlock')
  await tick.trigger('pointerenter', { pointerType:'mouse' })
  const tooltip = document.querySelector('[role=tooltip]')
  expect(Array.from(tooltip.querySelectorAll('dt'), term => term.textContent)).toEqual(['early:', 'median:', 'late:'])
  expect(Array.from(tooltip.querySelectorAll('time'), time => time.dateTime)).toEqual(
    [32.7, 36, 39.3].map(hours => new Date((startAt + hours * 3600 - 11) * 1000).toISOString()),
  )
  expect(tooltip.textContent).not.toMatch(/Warden|WC108/)
  const element = tick.element
  await tick.trigger('click')
  expect(wrapper.get('.ticks button').element).toBe(element)
  await step('End')
  expect(wrapper.get('.ticks button').element).toBe(element)
  await tick.trigger('click')
  expect(wrapper.get('input[type="range"]').element.valueAsNumber).toBe(w.startAt+36*3600-11)
  expect(replayTech(data, { ...w, shard:'charlie' })).toBe(null)
  expect(replayTech(data, { ...w, id:'able-144', war:144 })).toBe(null)
  expect(replayTech(data, { ...w, war:126 })).toBe(null)
})

it('treats a regional outage as missing, not the previous rate or zero', () => {
  const overview = { times:[10,20,30], regions:{ [region.id]:[[30,20,45,55],[null,null,null,null],[38,22,0,0]] } }
  expect(casualtySnapshot(overview, 9)).toBe(null)
  expect(casualtySnapshot(overview, 20)?.regions[region.id]).toEqual([null,null])
  expect(casualtySnapshot(overview, 30)?.regions[region.id]).toEqual([{wardens:38,colonials:22},{wardens:0,colonials:0}])
  expect(casualtySnapshot(overview, 3631)?.regions[region.id]).toEqual([{wardens:38,colonials:22},null])
})

const regionFile = `/replay/regions/${able.id}/${region.id}.json`
const overviewFile = `/replay/regions/${able.id}/overview.json`
const openingFile = `/replay/openings/${able.file}`
const casualtyData = {
  [regionalIndex]: { schemaVersion: 1, wars: { [able.id]: {} } },
  [regionFile]: { war: able.id, id: region.id, rows: [[startAt + 5, 23, 12, 39, 0]] },
  [overviewFile]: { war: able.id, times: [startAt + 5], regions: { [region.id]: [[23, 12, 39, 0]] } },
}
const pinned = { war: able, offset: 20 }

it('discards legacy URL state on mount and keeps all subsequent changes in memory', async () => {
  history.replaceState(null, '', `/?mode=replay&replay=charlie-20&at=${at(20)}&region=${region.id}&view=archive#here`)
  const push = vi.spyOn(history, 'pushState'), replace = vi.spyOn(history, 'replaceState')
  const fetch = await load({}, currentFiles)
  await showCapture()
  const provider = warMap().vm
  expect(war().element.value).toBe('able-143')
  expect(cursor()).toBe(startAt + 7200)
  expect(wrapper.get('select[aria-label="hex"]').element.value).toBe('')
  expect(fetch.mock.calls.some(([url]) => url.endsWith('-20.json'))).toBe(false)
  expect(location.href).toBe(`${location.origin}/`)
  expect(replace).toHaveBeenCalledTimes(1)
  await step('Home')
  await selectWar(able.id)
  await timeline().setValue(String(startAt + 20))
  await wrapper.get('select[aria-label="hex"]').setValue(region.id)
  window.dispatchEvent(new PopStateEvent('popstate'))
  await flushPromises()
  expect(war().element.value).toBe(able.id)
  expect(cursor()).toBe(startAt + 20)
  await shard().setValue('charlie')
  await flushPromises()
  expect(warMap().vm).toBe(provider)
  expect(war().element.value).toBe(charlie.id)
  expect(cursor()).toBe(endAt)
  expect(push).not.toHaveBeenCalled()
  expect(replace).toHaveBeenCalledTimes(1)
  expect(location.href).toBe(`${location.origin}/`)
})

it('applies a late opening at the latest cursor without changing the view or URL', async () => {
  const delayed = Promise.withResolvers()
  await load(pinned, withOpening(delayed.promise))
  await step()
  const url = location.href
  delayed.resolve(opening)
  await flushPromises()
  expect(cursor()).toBe(startAt + 30)
  expect(location.href).toBe(url)
  expect(replay().props('openingSites')).toHaveLength(3)
  expect(sites()).toMatchObject([{ owner:null, wasTeam:'WARDENS' }])
  expect(wrapper.get('.graphs').text()).toContain('wardens 2')
})

it('keeps the latest capture usable when the archive manifest fails', async () => {
  await load({}, { ...currentFiles, [INDEX_URL]: null })
  await showCapture()
  expect(war().element.value).toBe('able-143')
  expect(cursor()).toBe(startAt + 7200)
  await step('Home')
  expect(projection().cursor).toBe(startAt)
})

it.each([[ATLAS_URL, atlas], ['/replay/able-20.json', capture(able)]])('retries failed main data for the selected war: %s', async (file, valid) => {
  const responses = { [file]: null }
  const fetch = await load({ war: able }, responses)
  expect(wrapper.findComponent(ReplayMap).exists()).toBe(false)
  responses[file] = valid
  await button('Retry').trigger('click')
  await flushPromises()
  expect(fetch.mock.calls.filter(([url]) => url === file)).toHaveLength(2)
  expect(cursor()).toBe(endAt)
  await timeline().setValue(String(startAt + 20))
  expect(sites()).toMatchObject([{ name:'able base', owner:'WARDENS' }])
  expect(wrapper.get('.graphs').text()).toContain('wardens 2')
})

it('times out optional layers without interrupting the dated timeline or world charts', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const hang = signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  const fetch = await load(pinned, { ...casualtyData, ...withOpening(hang), [overviewFile]:hang })
  const slider = timeline().element
  const surface = wrapper.get('.history-surface').element
  await vi.advanceTimersByTimeAsync(12000)
  for (const file of [overviewFile, openingFile]) expect(fetch.mock.calls.find(([url]) => url === file)[1].signal.aborted).toBe(true)
  expect(timeline().element).toBe(slider)
  expect(wrapper.get('.history-surface').element).toBe(surface)
  expect(wrapper.get('.graphs').text()).toContain('wardens 2')
  expect(cursor()).toBe(startAt + 20)
  expect(button('Retry')).toBeUndefined()
})

it('keeps main data usable when optional catalogs fail or have no records', async () => {
  const pending = Promise.withResolvers()
  const fetch = await load(pinned, { [openingIndex]:pending.promise, [regionalIndex]:pending.promise })
  expect(cursor()).toBe(startAt + 20)
  pending.reject(new Error('offline'))
  await flushPromises()
  expect(fetch.mock.calls.some(([url]) => [openingFile, overviewFile, regionFile].includes(url))).toBe(false)
  expect(wrapper.get('.graphs').text()).toContain('wardens 2')
  expect(sites()).toMatchObject([{ owner:'WARDENS' }])
  expect(button('Retry')).toBeUndefined()
})

it('does not reuse late optional responses after switching shards', async () => {
  const files = [openingFile, overviewFile]
  const delayed = files.map(() => Promise.withResolvers())
  const responses = { ...casualtyData, ...withOpening(opening) }
  const fetch = await load(pinned, { ...responses, ...Object.fromEntries(files.map((file, i) => [file, delayed[i].promise])) })
  await shard().setValue('charlie')
  await flushPromises()
  for (const [i, file] of files.entries()) {
    expect(fetch.mock.calls.find(([url]) => url === file)[1].signal.aborted).toBe(true)
    delayed[i].resolve(responses[file])
  }
  await flushPromises()
  expect(fetch.mock.calls.some(([url]) => url === regionFile)).toBe(false)
  expect(replay().props('openingSites')).toBeFalsy()
  expect(replay().props('casualties')).toBeFalsy()
  expect(wrapper.find('.casualty-count').exists()).toBe(false)
  expect(sites()[0].name).toBe('charlie base')
})

it('distinguishes a dated outage from a cursor before the first regional observation', async () => {
  const gap = startAt + 40
  await load({ war: able, offset: 0 }, {
    ...casualtyData, [overviewFile]: { war: able.id, times: [gap], regions: { [region.id]: [[null, null, null, null]] } },
  })
  expect(replay().props('casualties')).toBeNull()
  await timeline().setValue(String(gap + 1))
  expect(replay().props('casualties')).toMatchObject({ at:gap, regions:{ [region.id]:[null,null] } })
  expect(wrapper.get('.casualty-count').text()).toBe('——')
  expect(wrapper.get('.values').text()).toContain('wardens —')
})

it('rejects mismatched, unordered or malformed regional reports, not legitimate zeroes and gaps', () => {
  const data = casualtyData[regionFile], overview = casualtyData[overviewFile]
  const read = raw => readRegionalRows(raw, able, region.id)
  expect(read(data)).toEqual(data.rows)
  expect(readOverview(overview, able, 1)).toEqual(overview)
  expect(() => readOverview(overview, able, 2)).toThrow() // don't sum an incomplete set of regions
  expect(() => read({ ...data, id: 'OtherHex' })).toThrow()
  expect(() => read({ ...data, rows: [...data.rows, [startAt, 0, 0, 0, 0]] })).toThrow()
  expect(() => read({ ...data, rows: [[endAt + 1, 0, 0, 0, 0]] })).toThrow()
  expect(() => read({ ...data, rows: [[startAt, 0, null, -1, 0]] })).toThrow()
  expect(() => readOverview({ ...overview, war: charlie.id }, able)).toThrow()
  expect(() => readOverview({ ...overview, times: [startAt, startAt + 5] }, able)).toThrow()
  expect(() => readOverview({ ...overview, regions: { [region.id]: [null] } }, able)).toThrow()
})

it('uses an opening that arrives before a pending war and allows seeking once loaded', async () => {
  const delayed = Promise.withResolvers(), path = `/replay/${able.file}`
  const fetch = await load({ war: able }, { ...withOpening(opening), [path]:delayed.promise })
  expect(wrapper.find('.map-timeline input').exists()).toBe(false)
  expect(fetch.mock.calls.filter(([url]) => url === path)).toHaveLength(1)
  delayed.resolve(capture(able))
  await flushPromises()
  await timeline().setValue(String(startAt + 20))
  expect(cursor()).toBe(startAt + 20)
  expect(replay().props('openingSites')).toHaveLength(3)
  expect(sites()).toMatchObject([{ name:'able base' }])
})
