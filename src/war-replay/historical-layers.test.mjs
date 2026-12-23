import { readFileSync, existsSync } from 'node:fs'
import { it, expect } from 'vitest'
import { nativePositions, periodTerrain, resourcePositions, markerSample } from './historical-layers.mjs'
import { geographyFor, replayAtlas } from './geography.mjs'

const read = file => JSON.parse(readFileSync(`public/${file}.json`))
const atlas = read('map/atlas'), resources = read('replay/resources/manifest').wars
const terrain = read('replay/terrain/manifest').wars
const able = read('replay/geography/able'), shards = read('replay/geography/shards')
function layout(id) {
  const [shard,number] = id.split('-'), war = {id,shard,war:+number}
  return replayAtlas(atlas,war,null,geographyFor(shard === 'able' ? able : shards,war))
}

it('matches every static marker and terrain tile to the footprint for that war', () => {
  for (const [war,entry] of Object.entries(resources)) {
    const positions = resourcePositions(read(`replay/resources/${war}`),war,layout(war),entry)
    expect([...positions.values()].flat().length,war).toBe(entry.resources + entry.industry + (entry.worldSites ?? 0))
  }
  for (const [war,paths] of Object.entries(terrain)) {
    expect(periodTerrain(paths,layout(war)),war).toBe(paths)
    expect(Object.values(paths).every(path => existsSync(`public${path}`)),war).toBe(true)
  }
})

it('rejects misbound positions, off-hex coordinates, status data and non-location icons', () => {
  const war = 'able-142', entry = {resources:1,industry:0}, id = atlas.regions[0].id
  const get = (row, overrides) => resourcePositions({schemaVersion:1, war, regions:{[id]:[row]}, ...overrides},war,atlas,entry)
  const valid = [.5,.5,20]
  expect(get(valid).get(id)[0]).toEqual({region:id,x:.5,y:.5,px:atlas.regions[0].cx,py:atlas.regions[0].cy,iconType:20,name:'Salvage Field'})
  for (const row of [[0,0,20],[.5,.5,56],[...valid,'WARDENS'],[.5,.5,34],[NaN,.5,20]]) expect(get(row)).toBeUndefined()
  expect(get(valid,{war:'able-141'})).toBeUndefined()
  expect(get(valid,{regions:{other:[valid]}})).toBeUndefined()
  expect(periodTerrain(terrain['able-128'],atlas)).toBeUndefined()
  expect(periodTerrain({...terrain[war],[id]:'https://example.com/art.webp'},atlas)).toBeUndefined()
})

it('keeps only verified permanent world sites from the same war', () => {
  for (const [war,count] of [['able-142',818],['able-143',809]]) {
    const positions = resourcePositions(read(`replay/resources/${war}`),war,layout(war),resources[war])
    const fixed = [...positions.values()].flat().filter(s => !['resource','industry'].includes(atlas.iconTypes[s.iconType].category))
    expect(fixed).toHaveLength(count)
    expect(new Set(fixed.map(s => s.iconType))).toEqual(new Set([11,27,28,33,35,52,53,84,88,97]))
    expect(fixed.every(s => !('teamId' in s || 'flags' in s))).toBe(true)
  }
})

const hex = atlas.regions[0], frame = {...atlas, regions:[hex]}
const identity = {warId:'current',warNumber:144,anchorMs:1000}
const mapItems = [20,34,11,35,53,84,97,28,27,56,45,33,52,88,59,60,91,92,8]
  .map(iconType => ({x:.5,y:.5,iconType,teamId:'WARDENS',flags:16}))
const snapshot = {...identity,shard:'Able',phase:'Conquest',regions:{[hex.id]:{mapItems}}}

it('uses only matching Conquest geography as a fallback, never status, upgrades or player builds', () => {
  const get = changes => nativePositions('able-144',frame,identity,{...snapshot,...changes})
  const sites = get().get(hex.id)
  expect(sites.map(s => s.iconType)).toEqual([20,34,11,35,53,84,97,28,27,33,52,88])
  expect(sites.every(s => !('teamId' in s || 'flags' in s))).toBe(true)
  for (const changes of [{warId:'other'},{warNumber:143},{anchorMs:2000},{phase:'Resistance'},{shard:'Baker'},{regions:{}}]) {
    expect(get(changes)).toBeUndefined()
  }
})

it('bounds sampled storage to observed positions by the cursor when no static layout is available', () => {
  const markers = {[hex.id]:[33,52,88,56,45].map(i => [.5,.5,i,'COLONIALS',16])}
  const samples = [{at:2400,markers},{at:5000,markers:null},{at:9000,markers:{[hex.id]:[]}}]
  const at = (cursor,war='able-144') => nativePositions(war,frame,identity,null,markerSample(samples,cursor)?.markers)?.get(hex.id)
  for (const cursor of [2,8,1,9,5]) {
    const sites = at(cursor) ?? []
    expect(sites.map(s => s.iconType)).toEqual(cursor >= 2 && cursor < 9 ? [33,52,88] : [])
    expect(sites.every(s => !('teamId' in s || 'flags' in s))).toBe(true)
  }
  expect(at(5,'able-143')).toBeUndefined()
  expect(at(5,'baker-144')).toBeUndefined()
})
