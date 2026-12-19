import { describe, expect, it } from 'vitest'
import { base, createWarApi } from './war-api.mjs'

const minute = 60_000
const start = Date.parse('2026-12-07T10:51:00Z')
const war = { warId: 'native', warNumber: 144, conquestStartTime: start - 180 * minute, requiredVictoryTowns: 31 }
const site = { x: .3, y: .5, iconType: 56, flags: 1, teamId: 'WARDENS' }
const dynamic = 'maps/A/dynamic/public'
const report = 'warReport/A'

function fixture(options = {}) {
  const state = { time: start, war, maps: ['A'], wardens: 10, calls: [], handlers: {}, active: 0, peak: 0 }
  async function fetchImpl(url, opts) {
    expect(url.startsWith(base)).toBe(true)
    expect(opts).toMatchObject({ mode: 'cors', credentials: 'omit', redirect: 'error' })
    expect(opts.headers).toBeUndefined()
    expect(opts.cache).toBeUndefined()
    const path = url.slice(base.length)
    state.calls.push(path)
    state.peak = Math.max(state.peak, ++state.active)
    await Promise.resolve()
    state.active--
    if (state.handlers[path]) return state.handlers[path](opts)
    if (path === 'war') return Response.json(state.war)
    if (path === 'maps') return Response.json(state.maps)
    if (path.endsWith('/static')) return Response.json({ lastUpdated: 1, regionId: 1, mapItems: [site] })
    if (path.endsWith('/dynamic/public')) return Response.json({ lastUpdated: state.time, regionId: 1, mapItems: [] })
    if (path.startsWith('warReport/')) return Response.json({ wardenCasualties: state.wardens, colonialCasualties: 7 })
    throw new Error(path)
  }
  state.refresh = createWarApi({ fetchImpl, now: () => state.time, ...options })
  return state
}

