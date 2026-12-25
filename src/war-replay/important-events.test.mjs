import { expect, it } from 'vitest'
import { captureAges } from './capture-ages.mjs'
import { liveSites } from './live-sites.mjs'
import { nativeHistory } from './native-history.mjs'
import { mapAt } from './model.mjs'
import { nativeSites } from '../war-map/subregions.mjs'
import { eventTimeline, liveSignals, pendingLosses, recentEvents, siteEvents, tabReports, victoryTowns } from './important-events.mjs'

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
  expect(events.filter(e=>e.icon!==56).map(e=>[e.t,e.icon])).toEqual([[55,52]])
})

it('scopes to the selected hex and cursor, and distinguishes victory flags from ordinary towns', () => {
  const events = eventTimeline(siteEvents([base], []), 1)
  const markers = [[50,'other',c,[[50,30,0,3]]],[65,id,c,[[65,30,0,4],[95,60,0,7]]]]
  const towns = victoryTowns(null, {regions:{[id]:{mapItems:[{...site.coordinates,iconType:56,flags:1}]}}})
  const recent = (at,hex) => recentEvents(events, markers, towns, regions, at, hex)
  expect(recent(69,id)).toMatchObject([{t:65, name:'civil war?',seconds:30,wardens:0,colonials:4},{t:40,vp:true,icon:56,team:c}])
  expect(recent(95,id).find(e=>e.t===65)).toMatchObject({seconds:60,wardens:0,colonials:7})
  expect(recent(70).map(e=>e.t)).toEqual([70,65,50,40])
  expect(recent(39)).toEqual([])
  expect(recentEvents(events,[],new Set(),regions,40,id)[0].vp).toBe(false)
})

it('counts distinct captures per base and faction from war start, showing only the last 24 hours', () => {
  const events = siteEvents([{...base, observations:[...base.observations,[80,c],[90,w],[100,c]]}], [[55,3,33,c,40]])
  const first = events[0]
  events.push({...first}, {...first,site:4,t:45}, {...first,region:'other',t:46})
  const recent = (at, start = 1) => recentEvents(eventTimeline(events, start), [], new Set(), regions, at, null)
    .map(e => [e.t, e.captureCount])
  expect(recent(79)).toEqual([[70,undefined],[55,undefined],[46,undefined],[45,undefined],[40,undefined]])
  expect(recent(100)).toEqual([[100,3],[90,2],[80,2],...recent(79)])
  expect(recent(40+86400)).toEqual(recent(100).slice(0,-1))
  expect(recent(80+86400)).toEqual([[100,3],[90,2]])
  expect(recent(100+86400)).toEqual([])
  expect(recent(100,41).slice(0,3)).toEqual([[100,2],[90,2],[80,undefined]])
  expect(recent(80)).toEqual([[80,2],...recent(79)])
})

it('keeps the first tie position and last payload for duplicates across repeated seeks', () => {
  const first = siteEvents([base])[0]
  const timeline = eventTimeline([{...first,t:60}, first, {...first,site:4}, {...first,name:'Updated'}], 1)
  const recent = at => recentEvents(timeline, [], new Set(), regions, at, id)
    .map(e => [e.site,e.name,e.captureCount])
  const tied = [[3,'Updated',undefined],[4,first.name,undefined]]
  expect(recent(60)).toEqual([[3,first.name,2],...tied])
  expect(recent(40)).toEqual(tied)
  expect(recent(86440)).toEqual([[3,first.name,2]])
})

function polls(...entries) {
  let points = []
  for (const [t, ...teams] of entries) {
    const mapItems = teams.map(teamId => ({ ...site.coordinates, iconType:56, teamId }))
    points = nativeHistory(points, { warId:'w', anchorMs:1000, phase:'Conquest', capturedAt:new Date(t*1000).toISOString(),
      regions:{ [id]:{ mapItems, casualties:{ wardens:0, colonials:0 } } } })
  }
  return points
}

const merged = (points, observations) => liveSites(points, [{ ...base, observations }])
const cards = (sites, at=100) => recentEvents(eventTimeline(siteEvents(sites), 1), [], new Set(), regions, at, id)
  .map(e => [e.t,e.team,e.captureCount])

it('shows only unresolved losses at the cursor without changing capture ordinals', () => {
  const sites = [{ ...base, observations:[[1,w],[2,c],[3,null],[4,'NONE'],[5,c],[6,null],[7,w],[8,c],[9,null,'loss',w]] }]
  const history = eventTimeline(siteEvents(sites), 1)
  const towns = victoryTowns({ towns:[[id,site.name]] })
  const recent = (at,hex=id) => recentEvents(history, [], towns, regions, at, hex, pendingLosses(mapAt(sites,at)))
  const loss = { t:3, team:'NONE', lastOwner:c, icon:56, vp:true, site:3, name:site.name, region:id, area:'Deadlands' }
  expect(recent(4)[0]).toEqual(loss)
  expect(recent(4,'other')).toEqual([])
  expect(recent(5)).toEqual(recent(2))
  expect(recent(6)[0]).toEqual({...loss,t:6})
  expect(recent(8).map(e => [e.t,e.team,e.captureCount])).toEqual([[8,c,2],[7,w,undefined],[2,c,undefined]])
  expect(recent(9)[0]).toEqual({...loss,t:9,lastOwner:w})
  expect(recent(3)[0]).toEqual(loss)
  expect(recent(86409)).toEqual([])
})

