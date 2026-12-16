import { readWar, validChartRows } from './model.mjs'

// Bind both world and regional observations to the displayed capture.
function liveUrl(capture, endpoint, region) {
  const map = capture?.snapshot
  if (map?.shard !== 'Able' || map.phase !== 'Conquest' || !map.warId || capture.war !== `WC${map.warNumber}`) return null
  if (region != null && !Object.hasOwn(map.regions ?? {}, region)) return null
  if (capture.remote) {
    if (endpoint !== 'live-charts' || !Number.isSafeInteger(map.anchorMs)) return null
    // The fragment keys the tab's replay cache, not the CDN. Marker polls
    // must not cancel an in-flight request or create unique upstream URLs.
    const interval = Math.floor(Date.parse(map.capturedAt) / 900_000)
    const query = region ? `?region=${encodeURIComponent(region)}` : ''
    return `/.netlify/functions/history${query}#${map.warId}:${interval}`
  }
  const query = new URLSearchParams({ war:map.warId, at:map.capturedAt })
  if (region != null) query.set('region', region)
  return `/map/${endpoint}.json?${query}`
}

export const liveChartUrl = (capture, region) => liveUrl(capture, 'live-charts', region)
export const liveOverviewUrl = capture => liveUrl(capture, 'live-overview')

function checkIdentity(raw, capture, region) {
  const map = capture?.snapshot
  const end = Math.floor(Date.parse(raw?.capturedAt) / 1000)
  const invalid = () => { throw Error('Invalid live chart observations') }
  if (!liveChartUrl(capture, region) || raw?.region !== region || raw?.source !== 'FoxholeStats' || raw.shard !== map.shard || raw.warNumber !== map.warNumber ||
      raw.warId !== map.warId || !Number.isSafeInteger(end) || !Number.isSafeInteger(raw.start) || raw.start <= 0 || raw.start > end) invalid()
  if (capture.remote) {
    if (raw.anchorMs !== map.anchorMs || raw.start !== Math.ceil(map.anchorMs / 1000)) invalid()
  } else if (raw.capturedAt !== map.capturedAt) invalid()
  return end
}

export function readLiveOverview(raw, capture, entry) {
  const end = checkIdentity(raw, capture)
  if (!entry || raw.start !== entry.startAt || end !== entry.endAt || raw.anchorMs !== entry.anchorMs ||
      typeof raw.pending !== 'boolean' || !raw.regions || typeof raw.regions !== 'object' || Array.isArray(raw.regions)) {
    throw Error('Invalid live regional overview')
  }
  for (const [id, rows] of Object.entries(raw.regions)) {
    if (!Object.hasOwn(capture.snapshot.regions, id) || !validChartRows(rows, entry)) throw Error('Invalid live region')
  }
  return raw
}

export function readLiveCharts(raw, capture, region) {
  const map = capture?.snapshot
  const reported = checkIdentity(raw, capture, region)
  if (!validChartRows(raw.graph, { startAt:raw.start, endAt:reported }, 7)) throw Error('Invalid live chart observations')
  // The response can arrive after the browser paused or rewound. Both map
  // events (via readWar) and chart rows must stop at the live capture.
  const end = Math.min(reported, Math.floor(Date.parse(map.capturedAt) / 1000))
  const graph = raw.graph.filter(row => row[0] <= end)
  if (graph.length < 2) throw Error('Invalid live chart observations')
  const result = { graph, end, warId:map.warId }
  if (region) return result
  // Old/chart-only responses remain inspectable but never unlock a different
  // war's timeline. The native start is also the clock for technology estimates.
  const { anchorMs, start:startAt, regions, sites, map:events } = raw
  if (Number.isSafeInteger(anchorMs) && Math.ceil(anchorMs / 1000) === startAt &&
      [regions, sites, events].every(a => Array.isArray(a) && a.length) &&
      map.regions && regions.every(r => r?.id && Object.hasOwn(map.regions, r.id))) {
    const entry = { id:`able-${map.warNumber}`, shard:'able', war:map.warNumber, startAt, endAt:end, anchorMs, partial:true }
    const replay = readWar({ schemaVersion:1, ...entry, regions, sites, map:events, graph }, entry)
    if (replay.mapTimes.length) {
      result.entry = { ...entry, rewind:replay }
      if (Array.isArray(raw.storage)) result.storage = raw.storage.filter(row => Array.isArray(row) && row[0] <= end)
    }
  }
  return result
}
