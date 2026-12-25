import { isVictory } from '../war-map/model.mjs'
import { matchSubregion, nativeSiteIndex } from '../war-map/subregions.mjs'
import { civilWars } from './civil-wars.mjs'
import { sameConquest, upperBound } from './model.mjs'

const faction = team => team === 'WARDENS' || team === 'COLONIALS'
const capture = e => faction(e.team) && (e.icon === 45 || e.icon === 56)
const base = (site, t, team) => ({ t, team, region:site.region, site:site.id, name:site.name, icon:site.kind === 'relic' ? 45 : 56 })
const key = (region, name) => `${region}:${name}`

// Losses belong to the current map state, not the permanent capture log.
// A native frame requires an explicit unheld marker, even if a dated replay
// observation still shows a loss at that site.
export function pendingLosses(observations, ages) {
  const losses = []
  function add(site, lastOwner, lostAt) {
    if (faction(lastOwner) && Number.isSafeInteger(lostAt)) {
      losses.push({ ...base(site, lostAt, 'NONE'), lastOwner })
    }
  }
  if (ages) {
    for (const sites of nativeSiteIndex.values()) for (const site of sites) {
      add(site, ages.lastOwners.get(site.id), ages.losses.get(site.id))
    }
  } else {
    for (const [region, row] of observations) for (const site of row.sites) {
      if (site.lastOwner) add({ ...site, region }, site.lastOwner, site.lostAt)
    }
  }
  return losses
}

// A loss is evidence of who held the base, not a capture.
export function siteEvents(sites, storage) {
  const events = [], byId = new Map()
  for (const site of sites) {
    const captures = []
    byId.set(site.id, { site, captures })
    let last
    for (const [t, team, source, lostBy] of site.observations) {
      if (faction(lostBy)) last = lostBy
      if (source === 'gap' || source === 'baseline' || source === 'opening') {
        last = team
        captures.push([t, null])
      } else if (faction(team)) {
        if (last && last !== team) {
          events.push({ ...base(site, t, team), previous:last })
          captures.push([t, team])
        }
        last = team
      }
    }
  }
  const builds = new Map()
  for (const row of Array.isArray(storage) ? storage : []) {
    if (!Array.isArray(row)) continue
    const [t, id, icon, team, held] = row
    const { site, captures } = byId.get(id) ?? {}
    if (!site || !Number.isSafeInteger(t) || !Number.isSafeInteger(held) || !faction(team) ||
        !(site.kind === 'town' ? [17,33,52].includes(icon) : site.kind === 'relic' && icon === 88)) continue
    // A same-side rebuild starts a new operational hold but isn't a capture.
    // Validate the hold against its source, then time from the last capture
    // card at completion, including any earlier sighting by this tab.
    const dated = site.dated ?? site.observations
    const i = upperBound(dated, held) - 1
    if (dated[i]?.[0] !== held || held > t || dated[i][1] !== team) continue
    const end = upperBound(dated, t)
    if (dated.slice(i + 1, end).some(r => r[1] !== team)) continue
    const last = captures[upperBound(captures, t) - 1]
    if (last?.[1] !== team) continue
    // Deduplicate across the whole capture, before the 24h display cutoff.
    // A rebuild must not replace an older completion that just left the strip.
    const taken = last[0], key = `${id}:${taken}:${icon}`
    if (!builds.has(key) || t < builds.get(key).t) builds.set(key, { ...base(site, t, team), icon, taken })
  }
  return events.concat([...builds.values()])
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

const eventSeries = e => `${e.region}:${e.site}:${e.icon}:${e.team}`
export const eventKey = e => `${e.t}:${eventSeries(e)}`

// Capture ordinals depend on the whole log since war start, not the visible
// day. A series already includes the region, so selecting a hex cannot change
// the count. Stable time order keeps duplicates in their first slot.
export function eventTimeline(events, start) {
  const rows = [], latest = new Map()
  for (const e of [...events].sort((a,b) => a.t - b.t)) {
    if (e.t < start) continue
    const id = eventSeries(e), previous = latest.get(id)
    if (previous?.[0] === e.t) {
      previous[1] = e // Same eventKey: last payload wins without counting twice.
      continue
    }
    const row = [e.t,e,capture(e) ? (previous?.[2] ?? 0) + 1 : 0]
    latest.set(id, row)
    rows.push(row)
  }
  return { rows, start }
}

export function recentEvents({ rows, start }, signals, towns, regions, cursor, hex, losses = []) {
  const names = new Map(regions.map(r => [r.id, r.name]))
  const recent = []
  function add(e, count) {
    if (hex && e.region !== hex) return
    const card = { ...e, area:names.get(e.region), vp:e.icon === 56 && towns.has(key(e.region,e.name)) }
    if (count > 1) card.captureCount = count
    recent.push(card)
  }
  const cutoff = cursor - 86_400, end = upperBound(rows, cursor)
  for (let i = upperBound(rows, cutoff); i < end; i++) add(rows[i][1], rows[i][2])

  // Unresolved losses and civil-war checkpoints are cursor-dependent, and
  // neither kind shares an event key with a capture or completion.
  const active = new Map()
  const outside = t => t < start || t <= cutoff || t > cursor
  for (const e of losses) if (!outside(e.t)) active.set(eventKey(e), e)
  for (const row of Array.isArray(signals) ? signals : []) {
    if (!Array.isArray(row)) continue
    const [t, region, team, checkpoints] = row
    if (!Number.isSafeInteger(t) || outside(t) || !faction(team) || !names.has(region) || !Array.isArray(checkpoints)) continue
    const checkpoint = checkpoints.findLast(r => Array.isArray(r) && r[0] <= cursor)
    if (!checkpoint) continue
    const [, seconds, wardens, colonials] = checkpoint
    if (Number.isFinite(seconds) && seconds > 0 && [wardens, colonials].every(n => Number.isSafeInteger(n) && n >= 0)) {
      const e = { t, team, region, name:'civil war?', seconds, wardens, colonials }
      active.set(eventKey(e), e)
    }
  }
  for (const e of active.values()) add(e)
  return recent.sort((a,b) => b.t - a.t)
}
