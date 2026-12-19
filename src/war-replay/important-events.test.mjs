import { expect, it } from 'vitest'
import { nativeSites } from '../war-map/subregions.mjs'
import { liveSignals, nativeFlips, recentEvents, siteEvents, tabReports, victoryTowns } from './important-events.mjs'

const w = 'WARDENS', c = 'COLONIALS', id = 'DeadLandsHex'
const site = nativeSites(id).find(s => s.kind === 'town')
const base = { ...site, id:3, observations:[[1,w,'opening'],[10,null,'loss',w],[20,w],[30,null],[40,c],[50,c],[60,null],[70,w]] }
const regions = [{ id, name:'Deadlands' }, { id:'other', name:'Elsewhere' }]

it('requires a prior claim or explicit neutral opening and ignores restoration, upgrades and losses', () => {
  const events = rows => siteEvents([{...base, observations:rows}], []).map(e => [e.t,e.team])
  expect(events(base.observations)).toEqual([[40,c],[70,w]])
  expect(events([[10,null,'loss',w],[20,c]])).toEqual([[20,c]])
  expect(events([[10,'NONE','opening'],[20,c]])).toEqual([[20,c]])
  expect(events([[10,null],[20,c],[30,c]])).toEqual([])
})

it('binds completion to the named site and the dated hold, not just its latest owner', () => {
  const events = siteEvents([base], [[25,3,33,w,20], [28,3,52,c,20], [55,3,52,c,40], [75,3,33,w,20],
    [28,3,88,w,20], [25,0,33,w,20], null, [29,3,33,w,'20']])
  expect(events.filter(e=>e.icon!==56).map(e=>[e.t,e.icon])).toEqual([[25,33],[55,52]])
})

it('scopes to the selected hex and cursor, and distinguishes victory flags from ordinary towns', () => {
  const events = siteEvents([base], [])
  const markers = [[50,'other',c,[[50,30,0,3]]],[65,id,c,[[65,30,0,4],[95,60,0,7]]]]
  const towns = victoryTowns(null, {regions:{[id]:{mapItems:[{...site.coordinates,iconType:56,flags:1}]}}})
  const recent = (at,hex) => recentEvents(events, markers, towns, regions, at, hex, 1)
  expect(recent(69,id)).toMatchObject([{t:65, name:'civil war?',seconds:30,wardens:0,colonials:4},{t:40,vp:true,icon:56,team:c}])
  expect(recent(95,id).find(e=>e.t===65)).toMatchObject({seconds:60,wardens:0,colonials:7})
  expect(recent(70).map(e=>e.t)).toEqual([70,65,50,40])
  expect(recent(39)).toEqual([])
  expect(recentEvents(events,[],new Set(),regions,40,id,1)[0].vp).toBe(false)
})

it('counts distinct captures per base and faction from war start, showing only the last 24 hours', () => {
  const events = siteEvents([{...base, observations:[...base.observations,[80,c],[90,w],[100,c]]}], [[55,3,33,c,40]])
  const first = events[0]
  events.push({...first}, {...first,site:4,t:45}, {...first,region:'other',t:46})
  const recent = (at, start = 1) => recentEvents(events, [], new Set(), regions, at, null, start)
    .map(e => [e.t, e.captureCount])
  expect(recent(79)).toEqual([[70,undefined],[55,undefined],[46,undefined],[45,undefined],[40,undefined]])
  expect(recent(100)).toEqual([[100,3],[90,2],[80,2],...recent(79)])
  expect(recent(40+86400)).toEqual(recent(100).slice(0,-1))
  expect(recent(80+86400)).toEqual([[100,3],[90,2]])
  expect(recent(100+86400)).toEqual([])
  expect(recent(100,41).slice(0,3)).toEqual([[100,2],[90,2],[80,undefined]])
  expect(recent(80)).toEqual([[80,2],...recent(79)])
})

