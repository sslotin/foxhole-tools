import { isVictory } from '../war-map/model.mjs'
import { matchSubregion, nativeSites } from '../war-map/subregions.mjs'
import { civilWars } from './civil-wars.mjs'
import { upperBound } from './model.mjs'

const faction = team => team === 'WARDENS' || team === 'COLONIALS'
const base = (site, t, team) => ({ t, team, region:site.region, site:site.id, name:site.name, icon:site.kind === 'relic' ? 45 : 56 })
const key = (region, name) => `${region}:${name}`

// A loss is evidence of who held the base, not a capture. Neutralization and
// upgrades never erase the preceding faction or produce their own cards.
export function siteEvents(sites, storage) {
  const events = [], byId = new Map()
  for (const site of sites) {
    byId.set(site.id, site)
    let last
    for (const [t, team, source, lostBy] of site.observations) {
      if (faction(lostBy)) last = lostBy
      if (source === 'opening') last = team
      else if (faction(team)) {
        if (last && last !== team) events.push({ ...base(site, t, team), previous:last })
        last = team
      }
    }
  }
  for (const row of Array.isArray(storage) ? storage : []) {
    if (!Array.isArray(row)) continue
    const [t, id, icon, team, taken] = row
    const site = byId.get(id)
    if (!site || !Number.isSafeInteger(t) || !Number.isSafeInteger(taken) || !faction(team) ||
        !(site.kind === 'town' ? [33,52].includes(icon) : site.kind === 'relic' && icon === 88)) continue
    const i = upperBound(site.observations, taken) - 1
    if (site.observations[i]?.[0] !== taken || taken > t || site.observations[i][1] !== team) continue
    const end = upperBound(site.observations, t)
    if (site.observations.slice(i + 1, end).some(r => r[1] !== team)) continue
    events.push({ ...base(site, t, team), icon, taken })
  }
  return events
}

// Only designated towns in this war get a star. The native marker is useful
// before a new war has an archived victory-town roster.
export function victoryTowns(seed, map) {
  const towns = new Set()
  for (const row of Array.isArray(seed?.towns) ? seed.towns : []) if (Array.isArray(row)) towns.add(key(row[0], row[1]))
  for (const [region, record] of Object.entries(map?.regions ?? {})) {
    for (const marker of record.mapItems ?? []) {
      if (!isVictory(marker) || ![56,57,58].includes(marker.iconType)) continue
      const site = matchSubregion(region, 'town', null, marker)
      if (site) towns.add(key(region, site.name))
    }
  }
  return towns
}

// Show a flip observed in the tab before the event log catches up. Prefer the
// dated log when it has confirmed that change since the preceding sighting.
export function nativeFlips(points, events) {
  const flips = []
  if (!points.length) return flips
  const reports = Map.groupBy(events.filter(e => e.icon === 45 || e.icon === 56), e => key(e.region,e.name))
  for (const region of Object.keys(points.at(-1).regions)) for (const site of nativeSites(region)) {
    let last
    for (const point of points) {
      const state = point.controls.get(site.id)
      if (!state?.takenAt || state.takenAt === last) continue
      last = state.takenAt
      const dated = reports.get(key(region, site.name))
      if (!dated?.some(e => e.team === state.owner && e.t > state.after && e.t <= last)) {
        const previous = state.owner === 'WARDENS' ? 'COLONIALS' : 'WARDENS'
        flips.push({ ...base(site, last, state.owner), previous })
      }
    }
  }
  return flips
}

// Downsample only after checking every sample: a reset can be hidden by
// subsequent increases before the next half-hour endpoint.
function nativeIntervals(samples, id, start) {
  const rows = []
  let previous
  for (const { at, map, regions } of samples) {
    const t = at / 1000
    if (t > start + 240 * 3600) break
    const counts = map?.regions[id]?.casualties
    const pair = counts ? [counts.wardens, counts.colonials] : regions?.[id]
    const valid = Array.isArray(pair) && pair.length === 2 && pair.every(n => Number.isSafeInteger(n) && n >= 0)
    const reset = previous && (!valid || pair[0] < previous[0] || pair[1] < previous[1])
    if (reset) rows.push([t,null,null])
    if (valid && (!previous || reset || t - rows.at(-1)[0] >= 29 * 60)) rows.push([t,...pair])
    previous = valid ? pair : null
  }
  return rows
}

// Compare actual half-hour observations, not the smoothed hourly figures.
// A five-minute counter jump on its own would overstate asymmetric losses.
export function liveSignals(points, overview, region, chart) {
  const last = points.at(-1)
  if (!last) return []
  const events = []
  const start = last.map.anchorMs / 1000
  const samples = [...(last.map.reportSeed ?? [])]
  for (const { map } of points) {
    const at = Object.values(map.regions)[0]?.casualtiesLastUpdated
    if (at > (samples.at(-1)?.at ?? 0)) samples.push({ at, map })
  }
  for (const id of Object.keys(last.regions)) {
    const historical = overview?.regions[id] ?? (id === region ? chart?.graph.map(([t,,,,,w,c]) => [t,w,c]) : null)
    const dated = historical ? civilWars(historical) : []
    for (const [t, team, checkpoints] of dated) events.push([t,id,team,checkpoints])
    // Prefer dated intervals where available. Keep one native baseline at the
    // handoff so later intervals are neither discarded nor mixed across sources.
    const rows = nativeIntervals(samples, id, start)
    const cutoff = historical?.at(-1)?.[0] ?? 0
    const tail = rows.slice(Math.max(0, upperBound(rows, cutoff) - 1))
    const lastDated = dated.at(-1)?.[2].at(-1)[0] ?? -Infinity
    for (const [t, team, checkpoints] of civilWars(tail, start, 36 * 60)) {
      if (t - checkpoints[0][1] - lastDated >= 7200) events.push([t,id,team,checkpoints])
    }
  }
  return events
}

export const eventKey = e => `${e.t}:${e.region}:${e.site}:${e.icon}`

export function recentEvents(events, signals, towns, regions, cursor, hex, start) {
  const names = new Map(regions.map(r => [r.id, r.name]))
  const all = [...events]
  for (const row of Array.isArray(signals) ? signals : []) {
    if (!Array.isArray(row)) continue
    const [t, region, team, checkpoints] = row
    if (!Number.isSafeInteger(t) || !faction(team) || !names.has(region) || !Array.isArray(checkpoints)) continue
    const checkpoint = checkpoints.findLast(r => Array.isArray(r) && r[0] <= cursor)
    if (!checkpoint) continue
    const [, seconds, wardens, colonials] = checkpoint
    if (Number.isFinite(seconds) && seconds > 0 && [wardens, colonials].every(n => Number.isSafeInteger(n) && n >= 0)) {
      all.push({ t, team, region, name:'civil war?', seconds, wardens, colonials })
    }
  }
  return all.filter(e => e.t >= start && e.t <= cursor && cursor - e.t < 86_400 && (!hex || e.region === hex))
    .sort((a,b) => b.t - a.t).map(e => ({ ...e, area:names.get(e.region),
      vp:e.icon === 56 && towns.has(key(e.region,e.name)) }))
}
