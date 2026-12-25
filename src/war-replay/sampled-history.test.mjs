import { expect, it } from 'vitest'
import { sampledHistory } from './sampled-history.mjs'
import { liveCasualtySnapshot, mapAt, readWar } from './model.mjs'
import { siteEvents } from './important-events.mjs'
import { nativeSites } from '../war-map/subregions.mjs'

const start = 1_800_000_000, id = 'AcrithiaHex', other = 'DeadLandsHex'
const identity = { warId:'w', warNumber:143, anchorMs:start * 1000 - 20 }
const W = 'WARDENS', C = 'COLONIALS'
const at = i => start + i * 300
const sample = (i, markers, totals = [i,2*i]) => ({ at:at(i)*1000, regions:{ [id]:totals }, markers:{ [id]:markers } })
const base = (team, flags = 0, icon = 56) => [0.75547546,0.46490526,icon,team,flags]
const depot = (team, flags = 0) => [0.7332244,0.44564402,33,team,flags]
const prefix = {
  ...identity, source:'FoxholeStats', shard:'Able', start, capturedAt:new Date(at(2)*1000).toISOString(),
  regions:[{ id, name:'Acrithia' }], sites:[{ region:0, name:'Legion Ranch', kind:'town' }],
  map:[[at(0),0,W],[at(1),0,W]], storage:[[at(1),0,33,W,at(0)]],
  graph:[[at(0),2,3,200,300,500,700],[at(2),3,4,50,40,555,777]],
}

it('retains the frozen prefix without overlapping observations, upgrades or cross-provider rates', () => {
  const original = structuredClone(prefix)
  const same = [base(W,0,58),depot('NONE')]
  const samples = [sample(2,same),sample(3,same),sample(4,[base(W),depot(W)]),sample(5,[base(C),depot('NONE')]),
    sample(6,[base(C),depot(C)])]
  const { world, graphs } = sampledHistory(identity,samples,prefix)
  expect(prefix).toEqual(original)
  expect(world).toMatchObject({ ...identity, source:'War API', shard:'Able', start,
    capturedAt:new Date(at(6)*1000).toISOString(), sites:prefix.sites, regions:prefix.regions })
  expect(world.graph).toEqual([...prefix.graph,...graphs[id].slice(1)])
  expect(world.graph.at(-1)).toEqual([at(6),0,1,null,null,6,12])
  expect(liveCasualtySnapshot(null,at(2),graphs).regions[id]).toEqual([{wardens:2,colonials:4},null])
  expect(world.map).toEqual([...prefix.map,[at(5),0,C]])
  expect(world.storage).toEqual([...prefix.storage,[at(6),0,33,C,at(5)]])
  const entry = { id:'able-143', war:143, shard:'able', startAt:start, endAt:at(6) }
  const data = readWar({ ...world, ...entry, schemaVersion:1 },entry)
  expect(siteEvents(data.sites, world.storage).map(e => [e.t,e.icon])).toEqual([[at(5),56],[at(6),33]])
  for (const mismatch of [{ warId:'other' }, { warNumber:144 }, { anchorMs:identity.anchorMs+1 }, { shard:'Baker' }]) {
    expect(() => sampledHistory(identity,samples,{ ...prefix,...mismatch })).toThrow()
  }
})

it('reuses only the unchanged same-war prefix, replaying holds and rate windows through refreshes', () => {
  const markers = [base(C),depot('NONE')]
  const samples = Array.from({length:10}, (_,i) => sample(i,markers))
  const previous = sampledHistory(identity,samples,prefix)
  const updated = [...samples.slice(0,8),sample(8,[base(C),depot(C)],[15,26]),sample(9,[base(W)],[16,27])]
  const refreshed = sampledHistory(identity,updated,prefix,previous)
  expect(refreshed).toEqual(sampledHistory(identity,updated,prefix))
  expect(refreshed.graphs[id][6]).toBe(previous.graphs[id][6])
  expect(refreshed.graphs[id][8]).not.toBe(previous.graphs[id][8])
  expect(refreshed.world.storage.at(-1)).toEqual([at(8),0,33,C,at(3)])
  expect(previous).toEqual(sampledHistory(identity,samples,prefix))
  const patched = samples.slice()
  patched[3] = sample(3,[base(W)],[0,0])
  expect(sampledHistory(identity,patched,prefix,previous)).toEqual(sampledHistory(identity,patched,prefix))
  const changed = { ...prefix, capturedAt:new Date(at(4)*1000).toISOString() }
  expect(sampledHistory(identity,samples,changed,previous)).toEqual(sampledHistory(identity,samples,changed))
  expect(sampledHistory(identity,samples,changed,previous).graphs[id][1]).not.toBe(previous.graphs[id][1])
  const foreign = { ...previous, war:{...identity,warId:'foreign'} }
  expect(sampledHistory(identity,samples,prefix,foreign).graphs[id][1]).not.toBe(previous.graphs[id][1])
})

