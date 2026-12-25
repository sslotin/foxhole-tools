import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'
import recovery from './replay-wc143-recovery.json' with { type:'json' }
import { readWar, mapAt } from '../../src/war-replay/model.mjs'
import { siteEvents } from '../../src/war-replay/important-events.mjs'

const read = name => JSON.parse(readFileSync(new URL(`../../public/replay/frozen/${name}.json`, import.meta.url)))
const war = read('manifest').wars.find(w => w.id === 'able-143')
const world = read(`${war.id}/world`)

function checkIdentity(data) {
  assert.equal(data.source, 'FoxholeStats')
  assert.equal(data.shard.toLowerCase(), war.shard)
  assert.equal(data.warNumber, war.war)
  assert.equal(data.warId, war.warId)
  assert.equal(data.anchorMs, war.anchorMs)
  assert.equal(data.start, war.startAt)
  assert.equal(Date.parse(data.capturedAt), war.endAt * 1000)
}

test('recovers the Dec 17 outage from independent observations, not synthetic totals', () => {
  checkIdentity(world)
  assert.equal(war.startAt, Math.ceil(war.anchorMs / 1000))
  assert.equal(world.graph[0][0], 1796667182)
  assert.equal(world.graph[585][0], 1797693482)
  assert.equal(world.graph.at(-1)[0], 1797704342)
  assert.equal(war.endAt, 1797705181)
  const before = world.graph.findIndex(([t]) => t === Date.parse('2026-12-17T17:55:02Z') / 1000)
  assert(before >= 0)
  assert.equal(world.graph[before + 29][0], Date.parse('2026-12-17T22:30:03Z') / 1000)
  assert.deepEqual(world.graph.slice(before+1,before+29),recovery.polls.map(([t,w,c,wd,cd])=>[t,w,c,2*wd,2*cd,null,null]))
  assert.deepEqual(world.recovery,{source:'WCSitrep',first:1797530402,last:1797546601})
  for (const events of [world.map, world.storage]) {
    let last = war.startAt
    for (const [t, site] of events) {
      assert(t >= last && t <= war.endAt)
      assert(war.regions.includes(world.regions[world.sites[site].region].id))
      last = t
    }
  }
  assert.equal(world.map.length,1666)
  const data = readWar({ ...world, ...war, regions:world.regions, schemaVersion:1 },war)
  const events = siteEvents(data.sites,world.storage)
  const [start,end] = recovery.bounds
  const changes = world.map.filter(([t])=>t>start && t<=end)
  assert.equal(changes.length,34)
  assert(!changes.some(([t])=>t===end))
  assert.equal(new Set(changes.map(r=>r[1])).size,13)
  assert.equal(events.find(e=>e.name==='Azmar' && e.icon===33).t, Date.parse('2026-12-17T21:10:02Z')/1000)
  const wash = mapAt(data.sites,end).get('DrownedValeHex').sites.find(s=>s.name==='The Wash')
  assert.equal(wash.owner,null)
  assert.equal(wash.lastOwner,'WARDENS')
  assert.equal(events.filter(e=>e.name==='Eastmarch' && e.t>start && e.t<end).length,2)
})

test('frozen completions include only named refineries with a dated uninterrupted town hold', () => {
  assert.equal(world.storage.filter(row => row[2] !== 17).length, 40)
  const refineries = []
  for (const [t, id, icon, team, taken] of world.storage) {
    const hold = world.map.filter(([time, site]) => site === id && time >= taken && time <= t)
    assert.equal(hold[0]?.[0], taken)
    assert(hold.every(row => row[2] === team))
    if (icon !== 17) continue
    const site = world.sites[id]
    assert.equal(site.kind, 'town')
    refineries.push([world.regions[site.region].id, site.name, team, taken, t])
  }
  assert.deepEqual(refineries, [
    ['PipersEnclaveHex', "Pan's Villa", 'COLONIALS', 1796786942, 1796874721],
    ['OlavisWakeHex', 'Koskinla', 'WARDENS', 1796976602, 1797114302],
  ])
})

test('all regional controls sum to world; no per-hex casualties are inferred from world rates', () => {
  const overview = read(`${war.id}/overview`)
  checkIdentity(overview)
  assert.equal(overview.pending, false)
  assert.equal(war.regions.length, 53)
  assert.deepEqual(Object.keys(overview.regions).sort(), war.regions)
  const sums = world.graph.map(([t]) => [t, 0, 0, 0, 0, 0, 0])
  for (const region of war.regions) {
    const chart = read(`${war.id}/${region}`)
    checkIdentity(chart)
    assert.equal(chart.region, region)
    assert.equal(chart.graph.length, sums.length)
    assert.deepEqual(chart.recovery,world.recovery)
    const reports = chart.graph.filter(([t])=>t<world.recovery.first || t>world.recovery.last)
    assert.equal(reports.length,564)
    assert.deepEqual(overview.regions[region], reports.map(([t, , , wr, cr, wt, ct]) => [t, wt, ct, wr, cr]))
    chart.graph.forEach((row, i) => {
      assert.equal(row[0], sums[i][0])
      const restored = row[0]>=world.recovery.first && row[0]<=world.recovery.last
      if (restored) assert.deepEqual(row.slice(3),[null,null,null,null])
      for (let j = 1; j < (restored ? 3 : row.length); j++) {
        assert(Number.isSafeInteger(row[j]))
        sums[i][j] += row[j]
      }
    })
  }
  sums.forEach((row,i)=>{
    const n = world.graph[i][5] == null ? 3 : 7
    assert.deepEqual(row.slice(0,n),world.graph[i].slice(0,n))
  })
})
