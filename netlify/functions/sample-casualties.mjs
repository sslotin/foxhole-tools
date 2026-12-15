import { base, collect, readJson, validateMaps, validateReport, validateWar, warKey, warPhase } from '../../src/war-map/war-api.mjs'
import { withCasualtyStore, key, recent } from './_shared/casualties.mjs'

export const config = { schedule: '*/5 * * * *' }

export default async function sampleCasualties() {
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(22_000)])
  async function get(path, validate) {
    signal.throwIfAborted()
    const response = await fetch(base + path, { signal, redirect: 'error', credentials: 'omit' })
    if (response.status !== 200) throw new Error(`${path}: HTTP ${response.status}`)
    return validate(await readJson(response))
  }

  try {
    const war = await get('war', validateWar)
    if (warPhase(war, Date.now()) !== 'Conquest') return
    const maps = await get('maps', validateMaps)
    const rows = await collect(maps, async name => {
      const report = await get(`warReport/${name}`, validateReport)
      return [name, [report.wardenCasualties, report.colonialCasualties]]
    })
    // Never combine reports across a roster or phase change.
    const finalMaps = await get('maps', validateMaps)
    const finalWar = await get('war', validateWar)
    const at = Date.now()
    if (warKey(war, 'Conquest') !== warKey(finalWar, warPhase(finalWar, at)) || maps.join() !== finalMaps.join()) return

    const { warId, warNumber, conquestStartTime: anchorMs } = war
    await withCasualtyStore(signal, async db => {
      const record = await db.getWithMetadata(key, { type: 'json' })
      const prior = record?.data
      if (prior && (prior.samples.at(-1)?.at >= at || prior.anchorMs > anchorMs || prior.warNumber > warNumber)) return
      const sameWar = prior?.warId === warId && prior.warNumber === warNumber && prior.anchorMs === anchorMs
      const sample = { at, regions: Object.fromEntries(rows) }
      const samples = sameWar ? recent([...prior.samples, sample], at) : [sample]
      // A concurrent winner owns this interval; don't replay an older poll over it.
      signal.throwIfAborted()
      await db.setJSON(key, { warId, warNumber, anchorMs, samples }, record ? { onlyIfMatch: record.etag } : { onlyIfNew: true })
    })
  } finally {
    controller.abort()
  }
}
