import { exportRow, parseCSV } from '../../parser/csv-parser.js'
import { MAX_SCANS, MAX_ITEMS, headerFields, itemCode, stampPattern, validHeader } from '../reports/scan-fields.mjs'

export { MAX_SCANS }
export const HISTORY_KEY = 'foxhole.scan-history.v1'
const MAX_LENGTH = 600_000 // UTF-16 code units; leave room for other browser settings.
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)

export function browserStorage() {
  try { return globalThis.localStorage } catch { return undefined }
}

// Keep the literal CSV stamp for duplicate detection, saved scans and sharing.
export function exportStamp(text) {
  const [header] = text.trimStart().split(/\r?\n/, 1)
  const [, stamp] = exportRow(header)
  return stampPattern.test(stamp) ? stamp : null
}

// The game omits the zone suffix. The U68 exports match UTC, not the
// exporting machine's wall clock. Reject normalized dates such as February 31.
export function exportTime(stamp) {
  if (!stampPattern.test(stamp)) return
  const [day, clock] = stamp.split('-')
  const iso = `${day.replaceAll('.', '-')}T${clock.replaceAll('.', ':')}.000Z`
  const at = Date.parse(iso)
  if (Number.isFinite(at) && new Date(at).toISOString() === iso) return at
}

// Validate a shared layout once, but build independent count objects for each scan.
function validCodes(codes) {
  return codes.length > 0 && codes.length <= MAX_ITEMS && codes.every(itemCode)
}

function normalizeReport(report, layouts) {
  if (!isRecord(report) || typeof report.isStockpile !== 'boolean' || !validHeader(report)) return null

  let codes
  if (layouts) {
    if (!Number.isInteger(report.layout) || !Array.isArray(report.items)) return null
    codes = layouts[report.layout]
    if (!Array.isArray(codes) || report.items.length !== codes.length) return null
  } else {
    if (!isRecord(report.items)) return null
    codes = Object.keys(report.items).sort()
    if (!validCodes(codes)) return null
  }
  const items = {}
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i]
    const count = layouts ? report.items[i] : report.items[code]?.count
    if (!Number.isSafeInteger(count) || count < 0) return null
    items[code] = { count }
  }
  return { ...Object.fromEntries(headerFields.map(field => [field, report[field]])),
    coords: report.coords, isStockpile: report.isStockpile, items }
}

export function snapshot(report, text, savedAt = Date.now()) {
  const parsed = normalizeReport(report)
  if (!parsed) return null
  return { id: globalThis.crypto?.randomUUID?.() ?? `${savedAt}-${Math.random().toString(36).slice(2)}`,
    savedAt, savedAtUtc: new Date(savedAt).toISOString(), exportedAt: exportStamp(text), raw: text, report: parsed }
}

export function scanCSV(text, savedAt) {
  if (text.length > 300_000) throw new Error('export is too large')
  const scan = snapshot(parseCSV(text), text, savedAt)
  if (!scan) throw new Error('the export contains invalid inventory data')
  return scan
}

function normalizeScan(scan, layouts) {
  if (!isRecord(scan) || typeof scan.id !== 'string' || !scan.id || scan.id.length > 128
    || !Number.isSafeInteger(scan.savedAt) || scan.savedAt < 0 || !Number.isFinite(new Date(scan.savedAt).getTime())
    || !(scan.exportedAt === null || (typeof scan.exportedAt === 'string' && stampPattern.test(scan.exportedAt)))) return null
  const report = normalizeReport(scan.report, layouts)
  // Old snapshots lack the original CSV and remain readable after the upgrade.
  const optional = {}
  if (typeof scan.raw === 'string' && scan.raw.length <= MAX_LENGTH) optional.raw = scan.raw
  for (const key of ['war', 'shard']) if (typeof scan[key] === 'string' && scan[key].length <= 64 && scan[key].trim()) optional[key] = scan[key]
  return report && { id: scan.id, savedAt: scan.savedAt, savedAtUtc: new Date(scan.savedAt).toISOString(), exportedAt: scan.exportedAt, ...optional, report }
}

function sameSite(a, b) {
  return a.isStockpile === b.isStockpile && a.coords === b.coords && headerFields.every(field => a[field] === b[field])
}

export function duplicateScan(scans, scan) {
  const sites = scans.filter(previous => sameSite(previous.report, scan.report))
  // When the game provides no export stamp, only debounce consecutive same-site snapshots.
  const candidates = scan.exportedAt ? sites : sites.slice(0, 1)
  return candidates.find(previous => previous.exportedAt === scan.exportedAt
    && (scan.exportedAt || (scan.savedAt >= previous.savedAt && scan.savedAt - previous.savedAt <= 60_000))
    && JSON.stringify(previous.report.items) === JSON.stringify(scan.report.items))
}

const result = (entries = [], issue = '', canClear = entries.length > 0) => ({ entries, issue, canClear })
const unreadable = () => result([], 'Saved history could not be read. Clear it to start again.', true)

