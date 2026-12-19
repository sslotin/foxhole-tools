// One-time WC143 import. Offline by default; --refresh collects a new batch
// without mutating the pinned pages, the dev service or its caches.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { chartIdentity, parsePage, statsPage, validRegionName } from '../../build/live-charts.mjs'
import { recoverWindow } from './replay-wc143-recovery.mjs'

const cache = 'tmp/war-independent/archive'
const destination = 'public/replay/frozen'
const id = 'able-143'
const read = path => readFileSync(path, 'utf8')
const json = path => JSON.parse(read(path))
const write = (path, data) => writeFileSync(path, JSON.stringify(data) + '\n')

function checkWar(war) {
  assert.equal(war.warNumber, 143)
  assert.equal(war.warId, 'b5dc2157-a68f-4663-b7d8-568db62aec38')
  assert.equal(war.conquestStartTime, 1796666472544)
  assert.equal(war.winner, 'NONE')
  assert.equal(war.conquestEndTime, null)
  assert.equal(war.resistanceStartTime, null)
}

function roster(names) {
  assert.equal(names.length, 53)
  assert.equal(new Set(names).size, names.length)
  assert(names.every(validRegionName))
  return names.sort()
}

async function retry(load) {
  for (let attempt = 0; ; attempt++) {
    try { return await load() } catch (error) {
      if (attempt === 2) throw error
      await delay(1500 * (attempt + 1))
    }
  }
}

async function download() {
  mkdirSync(cache, { recursive:true })
  const dir = mkdtempSync(`${cache}/${id}-`)
  const native = (endpoint, file) => retry(async () => {
    const response = await fetch(`https://war-service-live.foxholeservices.com/api/worldconquest/${endpoint}`,
      { signal:AbortSignal.timeout(10_000), redirect:'error' })
    assert(response.ok, `${endpoint}: ${response.status}`)
    const data = await response.json()
    write(`${dir}/${file}.json`, data)
    return data
  })
  checkWar(await native('war', 'war'))
  const queue = roster(await native('maps', 'maps'))
  const page = region => retry(async () => {
    const html = await statsPage(region, AbortSignal.timeout(12_000))
    assert(html, `Missing chart: ${region ?? 'world'}`)
    writeFileSync(`${dir}/${region ?? 'world'}.html`, html)
  })
  await page(null)
  async function worker() {
    while (queue.length) {
      await page(queue.shift())
      await delay(400)
    }
  }
  await Promise.all([worker(), worker(), worker()])
  await native('maps', 'maps-final')
  await native('war', 'final')
  writeFileSync(`${dir}/capturedAt.txt`, new Date().toISOString())
  return dir
}

function freeze(dir) {
  const war = json(`${dir}/war.json`)
  checkWar(war)
  checkWar(json(`${dir}/final.json`))
  const regions = roster(json(`${dir}/maps.json`))
  assert.deepEqual(roster(json(`${dir}/maps-final.json`)), regions)
  const snapshot = { ...war, shard:'Able', phase:'Conquest', capturedAt:read(`${dir}/capturedAt.txt`).trim(),
    regions:Object.fromEntries(regions.map(name => [name, {}])) }
  const identity = chartIdentity(snapshot, war.conquestStartTime)
  assert(identity)
  const parse = region => {
    const name = region ?? 'world'
    const data = parsePage(read(`${dir}/${name}.html`), snapshot, identity, region, { requireHistory:true })
    assert(data, `Unverified chart: ${name}`)
    return data
  }
  const { charts:world } = parse(null)
  // The download clock is only an upper bound. Never extend the replay to
  // the fetch time or treat an unobserved half hour as a report.
  const endAt = Math.max(world.graph.at(-1)[0], world.map.at(-1)[0], world.storage.at(-1)?.[0] ?? 0)
  identity.capturedAt = world.capturedAt = new Date(endAt * 1000).toISOString()
  const overview = { ...identity, pending:false, regions:{} }
  const files = { world, overview }
  const sums = world.graph.map(([t]) => [t, 0, 0, 0, 0, 0, 0])
  for (const region of regions) {
    const { charts, activity } = parse(region)
    files[region] = charts
    overview.regions[region] = activity
    assert.equal(charts.graph.length, sums.length, `Incomplete chart: ${region}`)
    for (const [i, row] of charts.graph.entries()) {
      assert.equal(row[0], sums[i][0], `Mismatched timestamp: ${region}`)
      for (let j = 1; j < row.length; j++) {
        assert.notEqual(row[j], null, `Missing observation: ${region} at ${row[0]}`)
        sums[i][j] += row[j]
      }
    }
  }
  for (const [i, row] of sums.entries()) assert.deepEqual(row, world.graph[i], `Regional totals disagree at ${row[0]}`)
  recoverWindow(files,regions)
  const entry = { id, war:war.warNumber, shard:'able', warId:war.warId, anchorMs:identity.anchorMs,
    startAt:identity.start, endAt, regions }
  const path = `${destination}/manifest.json`
  const manifest = existsSync(path) ? json(path) : { schemaVersion:1, wars:[] }
  assert.equal(manifest.schemaVersion, 1)
  const previous = manifest.wars.find(item => item.id === id)
  if (previous) {
    assert.equal(previous.warId, entry.warId)
    assert(previous.endAt <= endAt, 'Refusing to shorten a published prefix')
    Object.assign(previous, entry)
  } else manifest.wars.push(entry)
  mkdirSync(`${destination}/${id}`, { recursive:true })
  for (const [name, data] of Object.entries(files)) write(`${destination}/${id}/${name}.json`, data)
  write(path, manifest)
  console.log(`${id} through ${identity.capturedAt}: ${regions.length} regions × ${world.graph.length} reports, ${world.map.length} changes, ${world.storage.length} storage`)
}

const args = process.argv.slice(2)
assert(!args.length || (args.length === 1 && args[0] === '--refresh'), 'Expected only optional --refresh')
const pointer = `${cache}/latest.txt`
const dir = args.length ? await download() : existsSync(pointer) ? read(pointer).trim() : cache
freeze(dir)
if (args.length) writeFileSync(pointer, dir)
