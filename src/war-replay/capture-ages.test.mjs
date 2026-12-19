// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import MapSubhexNames from '../war-map/MapSubhexNames.vue'
import { nativeSites } from '../war-map/subregions.mjs'
import { liveSites } from './live-sites.mjs'
import { nativeHistory } from './native-history.mjs'
import { baseControl, captureAges } from './capture-ages.mjs'
import { mapAt, readWar } from './model.mjs'

const region = 'DeadLandsHex', site = nativeSites(region)[0]
const w = 'WARDENS', c = 'COLONIALS'
const visible = (observations, time) => mapAt([{ ...site, observations }], time).get(region)?.sites[0]

it('times only confirmed changes between opposing owners and ignores upgrades, losses and neutral interludes', () => {
  const rows = [[1,'NONE','opening'],[10,w],[20,null],[30,w],[40,'NONE'],[50,c],[70,c],[80,null],[90,c],[100,w]]
  for (const [t, expected] of [[10],[30],[40],[49],[50,50],[79,50],[80],[90,50],[100,100]]) {
    expect(visible(rows,t).takenAt).toBe(expected)
  }
  expect(visible([[1,w,'opening'],[33,c]],33).takenAt).toBe(33)
  expect(visible([[1,null],[33,c]],33).takenAt).toBeUndefined()
})

it('never carries an opposing holder through a neutral baseline or opening', () => {
  for (const reset of [[8,null,'baseline'],[8,'NONE','opening']]) {
    const rows = [[5,w],reset,[10,c,'native'],[12,w,'native']]
    expect(visible(rows,10).takenAt).toBeUndefined()
    expect(visible(rows,12).takenAt).toBe(12)
  }
  expect(visible([[8,w,'baseline'],[10,c,'native']],10).takenAt).toBe(10)
})

it('uses a dated Lost actor even when the previous capture is missing, never a later loss', () => {
  const entry = { id:'able-143', shard:'able', war:143, startAt:1, endAt:100 }
  const { sites } = readWar({ ...entry, schemaVersion:1, regions:[{ id:region }],
    sites:[{ ...site, region:0, lostBy:{ 10:w, 70:c } }], graph:[], map:[[10,0,null],[33,0,c],[44,0,c],[70,0,null]] },entry)
  const at = t => mapAt(sites,t).get(region)?.sites[0]
  expect(at(9)).toBeUndefined()
  expect(at(10)).toMatchObject({ takenAt:undefined, lastOwner:w, lastOwnerAt:10, lostAt:10, wasTeam:undefined })
  expect(at(49)).toMatchObject({ takenAt:33, lastOwner:undefined })
  expect(at(70)).toMatchObject({ takenAt:undefined, lastOwner:c, lastOwnerAt:70, lostAt:70 })
})

it('keeps label evidence through neutral intervals without changing contested tint or inferring an opening owner', () => {
  const rows = [[1,'NONE','opening'],[10,null],[20,w],[30,'NONE'],[40,null],[50,w],[60,null,'loss',c],[70,null]]
  expect(visible(rows,10)).toMatchObject({ lastOwner:undefined, wasTeam:undefined })
  expect(visible(rows,40)).toMatchObject({ lastOwner:w, lastOwnerAt:20, lostAt:30, wasTeam:undefined })
  expect(visible(rows,50)).toMatchObject({ lastOwner:undefined, takenAt:undefined })
  expect(visible(rows,70)).toMatchObject({ lastOwner:c, lastOwnerAt:60, lostAt:60, wasTeam:w })
  expect(visible([[1,w],[2,'NONE','opening'],[3,null]],3).lastOwner).toBeUndefined()
})

it('dates each loss once after a known hold, not an opening, baseline, gap or status change', () => {
  const rows = [[1,w,'opening'],[3,null],[4,null],[5,w],[8,'NONE'],[9,null,'gap'],[10,null],
    [11,w,'baseline'],[12,null],[13,null,'baseline'],[14,null],[15,null,'loss',c],[16,null]]
  for (const [t,expected] of [[1],[3,3],[4,3],[5],[8,8],[9],[10],[11],[12,12],[13],[14],[15,15],[16,15]]) {
    expect(visible(rows,t).lostAt).toBe(expected)
  }
})