it('joins a native repeat to an earlier dated capture without double-counting the dated handoff', () => {
  const points = [42,72,82].map((takenAt,i) => ({ regions:{[id]:[]},
    controls:new Map([[site.id,{takenAt,after:takenAt-5,owner:i === 1 ? w : c}]]) }))
  const recent = reported => recentEvents([...reported,...nativeFlips(points,reported)], [], new Set(), regions, 82, id, 1)
  const events = siteEvents([base], [])
  expect(recent(events.slice(1))).toMatchObject([{t:82,site:site.id,captureCount:2},{t:70},{t:42}])
  expect(recent(events)).toMatchObject([{t:82,site:site.id,captureCount:2},{t:70},{t:40}])
  expect(recent([...events,{...events[0],t:81}])).toMatchObject([{t:81,site:3,captureCount:2},{t:70},{t:40}])
})

it('retains earlier native flips across later changes and supersedes them with corresponding dated reports', () => {
  const point = (takenAt, after, owner) => ({ regions:{[id]:[]}, controls:new Map([[site.id,{takenAt,after,owner}]]) })
  const points = [point(42,35,c),point(42,35,c),point(72,66,w)]
  expect(nativeFlips(points,[]).map(e=>e.t)).toEqual([42,72])
  expect(nativeFlips(points,siteEvents([base],[]))).toEqual([])
})

it('merges a later five-minute confirmation only once it is visible', () => {
  const points = [35,41].map(seen => ({regions:{[id]:[]},controls:new Map([[site.id,{takenAt:35,after:30,owner:c,seen}]])}))
  const dated = siteEvents([base],[])
  const all = [...dated,...nativeFlips(points,dated)]
  const recent = t => recentEvents(all,[],new Set(),regions,t,null,1).map(e=>[e.t,e.captureCount])
  expect(recent(39)).toEqual([[35,undefined]])
  expect(recent(41)).toEqual([[40,undefined]])
})

const sample = (t,w) => ({at:t*1000,regions:{[id]:[w,1]}})
const frame = (t,w,reportSeed) => ({regions:{[id]:[]},map:{anchorMs:1000,reportSeed,regions:{[id]:{
  casualtiesLastUpdated:t*1000, casualties:{wardens:w,colonials:1}}}}})

it('separates marker refreshes from changed reports, seeds, rosters and wars', () => {
  const a = frame(1,0), b = frame(1801,30)
  const reports = tabReports([a,b])
  expect(tabReports([a,frame(1801,30),b],reports)).toBe(reports)
  expect(tabReports([a,frame(1801,40)],reports)).not.toBe(reports)
  expect(tabReports([a,b,frame(1801,30,[sample(1,0)])],reports)).not.toBe(reports)
  expect(tabReports([a,{...b,regions:{}}],reports)).not.toBe(reports)
  expect(tabReports([a,{...b,map:{...b.map,warId:'other'}}],reports)).not.toBe(reports)
  expect(liveSignals(reports)).toEqual([[1801,id,'WARDENS',[[1801,1800,30,0]]]])
  expect(liveSignals(tabReports([b],reports))).toEqual([])
  expect(tabReports([],reports)).toBeNull()
})

it('does not extrapolate five-minute spikes, bridge long gaps or combine historical and live counters', () => {
  const tab = tabReports([frame(3601,70,[sample(1,0),sample(301,10),sample(1801,30)])])
  expect(liveSignals(tab)).toEqual([[1801,id,'WARDENS',[[1801,1800,30,0],[3601,3600,70,0]]]])
  expect(liveSignals(tabReports([frame(301,10,[sample(1,0)])]))).toEqual([])
  for (const bad of [sample(301,0), {at:301000,regions:{}}]) {
    expect(liveSignals(tabReports([frame(1801,140,[sample(1,100),bad])]))).toEqual([])
  }
  expect(liveSignals(tabReports([frame(7201,309,[sample(1,0)])]))).toEqual([])
  expect(liveSignals(tab,{regions:{[id]:[[1,0,0],[1801,1,32],[3601,1,38]]}})).toEqual([[1801,id,'COLONIALS',[[1801,1800,1,32]]]])
  // A quiet dated interval supersedes only the overlapping native interval,
  // not later qualifying losses in the same native incident.
  const dated = {regions:{[id]:[[1,0,0],[1801,10,5]]}}
  expect(liveSignals(tab,dated)).toEqual([[3601,id,w,[[3601,1800,40,0]]]])
  expect(liveSignals(tabReports([frame(3601,100)]),null,id,{graph:[[1801,1,1,1,1,1,1]]})).toEqual([])
})
