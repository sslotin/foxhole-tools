// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { mount,flushPromises } from '@vue/test-utils'
import atlas from '../../public/map/atlas.json' with {type:'json'}
import archive from '../../public/map/snapshot.json' with {type:'json'}
import WarMap from './WarMap.vue'
let w
afterEach(()=>{w?.unmount();vi.useRealTimers();vi.unstubAllGlobals();history.replaceState(null,'','/');localStorage.clear()})
const openingManifest = '/replay/openings/manifest.json'
function start(snapshot,params='',responses={}) {
  history.replaceState(null,'',`/map${params}`)
  const fetch=vi.fn(async path=>({ok:true,json:async()=>responses[path] ?? (path.includes('atlas')?atlas:path.includes('snapshot')?archive:snapshot)}));vi.stubGlobal('fetch',fetch)
  w=mount(WarMap);return fetch
}
it('retries an unavailable parent atlas independently', async () => {
  const request = Promise.withResolvers()
  const fetch = vi.fn(async path => ({ok:true, json:async () => path.includes('atlas') ? atlas : archive}))
  vi.stubGlobal('fetch', fetch)
  w = mount(WarMap, { props:{ providedAtlas:request.promise }, global:{ stubs:{ MapCanvas:true } } })
  request.reject(Error('offline'))
  await flushPromises()
  expect(fetch.mock.calls.filter(([url]) => url === '/map/atlas.json')).toHaveLength(1)
  expect(w.find('map-canvas-stub').exists()).toBe(true)
})
it('does not retry the atlas or seed after leaving the map during startup', async () => {
  const request = Promise.withResolvers(), seed = Promise.withResolvers()
  const fetch = vi.fn(async path => path === '/map/live.json' ? seed.promise : {ok:true, json:async () => archive})
  vi.stubGlobal('fetch', fetch)
  const view = mount(WarMap, { props:{ providedAtlas:request.promise } })
  view.unmount()
  request.reject(Error('cancelled'))
  seed.reject(Error('cancelled'))
  await flushPromises()
  expect(fetch.mock.calls.map(([url]) => url).filter(url => url.startsWith('/map/'))).toEqual(['/map/live.json'])
})
it('opens a replay immediately when live war discovery is still pending', async () => {
  const fetch = vi.fn(async path => {
    if (!path.startsWith('/')) return new Promise(() => {})
    const data = path.includes('atlas') ? atlas : path.includes('snapshot') ? archive : {available:false}
    return {ok:true, json:async () => data}
  })
  vi.stubGlobal('fetch', fetch)
  w = mount(WarMap, { props:{ unified:true, minimal:true, visible:true }, global:{ stubs:{ MapCanvas:true, VehicleSelect:true } } })
  await flushPromises()
  expect(w.find('.map-start').exists()).toBe(true)
  expect(w.find('map-canvas-stub').exists()).toBe(true)
  await w.setProps({ history:{ atlas, observations:new Map() } })
  expect(w.find('.map-start').exists()).toBe(false)
  expect(w.find('map-canvas-stub').exists()).toBe(true)
  const request = fetch.mock.calls.find(([path]) => !path.startsWith('/'))
  expect(request[1].signal.aborted).toBe(false)
})

