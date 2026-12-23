import { exportRow, parseCSV } from '../../../parser/csv-parser.js'
import { MAX_ITEM_FORMULA } from '../../../src/reports/formula.mjs'
import { MAX_STAT_FORMULA, STAT_SLOTS } from '../../../src/reports/frontline-stats.mjs'
import { MAX_CRATES } from '../../../src/reports/quantities.mjs'
import { MAX_SCANS, MAX_ITEMS, headerFields, itemCode as code, stampPattern, validHeader } from '../../../src/reports/scan-fields.mjs'
import { stockpileReplacements } from '../../../src/reports/selection.mjs'
import { SHARE_PATHS } from './share-id.mjs'

const ROUTES = new Set(['/', ...Object.values(SHARE_PATHS), '/data', '/tips', '/about', '/tech'])
const CONTROL = /[\x00-\x1f\x7f]/

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
function keys(value, required) {
  return record(value) && Object.keys(value).length === required.length && required.every(key => Object.hasOwn(value, key))
}
const text = (value, max) => typeof value === 'string' && value.length <= max && !CONTROL.test(value)
const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max
const codeMap = (value, max, check) => record(value) && Object.keys(value).length <= max
  && Object.entries(value).every(([key, val]) => code(key) && check(val))
const codeList = (value, max) => Array.isArray(value) && value.length <= max && value.every(code)
  && new Set(value).size === value.length
const count = n => integer(n, 0, 1_000_000_000_000)

function stockReport(report) {
  return keys(report, [...headerFields, 'coords', 'isStockpile', 'items']) && typeof report.isStockpile === 'boolean'
    && validHeader(report, text)
    && codeMap(report.items, MAX_ITEMS, item => keys(item, ['count']) && count(item.count))
    && Object.keys(report.items).length > 0
}

const nonempty = (value, max) => text(value, max) && value.trim().length > 0
const epoch = value => integer(value, 0, 8.64e15)
const boolean = value => typeof value === 'boolean'
const crates = value => integer(value, 0, MAX_CRATES)
const target = (value, max) => Number.isFinite(value) && value >= 0 && value <= max
const formula = (value, max) => typeof value === 'string' && value.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)

function sharedScan(scan, midline) {
  if (!record(scan)) return false
  const fields = [...headerFields, 'coords', 'savedAt', 'exportedAt', 'items']
  for (const key of ['war', 'shard']) {
    if (!Object.hasOwn(scan, key)) continue
    if (!nonempty(scan[key], 64)) return false
    fields.push(key)
  }
  if (!midline && Object.hasOwn(scan, 'latestAt')) {
    if (!epoch(scan.latestAt) || scan.latestAt < scan.savedAt) return false
    fields.push('latestAt')
  }
  return keys(scan, fields) && validHeader(scan, text) && epoch(scan.savedAt)
    && (scan.exportedAt === null || (typeof scan.exportedAt === 'string' && stampPattern.test(scan.exportedAt)))
    && codeMap(scan.items, MAX_ITEMS, count)
}

// Validate the normalized wire fields without loading the browser's item catalog.
function sharedProfile(profile, midline) {
  const fields = ['warden', 'order', 'targetShirts']
  if (midline) fields.push('targetShirtCrates', 'hiddenCrates', 'hideZero', 'hideFiltered', 'filters', 'targets')
  else fields.push('hiddenItems', 'zero', 'formulas', 'shortNames', 'stats')
  if (!keys(profile, fields) || !boolean(profile.warden) || !target(profile.targetShirts, 10000)
    || !Array.isArray(profile.order) || profile.order.length > 800
    || !codeList(profile.order.filter(item => item !== null), 800)) return false
  if (midline) return target(profile.targetShirtCrates, 1000) && codeList(profile.hiddenCrates, 1000)
    && boolean(profile.hideZero) && boolean(profile.hideFiltered) && codeMap(profile.targets, MAX_ITEMS, crates)
    && Array.isArray(profile.filters) && profile.filters.length <= 32 && profile.filters.every(filter =>
      keys(filter, ['name', 'codes']) && nonempty(filter.name, 40) && codeList(filter.codes, 1000))
  return codeList(profile.hiddenItems, 1000) && codeMap(profile.zero, MAX_ITEMS, boolean)
    && codeMap(profile.formulas, MAX_ITEMS, value => formula(value, MAX_ITEM_FORMULA))
    && codeMap(profile.shortNames, MAX_ITEMS, value => nonempty(value, 40))
    && Array.isArray(profile.stats) && profile.stats.length === STAT_SLOTS && profile.stats.every(slot =>
      keys(slot, ['text', 'formula']) && text(slot.text, 40) && formula(slot.formula, MAX_STAT_FORMULA))
}

