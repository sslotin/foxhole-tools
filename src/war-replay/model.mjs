import { validPoint } from '../war-map/model.mjs'

export const INDEX_URL = '/replay/manifest.json'
export const ATLAS_URL = '/map/atlas.json'

// Native frames, sampler days and frozen prefixes belong to the same
// conquest only when the public number, provider ID and clock all agree.
export function sameConquest(a, b) {
  return !!a && !!b && a.warNumber === b.warNumber && a.warId === b.warId && a.anchorMs === b.anchorMs
}

const isTime = t => Number.isSafeInteger(t) && t > 0 && t <= 8.64e12
const validBounds = x => isTime(x.startAt) && isTime(x.endAt) && x.startAt <= x.endAt
const isSlug = x => typeof x === 'string' && /^[a-z][a-z0-9-]*$/.test(x)
const isCount = n => Number.isSafeInteger(n) && n >= 0
const owners = [null, 'WARDENS', 'COLONIALS']
const sorted = rows => rows.sort((a, b) => a[0] - b[0])

export function readIndex(raw) {
  if (raw?.schemaVersion !== 1 || !Array.isArray(raw.shards) || !Array.isArray(raw.wars)) throw new Error('Invalid replay index')
  const shards = raw.shards.filter(s => s && isSlug(s.id) && typeof s.name === 'string')
  const ids = new Set(shards.map(s => s.id))
  const wars = raw.wars.filter(w => w && ids.has(w.shard) && Number.isSafeInteger(w.war) && w.war > 0
    && w.id === `${w.shard}-${w.war}` && typeof w.file === 'string' && /^[a-z0-9-]+\.json$/.test(w.file)
    && w.file !== 'manifest.json' && w.file !== 'index.json' && validBounds(w))
    .sort((a, b) => b.war - a.war)
  if (new Set(wars.map(w => w.id)).size !== wars.length || ids.size !== shards.length) throw new Error('Duplicate replay identity')
  const a = raw.historicalGeography?.airborne
  const historicalGeography = a?.shard === 'able' && Number.isSafeInteger(a.firstWar) && a.firstWar > 0
    && Array.isArray(a.introducedRegions) && a.introducedRegions.every(id => typeof id === 'string') ? { airborne: a } : null
  return { shards, wars, historicalGeography }
}

export function readWar(raw, entry) {
  if (raw?.schemaVersion !== 1 || ['id', 'shard', 'war', 'startAt', 'endAt'].some(k => raw[k] !== entry[k])
      || !['regions', 'sites', 'map', 'graph'].every(k => Array.isArray(raw[k]))) throw new Error('War file does not match replay index')
  const { startAt, endAt } = entry
  const sites = raw.sites.map((s, id) => {
    const area = Number.isInteger(s?.region) && raw.regions[s.region]
    const region = typeof area?.id === 'string' && area.id ? area.id : null
    const regionLabel = typeof area?.name === 'string' && area.name.trim() ? area.name : null
    if ((!region && !regionLabel) || typeof s.name !== 'string' || !s.name.trim()) return null
    return { id, region, regionLabel, name: s.name, kind: s.kind,
      coordinates: region && validPoint(s) ? { x: s.x, y: s.y } : null, observations: [] }
  })
  const inWar = row => Array.isArray(row) && isTime(row[0]) && row[0] >= startAt && row[0] <= endAt
  const moments = new Set([startAt, endAt])
  const events = sorted(raw.map.filter(row => inWar(row) && Number.isInteger(row[1]) && sites[row[1]] && owners.includes(row[2])))
  for (const [t, site, owner, source] of events) {
    if (owner === null && raw.sites[site].scorchedAt === t) sites[site].scorchedAt = t
    const lostBy = owner === null && raw.sites[site].lostBy?.[t]
    const observed = source === 'baseline' || source === 'gap' && owner === null
    sites[site].observations.push(observed ? [t, owner, source] : lostBy && owners.includes(lostBy) ? [t, null, 'loss', lostBy] : [t, owner])
    moments.add(t)
  }
  const graph = sorted(raw.graph.filter(inWar).map(row => [row[0], ...[1, 2, 3, 4].map(i => isCount(row[i]) ? row[i] : null)]))
  for (const [t] of graph) moments.add(t)
  const sources = Array.isArray(raw.sources) ? raw.sources.filter(s => {
    try { return typeof s?.label === 'string' && new URL(s.url).protocol === 'https:' } catch { return false }
  }) : []
  const firstObservation = Math.min(events[0]?.[0] ?? Infinity, graph[0]?.[0] ?? Infinity)
  const coverageEnd = (key, fallback) => {
    const t = raw.coverage?.[key]
    return isTime(t) && t >= startAt && t <= endAt ? t : fallback
  }
  return { startAt, endAt, partial: raw.partial === true || entry.partial === true,
    mapEnd: coverageEnd('mapEndAt', events.at(-1)?.[0]), graphEnd: coverageEnd('graphEndAt', graph.at(-1)?.[0]),
    sites: sites.filter(s => s?.observations.length), graph, sources,
    firstObservation: Number.isFinite(firstObservation) ? firstObservation : startAt,
    moments: [...moments].sort((a, b) => a - b), mapTimes: [...new Set(events.map(e => e[0]))] }
}