it('replaces a shared boundary report when another capture arrives during the same second', () => {
  const samples = Array.from({length:8},(_,i) => sample(i,[base(W)]))
  const previous = sampledHistory(identity,samples)
  const later = { ...sample(7,[base(C)],[20,30]), at:samples.at(-1).at+100 }
  const updated = [...samples,later,sample(8,[base(C)],[24,35])]
  const result = sampledHistory(identity,updated,undefined,previous)
  expect(result).toEqual(sampledHistory(identity,updated))
  expect(result.graphs[id][7].slice(1,3)).toEqual([0,1])
  expect(result.graphs[id][7].slice(5)).toEqual([20,30])
})

it('does not carry a frozen hold through absence or assume a nearby or wrong-family link', () => {
  const frozen = { ...prefix, sites:[...prefix.sites,{ region:0, name:'Legion Ranch', kind:'relic' }],
    map:[...prefix.map,[at(2),1,W]] }
  const samples = [sample(3,[]),sample(4,[base(C)])]
  const { world } = sampledHistory(identity,samples,frozen)
  expect(world.map.slice(frozen.map.length)).toEqual([[at(3),1,null,'gap'],[at(3),0,null,'gap'],[at(4),0,C,'baseline']])
  expect(world.storage).toEqual(prefix.storage)
})

it('retains the last dated control and takeover age across counter-only reports without charting stale control', () => {
  const markers = [base(C),depot('NONE')]
  const samples = Array.from({ length:8 },(_,i) => ({ ...sample(i,markers), markers:[3,5,6].includes(i) ? null : { [id]:markers } }))
  const { world, graphs } = sampledHistory(identity,samples,prefix)
  expect(world.map).toEqual([...prefix.map,[at(4),0,C]])
  expect(world.storage).toEqual(prefix.storage)
  expect(world.graph.at(-2)).toEqual([at(6),null,null,12,24,6,12])
  expect(graphs[id][6]).toEqual(world.graph.at(-2))
  expect(graphs[id][7]).toEqual([at(7),0,1,12,24,7,14])
  expect(liveCasualtySnapshot(null,at(6),graphs).regions[id]).toEqual([{wardens:6,colonials:12},{wardens:12,colonials:24}])
  const entry = { id:'able-143', war:143, shard:'able', startAt:start, endAt:at(7) }
  const data = readWar({ ...world, ...entry, schemaVersion:1 },entry)
  expect(mapAt(data.sites,at(3)).get(id).sites[0]).toMatchObject({ at:at(1), owner:W })
  expect(mapAt(data.sites,at(6)).get(id).sites[0]).toMatchObject({ at:at(4), owner:C, takenAt:at(4) })
  expect(sampledHistory(identity,[{ ...sample(0,[]), markers:null }]).world.map).toEqual([])
})

it('sums only complete native rates, including weighted 30-minute deltas and resets', () => {
  const markers = [base(W)], relic = nativeSites(other).find(s => s.kind === 'relic').coordinates
  const others = [[relic.x,relic.y,45,C,0]]
  const samples = [0,1,2,6,10,20,30,31,32].map((w,i) => {
    const row = sample(i,markers,[w,i])
    row.regions[other] = [i === 7 ? 0 : i,2*i]
    row.markers[other] = others
    return row
  })
  delete samples[8].regions[other]
  const { world, graphs } = sampledHistory(identity,samples)
  expect(graphs[id][5]).toEqual([at(5),1,0,null,null,20,5])
  expect(graphs[id][6]).toEqual([at(6),1,0,84,12,30,6])
  expect(liveCasualtySnapshot(null,at(6),graphs).regions[other]).toEqual([{wardens:6,colonials:12},{wardens:12,colonials:24}])
  expect(world.graph[6]).toEqual([at(6),1,1,96,36,36,18])
  expect(world.graph[7]).toEqual([at(7),1,1,null,null,31,21])
  expect(world.graph[8]).toEqual([at(8),1,1,null,null,null,null])
  expect(world.map).toHaveLength(2)
  expect(world.sites.map(s => [world.regions[s.region].id,s.kind])).toEqual([[id,'town'],[other,'relic']])
})

it('uses each frozen regional cutoff before switching to sampled chart counters and rates', () => {
  const frozen = { regions:{
    [id]:[[at(1),5,7,9,11],[at(3),10,20,30,40]],
    [other]:[[at(1),12,14,16,18]],
  } }
  const graphs = {
    [id]:[[at(2),1,2,3,4,50,60],[at(3),1,2,3,4,70,80],[at(4),1,2,null,null,90,100]],
    [other]:[[at(2),1,2,3,4,50,60]],
  }
  const read = t => liveCasualtySnapshot(frozen,t,graphs).regions
  expect(read(at(0))).toEqual({})
  expect(read(at(2))).toEqual({
    [id]:[{wardens:5,colonials:7},{wardens:9,colonials:11}],
    [other]:[{wardens:50,colonials:60},{wardens:3,colonials:4}],
  })
  expect(read(at(3))[id]).toEqual([{wardens:10,colonials:20},{wardens:30,colonials:40}])
  expect(read(at(4))[id]).toEqual([{wardens:90,colonials:100},null])
  expect(read(at(2)+3600)[other][1]).toEqual({wardens:3,colonials:4})
  expect(read(at(2)+3601)[other]).toEqual([{wardens:50,colonials:60},null])
})

