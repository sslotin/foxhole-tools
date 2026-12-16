#!/usr/bin/env node
import { createReadStream, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { civilWars } from '../../src/war-replay/civil-wars.mjs'

const replay = new URL('../../public/replay/', import.meta.url)
const csv = new URL('../../tmp/foxholestats/regional_casualties/regional_casualties_WC80_WC140.csv', import.meta.url)
const load = (path, base = replay) => {
  const file = new URL(path, base)
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
}
const manifest = load('manifest.json').wars.filter(w => w.shard === 'able' && w.war >= 80)
const knownRegions = new Set(load('../map/atlas.json').regions.map(r => r.id))
const clocks = new Map(), events = new Map()
for (const war of manifest) {
  const archive = load(war.file)
  if (!archive || ['id', 'shard', 'war', 'startAt', 'endAt'].some(k => archive[k] !== war[k])) continue
  const times = archive.graph?.map(([t]) => t)
  if (!times || times.length < 2 || !times.every((t, i) => Number.isInteger(t) && t >= war.startAt && t <= war.endAt
    && (!i || t > times[i - 1]))) continue
  clocks.set(war.war, { ...war, times, ticks: new Set(times) })
}

function detect(war, region, rows, start) {
  if (!knownRegions.has(region) || !rows.some(([, w, c]) => Number.isFinite(w) && w >= 0 && Number.isFinite(c) && c >= 0)) return
  if (!events.has(war.id)) events.set(war.id, [])
  for (const [t, faction, checkpoints] of civilWars(rows, start)) events.get(war.id).push([t, region, faction, checkpoints])
}

function historical(war, region, rows) {
  if (!war || !rows.length) return
  rows.sort((a, b) => a[0] - b[0])
  const start = rows[0][0] // Do not move the chart's 240-hour cutoff when trimming to the replay.
  const playable = rows.filter(([t]) => t >= war.startAt && t <= war.endAt)
  // Match the source clock by exact overlap with the aggregate. Regional charts
  // can include a few extra samples the aggregate omitted, notably the opening.
  const shared = new Set(playable.filter(([t]) => war.ticks.has(t)).map(([t]) => t))
  if (shared.size < 2 || shared.size <= new Set(playable.map(([t]) => t)).size / 2) return
  detect(war, region, playable, start)
}

if (existsSync(csv)) {
  let war, region, rows = [], header = true
  const seen = new Set()
  const value = s => s?.trim() ? Number(s) : NaN
  for await (const line of createInterface({ input: createReadStream(csv), crlfDelay: Infinity })) {
    if (header) {
      header = false
      if (!/^war,map,timestamp_ms,enlistments,players,warden_captures,colonial_captures,warden_casualties,colonial_casualties,/.test(line)) {
        throw new Error('Unrecognized regional casualty CSV header')
      }
      continue
    }
    const [number, id, ms, , , , , w, c] = line.split(',')
    const next = clocks.get(Number(number))
    if (!next || next.war > 134) continue
    if (war !== next || region !== id) {
      historical(war, region, rows)
      const key = `${number}/${id}`
      if (seen.has(key)) throw new Error(`Non-contiguous regional CSV group: ${key}`)
      seen.add(key)
      war = next
      region = id
      rows = []
    }
    const t = value(ms) / 1000
    if (Number.isFinite(t)) rows.push([t, value(w), value(c)])
  }
  historical(war, region, rows)
} else {
  throw new Error(`Missing regional casualty archive: ${csv.pathname}`)
}

for (const war of clocks.values()) {
  if (war.war < 135) continue
  const overview = load(`regions/${war.id}/overview.json`)
  if (overview?.war !== war.id || overview.times?.length !== war.times.length
    || !war.times.every((t, i) => t === overview.times[i])) continue
  for (const [region, reports] of Object.entries(overview.regions ?? {})) {
    if (reports.length !== war.times.length) continue
    detect(war, region, war.times.map((t, i) => [t, reports[i]?.[0], reports[i]?.[1]]))
  }
}

const wars = {}
for (const { id } of manifest.sort((a, b) => a.war - b.war)) {
  const rows = events.get(id)
  if (!rows) throw new Error(`No verified regional data for ${id}`)
  wars[id] = rows.sort(([a, ar], [b, br]) => a - b || (ar < br ? -1 : ar > br ? 1 : 0))
}
writeFileSync(new URL('civil-wars.json', replay), `${JSON.stringify({ schemaVersion: 1, wars })}\n`)
