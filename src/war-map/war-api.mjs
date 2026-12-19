// Public Able World Conquest data, per https://github.com/clapfoot/warapi#api-endpoints.
import { applyCasualtyRates, casualtySample, earlierSamples, historyWindow, rateWindow, reportInterval } from './casualty-rates.mjs'

const source = 'https://war-service-live.foxholeservices.com/api'
export const base = `${source}/worldconquest/`
const maxBodyBytes = 2 * 1024 * 1024
const home = new Set(['HomeRegionC', 'HomeRegionW']) // Documented as unavailable for map data.
const teams = new Set(['NONE', 'WARDENS', 'COLONIALS'])
const baseIcons = new Set([45, 46, 47, 56, 57, 58])
const excludedBaseFlags = 0x04 | 0x10 // IsBuildSite | IsScorched.
const mapName = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/
const minute = 60_000
const day = 86_400_000
const maxChanges = 24

function requireValue(ok, field) {
  if (!ok) throw new Error(`invalid ${field}`)
}
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const count = value => Number.isSafeInteger(value) && value >= 0
const coord = value => Number.isFinite(value) && value >= 0 && value <= 1

export function validateWar(value) {
  requireValue(object(value), 'war')
  const { warId, warNumber, conquestStartTime, conquestEndTime, resistanceStartTime, requiredVictoryTowns } = value
  requireValue(typeof warId === 'string' && warId.trim() && count(warNumber) && warNumber > 0, 'war identity')
  const times = { conquestStartTime, conquestEndTime, resistanceStartTime }
  for (const [field, time] of Object.entries(times)) requireValue(time == null || (count(time) && time > 0), field)
  requireValue(conquestStartTime == null || conquestEndTime == null || conquestStartTime <= conquestEndTime, 'war start/end sequence')
  requireValue(conquestEndTime == null || resistanceStartTime == null || conquestEndTime <= resistanceStartTime, 'war end/resistance sequence')
  return { warId, warNumber, ...times,
    ...(count(requiredVictoryTowns) && requiredVictoryTowns > 0 && { requiredVictoryTowns }),
  }
}

export function validateMaps(value) {
  requireValue(Array.isArray(value) && value.length <= 256, 'map list')
  requireValue(value.every(name => typeof name === 'string' && mapName.test(name)), 'map name')
  requireValue(new Set(value).size === value.length, 'duplicate map name')
  const names = value.filter(name => !home.has(name)).sort()
  requireValue(names.length > 0, 'empty active map list')
  return names
}

export function validateLayer(value, isStatic) {
  requireValue(object(value) && count(value.lastUpdated), 'map layer timestamp')
  const { regionId, lastUpdated, mapItems = isStatic ? [] : undefined, mapTextItems = [], scorchedVictoryTowns } = value
  requireValue(regionId === undefined || count(regionId), 'regionId')
  requireValue(Array.isArray(mapItems), 'mapItems')
  requireValue(Array.isArray(mapTextItems), 'mapTextItems')
  return {
    regionId, lastUpdated,
    // Preserve explicit dynamic counts through cache revalidation; absent counts are unknown.
    ...(!isStatic && count(scorchedVictoryTowns) && { scorchedVictoryTowns }),
    mapItems: mapItems.map(item => {
      requireValue(object(item), 'map item')
      const { x, y, iconType, teamId, flags } = item
      requireValue(coord(x) && coord(y) && count(iconType) && teams.has(teamId) && count(flags), 'map item fields')
      return { x, y, iconType, teamId, flags }
    }),
    mapTextItems: mapTextItems.map(item => {
      requireValue(object(item), 'map text item')
      const { text, x, y } = item
      requireValue(typeof text === 'string' && text.trim() && Number.isFinite(x) && Number.isFinite(y), 'map text item fields')
      return { text, x, y }
    // Official static layers can include neighboring labels beyond the region frame.
    }).filter(({ x, y }) => coord(x) && coord(y)),
  }
}

export function validateReport(value) {
  requireValue(object(value) && count(value.wardenCasualties) && count(value.colonialCasualties), 'war report casualties')
  return { wardenCasualties: value.wardenCasualties, colonialCasualties: value.colonialCasualties }
}

function unique(items) {
  // Most layers already have distinct X coordinates. Only serialize the
  // normalized flat records on collisions; co-located structures are legal.
  if (new Set(items.map(item => item.x)).size === items.length) return items
  return [...new Map(items.map(item => [JSON.stringify(item), item])).values()]
}