// First entry strictly after the cursor; ties are visible in source order.
export function upperBound(rows, time, key = row => row[0]) {
  let lo = 0, hi = rows.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (key(rows[mid]) <= time) lo = mid + 1
    else hi = mid
  }
  return lo
}

export const observationTime = (times, cursor) => times[upperBound(times, cursor, t => t) - 1]

export function adjacentMoment(moments, cursor, direction) {
  if (direction > 0) return moments[upperBound(moments, cursor, t => t)]
  const previous = upperBound(moments, cursor, t => t) - 1
  return moments[moments[previous] === cursor ? previous - 1 : previous]
}

// Look through neutral periods, losses and upgrades to the first report of
// the current faction after its opponent. A first claim alone isn't a flip.
function takeover(rows, index, owner) {
  if (owner !== 'WARDENS' && owner !== 'COLONIALS') return
  let takenAt
  for (let i = index; i >= 0; i--) {
    const [at, team, source, lostBy] = rows[i]
    if (source === 'gap') return
    const previous = team ?? lostBy
    if ((previous === 'WARDENS' || previous === 'COLONIALS') && previous !== owner) return takenAt
    if (source === 'baseline' || source === 'opening') return
    if (team === owner) takenAt = at
  }
}

export function mapAt(sites, time) {
  const regions = new Map()
  if (time == null) return regions
  for (const s of sites) {
    const i = upperBound(s.observations, time) - 1
    const row = s.observations[i]
    if (!row) continue
    if (!regions.has(s.region)) regions.set(s.region, { sites: [], WARDENS: 0, COLONIALS: 0, NONE: 0, unknown: 0, latest: 0 })
    const r = regions.get(s.region)
    const [at, owner, source] = row
    let wasTeam, lastOwner, lastOwnerAt, lostAt
    if ((owner == null || owner === 'NONE') && source !== 'opening') {
      // Keep the existing shading rule (the last non-null report), while
      // labels can also use an explicit Lost actor or look across NONE rows.
      let needsTint = owner == null, needsLabel = true
      for (let j = i; j >= 0 && (needsTint || needsLabel); j--) {
        const [seen, team, from, lostBy] = s.observations[j]
        if (from === 'gap') break
        if (needsTint && j < i && team != null) {
          if (team === 'WARDENS' || team === 'COLONIALS') wasTeam = team
          needsTint = false
        }
        if (needsLabel) {
          const previous = team ?? lostBy
          if (previous === 'WARDENS' || previous === 'COLONIALS') {
            lastOwner = previous
            lastOwnerAt = seen
            // A Lost actor dates the loss itself. Otherwise use the first
            // unheld report after the holder, not a later status update.
            lostAt = team == null ? seen : s.observations[j + 1][0]
          }
          if (lastOwner || from === 'opening' || from === 'baseline') needsLabel = false
        }
      }
    }
    r.sites.push({ id: s.id, nativeId: s.nativeId, name: s.name, kind: s.kind, coordinates: s.coordinates, seed: s.seed, at, owner, source, wasTeam,
      lastOwner, lastOwnerAt, lostAt, takenAt: takeover(s.observations, i, owner) })
    r[owner ?? 'unknown']++
    r.latest = Math.max(r.latest, at)
  }
  return regions
}

export function timestamp(t) {
  if (!isTime(t)) return ''
  const date = new Date(t * 1000)
  const [weekday, month, day, year] = date.toDateString().split(' ')
  const prefix = date.getFullYear() === new Date().getFullYear() ? '' : `(${year}) `
  return `${prefix}${weekday} ${month} ${Number(day)} ${date.toTimeString().slice(0,8)}`
}

