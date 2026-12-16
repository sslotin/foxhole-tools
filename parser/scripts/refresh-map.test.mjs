import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { carrySiteNames, refreshMap } from './refresh-map.mjs'

const source = 'https://war-service-live.foxholeservices.com/api'
const base = `${source}/worldconquest/`
const initialTime = Date.parse('2026-12-07T10:51:00Z')
const war = { warId: 'test-war', warNumber: 144, conquestStartTime: initialTime - 1000, conquestEndTime: null }
const marker = { x: 0.255555599, y: 0.49, iconType: 34, teamId: 'NONE', flags: 4 }
const claimed = { ...marker, teamId: 'WARDENS', flags: 0x21 }
const town = { text: 'Abandoned Ward', x: 0.255, y: 0.45, mapMarkerType: 'Major' }
const report = { wardenCasualties: 0, colonialCasualties: 25, dayOfWar: 2, totalEnlistments: 31 }
const paths = {
  static: 'maps/DeadLandsHex/static', dynamic: 'maps/DeadLandsHex/dynamic/public', report: 'warReport/DeadLandsHex',
}
const json = (body, headers) => Response.json(body, { headers })
const notModified = headers => new Response(null, { status: 304, headers })

let directory, outputDir, cacheDir, time, live, cache
beforeEach(async () => {
  const tmp = fileURLToPath(new URL('../../tmp/vp/native/', import.meta.url))
  await mkdir(tmp, { recursive: true })
  directory = await mkdtemp(join(tmp, 'refresh-map-test-'))
  outputDir = join(directory, 'map')
  cacheDir = join(directory, 'cache')
  live = join(outputDir, 'live.json')
  cache = join(cacheDir, 'able-v1.json')
  time = initialTime
})
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

function mock(overrides = {}) {
  const calls = []
  const fetchImpl = async (url, opts) => {
    expect(url.startsWith(base)).toBe(true)
    expect(opts.redirect).toBe('error')
    const path = url.slice(base.length)
    calls.push({ path, ...opts })
    if (Object.hasOwn(overrides, path)) {
      const responder = overrides[path]
      return typeof responder === 'function' ? responder(opts, calls) : json(responder)
    }
    if (path === 'war') return json(war, { etag: 'W/"war-144"' })
    if (path === 'maps') return json(['HomeRegionC', 'DeadLandsHex', 'HomeRegionW'])
    if (/^maps\/\w+\/static$/.test(path)) return json({ regionId: 2, mapItems: [marker], mapTextItems: [town], lastUpdated: initialTime - 1000 })
    if (/^maps\/\w+\/dynamic\/public$/.test(path)) return json({ regionId: 2, mapItems: [marker, claimed], lastUpdated: initialTime - 200 })
    if (/^warReport\/\w+$/.test(path)) return json(report)
    throw new Error(`unexpected API call: ${path}`)
  }
  return { calls, run: opts => refreshMap({ outputDir, cacheDir, now: () => time, fetchImpl, ...opts }) }
}

async function previous() {
  await mkdir(outputDir, { recursive: true })
  await writeFile(live, '{"previous":true}\n')
}

async function expectUntouched() {
  expect(await readFile(live, 'utf8')).toBe('{"previous":true}\n')
  expect(await readdir(outputDir)).toEqual(['live.json'])
  await expect(readFile(cache)).rejects.toMatchObject({ code: 'ENOENT' })
}

it('keeps the Vite history capture marker-only, even after a full publish', async () => {
  const full = await mock().run()
  const local = mock()
  time += 30 * 60_000
  const capture = await local.run({ includeReports:false })
  expect(local.calls.some(call => call.path.startsWith('warReport/'))).toBe(false)
  const { casualties, ...markers } = full.regions.DeadLandsHex
  expect(casualties).toBeDefined()
  expect(capture.regions.DeadLandsHex).toEqual(markers)
  expect(JSON.parse(await readFile(live,'utf8')).regions).toEqual(capture.regions)
  expect(await readFile(cache,'utf8')).not.toContain('warReport/')
})

it('borrows only a unique coincident name, never the older tier, faction or neighboring label', () => {
  const base = { ...marker, iconType: 57, teamId: 'COLONIALS', flags: 1 }
  const reference = { shard: 'Able', regions: { DeadLandsHex: { mapItems: [{ ...base, iconType: 56, teamId: 'WARDENS', flags: 8, name: 'Test Town Base T1' }] } } }
  const snapshot = { shard: 'Able', regions: { DeadLandsHex: { mapItems: [base, { ...base, x: base.x + .01 }] } } }
  carrySiteNames(snapshot, reference)
  expect(base).toMatchObject({ name: 'Test Town Base T2', iconType: 57, teamId: 'COLONIALS', flags: 1 })
  expect(snapshot.regions.DeadLandsHex.mapItems[1].name).toBeUndefined()
})