function markerFamily(code) {
  return code >= 45 && code <= 47 ? 45 : code >= 56 && code <= 58 ? 56 : code
}

export function carrySiteNames(snapshot, reference) {
  if (reference?.shard !== snapshot.shard) return
  for (const [region, row] of Object.entries(snapshot.regions)) {
    const prior = reference.regions?.[region]?.mapItems
    if (!Array.isArray(prior)) continue
    const names = new Map()
    for (const item of prior) {
      if (typeof item?.name !== 'string' || !item.name.trim()) continue
      const group = markerFamily(item.iconType)
      const entries = names.get(group) ?? []
      entries.push(item)
      names.set(group, entries)
    }
    for (const marker of row.mapItems) {
      // Name only the exact same public position and marker family. A nearby label or
      // a previous faction/flag would not be evidence about the current map state.
      const family = markerFamily(marker.iconType)
      let match
      for (const candidate of names.get(family) ?? []) {
        const dx = candidate.x - marker.x
        if (!(Math.abs(dx) < 0.00001 && Math.hypot(dx, candidate.y - marker.y) < 0.00001)) continue
        if (match) { match = null; break }
        match = candidate
      }
      if (match) marker.name = family === 56 ? match.name.replace(/ Town Base T[123]$/, ` Town Base T${marker.iconType - 55}`) : match.name
    }
  }
}

export function warPhase({ conquestStartTime: start, conquestEndTime: end, resistanceStartTime: resistance }, now) {
  if (resistance && resistance <= now) return 'Resistance'
  if (end && end <= now) return undefined // A documented end is not by itself a resistance start.
  if (start === null || start > now) return 'Pre-war'
  if (start && start <= now) return 'Conquest'
}

export function warKey(war, phase) {
  return JSON.stringify([war.warId, war.warNumber, war.conquestStartTime, war.conquestEndTime, war.resistanceStartTime, phase])
}

const isFaction = team => team === 'WARDENS' || team === 'COLONIALS'
const siteKey = ({ x, y }) => `${x},${y}`

function baseSites(items) {
  const sites = new Map()
  for (const item of items) {
    if (!baseIcons.has(item.iconType)) continue
    const key = siteKey(item)
    // Any competing base marker is ambiguous, including neutral or ruined markers.
    sites.set(key, sites.has(key) || (item.flags & excludedBaseFlags) || !isFaction(item.teamId) ? null : item)
  }
  return sites
}

function validChange(item, until) {
  return object(item) && item.kind === 'observed' && typeof item.region === 'string' && mapName.test(item.region) && !home.has(item.region)
    && (item.name === undefined || (typeof item.name === 'string' && item.name.trim()))
    && baseIcons.has(item.iconType) && coord(item.x) && coord(item.y)
    && isFaction(item.teamId) && isFaction(item.fromTeamId) && item.teamId !== item.fromTeamId
    && count(item.since) && count(item.at) && item.since < item.at && item.at <= until && item.at - item.since <= day
}

function validatedPrior(previous, current, at, { markersOnly = false } = {}) {
  if (!object(previous) || previous.schemaVersion !== 1 || previous.source !== source || previous.shard !== 'Able'
      || previous.warId !== current.warId || previous.warNumber !== current.warNumber) return
  const since = typeof previous.capturedAt === 'string' ? Date.parse(previous.capturedAt) : NaN
  if (!count(since) || since >= at || at - since > day || new Date(since).toISOString() !== previous.capturedAt) return

  const { regions, changes = [] } = previous
  if (!object(regions) || !Array.isArray(changes) || changes.length > maxChanges || !changes.every(item => validChange(item, since))) return
  const names = Object.keys(regions)
  if (!names.length || names.length > 256) return
  const previousSites = new Map()
  try {
    for (const [region, data] of Object.entries(regions)) {
      requireValue(mapName.test(region) && !home.has(region), 'prior region name')
      const { mapItems } = validateLayer(data, false)
      requireValue(Array.isArray(data.labels) && data.labels.every(label => object(label) && typeof label.name === 'string'
        && label.name.trim() && coord(label.x) && coord(label.y)), 'prior labels')
      if (!markersOnly) requireValue(object(data.casualties) && count(data.casualties.wardens) && count(data.casualties.colonials), 'prior casualties')
      previousSites.set(region, baseSites(mapItems))
    }
  } catch {
    return // Placeholder, malformed snapshot, or incompatible schema; start fresh.
  }

  return { since, changes, previousSites }
}

