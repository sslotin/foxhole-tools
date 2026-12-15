import { expect, it } from 'vitest'
import atlas from '../../public/map/atlas.json'
import able from '../../public/replay/geography/able.json'
import shards from '../../public/replay/geography/shards.json'
import manifest from '../../public/replay/manifest.json'
import { geographyFor, locateSites, replayAtlas } from './geography.mjs'

function map(shard, war) {
  const entry = { id: `${shard}-${war}`, shard, war }
  return replayAtlas(atlas, entry, manifest.historicalGeography, geographyFor(shard === 'able' ? able : shards, entry))
}

it('switches historical footprints at the verified Able boundaries', () => {
  for (const [war, count] of [[1,9],[9,9],[10,0],[29,0],[30,23],[82,23],[83,37],[104,37],[105,37],[107,37],[108,43],[131,43],[132,53],[143,53]]) {
    const layout = map('able', war)
    expect(layout.history?.label).toBeTruthy()
    expect(layout.regions, `WC${war}`).toHaveLength(count)
  }
  expect(map('able', 9).geometry.shape).toBe('square')
  const west = war => map('able', war).regions.filter(r => ['WestgateHex', 'FishermansRowHex', 'SableportHex'].includes(r.id))
  expect(west(104).map(r => r.id)).toContain('FishermansRowHex')
  expect(west(105).map(r => r.id)).not.toContain('FishermansRowHex')
  expect(west(105).map(r => r.id)).toContain('SableportHex')
  expect(west(108).map(r => r.id)).toContain('FishermansRowHex')
  const offset = (war, id) => {
    const regions = map('able', war).regions
    return regions.find(r => r.id === id).cx - regions.find(r => r.id === 'DeadLandsHex').cx
  }
  expect(offset(104, 'OarbreakerHex')).not.toBe(offset(108, 'OarbreakerHex'))
  expect(offset(131, 'OarbreakerHex')).not.toBe(offset(132, 'OarbreakerHex'))
})

it('keeps the native frame exact for WC142 and records the origin of a rebased footprint', () => {
  const modern = map('able', 142)
  expect(modern.geometry).toEqual(atlas.geometry)
  for (const { id, cx, cy } of modern.regions) expect(atlas.regions.find(r => r.id === id)).toMatchObject({ cx, cy })
  const old = map('able', 83), id = 'DeadLandsHex'
  const centre = old.regions.find(r => r.id === id), native = atlas.regions.find(r => r.id === id)
  const [x, y] = old.cameraOrigin
  expect(centre.cx).not.toBe(native.cx)
  expect(centre.cx + x).toBeCloseTo(native.cx)
  expect(centre.cy + y).toBeCloseTo(native.cy)
})

it('keeps explicitly disabled regions inside the period footprint without fabricating site control', () => {
  for (const [shard, war, total, disabled] of [
    ['baker',3,23,0], ['baker',23,37,0], ['baker',24,37,8], ['baker',26,37,0],
    ['charlie',3,37,8], ['charlie',5,43,0], ['charlie',8,43,19], ['charlie',15,43,12],
    ['charlie',20,43,14], ['charlie',21,53,0], ['charlie',22,53,8],
  ]) {
    const layout = map(shard, war)
    expect(layout.regions).toHaveLength(total)
    const inactive = layout.regions.filter(r => r.status === 'disabled')
    expect(inactive).toHaveLength(disabled)
    expect(locateSites(inactive.map(r => ({ region: r.id })), layout)).toEqual([])
  }
})

it('only resolves a unique historical name and does not transfer coordinates from another region', () => {
  const modern = map('able', 82)
  const source = { region: null, regionLabel: 'Mooring County', coordinates: { x: .5, y: .5 } }
  expect(locateSites([source], modern)).toEqual([{ ...source, region: 'MooringCountyHex', coordinates: null }])
  expect(locateSites([source], map('able', 29))).toEqual([])
  expect(locateSites([source], { ...modern, regions: [...modern.regions, { id: 'Other', name: source.regionLabel }] })).toEqual([])
})