describe('public Able map collector', () => {
  it('publishes the compact normalized layers, with an exact-marker dedupe and no derived scores', async () => {
    const { run, calls } = mock()
    const snapshot = await run()
    expect(snapshot).toEqual({
      schemaVersion: 1, shard: 'Able', warId: war.warId, warNumber: 144, phase: 'Conquest', capturedAt: new Date(initialTime).toISOString(), source,
      regions: { DeadLandsHex: {
        mapItems: [marker, claimed], labels: [{ name: town.text, x: town.x, y: town.y }],
        casualties: { wardens: 0, colonials: 25 }, lastUpdated: initialTime - 200,
      } },
    })
    expect(await readFile(live, 'utf8')).toBe(JSON.stringify(snapshot))
    expect(await readdir(outputDir)).toEqual(['live.json'])
    expect(calls.map(call => call.path)).toEqual(['war', 'maps', paths.static, paths.dynamic, paths.report, 'war'])
    expect(calls.at(-1).headers).toMatchObject({ 'If-None-Match': 'W/"war-144"', 'Cache-Control': 'no-cache' })
  })

  it('publishes the final war requirement and only explicit dynamic scorch counts', async () => {
    const { run } = mock({
      war: (_, calls) => json({ ...war, requiredVictoryTowns: calls.length === 1 ? 30 : 32, shortRequiredVictoryTowns: 20 }),
      maps: ['DeadLandsHex', 'FishermansRowHex'],
      [paths.dynamic]: { lastUpdated: 1, mapItems: [], scorchedVictoryTowns: 0 },
      'maps/FishermansRowHex/static': { lastUpdated: 0, scorchedVictoryTowns: 7 },
    })
    const snapshot = await run()
    const published = JSON.parse(await readFile(live, 'utf8'))
    expect(published).toEqual(snapshot)
    expect(published.requiredVictoryTowns).toBe(32)
    expect(published).not.toHaveProperty('shortRequiredVictoryTowns')
    expect(published.regions.DeadLandsHex.scorchedVictoryTowns).toBe(0)
    expect(published.regions.FishermansRowHex).not.toHaveProperty('scorchedVictoryTowns')
  })

  it.each([null, -1, 1.5, '2', false, Number.MAX_SAFE_INTEGER + 1])('omits invalid optional victory counts (%j)', async value => {
    const { run } = mock({
      war: { ...war, requiredVictoryTowns: value },
      [paths.dynamic]: { lastUpdated: 1, mapItems: [], scorchedVictoryTowns: value },
    })
    const snapshot = await run()
    expect(snapshot).not.toHaveProperty('requiredVictoryTowns')
    expect(snapshot.regions.DeadLandsHex).not.toHaveProperty('scorchedVictoryTowns')
  })

  it('omits a zero war requirement and keeps a legacy dynamic ETag usable', async () => {
    const fake = mock({
      war: { ...war, requiredVictoryTowns: 0 },
      [paths.dynamic]: ({ headers }) => headers['If-None-Match'] ? notModified() : json({ lastUpdated: 1, mapItems: [] }, { etag: '"legacy"' }),
    })
    await fake.run()
    time += 3_000
    const snapshot = await fake.run()
    expect(fake.calls.filter(call => call.path === paths.dynamic).map(call => call.headers['If-None-Match'])).toEqual([undefined, '"legacy"'])
    expect(snapshot).not.toHaveProperty('requiredVictoryTowns')
    expect(snapshot.regions.DeadLandsHex).not.toHaveProperty('scorchedVictoryTowns')
  })

  it('omits a previously known scorch count when a new dynamic response lacks it', async () => {
    const fake = mock({
      [paths.dynamic]: () => json({ lastUpdated: time, mapItems: [], ...(time === initialTime && { scorchedVictoryTowns: 1 }) }),
    })
    expect((await fake.run()).regions.DeadLandsHex.scorchedVictoryTowns).toBe(1)
    time += 3_000
    expect((await fake.run()).regions.DeadLandsHex).not.toHaveProperty('scorchedVictoryTowns')
  })

  it('omits off-frame neighboring labels without discarding the official capture', async () => {
    const { run } = mock({ [paths.static]: { lastUpdated: 0, mapTextItems: [town, { text: 'Whispering Gulch', x: 0.49615, y: 1.04493 }] } })
    const snapshot = await run()
    expect(snapshot.regions.DeadLandsHex.labels).toEqual([{ name: town.text, x: town.x, y: town.y }])
  })

  it.each([
    [null, null, null, 'Pre-war'],
    [initialTime + 1, null, undefined, 'Pre-war'],
    [initialTime - 1000, initialTime - 500, initialTime - 250, 'Resistance'],
    [initialTime - 1000, initialTime - 500, null, undefined],
    [undefined, undefined, undefined, undefined],
  ])('normalizes optional war phase (%s, %s, %s)', async (conquestStartTime, conquestEndTime, resistanceStartTime, phase) => {
    const { run } = mock({ war: { warId: war.warId, warNumber: war.warNumber, conquestStartTime, conquestEndTime, resistanceStartTime },
      [paths.static]: { mapTextItems: [town], lastUpdated: 0 },
      [paths.dynamic]: { mapItems: [], lastUpdated: 1 },
    })
    const snapshot = await run()
    expect(snapshot.phase).toBe(phase)
    expect(Object.hasOwn(snapshot, 'phase')).toBe(phase !== undefined)
    expect(snapshot.regions.DeadLandsHex).toMatchObject({ mapItems: [], lastUpdated: 1 })
  })

  it('reuses fresh static/maps data; revalidates expired ETags without using stale data on errors', async () => {
    let dynamicCalls = 0
    const fake = mock({
      [paths.dynamic]: ({ headers }) => {
        dynamicCalls++
        if (dynamicCalls === 1) return json({ mapItems: [claimed], lastUpdated: initialTime, scorchedVictoryTowns: 2 },
          { etag: '"public-1"', 'cache-control': 'public, max-age=10', age: '5' })
        expect(headers['If-None-Match']).toBe('"public-1"')
        if (dynamicCalls === 2) return notModified()
        return new Response('unavailable', { status: 503 })
      },
    })
    await fake.run()
    time += 4_999
    expect((await fake.run()).regions.DeadLandsHex.scorchedVictoryTowns).toBe(2)
    expect(dynamicCalls).toBe(1)
    time++
    const snapshot = await fake.run()
    expect(dynamicCalls).toBe(2)
    expect(fake.calls.filter(call => call.path === paths.static)).toHaveLength(1)
    expect(fake.calls.filter(call => call.path === 'maps')).toHaveLength(1)
    expect(snapshot.regions.DeadLandsHex.mapItems).toEqual([marker, claimed])
    expect(snapshot.regions.DeadLandsHex.scorchedVictoryTowns).toBe(2)
    time += 10_000
    await expect(fake.run()).rejects.toThrow('HTTP 503')
    expect(await readFile(live, 'utf8')).toBe(JSON.stringify(snapshot))
  })

  it('honors no-cache and can finish a crawl with a conditional war bookend', async () => {
    const fake = mock({
      war: ({ headers }) => headers['If-None-Match'] ? notModified() : json({ ...war, requiredVictoryTowns: 32 }, { etag: '"war"' }),
      [paths.static]: ({ headers }) => headers['If-None-Match'] ? notModified() : json({ lastUpdated: 7 },
        { etag: '"static"', 'cache-control': 'no-cache' }),
    })
    expect((await fake.run()).requiredVictoryTowns).toBe(32)
    expect((await fake.run()).requiredVictoryTowns).toBe(32)
    const staticCalls = fake.calls.filter(call => call.path === paths.static)
    expect(staticCalls.map(call => call.headers['If-None-Match'])).toEqual([undefined, '"static"'])
  })

  it('does not reuse validators across war numbers, or persist explicitly non-cacheable payloads', async () => {
    const first = mock({ [paths.report]: () => json(report, { 'cache-control': 'no-store', etag: '"r1"' }) })
    await first.run()
    await first.run()
    expect(first.calls.filter(call => call.path === paths.report).map(call => call.headers['If-None-Match'])).toEqual([undefined, undefined])
    expect(Object.hasOwn(JSON.parse(await readFile(cache, 'utf8')).entries, paths.report)).toBe(false)
    const second = mock({ war: { ...war, warNumber: 145 } })
    await second.run()
    expect(second.calls.map(call => call.path)).toEqual(['war', 'maps', paths.static, paths.dynamic, paths.report, 'war'])
  })

  it('bounds region fanout and emits stable region ordering', async () => {
    const names = ['EHex', 'CHex', 'BHex', 'DHex', 'AHex', 'FHex']
    let active = 0, peak = 0
    const mapReplies = Object.fromEntries(names.map(name => [`maps/${name}/static`, async () => {
      peak = Math.max(peak, ++active)
      await new Promise(resolve => setTimeout(resolve, 5))
      active--
      return json({ lastUpdated: 0 })
    }]))
    const { run } = mock({ maps: names, ...mapReplies })
    expect(Object.keys((await run()).regions)).toEqual([...names].sort())
    expect(peak).toBe(4)
  })

  it.each([
    ['HTTP error', { war: () => new Response(null, { status: 503 }) }, 'war: HTTP 503'],
    ['missing maps', { maps: ['HomeRegionW', 'HomeRegionC'] }, 'empty active map list'],
    ['non-map path', { maps: ['../war'] }, 'invalid map name'],
    ['missing dynamic markers', { [paths.dynamic]: { lastUpdated: 1 } }, 'invalid mapItems'],
    ['invalid coordinate', { [paths.dynamic]: { mapItems: [{ ...marker, x: 2 }], lastUpdated: 1 } }, 'invalid map item fields'],
    ['mismatched region', { [paths.dynamic]: { regionId: 1, mapItems: [], lastUpdated: 1 } }, 'regionId mismatch'],
    ['missing casualty counts', { [paths.report]: { wardenCasualties: 10 } }, 'invalid war report casualties'],
    ['unexpected 304', { [paths.report]: () => notModified() }, 'HTTP 304'],
    ['bad JSON', { [paths.report]: () => new Response('<html>') }, 'warReport/DeadLandsHex:'],
    ['rollover', { war: (_, calls) => json(calls.length === 1 ? war : { ...war, warId: 'another-war' }) }, 'War rolled over'],
    ['phase boundary', { war: (_, calls) => {
      if (calls.length > 1) time += 2
      return json({ ...war, conquestStartTime: initialTime + 1 })
    } }, 'changed phase'],
  ])('leaves a good previous snapshot alone on %s', async (_, overrides, error) => {
    await previous()
    const { run } = mock(overrides)
    await expect(run()).rejects.toThrow(error)
    await expectUntouched()
  })

  it('aborts a timed-out request and keeps the previous snapshot', async () => {
    await previous()
    const { run } = mock({ [paths.dynamic]: ({ signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    }) })
    await expect(run({ requestTimeoutMs: 30 })).rejects.toThrow(/dynamic\/public: .*timeout/i)
    await expectUntouched()
  })
})