it.each(['roster', 'counters'])('paints geography and then dated counts with %s first, without waiting for details or the archive', async first => {
  const now = Date.now(), at = now - 60_000, id = 'DeadLandsHex'
  const war = { warId:'w', warNumber:143, conquestStartTime:now - 3_600_000 }
  const roster = Promise.withResolvers(), seed = Promise.withResolvers(), details = Promise.withResolvers()
  const counts = { ...war, anchorMs:war.conquestStartTime, samples:[30,20,10,0].map(minutes => ({
    at:at - minutes * 60_000, regions:{ [id]:[120 - minutes,234] },
  })) }
  const fetch = vi.fn(async url => {
    if (url === '/.netlify/functions/casualties') return seed.promise
    if (url.endsWith('/war')) return Response.json(war)
    if (url.endsWith('/maps')) return roster.promise
    if (url.endsWith('/static')) return Response.json({ lastUpdated:1 })
    if (url.endsWith('/dynamic/public')) return details.promise
    if (url.endsWith(`/warReport/${id}`)) return Response.json({ wardenCasualties:125, colonialCasualties:235 })
    // Neither the published marker seed nor the historical name reference is essential.
    return new Promise(() => {})
  })
  vi.stubGlobal('fetch', fetch)
  w = mount(WarMap, { props:{ providedAtlas:atlas, unified:true, minimal:true } })
  const loaders = { roster:() => roster.resolve(Response.json([id])), counters:() => seed.resolve(Response.json(counts)) }
  loaders[first]()
  await flushPromises()
  expect(w.findAll('.hex-title')).toHaveLength(53)
  expect(w.find('.casualty-count').exists()).toBe(false)
  expect(w.find('.terrain-detail').exists()).toBe(false)
  const surface = w.get('.surface').element
  loaders[first === 'roster' ? 'counters' : 'roster']()
  await vi.waitFor(() => expect(w.get('.cumulative .w').text()).toBe('120'))
  expect(w.get('.map-start').text()).toContain('casualties')
  expect(w.get('.hourly .w').text()).toBe('60/h')
  expect(w.emitted('capture')).toBeUndefined()
  details.resolve(Response.json({ lastUpdated:now, mapItems:[] }))
  await vi.waitFor(() => expect(w.find('.map-start').exists()).toBe(false))
  expect(w.get('.surface').element).toBe(surface)
  expect(w.emitted('capture')).toHaveLength(1)
  expect(w.emitted('capture')[0][0].snapshot.regions[id].casualtyRate).toBeDefined()
  expect(w.get('.cumulative .w').text()).toBe('125')
  expect(fetch.mock.calls.filter(([url]) => url.endsWith('/casualties'))).toHaveLength(1)
})

it.each(['loaded', 'pending'])('shares a %s parent atlas and starts one name reference alongside the seed', async state => {
  const request = Promise.withResolvers()
  const seed = Promise.withResolvers()
  const fetch = vi.fn(async path => {
    if (path === '/map/live.json') return seed.promise
    if (path === '/map/snapshot.json') return {ok:true, json:async () => archive}
    return new Promise(() => {})
  })
  vi.stubGlobal('fetch', fetch)
  w = mount(WarMap, { props:{ unified:true, minimal:true, providedAtlas:state === 'pending' ? request.promise : atlas }, global:{ stubs:{ MapCanvas:true, VehicleSelect:true } } })
  await flushPromises()
  const files = () => fetch.mock.calls.map(([url]) => url).filter(url => url.startsWith('/map/')).sort()
  expect(files()).toEqual(['/map/live.json','/map/snapshot.json'])
  request.resolve(atlas)
  seed.resolve({ok:true,json:async () => ({available:false})})
  await flushPromises()
  expect(files()).toEqual(['/map/live.json','/map/snapshot.json'])
  expect(fetch.mock.calls.some(([path]) => path.endsWith('/worldconquest/war'))).toBe(true)
  expect(fetch.mock.calls.some(([path]) => path === openingManifest)).toBe(false)
})

it('explicitly falls back to history, supports region links and local pins',async()=>{
  start({available:false},'?region=DeadLandsHex&layer=stockpile'); await flushPromises()
  expect(w.get('.stamp').text()).toContain('Historical snapshot');expect(w.get('.notice').text()).toContain('not live')
  expect(w.get('.region-head').text()).toContain('Deadlands');expect(w.get('.sites').findAll('button').length).toBeGreaterThan(0)
  await w.get('.region-head button').trigger('click');expect(JSON.parse(localStorage.getItem('able-map-regions'))).toEqual(['DeadLandsHex'])
  await w.get('.sites button').trigger('click');expect(w.get('.selected').text()).toBeTruthy()
  await w.get('.field select').setValue('');await w.get('.changes button').trigger('click')
  expect(new URLSearchParams(location.search).get('region')).toBe(archive.changes[0].region)
})
it('does not request the archive when current data is available, nor check live for an explicit archive',async()=>{
  const fetch=start({...archive,historical:false,warNumber:200,capturedAt:new Date().toISOString()});await flushPromises()
  expect(fetch.mock.calls.map(c=>c[0]).sort()).toEqual(['/map/atlas.json','/map/live.json',openingManifest]);expect(w.get('.stamp').text()).toContain('Published snapshot · WC200')
  w.unmount();const historical=start(null,'?view=archive');await flushPromises();expect(historical.mock.calls.map(c=>c[0]).sort()).toEqual(['/map/atlas.json','/map/snapshot.json',openingManifest])
})

