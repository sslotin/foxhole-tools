import { isVictory } from '../war-map/model.mjs'
import { matchSubregion, nativeSites } from '../war-map/subregions.mjs'
import { civilWars } from './civil-wars.mjs'
import { sameConquest, upperBound } from './model.mjs'

const faction = team => team === 'WARDENS' || team === 'COLONIALS'
const capture = e => e.icon === 45 || e.icon === 56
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
      if (source === 'gap' || source === 'baseline' || source === 'opening') last = team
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
  const reports = Map.groupBy(events.filter(capture), e => key(e.region,e.name))
  for (const region of Object.keys(points.at(-1).regions)) for (const site of nativeSites(region)) {
    let last
    for (const point of points) {
      const state = point.controls.get(site.id)
      if (!state?.takenAt || state.takenAt === last) continue
      last = state.takenAt
      const flip = base(site, last, state.owner)
      const dated = reports.get(key(region, site.name))?.filter(e => e.icon === flip.icon) ?? []
      if (dated.some(e => e.team === state.owner && e.t > state.after && e.t <= last)) continue
      const previous = state.owner === 'WARDENS' ? 'COLONIALS' : 'WARDENS'
      // A five-minute sampler can confirm a flip *after* the browser. Keep
      // the earlier card on rewind, but don't count the same hold twice.
      const next = dated.find(e => e.t > last)
      const confirmed = next?.team === state.owner && points.some(p => {
        const seen = p.controls.get(site.id)
        return seen?.takenAt === last && seen.seen >= next.t
      })
      const ids = new Set(dated.filter(e => e.team === state.owner && e.t <= last).map(e => e.site))
      flips.push({ ...flip, previous, reportedSite:ids.size === 1 ? [...ids][0] : undefined,
        confirmedAt:confirmed ? next.t : undefined })
    }
  }
  return flips
}

// Marker polls reuse the latest casualty counters. Keep only the distinct
// reports and seed, not references to map frames, on the detector's clock.
export function tabReports(points, previous) {
  const last = points.at(-1)
  if (!last) return null
  const { warId, warNumber, anchorMs, reportSeed } = last.map
  const ids = Object.keys(last.regions), reports = []
  const same = sameConquest(previous, last.map) && previous.reportSeed === reportSeed &&
    previous.ids.length === ids.length && ids.every((id,i) => id === previous.ids[i])
  for (const { map } of points) {
    const at = Object.values(map.regions)[0]?.casualtiesLastUpdated
    if (!(at > (reports.at(-1)?.at ?? 0))) continue
    const prior = same && previous.reports[reports.length]
    if (prior?.at === at && ids.every(id => {
      const counts = map.regions[id]?.casualties, pair = prior.regions[id]
      return counts?.wardens === pair[0] && counts?.colonials === pair[1]
    })) reports.push(prior)
    else {
      const regions = {}
      for (const id of ids) {
        const counts = map.regions[id]?.casualties
        regions[id] = [counts?.wardens, counts?.colonials]
      }
      reports.push({ at, regions })
    }
  }
  if (same && previous.reports.length === reports.length && reports.every((r,i) => r === previous.reports[i])) return previous
  return { warId, warNumber, anchorMs, reportSeed, ids, reports }
}

// Downsample only after checking every sample: a reset can be hidden by
// subsequent increases before the next half-hour endpoint.
function nativeIntervals(samples, id, start) {
  const rows = []
  let previous
  for (const { at, regions } of samples) {
    const t = at / 1000
    if (t > start + 240 * 3600) break
    const pair = regions?.[id]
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
export function liveSignals(tab, overview, region, chart, stored = [], anchorMs) {
  if (!tab && !stored.length) return []
  const events = []
  const start = (tab?.anchorMs ?? anchorMs) / 1000
  const samples = [...stored]
  for (const source of [tab?.reportSeed, tab?.reports]) {
    for (const sample of source ?? []) if (sample.at > (samples.at(-1)?.at ?? 0)) samples.push(sample)
  }
  for (const id of tab?.ids ?? Object.keys(stored.at(-1).regions)) {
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

export const eventKey = e => `${e.t}:${e.region}:${e.site}:${e.icon}:${e.team}`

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
  const visible = new Map(), earlier = new Set(), counts = new Map()
  function countCapture(e) {
    const id = `${e.region}:${e.reportedSite ?? e.site}:${e.icon}:${e.team}`
    const count = (counts.get(id) ?? 0) + 1
    counts.set(id, count)
    return count
  }
  // The 24-hour limit applies to cards, not capture numbers. Seed the counts
  // from older evidence so only the visible events need chronological sorting.
  for (const e of all) {
    if (e.confirmedAt <= cursor || e.t < start || e.t > cursor || (hex && e.region !== hex)) continue
    if (cursor - e.t >= 86_400) {
      if (!capture(e)) continue
      const id = eventKey(e)
      if (earlier.has(id)) continue
      earlier.add(id)
      countCapture(e)
    } else {
      visible.set(eventKey(e), { ...e, area:names.get(e.region), vp:e.icon === 56 && towns.has(key(e.region,e.name)) })
    }
  }
  const recent = [...visible.values()].sort((a,b) => b.t - a.t)
  for (let i = recent.length - 1; i >= 0; i--) {
    const e = recent[i]
    if (!capture(e)) continue
    const count = countCapture(e)
    if (count > 1) e.captureCount = count
  }
  return recent
}