const warden = 'WARDENS', colonial = 'COLONIALS'
const baseAt = (x, teamId, options) => ({ x, y: 0.6, iconType: 56, flags: 1, teamId, ...options })
const oneDay = 86_400_000

function ownershipMock(state) {
  const overrides = {
    war: () => json(state.war ?? war),
    maps: ['DeadLandsHex', 'FishermansRowHex'],
  }
  for (const [region, field] of [['DeadLandsHex', 'deadlands'], ['FishermansRowHex', 'fishermans']]) {
    overrides[`maps/${region}/dynamic/public`] = () => json({
      lastUpdated: state.updated ?? initialTime - 300,
      mapItems: state[field] ?? [],
    }, { 'cache-control': 'no-store' })
  }
  return mock(overrides)
}

describe('recent observed ownership changes', () => {
  it('can compare marker-only Vite captures without treating them as casualty samples', async () => {
    const state = { deadlands:[baseAt(0.1,warden)] }
    const { run } = ownershipMock(state)
    await run({ includeReports:false })
    state.deadlands = [baseAt(0.1,colonial)]
    time += 30 * 60_000
    const result = await run({ includeReports:false })
    expect(result.changes).toMatchObject([{ fromTeamId:warden, teamId:colonial }])
    time += 30 * 60_000
    expect((await run()).regions.DeadLandsHex.casualtyRate).toBeUndefined()
  })

  it('uses exact region/coords and faction flags, not array order, icon tier, labels, or upstream update times', async () => {
    const xs = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.93, 0.95]
    const state = {
      deadlands: xs.map(x => baseAt(x, warden)),
      fishermans: [baseAt(0.99, warden)],
    }
    state.deadlands[3].teamId = 'NONE'
    state.deadlands[4].flags |= 0x04
    state.deadlands[5].flags |= 0x10
    state.deadlands[6].iconType = 34
    state.deadlands.push(baseAt(0.8, colonial, { iconType: 57 }))
    const { run, calls } = ownershipMock(state)
    expect((await run()).changes).toBeUndefined()
    state.deadlands = [
      baseAt(0.99, colonial), // Same point but was in a different region.
      baseAt(0.1, colonial, { iconType: 58 }),
      baseAt(0.2000000001, colonial),
      baseAt(0.3, warden),
      ...[0.4, 0.5, 0.6, 0.7, 0.8].map(x => baseAt(x, colonial)),
      baseAt(0.9, colonial), baseAt(0.9, colonial, { iconType: 57, flags: 0x04 }),
      baseAt(0.93, colonial, { flags: 0x10 }),
      baseAt(0.95, colonial, { flags: 0x04 }),
    ]
    state.fishermans = [baseAt(0.99, colonial, { iconType: 45 })]
    state.updated = initialTime + 250
    time += 4_000
    const result = await run()
    expect(result.changes).toEqual([
      { region: 'DeadLandsHex', iconType: 58, x: 0.1, y: 0.6, teamId: colonial, fromTeamId: warden, at: time, since: initialTime, kind: 'observed' },
      { region: 'FishermansRowHex', iconType: 45, x: 0.99, y: 0.6, teamId: colonial, fromTeamId: warden, at: time, since: initialTime, kind: 'observed' },
    ])
    expect(JSON.parse(await readFile(live, 'utf8')).changes).toEqual(result.changes)
    expect(calls.map(call => call.path)).toEqual([
      'war', 'maps', paths.static, 'maps/FishermansRowHex/static', paths.dynamic, 'maps/FishermansRowHex/dynamic/public',
      paths.report, 'warReport/FishermansRowHex', 'war',
      'war', paths.dynamic, 'maps/FishermansRowHex/dynamic/public', paths.report, 'warReport/FishermansRowHex', 'war',
    ])
  })

  it('keeps at most 24 observations, preserves their windows, and ages out old observations', async () => {
    const state = { deadlands: Array.from({ length: 28 }, (_, i) => baseAt(i / 100, warden)) }
    const { run } = ownershipMock(state)
    await run()
    time += 4_000
    state.deadlands = state.deadlands.map(item => ({ ...item, teamId: colonial }))
    const first = await run()
    expect(first.changes).toHaveLength(24)
    expect(first.changes.every(item => item.at === initialTime + 4_000 && item.since === initialTime)).toBe(true)
    time += 4_000
    state.deadlands[0].teamId = warden
    const second = await run()
    expect(second.changes).toHaveLength(24)
    expect(second.changes[0]).toMatchObject({ at: initialTime + 8_000, since: initialTime + 4_000, teamId: warden, fromTeamId: colonial })
    expect(second.changes.slice(1).every(item => item.at === initialTime + 4_000)).toBe(true)
    time += oneDay - 3_999
    expect((await run()).changes).toEqual(second.changes.slice(0, 1))
    time += 4_000
    expect((await run()).changes).toBeUndefined()
  })

  it.each(['war id', 'war number', 'missing war id', 'old', 'future', 'malformed', 'corrupt base fields'])('drops history for a prior snapshot that is %s', async which => {
    const state = { deadlands: [baseAt(0.1, warden)] }
    const { run } = ownershipMock(state)
    await run()
    time += 1_000
    state.deadlands = [baseAt(0.1, colonial)]
    const previous = await run()
    expect(previous.changes).toHaveLength(1)
    time += 1_000
    state.deadlands = [baseAt(0.1, warden)]
    if (which === 'war id') state.war = { ...war, warId: 'different' }
    if (which === 'war number') state.war = { ...war, warNumber: 145 }
    if (which === 'missing war id') delete previous.warId
    if (which === 'old') time += oneDay
    if (which === 'future') time = initialTime + 500
    if (which === 'corrupt base fields') previous.regions.DeadLandsHex.mapItems[1].flags = '0x1'
    await writeFile(live, which === 'malformed' ? '{' : JSON.stringify(previous))
    expect((await run()).changes).toBeUndefined()
  })
})

it('uses only comparable same-war snapshots for deaths/hour', async () => {
  const { run } = mock({[paths.report]: () => json(report)})
  await run()
  time += 30 * 60_000
  const more = mock({[paths.report]: () => json({ ...report, wardenCasualties: 20, colonialCasualties: 28 })})
  const second = await more.run()
  expect(second.regions.DeadLandsHex.casualtyRate).toEqual({since:initialTime, at:time, wardens:40,colonials:6})
  const reset = mock({[paths.report]: () => json(report)})
  time += 60 * 60_000
  expect((await reset.run()).regions.DeadLandsHex.casualtyRate).toBeUndefined()
  time += 2 * 60 * 60_000 + 1
  expect((await reset.run()).regions.DeadLandsHex.casualtyRate).toBeUndefined()
})