// Both axes use elapsed 24-hour boundaries, independent of local dates or DST.
export function warDays(start, end, anchor = start) {
  const first = Math.max(1,Math.floor((start-anchor)/86400)+1)
  const count = Math.ceil((end-anchor)/86400)-first
  if (!(count > 0 && count <= 365)) return []
  return Array.from({length:count}, (_,i) => ({ day:first+i, t:anchor+(first+i)*86400 }))
}
export function dayGrid(start, end, anchor) {
  return warDays(start,end,anchor).map(({t}) => `M${1000*(t-start)/(end-start)} 0V100`).join('')
}

export function replayTech(data, war, startMs = data?.startsMs?.[war?.id]) {
  const [first, last] = Array.isArray(data?.donorRange) ? data.donorRange : []
  if (war?.shard !== 'able' || !Number.isInteger(first) || !Number.isInteger(last) || first > last || war.war <= last
      || !Number.isSafeInteger(startMs) || startMs <= 0 || Math.ceil(startMs / 1000) > war.startAt || !Array.isArray(data.rows)) return null
  return { first, last, startMs, rows: data.rows }
}

// Regional charts and the map use binary search on the same ordered timeline.
// A malformed response isn't evidence that a report was absent or zero.
function validSeries(rows, war, time) {
  return Array.isArray(rows) && rows.length > 0 && rows.every((row, i) => {
    const t = time(row)
    return isTime(t) && t >= war.startAt && t <= war.endAt && (!i || t > time(rows[i - 1]))
  })
}
const optionalCount = n => n === null || isCount(n)

export function validChartRows(rows, war, columns = 5) {
  return validSeries(rows, war, row => row?.[0]) && rows.every(row =>
    Array.isArray(row) && row.length === columns && row.slice(1).every(optionalCount))
}

export function readRegionalRows(raw, war, region) {
  if (raw?.war !== war.id || raw.id !== region || !validChartRows(raw.rows, war)) {
    throw new Error('Invalid regional casualty series')
  }
  return raw.rows
}

export function readOverview(raw, war, expectedRegions) {
  const regions = Object.values(raw?.regions ?? {})
  if (raw?.war !== war.id || !validSeries(raw.times, war, t => t) || Array.isArray(raw.regions) || !regions.length
    || (expectedRegions != null && regions.length !== expectedRegions)
    || regions.some(rows => !Array.isArray(rows) || rows.length !== raw.times.length
      || rows.some(row => !Array.isArray(row) || row.length !== 4 || !row.every(optionalCount)))) {
    throw new Error('Invalid regional overview')
  }
  return raw
}

export function readHexControl(raw, id, wars) {
  if (raw?.schemaVersion !== 1 || raw.id !== id || !raw.wars || typeof raw.wars !== 'object' || Array.isArray(raw.wars)) {
    throw Error('Invalid regional control series')
  }
  const result = {}
  for (const war of wars) {
    const rows = raw.wars[war.id]
    if (validSeries(rows, war, row => row?.[0]) && rows.every(row => Array.isArray(row) && row.length === 3 && row.slice(1).every(optionalCount))) {
      result[war.id] = rows
    }
  }
  return result
}

// Normalized chart rows: time, captures W/C, hourly rates W/C, deaths W/C.
// A hex's overview columns 0–1 are cumulative deaths, not captures. Match
// the independent control and rate series by timestamp even across outages.
export function hexGraph(id, control, overview) {
  const counts = new Map((control ?? []).map(row => [row[0], row]))
  const reports = overview?.regions[id]
  if (!reports) return (control ?? []).map(row => [...row, null, null, null, null])
  return overview.times.map((t, i) => {
    const [,w,c] = counts.get(t) ?? []
    const [wt,ct,wr,cr] = reports[i]
    return [t, w ?? null, c ?? null, wr, cr, wt, ct]
  })
}