function recentChanges(previous, current, at) {
  const prior = validatedPrior(previous, current, at, { markersOnly:true })
  if (!prior) return []
  const { since, changes, previousSites } = prior
  const observed = changes.filter(item => at - item.at <= day).map(item => {
    const { region, name, iconType, x, y, teamId, fromTeamId, at, since, kind } = item
    return { region, ...(name && { name }), iconType, x, y, teamId, fromTeamId, at, since, kind }
  })
  for (const [region, { mapItems }] of Object.entries(current.regions)) {
    const oldSites = previousSites.get(region)
    if (!oldSites) continue
    for (const [key, item] of baseSites(mapItems)) {
      const old = oldSites.get(key)
      if (!old || !item || old.teamId === item.teamId) continue
      const { iconType, x, y, teamId } = item
      observed.push({ region, iconType, x, y, teamId, fromTeamId: old.teamId, at, since, kind: 'observed' })
    }
  }
  // Sort by observation time only; equal timestamps do not imply a capture order.
  return observed.sort((a, b) => b.at - a.at).slice(0, maxChanges)
}

export async function readJson(response) {
  requireValue(response.body, 'response body')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let body = '', bytes = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return JSON.parse(body + decoder.decode())
      bytes += value.byteLength
      requireValue(bytes <= maxBodyBytes, 'response size (over 2 MiB)')
      body += decoder.decode(value, { stream: true })
    }
  } finally {
    void reader.cancel().catch(() => {})
  }
}

export function regionRow(name, staticLayer, dynamic, report) {
  if (staticLayer.regionId !== undefined && dynamic.regionId !== undefined && staticLayer.regionId !== dynamic.regionId) {
    throw new Error(`${name}: static/dynamic regionId mismatch`)
  }
  return [name, {
    // Name enrichment must not mutate markers held in the static layer cache.
    mapItems: unique([...staticLayer.mapItems, ...dynamic.mapItems]).map(item => ({ ...item })),
    labels: unique([...staticLayer.mapTextItems, ...dynamic.mapTextItems]).map(({ text, x, y }) => ({ name: text, x, y })),
    ...(report && { casualties: { wardens: report.wardenCasualties, colonials: report.colonialCasualties } }),
    lastUpdated: Math.max(staticLayer.lastUpdated, dynamic.lastUpdated),
    ...(dynamic.scorchedVictoryTowns !== undefined && { scorchedVictoryTowns: dynamic.scorchedVictoryTowns }),
  }]
}

export function buildSnapshot(war, key, captured, rows, previous, reference) {
  const phase = warPhase(war, captured)
  if (warKey(war, phase) !== key) throw new Error('War rolled over or changed phase during collection; retry later')
  const { requiredVictoryTowns } = war
  const snapshot = {
    schemaVersion: 1, shard: 'Able', warId: war.warId, warNumber: war.warNumber, capturedAt: new Date(captured).toISOString(),
    source, ...(phase && { phase }), ...(requiredVictoryTowns !== undefined && { requiredVictoryTowns }),
    regions: Object.fromEntries(rows),
  }
  carrySiteNames(snapshot, reference)
  const changes = recentChanges(previous, snapshot, captured)
  if (changes.length) snapshot.changes = changes
  return snapshot
}

// The offline publisher has just one prior snapshot, not the browser's rolling history.
export function enrichCasualtyRates(previous, snapshot) {
  if (previous?.phase !== 'Conquest' || snapshot.phase !== 'Conquest') return
  const at = Date.parse(snapshot.capturedAt)
  const since = validatedPrior(previous, snapshot, at)?.since
  if (at - since === rateWindow) applyCasualtyRates(snapshot, [casualtySample(previous), casualtySample(snapshot)])
}

// Both sides are normalized, flat records. Preserve array identity for unchanged
// layers after name enrichment, independently of newly polled casualty counters.
function reuseLayers(previous, snapshot) {
  for (const [name, row] of Object.entries(snapshot.regions)) {
    if (!Object.hasOwn(previous.regions, name)) continue
    const prior = previous.regions[name]
    for (const field of ['mapItems', 'labels']) {
      const old = prior[field], items = row[field]
      if (items.length === old.length && items.every((item, i) => {
        const other = old[i]
        return item.x === other.x && item.y === other.y && item.name === other.name &&
          item.iconType === other.iconType && item.teamId === other.teamId && item.flags === other.flags
      })) row[field] = old
    }
  }
}

export async function collect(items, load) {
  const results = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(10, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await load(items[index])
    }
  }))
  return results
}