it('shows only the loaded snapshot war’s opening layout without replacing the snapshot', async()=>{
  start({ ...archive, warNumber: 143 }, '', {
    [openingManifest]: { schemaVersion: 1, wars: { 'able-143': { file: 'able-143.json' } } },
    '/replay/openings/able-143.json': { schemaVersion: 1, warId: 'able-143', kind: 'configured', basis: 'area', at: null,
      sites: [
        { region: 'DeadLandsHex', kind: 'town', name: 'Opening A', x: .3, y: .5, owner: 'WARDENS' },
        { region: 'DeadLandsHex', kind: 'relic', name: 'Opening B', x: .6, y: .5, owner: 'COLONIALS' },
      ] },
  })
  await flushPromises()
  await w.get('.opening-toolbar button').trigger('click')
  await vi.waitFor(() => expect(w.findAll('.replay-map .hex .subhex.warden, .replay-map .hex .subhex.colonial')).toHaveLength(2))
  expect(w.find('.surface:not(.history-surface)').exists()).toBe(false)
  expect(w.get('.opening-toolbar').text()).toContain('does not establish base ownership')
  await w.get('.opening-toolbar button').trigger('click')
  expect(w.get('.stamp').text()).toContain('WC143')
  expect(w.find('.canvas').exists()).toBe(true)
})

it('searches globally without capturing text entry, and highlights a named base cell', async()=>{
  start({available:false})
  await flushPromises()
  const e = new KeyboardEvent('keydown',{key:'a',bubbles:true,cancelable:true})
  window.dispatchEvent(e)
  const input=w.get('input[type=search]')
  await w.vm.$nextTick()
  expect(input.element.value).toBe('a'); expect(e.defaultPrevented).toBe(true)
  const typing=new KeyboardEvent('keydown',{key:'b',bubbles:true,cancelable:true})
  input.element.dispatchEvent(typing)
  expect(typing.defaultPrevented).toBe(false)
  await input.setValue('Abandoned Ward Town Base')
  expect(w.findAll('.subhex.highlight')).toHaveLength(1)
  await input.trigger('keydown',{key:'Enter'})
  expect(w.get('.selected').text()).toContain('Abandoned Ward Town Base')
  expect(w.get('.subhex.highlight').exists()).toBe(true)
  expect(w.find('.marker,.site .victory').exists()).toBe(false)
  expect(w.find('.terrain-detail[href="/map/terrain/DeadLandsHex.webp"]').exists()).toBe(true)
  expect(w.find('image[href="/map/terrain/overview.webp"]').exists()).toBe(true)
  const base = w.findAll('svg .site').find(s => s.text().includes('Abandoned Ward Town Base'))
  await base.trigger('click', {detail:1})
  expect(w.get('.selected').text()).toContain('Abandoned Ward Town Base')
  expect(w.find('.marker,.subhex.highlight').exists()).toBe(false)
})

