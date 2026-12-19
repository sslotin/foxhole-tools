import { base, collect, readJson, validateLayer, validateMaps, validateReport, validateWar, warKey, warPhase } from '../../src/war-map/war-api.mjs'
import { HISTORY_ICONS } from '../../src/war-map/history-codec.mjs'
import { condition, withCasualtyStore, key, recent } from './_shared/casualties.mjs'
import { sameWar, storeHistory } from './_shared/war-history.mjs'

export const config = { schedule: '*/5 * * * *' }

async function get(path, validate, signal) {
  signal.throwIfAborted()
  const response = await fetch(base + path, { signal, redirect: 'error', credentials: 'omit' })
  if (response.status !== 200) {
    void response.body?.cancel().catch(() => {})
    throw new Error(`${path}: HTTP ${response.status}`)
  }
  return validate(await readJson(response))
}

async function dynamicMarkers(maps, deadline) {
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, deadline])
  try {
    const rows = await collect(maps, async name => {
      const layer = await get(`maps/${name}/dynamic/public`, data => validateLayer(data, false), signal)
      // Ordering of unrelated API items isn't a map change.
      const items = layer.mapItems.filter(item => HISTORY_ICONS.has(item.iconType))
        .map(({ x, y, iconType, teamId, flags }) => [x, y, iconType, teamId, flags])
        .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3].localeCompare(b[3]) || a[4] - b[4])
      return [name, items]
    })
    return Object.fromEntries(rows)
  } catch {
    console.warn('Recording counters without markers: incomplete public map poll')
    return null
  } finally {
    controller.abort()
  }
}

async function storePoll(db, signal, identity, sample, markers) {
  for (let attempt = 0; attempt < 4; attempt++) {
    signal.throwIfAborted()
    const record = await db.getWithMetadata(key, { type: 'json' })
    const prior = record?.data
    // A public day URL contains only the war number. Never repoint a cached
    // URL to a different conquest, even if an upstream clock jumps forward.
    if (prior && (prior.samples.at(-1)?.at >= sample.at || prior.anchorMs > identity.anchorMs ||
      prior.warNumber > identity.warNumber || (prior.warNumber === identity.warNumber && !sameWar(prior, identity)))) return
    const samples = prior && sameWar(prior, identity) ? recent([...prior.samples, sample], sample.at) : [sample]
    signal.throwIfAborted()
    if ((await db.setJSON(key, { ...identity, samples }, condition(record))).modified) {
      await storeHistory(db, signal, identity, { ...sample, markers })
      return
    }
  }
  throw new Error('Casualty sample contention')
}

export default async function sampleCasualties() {
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(27_000)])
  // Reserve time for the identity recheck and conditional writes even if
  // the dynamic API stalls. Report collection gets first use of all ten slots.
  const dynamicDeadline = AbortSignal.any([signal, AbortSignal.timeout(17_000)])
  try {
    const war = await get('war', validateWar, signal)
    if (warPhase(war, Date.now()) !== 'Conquest') return
    const maps = await get('maps', validateMaps, signal)
    const rows = await collect(maps, async name => {
      const report = await get(`warReport/${name}`, validateReport, signal)
      return [name, [report.wardenCasualties, report.colonialCasualties]]
    })
    const markers = await dynamicMarkers(maps, dynamicDeadline)
    const [finalMaps, finalWar] = await Promise.all([get('maps', validateMaps, signal), get('war', validateWar, signal)])
    const at = Date.now()
    if (warKey(war, 'Conquest') !== warKey(finalWar, warPhase(finalWar, at)) || maps.join() !== finalMaps.join()) return

    const { warId, warNumber, conquestStartTime: anchorMs } = war
    const sample = { at, regions: Object.fromEntries(rows) }
    await withCasualtyStore(signal, db => storePoll(db, signal, { warId, warNumber, anchorMs }, sample, markers))
  } finally {
    controller.abort()
  }
}
