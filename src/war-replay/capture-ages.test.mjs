// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import MapSubhexNames from '../war-map/MapSubhexNames.vue'
import { nativeSites } from '../war-map/subregions.mjs'
import { nativeHistory } from './native-history.mjs'
import { captureAges } from './capture-ages.mjs'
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

it('uses a dated Lost actor even when the previous capture is missing, never a later loss', () => {
  const entry = { id:'able-143', shard:'able', war:143, startAt:1, endAt:100 }
  const { sites } = readWar({ ...entry, schemaVersion:1, regions:[{ id:region }],
    sites:[{ ...site, region:0, lostBy:{ 10:w, 70:c } }], graph:[], map:[[10,0,null],[33,0,c],[44,0,c],[70,0,null]] },entry)
  const at = t => mapAt(sites,t).get(region)?.sites[0]
  expect(at(9)).toBeUndefined()
  expect(at(10)).toMatchObject({ takenAt:undefined, lastOwner:w, lastOwnerAt:10, wasTeam:undefined })
  expect(at(49)).toMatchObject({ takenAt:33, lastOwner:undefined })
  expect(at(70)).toMatchObject({ takenAt:undefined, lastOwner:c, lastOwnerAt:70 })
})

it('keeps label evidence through neutral intervals without changing contested tint or inferring an opening owner', () => {
  const rows = [[1,'NONE','opening'],[10,null],[20,w],[30,'NONE'],[40,null],[50,w],[60,null,'loss',c],[70,null]]
  expect(visible(rows,10)).toMatchObject({ lastOwner:undefined, wasTeam:undefined })
  expect(visible(rows,40)).toMatchObject({ lastOwner:w, lastOwnerAt:20, wasTeam:undefined })
  expect(visible(rows,50)).toMatchObject({ lastOwner:undefined, takenAt:undefined })
  expect(visible(rows,70)).toMatchObject({ lastOwner:c, lastOwnerAt:60, wasTeam:w })
  expect(visible([[1,w],[2,'NONE','opening'],[3,null]],3).lastOwner).toBeUndefined()
})

it('keeps in-tab changes through neutral/build polls and minute compaction, resetting on a new war', () => {
  let points = []
  const step = (t, teamId, flags=0, warId='live') => {
    const marker = { ...site.coordinates, iconType:45, teamId, flags }
    points = nativeHistory(points, { warId, anchorMs:1000, phase:'Conquest', capturedAt:new Date(t*1000).toISOString(),
      regions:{ [region]:{ mapItems:[marker], casualties:{ wardens:0, colonials:0 } } } })
    return points.at(-1).controls
  }
  const event = mapAt([{ ...site, observations:[[1,w],[50,c]] }],70)
  const age = (controls, at=100, reports=event) => captureAges(controls,reports,at).times.get(site.id)
  expect(age(step(10,w))).toBeUndefined()
  expect(age(step(20,c,4))).toBeUndefined()
  expect(age(step(30,'NONE'))).toBeUndefined()
  const first = step(55,c)
  expect(age(first,55,new Map())).toBe(55)
  expect(age(first)).toBe(50)
  step(56,w)
  expect(age(step(58,c))).toBe(58)
  expect(age(step(7400,c),7400)).toBe(58)
  expect(age(first)).toBe(50)
  expect(age(step(7401,c,0,'next'),7401,new Map())).toBeUndefined()
})

it('labels only observed native neutral intervals, preferring newer confirmed faction evidence', () => {
  let points = []
  const marker = (teamId, flags=0) => ({...site.coordinates, iconType:45, teamId, flags})
  function step(t, ...mapItems) {
    points = nativeHistory(points, { warId:'live', anchorMs:1000, phase:'Conquest', capturedAt:new Date(t*1000).toISOString(),
      regions:{ [region]:{ mapItems, casualties:{ wardens:0, colonials:0 } } } })
    return points.at(-1).controls
  }
  const reports = (observations, coordinates=site.coordinates) => mapAt([{...site, coordinates, observations}],10000)
  const owner = (controls, history=new Map(), at=10000) => captureAges(controls,history,at).lastOwners.get(site.id)
  const stale = reports([[3,c],[30,null]])
  const recent = reports([[40,null,'loss',c]])
  expect(owner(step(5,marker('NONE')))).toBeUndefined()
  const firstClaim = step(10,marker(w))
  expect(captureAges(firstClaim,new Map(),10).times.has(site.id)).toBe(false)
  const loss = step(35,marker(c,4))
  expect(owner(loss,stale)).toBe(w)
  expect(owner(loss,recent)).toBe(w) // The loss report is newer than this frame.
  expect(owner(loss,stale,34)).toBeUndefined()
  expect(owner(step(45,marker('NONE')),recent)).toBe(c)
  expect(owner(step(46,marker(w)),recent)).toBeUndefined()
  expect(owner(step(47,marker('NONE'),marker('NONE')),recent)).toBeUndefined()
  expect(owner(step(48,marker(null)),recent)).toBeUndefined()
  expect(owner(step(49),recent)).toBeUndefined()
  const afterMissing = step(50,marker('NONE'))
  expect(owner(afterMissing,reports([[45,c]]))).toBe(c)
  expect(owner(afterMissing,reports([[50,c]]))).toBeUndefined()
  expect(owner(afterMissing,reports([[45,c]],null))).toBeUndefined()
  expect(owner(loss,stale)).toBe(w) // An earlier recorded frame stays unchanged.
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
    {name:'North',px:80,py:100,takenAt:100}, {name:'South',px:220,py:100,takenAt:120}],
    view:[0,0,300,200], pixelsPerUnit:1, icons:[] } })
  const ages = () => wrapper.findAll('tspan').map(t => t.text())
  try {
    expect(ages()).toEqual(['0m','0m'])
    await vi.advanceTimersByTimeAsync(500)
    expect(ages()).toEqual(['1m','0m'])
    await vi.advanceTimersByTimeAsync(20000)
    expect(ages()).toEqual(['1m','1m'])
    await wrapper.setProps({live:false,time:165})
    await vi.advanceTimersByTimeAsync(120000)
    expect(ages()).toEqual(['1m','0m'])
    expect(vi.getTimerCount()).toBe(0)
  } finally { wrapper.unmount(); vi.useRealTimers() }
})

it('shows days, hours and minutes below the name at the selected time, not the wall clock', async () => {
  const wrapper = mount(MapSubhexNames, { props:{ places:[{name:'Town Town Base T2',px:150,py:100,takenAt:100}],
    view:[0,0,300,200], pixelsPerUnit:1, icons:[] } })
  for (const [time, elapsed] of [[99,''],[100,'0m'],[3699,'59m'],[3700,'1h'],[5500,'1h 30m'],[86500,'1d'],[94240,'1d 2h 9m']]) {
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
