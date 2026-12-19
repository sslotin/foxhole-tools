import { expect, it } from 'vitest'
import { distance, insideHex, metresPerUnit, siteCells } from './geometry.mjs'
import { baseOwner, currentControlSites, territoryCells } from './territory.mjs'
import { point } from './model.mjs'
import { matchSubregion, nativeSiteIndex } from './subregions.mjs'

it('uses the flat-top atlas calibration for straight-line distance', ()=>{
  const r=100
  expect(distance([30,42],[33,46])).toBe(5)
  expect(metresPerUnit(r)*Math.sqrt(3)*r).toBeCloseTo(1890)
  expect(insideHex([100,50],{cx:0,cy:0},r)).toBe(false)
  expect(insideHex([95,0],{cx:0,cy:0},r)).toBe(true)
})
it('does not color an entire hex from one site, or assign a faction to conflicting colocated bases', () => {
  const r = 100, region = { cx: 0, cy: 0 }
  const town = { i: 1, px: -20, py: 0, owner: 'WARDENS' }
  const relic = { i: 2, px: 20, py: 0, owner: 'COLONIALS' }
  expect(territoryCells(region, r, [town]).map(c => c.tone)).toEqual(['unknown'])
  expect(territoryCells(region, r, [town, relic]).map(c => c.tone)).toEqual(['warden', 'colonial'])
  expect(territoryCells(region, r, [town, relic, { ...relic, i: 3, owner: 'WARDENS' }]).map(c => c.tone)).toEqual(['warden', 'unknown'])
  for (const flags of [4, 16]) expect(baseOwner({ flags, teamId: 'WARDENS' })).toBe(null)
  expect(baseOwner({ flags: 1, teamId: 'NONE' })).toBe('NONE')
})
it('reuses clipping across control changes, but never caches owner, losses, estimates or times', () => {
  const cache = new Map(), hex = { id:'test', cx:0, cy:0 }
  const a = { i:0, px:-20, py:-10, owner:'WARDENS', takenAt:10 }
  const b = { i:1, px:20, py:10, owner:'COLONIALS' }
  const draw = (sites, square = false, radius = 100) => {
    const cells = territoryCells(hex, radius, sites, square, cache)
    expect(cells).toEqual(territoryCells(hex, radius, sites, square))
    return cells
  }
  const first = draw([a,b])
  const partition = cache.get(hex.id)
  Object.assign(first[0], { wasTeam:'WARDENS', estimate:'colonial' })
  a.owner = 'COLONIALS'
  a.takenAt = 20
  expect(draw([a,b])[0]).toMatchObject({ tone:'colonial', takenAt:20 })
  expect(cache.get(hex.id)).toBe(partition)
  a.px++
  draw([a,b])
  draw([b,a])
  a.i = 'new'
  draw([b,a])
  draw([b,a], true)
  draw([b,a], true, 80)
  hex.cy++
  draw([b,a], true, 80)
  draw([b,a,{...a, i:2, owner:'WARDENS'}], true, 80)
  expect(cache.size).toBe(1)
})
it('uses the normalized FoxholeStats metric and separates marker from subregion coordinates', () => {
  const cells = territoryCells({ cx: 0, cy: 0 }, 100, [{ i: 1, px: -20, py: -20 }, { i: 2, px: 20, py: 20 }])
  for (const cell of cells) {
    const vertices = cell.points.split(' ').map(row => row.split(',').map(Number))
    const onBisector = vertices.filter(([x, y]) => Math.abs(x + 4 / 3 * y) < 1e-8)
    expect(onBisector).toHaveLength(2)
  }
  expect([...nativeSiteIndex.values()].flat()).toHaveLength(431)
  const site = matchSubregion('DeadLandsHex', 'relic', 'Iron’s End Relic Base', { x: .46300367, y: .26663584 })
  expect(site.seed).toEqual({ x: .46120775, y: .26207438 })
  expect(matchSubregion('DeadLandsHex', 'relic', site.name, { x: .65, y: .26663584 })).toBe(null)
})
it('retains the Lachesis’ Tally cell and takeover time with the native double-space label', () => {
  const id = 'UmbralWildwoodHex'
  const marker = { name:"Lachesis' Tally  Relic Base", iconType:45, x:.8390266, y:.54753554 }
  const region = { id, cx:0, cy:0, sites:[marker] }
  const site = matchSubregion(id, 'relic', null, marker)
  const [cell] = currentControlSites(region, 100, new Map([[site.id, 123]]))
  expect([cell.px, cell.py]).toEqual(point(region, site.seed, 100))
  expect(cell.takenAt).toBe(123)
})
it('matches native names and labeled markers without relaxing family or coordinate checks', () => {
  for (const [region, sites] of nativeSiteIndex) for (const site of sites) {
    const { kind, name, coordinates } = site
    const suffix = kind === 'town' ? ' Town Base T2' : ' Relic Base'
    expect(matchSubregion(region, kind, name, coordinates)).toBe(site)
    expect(matchSubregion(region, kind, name.toLowerCase() + suffix, coordinates)).toBe(site)
    expect(matchSubregion(region, kind, null, coordinates)).toBe(site)
    expect(matchSubregion(region, kind, name, { x:NaN, y:coordinates.y })).toBeNull()
    expect(matchSubregion(region, kind === 'town' ? 'relic' : 'town', name, coordinates)).toBeNull()
  }
})
it('marches through perpendicular bisectors, clipped to one hex, deduping equal seeds', ()=>{
  const r=100, region={cx:0,cy:0}
  const cells=siteCells(region,r,[{i:1,px:-20,py:0},{i:2,px:20,py:0},{i:3,px:20,py:0},{i:4,px:100,py:20}])
  expect(cells.map(c=>c.id)).toEqual([1,2])
  for(const [i,cell] of cells.entries()) {
    const coords=cell.points.split(' ').map(row=>row.split(',').map(Number))
    expect(coords.some(([x])=>x===0)).toBe(true)
    expect(coords.every(([x,y])=>insideHex([x,y],region,r+.000001) && (i ? x>=0 : x<=0))).toBe(true)
  }
})