// One instance per live view. The caller schedules polls; the browser handles
// HTTP freshness and validators, without preflight-inducing request headers.
export function createWarApi({ fetchImpl = globalThis.fetch, now = Date.now, requestTimeoutMs = 8_000, runTimeoutMs = 30_000 } = {}) {
  let pending, metadata, previous, appliedSeed
  let samples = []

  async function poll(options) {
    const { signal, onRoster } = options
    const controller = new AbortController()
    const run = AbortSignal.any([controller.signal, signal, AbortSignal.timeout(runTimeoutMs)].filter(Boolean))
    async function get(path, validate) {
      run.throwIfAborted()
      const request = AbortSignal.any([run, AbortSignal.timeout(requestTimeoutMs)])
      const response = await fetchImpl(base + path, { signal: request, mode: 'cors', credentials: 'omit', redirect: 'error' })
      if (response.status !== 200) {
        void response.body?.cancel().catch(() => {})
        throw new Error(`${path}: HTTP ${response.status}`)
      }
      const data = await readJson(response)
      request.throwIfAborted()
      return validate(data)
    }

    try {
      const start = now()
      if (!metadata || start >= metadata.expires || warPhase(metadata.war, start) !== metadata.phase) {
        const [war, maps] = await Promise.all([get('war', validateWar), get('maps', validateMaps)])
        const phase = warPhase(war, now())
        const key = warKey(war, phase)
        run.throwIfAborted()
        onRoster?.({ warId:war.warId, warNumber:war.warNumber, anchorMs:war.conquestStartTime, phase, maps })
        const cached = key === metadata?.key ? metadata.statics : null
        const layers = await collect(maps, name => cached?.get(name) ?? get(`maps/${name}/static`, data => validateLayer(data, true)))
        const statics = new Map(maps.map((name, i) => [name, layers[i]]))
        if (key !== metadata?.key) {
          previous = appliedSeed = undefined
          samples = []
        }
        metadata = { war, key, phase, maps, statics, expires: start + minute }
      }
      const { war, key, maps, statics, phase } = metadata
      const last = samples.at(-1)
      // A roster change needs a complete, contemporaneous set of counters.
      const due = !last || start < last.at || start - last.at >= reportInterval ||
        maps.length !== Object.keys(last.regions).length || maps.some(id => !Object.hasOwn(last.regions, id))
      const rows = await collect(maps, async name => {
        const dynamic = await get(`maps/${name}/dynamic/public`, data => validateLayer(data, false))
        const report = due ? await get(`warReport/${name}`, validateReport) : null
        return regionRow(name, statics.get(name), dynamic, report)
      })
      run.throwIfAborted()
      const at = now()
      // Name references and the rate seed may arrive during the first batch.
      // Neither is needed to start (or finish) the direct requests.
      const { reference, baseline, casualtyHistory } = options
      const snapshot = buildSnapshot(war, key, at, rows, previous, reference)
      if (previous) reuseLayers(previous, snapshot)
      snapshot.anchorMs = phase === 'Conquest' ? war.conquestStartTime : null
      if (due) {
        if (!previous && snapshot.anchorMs && baseline?.phase === 'Conquest' &&
            validatedPrior(baseline, snapshot, at)?.since >= snapshot.anchorMs) samples.push(casualtySample(baseline))
        samples = samples.filter(sample => sample.at < at && at - sample.at <= historyWindow)
        samples.push(casualtySample(snapshot))
      } else {
        for (const [id, row] of rows) row.casualties = previous.regions[id].casualties
      }
      const reportAt = samples.at(-1).at
      for (const [, row] of rows) row.casualtiesLastUpdated = reportAt
      const newSeed = casualtyHistory && casualtyHistory !== appliedSeed
      if (newSeed) {
        // The event strip can compare half-hour totals across the whole seed.
        // Rate calculations still keep only their short interpolation window.
        snapshot.reportSeed = earlierSamples(casualtyHistory, snapshot, samples[0].at, 7200_000)
        samples = [...snapshot.reportSeed.filter(s => reportAt - s.at <= historyWindow), ...samples]
        appliedSeed = casualtyHistory
      } else if (previous?.reportSeed) snapshot.reportSeed = previous.reportSeed
      if (phase === 'Conquest') {
        if (due || newSeed) applyCasualtyRates(snapshot, samples)
        else for (const [id, row] of rows) row.casualtyRate = previous.regions[id].casualtyRate
      }
      previous = snapshot
      return snapshot
    } finally {
      controller.abort()
    }
  }

  return function refresh(options = {}) {
    return pending ??= poll(options).finally(() => { pending = undefined })
  }
}