const marker = (teamId, flags=0) => ({...site.coordinates, iconType:45, teamId, flags})
function polling() {
  let points = []
  return (t, mapItems, warId='live') => {
    points = nativeHistory(points, { warId, anchorMs:1000, phase:'Conquest', capturedAt:new Date(t*1000).toISOString(),
      regions:{ [region]:{ mapItems, casualties:{ wardens:0, colonials:0 } } } })
    return points.at(-1)
  }
}
function ages(frame, observations=[], at=frame.t) {
  const sites = liveSites([frame], [{...site, observations}])
  return captureAges(frame.controls, mapAt(sites, frame.t), at)
}

it('dates native losses from first unheld evidence, accepting dated owners and losses only in the same interval', () => {
  const poll = polling()
  const loss = (frame, ...args) => ages(frame,...args).losses.get(site.id)
  const start = poll(10,[marker('NONE')])
  expect(loss(start)).toBeUndefined()
  expect(loss(start,[[5,w]])).toBe(10)
  expect(loss(poll(15,[marker(c,4)]),[[5,w]])).toBe(10)
  expect(loss(poll(20,[marker(c,16)]),[[5,w],[8,null],[16,null]])).toBe(8)
  expect(loss(poll(25,[marker(w)]))).toBeUndefined()
  const first = poll(30,[marker('NONE')])
  expect(loss(first)).toBe(30)
  expect(loss(first,[[3,w],[8,null]])).toBe(30)
  expect(loss(first,[[3,w],[27,null]])).toBe(27)
  expect(loss(first,[[3,w],[27,null]],29)).toBeUndefined()
  expect(loss(poll(31,[marker('NONE')]))).toBe(30)
  expect(loss(poll(32,[]))).toBeUndefined()
  const afterGap = poll(35,[marker('NONE')])
  expect(loss(afterGap)).toBeUndefined()
  expect(loss(afterGap,[[25,w]])).toBeUndefined()
  expect(loss(afterGap,[[33,c]])).toBe(35)
  expect(loss(poll(36,[marker(w)]))).toBeUndefined()
  expect(loss(poll(37,[marker(c,4)]))).toBe(37)
})

it('restarts on a newly reported hold during native neutral polls, never leaking it onto rewind', () => {
  const poll = polling()
  const earlier = poll(10,[marker('NONE')])
  poll(16,[marker('NONE')])
  const latest = poll(25,[marker('NONE')])
  const joined = liveSites([latest],[{...site, observations:[[1,w],[14,c]]}])
  const loss = frame => captureAges(frame.controls, mapAt(joined, frame.t), frame.t).losses.get(site.id)
  expect(loss(latest)).toBe(16)
  expect(loss(earlier)).toBe(10)
})

it('keeps in-tab changes through neutral/build polls and minute compaction, resetting on a new war', () => {
  const poll = polling()
  const age = (frame, rows=[[1,w],[50,c]]) => ages(frame,rows).times.get(site.id)
  const start = poll(10,[marker(w)])
  expect(age(start)).toBeUndefined()
  expect(age(start,[[1,c]])).toBe(10)
  expect(age(poll(11,[marker(w)]),[[1,c]])).toBe(10)
  expect(age(poll(20,[marker(c,4)]))).toBeUndefined()
  expect(age(poll(30,[marker('NONE')]))).toBeUndefined()
  const first = poll(55,[marker(c)])
  expect(age(first,[])).toBe(55)
  expect(age(first)).toBe(50)
  poll(56,[marker(w)])
  expect(age(poll(58,[marker(c)]))).toBe(58)
  expect(age(poll(7400,[marker(c)]))).toBe(58)
  expect(age(first)).toBe(50)
  expect(age(poll(7401,[marker(c)],'next'),[])).toBeUndefined()
})

it('labels only observed native neutral intervals, preferring newer confirmed faction evidence', () => {
  const poll = polling()
  const owner = (frame,...args) => ages(frame,...args).lastOwners.get(site.id)
  const stale = [[3,c],[30,null]], recent = [[40,null,'loss',c]]
  expect(owner(poll(5,[marker('NONE')]))).toBeUndefined()
  const firstClaim = poll(10,[marker(w)])
  expect(ages(firstClaim).times.has(site.id)).toBe(false)
  const loss = poll(35,[marker(c,4)])
  expect(owner(loss,stale)).toBe(w)
  expect(owner(loss,recent)).toBe(w) // The loss report is newer than this frame.
  expect(owner(loss,stale,34)).toBeUndefined()
  expect(owner(poll(45,[marker('NONE')]),recent)).toBe(c)
  expect(owner(poll(46,[marker(w)]),recent)).toBeUndefined()
  expect(owner(poll(47,[marker('NONE'),marker('NONE')]),recent)).toBeUndefined()
  expect(owner(poll(48,[marker(null)]),recent)).toBeUndefined()
  expect(owner(poll(49,[]),recent)).toBeUndefined()
  expect(owner(poll(50,[marker('NONE')]),[[45,c]])).toBeUndefined() // gap
  expect(owner(loss,stale)).toBe(w) // An earlier recorded frame stays unchanged.
})