export function readHistory(storage) {
  if (!storage) return result([], 'Browser storage is unavailable. New scans still work, but cannot be saved here.')
  let raw
  try { raw = storage.getItem(HISTORY_KEY) }
  catch { return result([], 'Browser storage is unavailable. New scans still work, but cannot be saved here.') }
  if (raw === null) return result()
  // Older label writes could exceed the save budget. Allow enough headroom to
  // recover those scans (two short labels per entry), but still bound parsing.
  if (raw.length > MAX_LENGTH + MAX_SCANS * 40) return unreadable()

  try {
    const data = JSON.parse(raw)
    if (!Array.isArray(data?.entries) || ![1, 2].includes(data.version)) return unreadable()
    let layouts
    if (data.version === 2) {
      if (!Array.isArray(data.layouts) || !data.layouts.length || data.layouts.length > MAX_SCANS || data.entries.length > MAX_SCANS) return unreadable()
      layouts = data.layouts.map(codes => Array.isArray(codes) && validCodes(codes) && new Set(codes).size === codes.length ? codes : null)
    }
    const seen = new Set()
    const entries = []
    for (const value of data.entries) {
      const scan = normalizeScan(value, layouts)
      if (!scan || seen.has(scan.id)) continue
      seen.add(scan.id)
      entries.push(scan)
    }
    entries.sort((a, b) => b.savedAt - a.savedAt)
    return result(entries.slice(0, MAX_SCANS), entries.length !== data.entries.length ? 'Some damaged scans could not be loaded.' : '', true)
  } catch { return unreadable() }
}

// A full seaport repeats 460 keys on every scan. Share their exact order on
// disk, not a reference to today's CSV parser: old item layouts must survive
// game updates. Raw CSV and parsed-only snapshots remain independent.
function packHistory(entries, budget = Infinity) {
  const layouts = [], index = new Map(), packed = []
  // Only join complete JSON values. Count their escaped UTF-16 lengths plus
  // the commas in each array, stopping before the first row that won't fit.
  const encode = () => `{"version":2,"layouts":[${layouts.join(',')}],"entries":[${packed.join(',')}]}`
  let length = encode().length
  for (const { report, ...scan } of entries) {
    const codes = Object.keys(report.items)
    const key = codes.join(',') // normalized item codes cannot contain commas
    const layout = index.get(key) ?? layouts.length
    const items = codes.map(code => report.items[code].count)
    const row = JSON.stringify({ ...scan, report:{ ...report, layout, items } })
    const newLayout = layout === layouts.length ? JSON.stringify(codes) : null
    length += row.length + (packed.length ? 1 : 0)
    if (newLayout) length += newLayout.length + (layouts.length ? 1 : 0)
    if (length > budget) break
    if (newLayout) {
      index.set(key, layout)
      layouts.push(newLayout)
    }
    packed.push(row)
  }
  return { raw: encode(), count: packed.length }
}
const encodeHistory = entries => packHistory(entries).raw

function persist(storage, current, entries, raw = encodeHistory(entries)) {
  try {
    if (raw.length > MAX_LENGTH && raw.length >= (storage.getItem(HISTORY_KEY)?.length ?? 0)) {
      return { ...current, issue: 'Scan history is full.' }
    }
    if (!entries.length) storage.removeItem(HISTORY_KEY)
    else storage.setItem(HISTORY_KEY, raw)
    return result(entries)
  } catch {
    return { ...current, issue: 'Could not change saved history. Browser storage may be full or blocked.' }
  }
}

// `added` contains distinct, already validated snapshots in display order.
// A batch must fit as a whole; never save the first files then evict them.
export function planImport(current, added) {
  if (added.length > MAX_SCANS) return { issue:`Select up to ${MAX_SCANS} files.` }
  const proposed = [...added, ...current.entries]
  const { count, raw } = packHistory(proposed.slice(0, MAX_SCANS), MAX_LENGTH)
  if (count < added.length) return { issue:'These scans do not fit in history. Select fewer files.' }
  return { current, added, entries:proposed.slice(0, count), raw, removed:proposed.slice(count) }
}

export function commitImport(storage, plan) {
  const current = readHistory(storage)
  if (current.issue) return current
  if (plan.issue) return { ...current, issue:plan.issue }
  // The dialog can stay open while a second tab changes the history.
  if (encodeHistory(current.entries) !== encodeHistory(plan.current.entries)) {
    return { ...current, issue:'Saved history changed. Review the files again.' }
  }
  return persist(storage, current, plan.entries, plan.raw)
}

export function saveScan(storage, scan) {
  const current = readHistory(storage)
  if (!storage || (current.issue && !current.entries.length)) return current
  if (!scan) return { ...current, issue: 'This report could not be saved to scan history.' }
  if (duplicateScan(current.entries, scan)) return current
  const plan = planImport(current, [scan])
  if (plan.issue) return { ...current, issue: 'This report is too large to save to scan history.' }
  const saved = persist(storage, current, plan.entries, plan.raw)
  // Report only evictions caused by this write, not scans another tab deleted.
  return !saved.issue && plan.removed.length ? { ...saved, removed: plan.removed } : saved
}

export function deleteScan(storage, id) {
  // Remove only the confirmed IDs, including collapsed rows, in one write.
  const ids = new Set([].concat(id))
  const current = readHistory(storage)
  const keep = current.entries.filter(scan => !ids.has(scan.id))
  return keep.length === current.entries.length ? current : persist(storage, current, keep)
}

export function clearHistory(storage) {
  const current = readHistory(storage)
  return current.canClear ? persist(storage, current, []) : current
}

export function recallSubmission(scan) {
  // A report session must never mutate the local history entry.
  return { report: normalizeReport(scan.report), time: new Date(scan.savedAt), scan }
}