function reports(data, midline) {
  const fields = ['targets', 'sources', 'profile', 'profileName', 'editing']
  if (midline) fields.push('shoppingList', 'autofillCount', 'transfer')
  if (!keys(data, fields) || !nonempty(data.profileName, 40) || !boolean(data.editing)
    || !sharedProfile(data.profile, midline)) return false
  const { targets, sources } = data
  if (!Array.isArray(targets) || !Array.isArray(sources)) return false
  const n = targets.length + sources.length
  if (midline ? n < 1 || n > MAX_SCANS : targets.length !== 1 || sources.length > 1) return false
  const scans = [...targets, ...sources]
  if (!scans.every(scan => sharedScan(scan, midline))) return false
  if (!midline) return true
  if (!boolean(data.transfer) || !crates(data.autofillCount)
    || !codeMap(data.shoppingList, MAX_ITEMS, qty => integer(qty, 1, MAX_CRATES))) return false
  // Reuse local selection rules: neither conflicts nor replacements are valid in a snapshot.
  const selection = []
  for (const { war, shard, ...report } of scans) {
    const scan = { id: selection.length, war, shard, report: { ...report, isStockpile: true } }
    if (stockpileReplacements(scan, selection)?.length !== 0) return false
    selection.push(scan)
  }
  return true
}

function calculator(data) {
  return keys(data, ['version', 'desired', 'selectedRecipes', 'imported', 'skipAutoImport', 'energyImported'])
    && data.version === 1 && Array.isArray(data.desired) && data.desired.length > 0 && data.desired.length <= 250
    && data.desired.every(target => (keys(target, ['codeName', 'qty'])
      || (keys(target, ['codeName', 'qty', 'inCrates']) && typeof target.inCrates === 'boolean'))
      && code(target.codeName) && integer(target.qty, 1, 1_000_000))
    && new Set(data.desired.map(target => target.codeName)).size === data.desired.length
    && codeMap(data.selectedRecipes, 250, id => typeof id === 'string' && /^[A-Za-z0-9_-]+:[A-Za-z0-9_-]*:\d+$/.test(id) && id.length <= 128)
    && codeList(data.imported, 250) && codeList(data.skipAutoImport, 250) && typeof data.energyImported === 'boolean'
}

export function validShare(value) {
  if (!keys(value, ['mode', 'data'])) return false
  if (value.mode === 'calc') return calculator(value.data)
  if (value.mode === 'frontline' || value.mode === 'midline') return reports(value.data, value.mode === 'midline')
  return false
}

export function validScanCSV(raw) {
  if (typeof raw !== 'string' || raw.length > 60_000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(raw)) return false
  const lines = raw.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  if (lines.length < 2 || lines.length > MAX_ITEMS + 1) return false
  // Only game headers with trailing coordinates unambiguously delimit an
  // unquoted reserve name containing commas. Keep rejecting extra item columns.
  const twoColumns = /^(?:[^,]+|"(?:[^"]|"")*"),[^,]+$/
  const [header, stamp] = exportRow(lines[0])
  if (!text(header, 512) || header.split(' - ').length < 4) return false
  if (lines[0].includes(',') && !stampPattern.test(stamp)) return false
  const unquoted = header.includes(',') && !twoColumns.test(lines[0])
  if (unquoted && (lines[0].includes('"') || header.split(',', 1)[0].split(' - ').length < 4)) return false
  for (const row of lines.slice(1)) {
    const [label, count] = exportRow(row)
    if (!twoColumns.test(row) || !text(label, 256) || !/^\d{1,10}$/.test(count)) return false
  }
  try {
    const parsed = parseCSV(raw)
    if (unquoted && !(parsed.isStockpile && parsed.coords && parsed.stockpileName.includes(','))) return false
    return headerFields.every(field => parsed[field].trim()) && stockReport(parsed)
  } catch { return false }
}

export function validEvent(value) {
  if (!record(value) || typeof value.userId !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(value.userId)) return false
  if (value.type === 'page') return keys(value, ['type', 'userId', 'path']) && ROUTES.has(value.path)
  if (value.type === 'scan') return keys(value, ['type', 'userId', 'raw']) && validScanCSV(value.raw)
  return false
}