describe('browser War API', () => {
  it('coalesces requests, reuses static layers and checks metadata once a minute', async () => {
    const f = fixture()
    const reference = { shard: 'Able', regions: { A: { mapItems: [{ ...site, name: 'Old Town' }] } } }
    const first = f.refresh({ reference })
    expect(f.refresh()).toBe(first)
    expect(await first).toMatchObject({ anchorMs: war.conquestStartTime, phase: 'Conquest', requiredVictoryTowns: 31,
      regions: { A: { mapItems: [{ ...site, name: 'Old Town' }] } } })
    expect(f.calls.splice(0)).toEqual(['war', 'maps', 'maps/A/static', dynamic, report])
    f.time += 3000
    expect((await f.refresh()).regions.A.mapItems).toEqual([site])
    expect(f.calls.splice(0)).toEqual([dynamic])
    f.time = start + minute
    f.maps = ['HomeRegionW', 'B', 'A']
    expect(Object.keys((await f.refresh()).regions)).toEqual(['A', 'B'])
    expect(f.calls.splice(0)).toEqual(['war', 'maps', 'maps/B/static', dynamic, 'maps/B/dynamic/public', report, 'warReport/B'])
    f.time += 15 * minute
    f.war = { ...war, warId: 'other' }
    expect((await f.refresh()).regions.A.casualtyRate).toBeUndefined()
    expect(f.calls).toContain('maps/A/static')
  })

  it('shares unchanged layers only within a war and checks enriched names independently of labels', async () => {
    const f = fixture()
    f.handlers[dynamic] = () => Response.json({ lastUpdated: f.time, mapItems: [], mapTextItems: [{ text: 'Here', x: .5, y: .5 }] })
    const first = (await f.refresh()).regions.A
    f.time += 3000
    f.wardens++
    const second = (await f.refresh()).regions.A
    expect(second.mapItems).toBe(first.mapItems)
    expect(second.labels).toBe(first.labels)
    expect(second.casualties).toBe(first.casualties)
    expect(second.casualtiesLastUpdated).toBe(start)
    const reference = { shard: 'Able', regions: { A: { mapItems: [{ ...site, name: 'Town' }] } } }
    f.time += 3000
    const named = (await f.refresh({ reference })).regions.A
    expect(named.mapItems).not.toBe(first.mapItems)
    expect(named.labels).toBe(first.labels)
    f.war = { ...war, warId: 'other' }
    f.time += minute
    const rollover = (await f.refresh({ reference })).regions.A
    expect(rollover.mapItems).not.toBe(named.mapItems)
    expect(rollover.labels).not.toBe(named.labels)
  })

  it('keeps co-located distinct markers, deduplicates identical ones and rejects ambiguous names', async () => {
    const f = fixture()
    const port = { ...site, iconType:52 }, label = { x:site.x, y:site.y, text:'Harbor' }
    f.handlers[dynamic] = () => Response.json({lastUpdated:f.time, mapItems:[site,port,{...site,y:.6},port],
      mapTextItems:[label,{...label,text:'Place'},label]})
    const reference = { shard:'Able', regions:{ A:{ mapItems:[
      {...site,name:'Town'}, {...site,name:'Ambiguous',x:site.x+.000009}, {...port,name:'Port'},
    ] } } }
    const {mapItems,labels} = (await f.refresh({reference})).regions.A
    expect(mapItems).toEqual([site,{...port,name:'Port'},{...site,y:.6}])
    expect(labels.map(l => l.name)).toEqual(['Harbor','Place'])
  })

  it('limits fanout and discards a poll crossing a known phase boundary', async () => {
    const f = fixture()
    f.maps = Array.from({ length: 20 }, (_, i) => `A${i}`)
    f.war = { ...war, conquestStartTime: start + 5000 }
    expect((await f.refresh()).anchorMs).toBeNull()
    expect(f.peak).toBe(10)
    f.handlers['maps/A0/dynamic/public'] = () => {
      f.time += 5000
      return Response.json({ lastUpdated:f.time, mapItems:[] })
    }
    await expect(f.refresh()).rejects.toThrow('changed phase')
    expect((await f.refresh()).anchorMs).toBe(start + 5000)
  })

  it('samples every five minutes and rolls exactly 30 minutes independently of the markers', async () => {
    const f = fixture()
    for (let i = 0; i <= 74; i++) {
      f.time = start + i * minute
      f.wardens = 10 + i
      const { casualtyRate, casualtiesLastUpdated, casualties } = (await f.refresh()).regions.A
      const taken = i - i % 5
      expect(casualtiesLastUpdated).toBe(start + taken * minute)
      expect(casualties.wardens).toBe(10 + taken)
      if (i < 30) expect(casualtyRate).toBeUndefined()
      else expect(casualtyRate).toEqual({ since:start + (taken - 30) * minute, at:casualtiesLastUpdated, wardens:60, colonials:0 })
    }
    expect(f.calls.filter(p => p === report)).toHaveLength(15)
    expect(f.calls.filter(p => p === dynamic)).toHaveLength(75)
    f.time += minute
    f.wardens = 45
    expect((await f.refresh()).regions.A.casualtyRate).toBeUndefined()
    f.time += 5 * minute
    f.wardens = 100
    expect((await f.refresh()).regions.A.casualtyRate).toBeUndefined()
    f.time += 61 * minute
    expect((await f.refresh()).regions.A.casualtyRate).toBeUndefined()
  })

  const sample = (age, w = 3, c = 7) => ({ at:start - age * minute, regions:{ A:[w,c] } })
  const seed = { warId:war.warId, warNumber:war.warNumber, anchorMs:war.conquestStartTime, samples:[sample(35,0,0),sample(30,3,0),sample(20,3,0),sample(10,3,7)] }
  it('preserves the two-hour event seed across marker polls without extending the rate window', async () => {
    const f = fixture()
    const samples = [sample(90,0,0), sample(60,0,0)]
    const first = await f.refresh({casualtyHistory:{...seed,samples}})
    expect(first.reportSeed).toEqual(samples)
    expect(first.regions.A.casualtyRate).toBeUndefined()
    f.time += 3000
    expect((await f.refresh()).reportSeed).toBe(first.reportSeed)
  })
  it('uses the scheduled Able counters at startup or after a late response without retiming or replacing totals', async () => {
    for (const late of [false, true]) {
      const f = fixture()
      if (late) { await f.refresh(); f.time += 3000 }
      const row = (await f.refresh({ casualtyHistory:seed })).regions.A
      expect(row.casualtyRate).toEqual({ since:start - 30 * minute, at:start, wardens:24, colonials:12 })
      expect(row.casualties).toEqual({ wardens:10, colonials:7 })
      expect(f.calls.filter(p => p === report)).toHaveLength(1)
    }
  })

  it('weights the oldest ten minutes once, ignores older activity and splits off-clock reports at each boundary', async () => {
    const rate = async samples => (await fixture().refresh({casualtyHistory:{...seed,samples}})).regions.A.casualtyRate
    expect(await rate([sample(35,0,0),sample(30,3),sample(20,10),sample(10,10)])).toMatchObject({wardens:6,colonials:0})
    // Half of the first delta lies outside the window. Later deltas straddle 20 and 10 minutes.
    expect(await rate([sample(33,0,0),sample(27,4,0),sample(13,4,7),sample(7,10,7)]))
      .toEqual({since:start - 30 * minute,at:start,wardens:17,colonials:9})
    expect(await rate([sample(35),sample(15)])).toBeUndefined()
  })

  it('ignores mismatched history, missing regions, malformed counters and intervening resets', async () => {
    for (const patch of [{ warId:'other' }, { warNumber:143 }, { anchorMs:seed.anchorMs - 1 },
      { samples:[sample(20),sample(40)] }, { samples:[sample(65),sample(-1)] }, { samples:[sample(40,3,-1)] },
      { samples:[sample(30,7),sample(10,6)] }, { samples:[sample(30),{at:start-minute,regions:{}}] }]) {
      const row = (await fixture().refresh({casualtyHistory:{...seed,...patch}})).regions.A
      expect(row.casualtyRate).toBeUndefined()
    }
  })

  it('keeps a recent native seed until the minimum comparison interval is reached', async () => {
    const baseline = await fixture().refresh()
    const f = fixture()
    f.time += 25 * minute
    f.wardens += 10
    expect((await f.refresh({ baseline })).regions.A.casualtyRate).toBeUndefined()
    f.time += 5 * minute
    expect((await f.refresh()).regions.A.casualtyRate).toEqual({ since:start, at:f.time, wardens:17, colonials:0 })
  })

  it('uses a validated same-war baseline for counters only, never rates or names alone', async () => {
    const baseline = await fixture().refresh()
    baseline.regions.A.casualtyRate = { wardens: 999, colonials: 999 }
    const warm = async (patch, age = 30 * minute) => {
      const f = fixture()
      f.time += age
      f.wardens += 10
      return (await f.refresh({ baseline: { ...baseline, ...patch }, reference: baseline })).regions.A.casualtyRate
    }
    expect(await warm()).toEqual({ since: start, at: start + 30 * minute, wardens: 20, colonials: 0 })
    for (const patch of [{ source: 'FoxholeStats' }, { warId: 'other' }, { phase: 'Resistance' },
      { regions: { ...baseline.regions, B: {} } }, { shard: 'Charlie' }, { schemaVersion: 2 }]) {
      expect(await warm(patch)).toBeUndefined()
    }
    expect(await warm({}, 30 * minute - 1)).toBeUndefined()
    expect(await warm({}, 30 * minute + 1)).toBeUndefined()
  })

  it('rejects invalid layers, HTTP errors and cancelled requests and can retry', async () => {
    const f = fixture({ requestTimeoutMs: 40 })
    f.handlers[dynamic] = () => Response.json({ lastUpdated: 0, mapItems: [{ ...site, x: -1 }] })
    await expect(f.refresh()).rejects.toThrow('map item fields')
    f.handlers[dynamic] = () => new Response(null, { status: 503 })
    await expect(f.refresh()).rejects.toThrow('HTTP 503')
    const controller = new AbortController()
    f.handlers[dynamic] = ({ signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      controller.abort()
    })
    await expect(f.refresh({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    await expect(f.refresh()).rejects.toMatchObject({ name: 'TimeoutError' })
    delete f.handlers[dynamic]
    expect((await f.refresh()).warId).toBe(war.warId)
  })
})
