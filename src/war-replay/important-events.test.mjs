import { expect, it } from 'vitest'
import { nativeSites } from '../war-map/subregions.mjs'
import { liveSignals, nativeFlips, recentEvents, siteEvents, victoryTowns } from './important-events.mjs'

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

it('retains earlier native flips across later changes and supersedes them with corresponding dated reports', () => {
  const point = (takenAt, after, owner) => ({ regions:{[id]:[]}, controls:new Map([[site.id,{takenAt,after,owner}]]) })
  const points = [point(42,35,c),point(42,35,c),point(72,66,w)]
  expect(nativeFlips(points,[]).map(e=>e.t)).toEqual([42,72])
  expect(nativeFlips(points,siteEvents([base],[]))).toEqual([])
})

it('does not extrapolate five-minute spikes, bridge long gaps or combine historical and live counters', () => {
  const sample = (t,w) => ({at:t*1000,regions:{[id]:[w,1]}})
  const frame = (t,w,reportSeed) => ({regions:{[id]:[]},map:{anchorMs:1000,reportSeed,regions:{[id]:{
    casualtiesLastUpdated:t*1000, casualties:{wardens:w,colonials:1}}}}})
  const points = [frame(3601,70,[sample(1,0),sample(301,10),sample(1801,30)])]
  expect(liveSignals(points)).toEqual([[1801,id,'WARDENS',[[1801,1800,30,0],[3601,3600,70,0]]]])
  expect(liveSignals([frame(301,10,[sample(1,0)])])).toEqual([])
  for (const bad of [sample(301,0), {at:301000,regions:{}}]) {
    expect(liveSignals([frame(1801,140,[sample(1,100),bad])])).toEqual([])
  }
  expect(liveSignals([frame(7201,309,[sample(1,0)])])).toEqual([])
  expect(liveSignals(points,{regions:{[id]:[[1,0,0],[1801,1,32],[3601,1,38]]}})).toEqual([[1801,id,'COLONIALS',[[1801,1800,1,32]]]])
  // A quiet dated interval supersedes only the overlapping native interval,
  // not later qualifying losses in the same native incident.
  const dated = {regions:{[id]:[[1,0,0],[1801,10,5]]}}
  expect(liveSignals(points,dated)).toEqual([[3601,id,w,[[3601,1800,40,0]]]])
  expect(liveSignals([frame(3601,100)],null,id,{graph:[[1801,1,1,1,1,1,1]]})).toEqual([])
})