it('requires a known loss, never carrying a holder across a gap or neutral opening', () => {
  for (const reset of [[2,null,'gap'],[2,null,'baseline'],[2,'NONE','opening']]) {
    const sites = [{ ...base, kind:'relic', observations:[[1,w],reset,[3,null],[4,null,'loss',c],[5,w]] }]
    expect(pendingLosses(mapAt(sites,3))).toEqual([])
    expect(pendingLosses(mapAt(sites,4))).toMatchObject([{t:4,icon:45,lastOwner:c}])
    expect(pendingLosses(mapAt(sites,5))).toEqual([])
  }
})

it('uses native frame evidence instead of stale replay losses, including on rewind', () => {
  const points = polls([10,w],[70,'NONE'],[130,'NONE'],[190,w],[250,'NONE'],[310,c],[370],[430,'NONE'])
  const sites = merged(points,[[1,c],[2,null]])
  const stale = mapAt(sites,2)
  const losses = t => {
    const { controls } = points.find(p => p.t === t)
    return pendingLosses(stale, captureAges(controls, mapAt(sites,t), t))
  }
  expect(losses(130)).toMatchObject([{t:70,team:'NONE',lastOwner:w,site:site.id}])
  expect(losses(250)).toMatchObject([{t:250,lastOwner:w}])
  for (const t of [10,190,310,370,430]) expect(losses(t)).toEqual([])
  expect(losses(70)).toEqual(losses(130))
})

it('takes the first direct observation after an opposing hold or loss, retaining it after sampler confirmation', () => {
  const points = polls([35,c],[38,c],[41,c])
  for (const history of [[[20,w,'baseline']], [[20,w],[30,null]], [[30,null,'loss',w]]]) {
    const sites = merged(points,history)
    expect(cards(sites,34)).toEqual([])
    expect(cards(sites,35)).toEqual([[35,c,undefined]])
    const confirmed = merged(points,[...history,[40,c]])
    for (const t of [35,41]) {
      expect(cards(confirmed,t)).toEqual([[35,c,undefined]])
      expect(mapAt(confirmed,t).get(id).sites[0].takenAt).toBe(35)
    }
    expect(cards(merged(points,[...history,[32,c]]))).toEqual([[32,c,undefined]])
  }
})

it('keeps the direct takeover when a sampler baseline agrees in the same second', () => {
  const points = polls([10,w],[20,c],[25,c])
  for (const t of [20,21]) {
    const sites = merged(points,[[t,c,'baseline']])
    expect(cards(sites,19)).toEqual([])
    expect(cards(sites,25)).toEqual([[20,c,undefined]])
    expect(mapAt(sites,25).get(id).sites[0].takenAt).toBe(20)
    expect(sites[0].dated).toEqual([[t,c,'baseline']])
  }
  for (const history of [[[15,null,'gap'],[20,c,'baseline']], [[20,null,'baseline']], [[20,w,'baseline']]]) {
    const sites = merged(points,history)
    expect(cards(sites,20)).toEqual([])
    expect(mapAt(sites,20).get(id).sites[0].takenAt).toBeUndefined()
  }
  expect(cards(merged(polls([20,c]),[[20,c,'baseline']]))).toEqual([])
})

it('keeps rapid changes through minute compaction and counts repeat captures for one matched site', () => {
  const points = polls([15,w],[20,c],[25,w],[29,'NONE'],[33,c],[35,c],[80,c])
  expect(points.map(p => p.t)).toEqual([15,80])
  const sites = merged(points,[[1,w],[5,c],[10,w],[40,c]])
  expect(cards(sites,19)).toEqual([[10,w,undefined],[5,c,undefined]])
  expect(cards(sites)).toEqual([[33,c,3],[25,w,2],[20,c,2],...cards(sites,19)])
  const tabOnly = cards(liveSites(points,[]))
  expect(tabOnly).toEqual([[33,c,2],[25,w,undefined],[20,c,undefined]])
  const baseline = merged(points,[[40,c,'baseline']])
  expect(cards(baseline)).toEqual(tabOnly)
  expect(mapAt(baseline,80).get(id).sites[0].takenAt).toBe(33)
})

it('reconciles interleaved dated changes with the next actual direct sighting, not the latest frame', () => {
  const points = polls([10,w],[16,w],[22,w],[39,w],[45,w])
  const sites = merged(points,[[12,c],[15,c],[30,null],[35,w],[46,c]])
  expect(cards(sites,15)).toEqual([[12,c,undefined]])
  expect(cards(sites,45)).toEqual([[16,w,undefined],[12,c,undefined]])
  expect(mapAt(sites,45).get(id).sites[0].takenAt).toBe(16)
  expect(cards(sites,46)[0]).toEqual([46,c,2])
})

