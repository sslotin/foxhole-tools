import { readFileSync, existsSync } from 'node:fs'
import { it, expect } from 'vitest'
import { periodTerrain, resourcePositions } from './historical-layers.mjs'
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
    expect([...positions.values()].flat().length,war).toBe(entry.resources + entry.industry)
  }
  for (const [war,paths] of Object.entries(terrain)) {
    expect(periodTerrain(paths,layout(war)),war).toBe(paths)
    expect(Object.values(paths).every(path => existsSync(`public${path}`)),war).toBe(true)
  }
})

it('rejects misbound positions, off-hex coordinates, status data and non-economic icons', () => {
  const war = 'able-142', entry = {resources:1,industry:0}, id = atlas.regions[0].id
  const get = (row, overrides) => resourcePositions({schemaVersion:1, war, regions:{[id]:[row]}, ...overrides},war,atlas,entry)
  const valid = [.5,.5,20]
  expect(get(valid).get(id)[0]).toEqual({region:id,px:atlas.regions[0].cx,py:atlas.regions[0].cy,iconType:20,name:'Salvage Field'})
  for (const row of [[0,0,20],[.5,.5,56],[...valid,'WARDENS'],[.5,.5,34],[NaN,.5,20]]) expect(get(row)).toBeUndefined()
  expect(get(valid,{war:'able-141'})).toBeUndefined()
  expect(get(valid,{regions:{other:[valid]}})).toBeUndefined()
  expect(periodTerrain(terrain['able-128'],atlas)).toBeUndefined()
  expect(periodTerrain({...terrain[war],[id]:'https://example.com/art.webp'},atlas)).toBeUndefined()
})