it('separates missing and competing markers from unheld observations, without dating initial control or upgrades', () => {
  const wrong = base(C)
  wrong[0] += 0.00001
  const samples = [[],[wrong],[base(W),base(C)],[base(W,1)],[base(W,1,58)],[base(C,4)],
    [base(C)],[],[],[base(W)],[base(W),base(W)],[base(C)],[base(C,16)]].map((markers,i) => sample(i,markers))
  const { world } = sampledHistory(identity,samples)
  expect(world.map).toEqual([[at(3),0,W,'baseline'],[at(5),0,null],[at(6),0,C],[at(7),0,null,'gap'],
    [at(9),0,W,'baseline'],[at(10),0,null,'gap'],[at(11),0,C,'baseline'],[at(12),0,null]])
  expect(world.sites).toEqual([{ name:'Legion Ranch', kind:'town', region:0, x:0.75547546, y:0.46490526, scorchedAt:at(12) }])
  const entry = { id:'able-143', war:143, shard:'able', startAt:start, endAt:at(12) }
  const data = readWar({ ...world, ...entry, schemaVersion:1 },entry)
  const current = i => mapAt(data.sites,at(i)).get(id)?.sites[0]
  expect(current(2)).toBeUndefined()
  expect(current(6).takenAt).toBe(at(6))
  expect(current(7).lastOwner).toBeUndefined()
  expect(current(9).takenAt).toBeUndefined()
  expect(siteEvents(data.sites,world.storage).map(e => e.t)).toEqual([at(6)])
  expect(world.graph.map(row => row.slice(1,3))).toEqual([
    [null,null],[null,null],[null,null],[1,0],[1,0],[0,0],[0,1],[null,null],[null,null],[1,0],[null,null],[0,1],[0,0]])
})

it('requires a verified working storage transition during the hold and deduplicates rebuilds', () => {
  const wrong = depot('NONE')
  wrong[0] += 0.00001
  const samples = [[base(W),depot(W)],[base(W),depot('NONE')],[base(W),depot(W)],
    [base(C),depot(C)],[base(C),depot('NONE')],[base(C),depot(C)],
    [base(W),wrong],[base(W),depot(W)],
    [base(C),depot('NONE')],[base(C),depot(C,4)],[base(C),depot(C)],
    [base(C),depot('NONE')],[base(C),depot(C)]].map((markers,i) => sample(i,markers))
  expect(sampledHistory(identity,samples).world.storage).toEqual([[at(10),0,33,C,at(8)]])
})

it('does not announce a second depot after a white base returns to the same faction', () => {
  const frames = [[C,'NONE'],[W,'NONE'],[W,W],['NONE','NONE'],[W,'NONE'],[W,W]]
  const { world } = sampledHistory(identity, frames.map(([owner,asset],i) => sample(i,[base(owner),depot(asset)])))
  const entry = { id:'able-143', war:143, shard:'able', startAt:start, endAt:at(5) }
  const data = readWar({ ...world, ...entry, schemaVersion:1 },entry)
  const builds = siteEvents(data.sites,world.storage).filter(e=>e.icon===33)
  expect(builds).toMatchObject([{t:at(2), taken:at(1)}])
})

it('requires a working refinery transition at an exact named site, not a legacy or first reading', () => {
  const town = [0.39400184,0.610582,57,W,0]
  const refinery = (flags, x = 0.3733875) => [x,0.63994825,17,W,flags]
  const markers = [[town],[town,refinery(0)],[town,refinery(4)],[town,refinery(0)]]
  const project = frames => sampledHistory(identity,frames.map((m,i) => sample(i,m))).world.storage
  expect(project(markers)).toEqual([])
  expect(project([[town,refinery(4)],[town,refinery(0,0.3734)]])).toEqual([])
  expect(project([[town],[town,refinery(4)],[town,refinery(0)]])).toEqual([[at(2),0,17,W,at(0)]])
})

it('links seaports and aircraft depots only to the matching base family and position', () => {
  const markers = team => [[0.39400184,0.610582,57,W,0],[0.4958791,0.5029101,45,W,0],
    [0.46368834,0.6426477,52,team,0],[0.5413626,0.50223005,88,team,0]]
  const { world } = sampledHistory(identity,[sample(0,markers('NONE')),sample(1,markers(W))])
  expect(world.storage.map(([,i,icon]) => [world.sites[i].name,icon])).toEqual([['The Brinehold',88],['Patridia',52]])
})