it('does not turn unknowns, restorations, missing or ambiguous polls, or future observations into takeovers', () => {
  for (const history of [[], [[5,null]], [[5,c],[8,null]], [[5,w],[8,null,'gap']], [[5,w],[8,null,'baseline']], [[50,w]]]) {
    expect(cards(merged(polls([10,c]),history),10)).toEqual([])
  }
  for (const gap of [[12],[12,c,w],[12,null]]) {
    const points = polls([10,w],gap,[15,'NONE'],[20,c])
    const sites = merged(points,[[5,w]])
    expect(cards(sites)).toEqual([])
    expect(mapAt(sites,20).get(id).sites[0].takenAt).toBeUndefined()
  }
  expect(cards(merged(polls([10,c],[10,w]),[[4,w]]))).toEqual([])
})

it('retains the first poll through checkpoint expiry but never transfers its evidence across conquests', () => {
  const points = polls([10,w],[15,c],[30,w],[8000,w])
  expect(points.map(p => p.t)).toEqual([8000])
  expect(cards(liveSites(points,[]),8000)).toEqual([[30,w,undefined],[15,c,undefined]])
  const map = points.at(-1).map
  for (const change of [{ warId:'new' }, { anchorMs:2000 }, { capturedAt:new Date(7000*1000).toISOString() }]) {
    const reset = nativeHistory(points,{ ...map, ...change })
    expect(cards(liveSites(reset,[]),8000)).toEqual([])
  }
})

it('finds the next poll across shared clock blocks without leaking it into an earlier checkpoint', () => {
  const points = polls(...Array.from({ length:1026 }, (_,i) => [1 + i * 3,w]))
  const history = [[3071,c]]
  const earlier = points.slice(0,-1)
  expect(cards(merged(earlier,history),3076)).toEqual([[3071,c,undefined]])
  expect(cards(merged(points,history),3076)).toEqual([[3073,w,undefined],[3071,c,undefined]])
})

it('restarts comparison after a sampled gap and skips ambiguous or wrong-family matches', () => {
  const points = polls([10,w],[20,c],[30,w])
  const sites = merged(points,[[15,null,'gap'],[25,null,'gap']])
  expect(cards(sites)).toEqual([])
  const history = { ...base, observations:[[1,w]] }
  expect(cards(liveSites(polls([10,c]),[history,{ ...history, id:4 }]))).toEqual([])
  expect(cards(liveSites(polls([10,c]),[{ ...history, kind:'relic' }]))).toEqual([])
  expect(cards(liveSites(polls([10,c]),[{ ...history, coordinates:{x:0,y:0} }]))).toEqual([])
})

it('validates storage against the dated hold but times it from the actual capture card', () => {
  const sites = merged(polls([35,c],[45,c]),[[1,w],[40,c]])
  const events = siteEvents(sites,[[50,3,33,c,35],[50,3,52,c,40]])
  expect(events.map(e=>[e.t,e.icon,e.taken])).toEqual([[35,56,undefined],[50,52,35]])
})

it('times completions from the last takeover, not upgrades, restorations, or subsequent recaptures', () => {
  const observations = [[1,c],[2,w],[5,null],[10,w],[12,w],[20,c],[25,w],[30,null],[35,w],[45,c],[50,w]]
  const events = siteEvents([{...base, observations}], [[15,3,17,w,10],[40,3,33,w,35],[41,3,52,w,35]])
  expect(events.filter(e=>'taken' in e).map(e=>[e.icon,e.taken])).toEqual([[17,2],[33,25],[52,25]])
})

it('only counts the first build per type and capture, even when it has left the strip', () => {
  const observations = [[1,c],[2,w],[60,null],[70,w],[90,c],[100,w]]
  const events = siteEvents([{...base, observations}], [
    [75,3,33,w,70],[25,3,33,w,2],[77,3,17,w,70],[95,3,33,c,90],[110,3,33,w,100],
  ])
  const timeline = eventTimeline(events, 1)
  const builds = at => recentEvents(timeline, [], new Set(), regions, at, null)
    .filter(e=>e.taken != null).map(e=>[e.t,e.icon,e.taken])
  expect(builds(76)).toEqual([[25,33,2]])
  expect(builds(110)).toEqual([[110,33,100],[95,33,90],[77,17,2],[25,33,2]])
  expect(builds(86400+25)).toEqual([[110,33,100],[95,33,90],[77,17,2]])
})

it('requires a confirmed capture, never first sight or a capture before missing evidence', () => {
  for (const observations of [[[10,w]], [[1,c],[2,w],[5,null,'gap'],[10,w,'baseline']]]) {
    expect(siteEvents([{...base, observations}], [[20,3,17,w,10]]).some(e=>e.icon===17)).toBe(false)
  }
  expect(siteEvents([{...base,kind:'relic'}], [[55,3,17,c,40]]).some(e=>e.icon===17)).toBe(false)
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