// Regional samples are already small enough to keep at full resolution.
// As with comparison.json, use Warden share in thousandths and elapsed time.
export function controlReferences(wars, selected, series, hex = false) {
  const result = []
  for (const war of wars) {
    // A partial archive still provides a valid trace through its last report.
    if (war.shard !== selected?.shard || war.war >= selected.war) continue
    const rows = series?.[war.id]
    if (!Array.isArray(rows) || !rows.length) continue
    if (hex) {
      if (!rows.some(([, w, c]) => w != null && c != null && w + c > 0)) continue
      result.push(rows.map(([t, w, c]) => [t - rows[0][0], w != null && c != null && w + c ? 1000 * w / (w + c) : null]))
    } else if (rows.every(row => Array.isArray(row) && isCount(row[0]) && (row[1] == null || isCount(row[1]) && row[1] <= 1000))) {
      result.push(rows)
    }
  }
  return result
}

// Use reported regional rates as a complete set, never a partial sum. Older
// archives only have counters: normalize adjacent reports by their real spacing.
export function hourlyGraph(graph, overview) {
  const regions = overview && Object.values(overview.regions)
  const samples = overview && new Map(overview.times.map((time,i) => [time,i]))
  return graph.map(([time,w,c,wd,cd],i) => {
    if (overview) {
      const index = samples.get(time)
      let wr = 0, cr = 0
      for (const rows of regions) {
        const row = rows[index]
        if (row?.[2] == null || row[3] == null) return [time,w,c,null,null,wd,cd]
        wr += row[2]; cr += row[3]
      }
      return [time,w,c,wr,cr,wd,cd]
    }
    const previous = graph[i-1]
    const elapsed = time - previous?.[0]
    const rate = (n, before) => elapsed > 0 && elapsed <= RATE_FRESHNESS_SECONDS && n != null && before != null && n >= before
      ? Math.round((n - before) * 3600 / elapsed) : null
    return [time,w,c,rate(wd,previous?.[3]),rate(cd,previous?.[4]),wd,cd]
  })
}

// Display only: a one-hour exponential half-life on actual report intervals.
// A causal filter keeps the same result when rewinding or moving the left thumb.
export function smoothRates(rows, recovery) {
  const result = []
  for (const row of rows) {
    const previous = result.at(-1)
    const dt = row[0] - previous?.[0]
    // Do not smooth another provider's half-hour estimates or carry them back into the primary series.
    const overlap = recovery && row[0] >= recovery.first && previous?.[0] <= recovery.last
    const weight = !overlap && dt > 0 && dt <= RATE_FRESHNESS_SECONDS ? 2 ** (-dt / 3600) : 0
    const next = row.slice()
    for (const i of [3, 4]) {
      if (weight && row[i] != null && previous[i] != null) next[i] += (previous[i] - row[i]) * weight
    }
    result.push(next)
  }
  return result
}

const factionPair = (wardens, colonials) => wardens == null || colonials == null ? null : { wardens, colonials }

export const RATE_FRESHNESS_SECONDS = 3600
function casualtyPairs([w,c,wr,cr], fresh) {
  return [factionPair(w,c), fresh ? factionPair(wr,cr) : null]
}

// A live batch can be incomplete, and its regions can have different clocks.
// Never carry forward a missing report or borrow a newer region's timestamp.
export function liveCasualtySnapshot(overview, cursor, sampled) {
  if (!overview && !sampled) return null
  const regions = {}
  for (const [id, rows] of Object.entries(overview?.regions ?? {})) {
    const row = rows[upperBound(rows, cursor) - 1]
    if (row) regions[id] = casualtyPairs(row.slice(1), cursor - row[0] <= RATE_FRESHNESS_SECONDS)
  }
  // Reuse the sampled chart rows instead of keeping a second copy for the
  // map. The frozen prefix wins through its own final report in each hex.
  for (const [id, rows] of Object.entries(sampled ?? {})) {
    const row = rows[upperBound(rows, cursor) - 1]
    if (!row || row[0] <= (overview?.regions[id]?.at(-1)?.[0] ?? 0)) continue
    const [at,,,wr,cr,w,c] = row
    regions[id] = casualtyPairs([w,c,wr,cr], cursor - at <= RATE_FRESHNESS_SECONDS)
  }
  return { regions }
}

export function casualtySnapshot(overview, cursor) {
  if (!overview) return null
  const { times, regions } = overview
  const i = upperBound(times, cursor, t => t) - 1
  if (i < 0) return null
  const at = times[i], fresh = cursor - at <= RATE_FRESHNESS_SECONDS
  return { at, fresh, regions: Object.fromEntries(Object.entries(regions).map(([id, rows]) =>
    [id, casualtyPairs(rows[i] ?? [], fresh)])) }
}