it('highlights a live event by its owning subhex rather than treating a replay ID as a marker index', async () => {
  start({available:false})
  await flushPromises()
  const surface = () => w.get('svg.surface')
  const view = surface().attributes('viewBox')
  const event = { region:'DeadLandsHex', site:9999, name:'Abandoned Ward', icon:33 }
  const highlighted = () => surface().findAll('.subhex.highlight')
  await w.setProps({eventHighlight:event})
  expect(highlighted()).toHaveLength(1)
  await w.setProps({eventHighlight:{...event, name:'Unverified'}})
  expect(highlighted()).toHaveLength(0)
  await w.setProps({eventHighlight:{region:event.region}})
  expect(highlighted().length).toBeGreaterThan(1)
  await w.setProps({eventHighlight:null})
  expect(highlighted()).toHaveLength(0)
  expect(surface().attributes('viewBox')).toBe(view)
})

it('distinguishes a reported zero casualty rate from missing on hover', async()=>{
  const at = Date.now()
  const live={...archive,phase:'Conquest',capturedAt:new Date(at).toISOString(),regions:{DeadLandsHex:{...archive.regions.DeadLandsHex,casualtiesLastUpdated:at,casualtyRate:{since:at-1_800_000,at,wardens:0,colonials:0}}}}
  start(live); await flushPromises()
  expect(w.get('[aria-label="Inspect Deadlands"] .hourly').text()).toBe('0/h 0/h')
  await w.get('.region-name[aria-label="Inspect Deadlands"]').trigger('focus')
  expect(w.get('[aria-label="Inspect The Oarbreaker Isles"] .hourly').text()).toBe('—')
  expect(w.get('.casualty-summary .hourly').text()).toBe('0/h 0/h')
  expect(w.findAll('.casualty-summary .hourly small').map(n => n.text())).toEqual(['/h', '/h'])
})

it('keeps storage icons free of rings when switching factions',async()=>{
  start({available:false},'?region=DeadLandsHex&layer=stockpile'); await flushPromises()
  const count=w.findAll('svg .site').length
  expect(w.findAll('.faction-stockpile')).toHaveLength(0)
  await w.setProps({faction:'colonial'})
  expect(w.get('.legend').text()).not.toContain('ring')
  expect(w.findAll('svg .site')).toHaveLength(count)
  expect(w.find('svg .site circle:not(.site-hit)').exists()).toBe(false)
})

it('polls through an in-progress capture, ignoring legacy estimates until native rates arrive', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  const at = Date.now(), nextRefreshAt = at + 30 * 60_000
  const first = { ...archive, phase: 'Conquest', capturedAt: new Date(at).toISOString(), nextRefreshAt,
    regions: { DeadLandsHex: archive.regions.DeadLandsHex } }
  const path = '/map/live.json'
  const replies = { [path]: { ...first, updating: true } }
  start(null, '?region=DeadLandsHex', replies)
  await flushPromises()
  expect(w.text()).toContain('Checking for recent casualty reports')
  replies[path] = { ...first, reportedRates: { DeadLandsHex: { source: 'FoxholeStats', at, wardens: 7, colonials: 0 } } }
  await vi.advanceTimersByTimeAsync(3000)
  expect(w.text()).not.toContain('FoxholeStats reports')
  expect(w.find('.casualty-summary .hourly').exists()).toBe(false)
  replies[path] = { ...first, updating: true }
  await vi.advanceTimersByTimeAsync(nextRefreshAt - Date.now() + 250)
  replies[path] = { ...first, capturedAt: new Date(nextRefreshAt).toISOString(),
    regions: { DeadLandsHex: { ...first.regions.DeadLandsHex, casualtiesLastUpdated: nextRefreshAt, casualtyRate: { since: at, at: nextRefreshAt, wardens: 15, colonials: 4 } } } }
  await vi.advanceTimersByTimeAsync(3000)
  expect(w.get('.casualty-summary .hourly').text()).toBe('15/h 4/h')
  expect(w.text()).toContain('War API average · 1/53')
  expect(w.text()).not.toContain('FoxholeStats reports')
  vi.setSystemTime(nextRefreshAt + 3_600_001)
  document.dispatchEvent(new Event('visibilitychange'))
  await flushPromises()
  expect(w.get('.casualty-summary').text()).toContain('Recent rates unavailable')
  expect(w.find('.casualty-summary .hourly').exists()).toBe(false)
})
