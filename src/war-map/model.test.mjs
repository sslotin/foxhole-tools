import {describe,it,expect} from 'vitest'
import {gzipSync} from 'node:zlib'
import {readFileSync} from 'node:fs'
import atlas from '../../public/map/atlas.json' with {type:'json'}
import archive from '../../public/map/snapshot.json' with {type:'json'}
import {category,findPlaces,frame,hexPoints,isVictory,isScorched,matchesLayer,point,readSnapshot,regionsIndex,validPoint} from './model.mjs'

describe('public war map',()=>{
  it('keeps the bundled atlas and archive under a shared 64 KiB gzip budget',()=>{
    const bytes=['atlas','snapshot'].reduce((sum,key)=>sum+gzipSync(readFileSync(new URL(`../../public/map/${key}.json`,import.meta.url))).length,0)
    expect(bytes).toBeLessThan(64*1024)
  })
  it('projects normalized regional coordinates onto the north-up hex bounding rectangle',()=>{
    const r=atlas.regions[1],R=atlas.geometry.hexRadius, [x,y]=point(r,{x:.5,y:0},R)
    expect(x).toBe(r.cx);expect(y).toBeCloseTo(r.cy-atlas.geometry.hexHeight/2)
    expect(hexPoints(r.cx,r.cy,R).split(' ')).toHaveLength(6);expect(frame(atlas,r)[2]).toBeGreaterThan(2*R)
    expect(validPoint({x:0,y:0})).toBe(true);expect(validPoint({x:3,y:.1})).toBe(false)
  })
  it('distinguishes an unobserved hex from a region with an observed zero',()=>{
    const [a,b]=atlas.regions, rows=regionsIndex(atlas,{regions:{[a.id]:{mapItems:[],casualties:{wardens:0,colonials:0}}}})
    expect(rows.find(r=>r.id===a.id)).toMatchObject({observed:true,owner:null,casualties:{wardens:0,colonials:0}})
    expect(rows.find(r=>r.id===b.id)).toMatchObject({observed:false,owner:null,casualties:undefined})
    expect(readSnapshot({available:false})).toBeNull();expect(()=>readSnapshot({schemaVersion:1,regions:{}})).toThrow()
  })
  it('retains the live projection only for identical layers, not a stale report or a new atlas', () => {
    const cache = new WeakMap(), id = atlas.regions[0].id, at = 1_800_000_000_000
    const rate = { wardens:5, colonials:8, since:at-1_800_000, at }
    const region = { mapItems:[{x:.5,y:.5,iconType:56}], labels:[], casualtiesLastUpdated:at,
      casualties:{wardens:50,colonials:60}, casualtyRate:rate }
    const project = (elapsed, changes = {}, world = atlas) => regionsIndex(world, {
      capturedAt:new Date(at+elapsed).toISOString(), phase:'Conquest', regions:{ [id]:{ ...region,...changes } },
    }, cache)[0]
    const first = project(0)
    expect(first.casualtyRate).toBe(rate)
    expect(project(3000)).toBe(first)
    const expired = project(3_600_001)
    expect(expired.sites).toBe(first.sites)
    expect(expired.casualtyRate).toBeUndefined()
    expect(project(0,{mapItems:[]}).sites).toHaveLength(0)
    expect(project(0,{labels:[{name:'New',x:.4,y:.4}]}).labels[0].name).toBe('New')
    const original = project(0)
    expect(project(0,{}, {...atlas}).sites).not.toBe(original.sites)
  })
  it('accepts only native intervals and rejects malformed, future and stale observations', () => {
    const id = atlas.regions[0].id, at = Date.parse('2026-12-14T09:00:00Z')
    const native = { at, since: at - 1_800_000, wardens: 4, colonials: 0 }
    const report = { ...native, source: 'War API', wardens: 0, colonials: 7 }
    function rate(casualtyRate, reported = report, phase = 'Conquest') {
      return regionsIndex(atlas, { phase, capturedAt: new Date(at).toISOString(), recentRates: { [id]: reported },
        regions: { [id]: { casualties: { wardens: 3, colonials: 8 }, casualtyRate } } })[0].casualtyRate
    }
    expect(rate(native)).toEqual(native)
    const cached = { phase:'Conquest', capturedAt:new Date(at + 299_000).toISOString(),
      regions:{ [id]:{ casualtiesLastUpdated:at, casualties:{wardens:3,colonials:8}, casualtyRate:native } } }
    expect(regionsIndex(atlas, cached)[0].casualtyRate).toEqual(native)
    expect(rate(undefined)).toEqual(report)
    expect(rate(native, report, 'Resistance')).toBeUndefined()
    for (const patch of [{ at: at - 1 }, { since: at - 1_799_999 }, { since: at - 1_800_001 }, { colonials: -1 }, { wardens: null }]) {
      expect(rate({ ...native, ...patch })).toBeUndefined()
    }
    for (const patch of [{ at: at + 1 }, { at: at - 3_600_001 }, { source: 'unknown' }, { source:'FoxholeStats' }]) {
      expect(rate(undefined, { ...report, ...patch })).toBeUndefined()
    }
  })
  it('does not count scorched objectives or assign the whole region to a majority faction',()=>{
    const r=atlas.regions[0],mk=(teamId,flags)=>({teamId,flags,iconType:58,x:.5,y:.5})
    const [hex]=regionsIndex(atlas,{regions:{[r.id]:{mapItems:[mk('WARDENS',17),mk('COLONIALS',1),mk('WARDENS',1),mk('WARDENS',0)]}}})
    expect(hex.counts).toEqual({WARDENS:1,COLONIALS:1,NONE:0});expect(hex.owner).toBeNull();expect(isScorched(hex.sites[0])).toBe(true)
    expect(hex.sites.filter(s=>matchesLayer(s,'victory'))).toHaveLength(3);expect(category(atlas,9999)).toBe('other')
  })
  it('keeps archive search, public markers and the observed score aligned',()=>{
    const rows=regionsIndex(atlas,readSnapshot(archive)), sites=rows.flatMap(r=>r.sites)
    expect(sites).toHaveLength(2642);expect(sites.filter(s=>isVictory(s)&&!isScorched(s))).toHaveLength(43)
    expect(findPlaces(rows,'abandoned ward')[0]).toMatchObject({region:'DeadLandsHex',site:expect.any(Number)})
    expect(findPlaces(rows,'deadlands')[0].name).toBe('Deadlands')
  })
})
