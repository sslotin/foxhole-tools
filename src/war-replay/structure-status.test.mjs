import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { archiveStatuses, layoutId, statusAt } from './structure-status.mjs'
import { resourcePositions, markerSample } from './historical-layers.mjs'
import { geographyFor, replayAtlas } from './geography.mjs'
import { hasExtendedMarkers } from '../war-map/history-codec.mjs'

const read = file => JSON.parse(readFileSync(`public/${file}.json`))
const war = 'able-143', region = 'DeadLandsHex'
const factory = {region, x:.2, y:.3, iconType:34}, port = {...factory,iconType:52}
const positions = new Map([[region,[factory,port]]])
const file = rows => ({schemaVersion:1,war,layoutId:layoutId(positions),regions:{[region]:rows}})
const photos = file([[20,[[1,0],[2,4]]],[60,[[0,16],[1,0]]]])
const changes = file([[10,0,2,4],[20,0,0,0],[30,0,2,0],[40,1,0,0]])
const history = archiveStatuses(positions,war,photos,changes)

it('binds every dated structure record to the correct per-war location index', () => {
  const atlas = read('map/atlas'), snaps = read('replay/status/manifest').wars, events = read('replay/structure-events/manifest').wars
  for (const [id,entry] of Object.entries(read('replay/resources/manifest').wars)) {
    const [shard,number] = id.split('-'), w = {id,shard,war:+number}
    const layout = replayAtlas(atlas,w,null,geographyFor(read(`replay/geography/${shard === 'able' ? 'able' : 'shards'}`),w))
    const sites = resourcePositions(read(`replay/resources/${id}`),id,layout,entry)
    const data = archiveStatuses(sites,id,snaps[id] && read(`replay/status/${id}`),events[id] && read(`replay/structure-events/${id}`))
    let n = 0
    for (const rows of data.values()) n += rows.length
    expect(n,id).toBe((snaps[id]?.markers ?? 0) + (events[id]?.events ?? 0))
  }
})

it('shows only evidence at or before the cursor; exact observations win ties and sites never borrow a co-located status', () => {
  const at = (t,s=factory) => statusAt(history,null,null,t)(s)
  expect(at(30)).toEqual({at:30,teamId:'COLONIALS',flags:0})
  expect(at(60)).toEqual({at:60,teamId:'NONE',flags:16})
  expect(at(20)).toEqual({at:20,teamId:'WARDENS',flags:0})
  expect(at(19)).toEqual({at:10,teamId:'COLONIALS',flags:4})
  expect(at(9)).toBeUndefined()
  expect(at(19,port)).toBeUndefined()
  expect(at(39,port)).toEqual({at:20,teamId:'COLONIALS',flags:4})
  expect(at(40,port)).toEqual({at:40,teamId:'NONE',flags:0})
})

it('drops malformed, misordered and misbound feeds independently', () => {
  for (const bad of [{...changes,war:'able-142'},{...changes,layoutId:0},file([[5,0,1,0],[6,2,1,0]]),
    file([[20,0,1,0],[10,0,2,0]]),file([[10,0,3,4]]),file([[10,0,0,-1]])]) {
    expect(archiveStatuses(positions,war,photos,bad).get(factory)).toHaveLength(2)
  }
  expect(archiveStatuses(new Map([[region,[port,factory]]]),war,photos,changes).size).toBe(0)
  expect(archiveStatuses(positions,war,file([[5,[[1,0]]]]),changes).get(port)).toHaveLength(1)
})

it('applies exact sampled statuses, distinguishing legacy coverage, missing batches, a confirmed disappearance and ambiguous positions', () => {
  const item = [.2,.3,34,'WARDENS',0]
  const samples = [
    [42,[[.2,.3,52,'WARDENS',4]]], [44,[item]], [46,null], [47,[[.2,.3,52,'COLONIALS',0]]], [48,[item,item]], [50,[[.201,.3,34,'COLONIALS',0]]],
  ].map(([t,rows])=>({at:t*1000,markers:rows && {[region]:rows}}))
  const full = samples.filter(row => hasExtendedMarkers(row.markers))
  const at = (t,site=factory) => statusAt(history,markerSample(samples,t),markerSample(full,t),t)(site)
  expect(at(49)).toBeUndefined()
  expect(at(50)).toBeUndefined()
  expect(at(43)).toEqual({at:30,teamId:'COLONIALS',flags:0})
  expect(at(43,port)).toEqual({at:42,teamId:'WARDENS',flags:4})
  expect(at(45,port)).toBeUndefined()
  expect(at(46)).toEqual({at:44,teamId:'WARDENS',flags:0})
  expect(at(47)).toEqual(at(46))
  expect(at(47,port)).toEqual({at:47,teamId:'COLONIALS',flags:0})
  expect(at(61)).toEqual({at:60,teamId:'NONE',flags:16})
  expect(statusAt(history,samples[1],samples[1],1)(factory)).toBeUndefined()
})
