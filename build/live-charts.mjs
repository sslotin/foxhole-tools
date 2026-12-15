import { liveEvents } from './live-events.mjs'

export const counter = value => typeof value === 'string' && /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null

export const validRegionName = region => /^[A-Za-z][A-Za-z0-9]{0,62}$/.test(region)

export function nativeRegion(map, region) {
  return validRegionName(region) && Object.hasOwn(map.regions ?? {}, region)
}

export function chartIdentity(snapshot, anchorMs) {
  const { warId, warNumber, shard, capturedAt, phase } = snapshot
  if (!warId || shard !== 'Able' || phase !== 'Conquest' || !Number.isSafeInteger(anchorMs) ||
      anchorMs <= 0 || !(Date.parse(capturedAt) >= anchorMs)) return
  return { source: 'FoxholeStats', warId, warNumber, shard, capturedAt, start: Math.ceil(anchorMs / 1000), anchorMs }
}

// Both live Able chart types have this prefix. The tooltip columns separate
// the reported hourly rates; counters are not rates.
const columns = ['Time', 'Warden Players', 'Collie Players', 'Warden Captures', 'Collie Captures',
  'Warden Casualties', 'Collie Casualties', 'Warden Casualty Rate', 'tooltip', 'Collie Casualty Rate', 'tooltip']
const mapName = region => region ?? 'Conquest_Total'

function selectedChart(page, region, warNumber) {
  const maps = [...page.matchAll(/window\.location\.href = "\/index\.php\?map=([^&"]+)&days=/g)]
  const selections = [...page.matchAll(/<option selected='selected' value='([^']+)'>([^<]+)<\/option>/g)]
  return maps.length === 1 && maps[0][1] === mapName(region) &&
    page.includes(`<a class='active' href="https://foxholestats.com/">ABLE</a>`) &&
    selections.length === 1 && selections[0][1] === '999' && selections[0][2] === `WC${warNumber}`
}

export function parsePage(page, snapshot, identity, region, { requireHistory = false } = {}) {
  const { warNumber, anchorMs, capturedAt } = identity
  const end = Date.parse(capturedAt)
  const wars = [...page.matchAll(/World Conquest\s+(\d+)\b/g)]
  if (!wars.length || wars.some(m => Number(m[1]) !== warNumber)) return
  if (region !== null && !nativeRegion(snapshot, region)) return
  if ((region !== null || requireHistory) && !selectedChart(page, region, warNumber)) return
  const labels = [...page.matchAll(/data1\.addColumn\(([^\n]*?)\);/g)].map(([, spec]) =>
    spec === "{type: 'string', role: 'tooltip'}" ? 'tooltip' : /^(?:'datetime'|'number'), '([^']+)'$/.exec(spec)?.[1])
  if (columns.some((name, i) => labels[i] !== name)) return
  const graph = [], activity = []
  for (const match of page.matchAll(/data1\.addRow\(\[new Date\((\d+)\),([^\r\n]{1,2048}?)\]\);/g)) {
    const millis = counter(match[1])
    if (millis == null || millis % 1000 !== 0) return
    if (millis < anchorMs || millis > end) continue
    const fields = match[2].split(',').map(s => s.trim())
    const t = millis / 1000
    if (fields.length < 10 || graph.length >= 10_000 || t <= graph.at(-1)?.[0]) return
    const [w, c, wt, ct, wr, cr] = [2, 3, 4, 5, 6, 8].map(i =>
      fields[i] === '' || fields[i] === 'null' ? null : counter(fields[i]) ?? NaN)
    if ([w, c, wr, cr].some(Number.isNaN)) return
    const totals = [Number.isNaN(wt) ? null : wt, Number.isNaN(ct) ? null : ct]
    graph.push([t, w, c, wr, cr, ...totals])
    if (region !== null) activity.push([t, ...totals, wr, cr])
  }
  // A quiet hex can have older reports. They are still valid for rewind;
  // the graph leaves a gap instead of presenting them as live observations.
  if (graph.length < 2) return
  if (region !== null) return { charts: { ...identity, graph, region }, activity }
  const events = liveEvents(page, snapshot.regions, anchorMs, end)
  if (requireHistory && !events) return
  return { charts: { ...identity, graph, ...events } }
}

export async function statsPage(region, signal = AbortSignal.timeout(6000)) {
  const url = `https://foxholestats.com/index.php?map=${mapName(region)}&days=999`
  const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal })
  if (!response.ok) { await response.body?.cancel(); return }
  let bytes = 0
  const chunks = []
  for await (const chunk of response.body) {
    bytes += chunk.length
    // The full event feed grows throughout conquest; match the archive parser cap.
    if (bytes > 16 * 1024 * 1024) return
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}