it('can date an unheld pinned snapshot from earlier verified ownership, not a simultaneous or unlocated report', () => {
  const controls = baseControl({regions:{[region]:{mapItems:[marker('NONE')]}}},50)
  const loss = (t, coordinates=site.coordinates) => captureAges(controls,
    mapAt([{...site, coordinates, observations:[[t,c]]}],50),50).losses.get(site.id)
  expect(loss(45)).toBe(50)
  expect(loss(50)).toBeUndefined()
  expect(loss(45,null)).toBeUndefined()
})

it('renders a single color-coded prefix with a description, and leaves original neutral labels plain', async () => {
  const places = [{name:'North Relic Base',px:80,py:100,lastOwner:w}, {name:'South',px:220,py:100,lastOwner:c},
    {name:'Neutral',px:350,py:100}]
  const wrapper = mount(MapSubhexNames, { props:{ places, time:100, view:[0,0,440,200], pixelsPerUnit:1, icons:[] } })
  const [north,south,neutral] = wrapper.findAll('text')
  expect(north.get('.last-owner.warden').text()).toBe('*')
  expect(north.element.textContent).toBe('*\u00a0North')
  expect(south.get('.last-owner.colonial').text()).toBe('*')
  expect(north.attributes('aria-label')).toBe('North, last controlled by the Wardens')
  expect(south.attributes('aria-label')).toBe('South, last controlled by the Colonials')
  expect(neutral.text()).toBe('Neutral')
  expect(neutral.attributes('aria-label')).toBeUndefined()
  await wrapper.setProps({ places:[{...places[0],lastOwner:undefined}, ...places.slice(1)] })
  expect(north.find('.last-owner').exists()).toBe(false)
  expect(north.text()).toBe('North')
  wrapper.unmount()
})

it('ticks each live age at its own minute boundary and freezes immediately on rewind', async () => {
  vi.useFakeTimers({ now:159500 })
  const wrapper = mount(MapSubhexNames, { props:{ live:true, time:159, places:[
    {name:'North',px:80,py:100,takenAt:100}, {name:'South',px:220,py:100,lastOwner:w,lostAt:120}],
    view:[0,0,300,200], pixelsPerUnit:1, icons:[] } })
  const ages = () => wrapper.findAll('.capture-age').map(t => t.text())
  try {
    expect(ages()).toEqual(['<1m','<1m'])
    await vi.advanceTimersByTimeAsync(500)
    expect(ages()).toEqual(['1m','<1m'])
    await vi.advanceTimersByTimeAsync(20000)
    expect(ages()).toEqual(['1m','1m'])
    await wrapper.setProps({live:false,time:165})
    await vi.advanceTimersByTimeAsync(120000)
    expect(ages()).toEqual(['1m','<1m'])
    expect(vi.getTimerCount()).toBe(0)
  } finally { wrapper.unmount(); vi.useRealTimers() }
})

it('shows days, hours and minutes below the name at the selected time, not the wall clock', async () => {
  const wrapper = mount(MapSubhexNames, { props:{ places:[{name:'Town Town Base T2',px:150,py:100,takenAt:100}],
    view:[0,0,300,200], pixelsPerUnit:1, icons:[] } })
  for (const [time, elapsed] of [[99,''],[100,'<1m'],[3699,'59m'],[3700,'1h'],[5500,'1h 30m'],[86500,'1d'],[94240,'1d 2h 9m']]) {
    await wrapper.setProps({ time })
    const name = wrapper.get('text')
    expect(name.text()).toBe(`Town${elapsed}`)
    expect(name.find('.capture-age').exists()).toBe(!!elapsed)
    if (elapsed) {
      const line = name.get('.capture-age')
      expect(line.text()).toBe(elapsed)
      expect(line.attributes('x')).toBe(name.attributes('x'))
      expect(Number(line.attributes('dy'))).toBeGreaterThan(10)
    }
  }
  wrapper.unmount()
})
