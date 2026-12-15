import { eligibleCodes, normalizeSettings } from '../components/report-settings.mjs'
import { catalog, normalizeProfile } from './profiles.mjs'
import { knownScope, stockpileReplacements } from './selection.mjs'
import { planQuantities } from './quantities.mjs'
import { MAX_SCANS, MAX_ITEMS, headerFields, itemCode, validHeader } from './scan-fields.mjs'

const codes = new Set(eligibleCodes.stockpile.flatMap(code => [code, `${code}-crated`]))
const fail = () => { throw Error('invalid or incompatible stockpile planner state') }

// This is a planner snapshot, not imported CSV history. Missing war/shard labels
// and game export timestamps stay unknown.
export function importLegacyStockpileState(input) {
  const data = typeof input === 'string' ? JSON.parse(input) : input
  if (data?.type !== 'foxhole-stockpile-state' || data?.version !== 1 || !Array.isArray(data.submissions)
    || data.submissions.length > MAX_SCANS || !Array.isArray(data.targetIndices) || !Array.isArray(data.sourceIndices)
    || data.targetIndices.length > MAX_SCANS || data.sourceIndices.length > MAX_SCANS) fail()
  const indexToId = index => `legacy-${index}`
  const indices = [...new Set([...data.targetIndices, ...data.sourceIndices])]
  if (!indices.length || indices.some(index => !Number.isInteger(index) || index < 0 || !data.submissions[index])) fail()
  const scans = indices.map(index => {
    const { report, time, war, shard } = data.submissions[index]
    if ((war !== undefined && (typeof war !== 'string' || !/^[1-9]\d{0,5}$/.test(war)))
      || (shard !== undefined && (typeof shard !== 'string' || !/^(able|baker|charlie)$/i.test(shard)))) fail()
    const savedAt = typeof time === 'string' ? Date.parse(time) : NaN
    if (!Number.isSafeInteger(savedAt) || savedAt < 0 || report?.isStockpile !== true
      || !validHeader(report)
      || !report.items || typeof report.items !== 'object' || Array.isArray(report.items)) fail()
    const entries = Object.entries(report.items)
    if (!entries.length || entries.length > MAX_ITEMS) fail()
    const items = Object.fromEntries(entries.flatMap(([code, value]) => {
      if (!itemCode(code) || !Number.isSafeInteger(value?.count) || value.count < 0) fail()
      return codes.has(code) ? [[code, {count: value.count}]] : []
    }))
    if (!Object.keys(items).length) fail()
    return { id: indexToId(index), savedAt, exportedAt: null, ...(war && { war }), ...(shard && { shard }), report: {
      ...Object.fromEntries(headerFields.map(field => [field, report[field]])), coords: report.coords, items, isStockpile: true,
    } }
  })
  // Never apply saved quantities to a selection the workspace would silently collapse.
  for (const [i, scan] of scans.entries()) {
    const replaced = stockpileReplacements(scan, scans.slice(0, i))
    if (!replaced) fail()
    if (replaced.length) throw Error(`multiple scans selected for ${scan.report.subhex} · ${scan.report.stockpileName}; select one scan per stockpile`)
  }
  const unverified = scans.length > 1 && scans.some(scan => !knownScope(scan))
  // Old JSON exports had neither labels nor confirmation metadata.
  const unlabeledLegacy = data.unverified === undefined && scans.every(scan => !scan.war && !scan.shard)
  if (unverified && data.unverified !== true && !unlabeledLegacy) fail()
  const profile = normalizeProfile('midline', data.workspaceProfile, normalizeSettings({ ...data.settings, version: 2 }))
  const sources = [...new Set(data.sourceIndices.filter(index => !data.targetIndices.includes(index)))]
  return { scans, state: {
    targetIds: [...new Set(data.targetIndices)].map(indexToId), sourceIds: sources.map(indexToId), profile,
    ...planQuantities(data, catalog.midline),
    unverified,
  } }
}
