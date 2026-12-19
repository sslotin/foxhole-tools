import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseCSV } from '../../parser/csv-parser.js'
import { HISTORY_KEY, MAX_SCANS, clearHistory, deleteScan, readHistory, recallSubmission, saveScan, snapshot, planImport, commitImport } from './scan-history.mjs'

const csv = type => readFileSync(new URL(`../../parser/examples/u68_${type}.csv`, import.meta.url), 'utf8')
const storage = () => {
  const data = new Map()
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  }
}
const base = csv('base')
const stockpile = csv('stockpile').replace('Seaport - Public', 'Seaport - Regiment Reserve')
const scan = (text, time = Date.now()) => snapshot(parseCSV(text), text, time)

it('roundtrips raw exports, stable item codes, UTC save times, locations and report types', () => {
  const store = storage()
  saveScan(store, scan(base, 1000))
  saveScan(store, scan(stockpile, 2000))
  const { entries } = readHistory(store)
  expect(entries.map(s => s.savedAt)).toEqual([2000, 1000])
  expect(entries.map(s => s.report.isStockpile)).toEqual([true, false])
  expect(entries[0].report.stockpileName).toBe('Regiment Reserve')
  expect(entries[0].exportedAt).toBe('2026.12.07-09.44.27')
  expect(entries[0].raw).toBe(stockpile)
  expect(entries[0].savedAtUtc).toBe('1970-01-01T00:00:02.000Z')
  for (const [i, text] of [stockpile, base].entries()) {
    const recalled = recallSubmission(entries[i])
    expect(recalled.report).toEqual(parseCSV(text))
    expect(recalled.time.getTime()).toBe(entries[i].savedAt)
    expect(recalled.report).not.toBe(entries[i].report)
  }
})

it('keeps a quoted reserve name, coordinates and export time together even with embedded delimiters', () => {
  const quoted = stockpile.replace('Regiment Reserve', 'Reserve, West - ""B""').replace(/^(.+),(.+)$/m, '"$1","$2"')
  const row = scan(quoted)
  expect(row.report).toEqual({ ...parseCSV(stockpile), stockpileName:'Reserve, West - "B"' })
  expect(row.exportedAt).toBe('2026.12.07-09.44.27')
  expect(row.raw).toBe(quoted)
})

it('deduplicates unchanged identical exports but keeps distinct stamps, names, locations and quantities', () => {
  const store = storage()
  const original = scan(stockpile, 1000)
  saveScan(store, original)
  saveScan(store, scan(stockpile.replaceAll('\n', '\r\n'), 2000))
  expect(readHistory(store).entries).toEqual([original])
  saveScan(store, scan(stockpile.replace('09.44.27', '09.45.12'), 3000))
  saveScan(store, scan(stockpile.replace('Regiment Reserve', 'Public'), 4000))
  saveScan(store, scan(stockpile.replace('Baccae Ridge', 'Other Site'), 5000))
  saveScan(store, scan(stockpile.replace(',0\n', ',11\n'), 6000))
  expect(readHistory(store).entries.map(s => s.savedAt)).toEqual([6000, 5000, 4000, 3000, 1000])
})

it('preserves existing war and shard labels when the original CSV is pasted again', () => {
  const store = storage()
  const original = { ...scan(base, 1000), war:'143', shard:'able' }
  saveScan(store, original)
  saveScan(store, scan(base, 2000))
  expect(readHistory(store).entries).toEqual([original])
})

it('allows removal of previously labeled history just over the size limit', () => {
  const store = storage()
  const row = scan(base, 1000)
  saveScan(store, row)
  const data = JSON.parse(store.getItem(HISTORY_KEY))
  row.raw += ' '.repeat(600_000 - JSON.stringify(data).length)
  data.entries[0].raw = row.raw
  const labels = { war:'143', shard:'able' }
  // A prior release could already have written the oversized labeled version.
  Object.assign(row, labels)
  Object.assign(data.entries[0], labels)
  store.setItem(HISTORY_KEY, JSON.stringify(data))
  expect(readHistory(store).entries).toEqual([row])
  expect(deleteScan(store, row.id).issue).toBe('')
  expect(readHistory(store).entries).toEqual([])
})

it('only debounces consecutive identical undated scans briefly', () => {
  const store = storage()
  const undated = base.replace('2026.12.07-09.43.59', '')
  saveScan(store, scan(undated, 1000))
  saveScan(store, scan(undated, 10_000))
  saveScan(store, scan(undated, 90_000))
  saveScan(store, scan(undated.replace(',0\n', ',11\n'), 91_000))
  saveScan(store, scan(undated, 92_000))
  expect(readHistory(store).entries.map(s => s.savedAt)).toEqual([92_000, 91_000, 90_000, 1000])
})

it('caps scans by number and serialized size, retaining the newest scan', () => {
  const store = storage()
  const first = scan(base, 1000)
  const smallReport = { ...first.report, items: { SoldierSupplies: { count: 100 } } }
  for (let i = 0; i <= MAX_SCANS; i++) {
    saveScan(store, { ...first, savedAt: i, id: `scan-${i}`, report: { ...smallReport, subhex: `Site ${i}` } })
  }
  expect(readHistory(store).entries).toHaveLength(MAX_SCANS)
  expect(readHistory(store).entries.at(-1).id).toBe('scan-1')
  const largeItems = Object.fromEntries(Array.from({ length: 600 }, (_, i) => [`Code${i}${'A'.repeat(78)}`, { count: 123 }]))
  for (let i = MAX_SCANS + 1; i < MAX_SCANS + 12; i++) {
    saveScan(store, { ...first, savedAt: i, id: `scan-${i}`, report: { ...smallReport, items: largeItems, subhex: `Site ${i}` } })
  }
  expect(store.getItem(HISTORY_KEY).length).toBeLessThanOrEqual(600_000)
  expect(readHistory(store).entries[0].id).toBe(`scan-${MAX_SCANS + 11}`)
  expect(readHistory(store).entries.some(s => s.id === 'scan-1')).toBe(false)
})

it.each([['Seaport', stockpile, 40], ['Town Base', base, MAX_SCANS]])(
  'retains full %s exports within the same history budget', (_type, text, count) => {
    const store = storage()
    const expected = Array.from({length:count}, (_, i) => scan(text.replace('Baccae Ridge', `Site ${i}`), count - i))
    const plan = planImport(readHistory(store), expected)
    expect(plan.removed).toHaveLength(0)
    expect(commitImport(store, plan).issue).toBe('')
    expect(store.getItem(HISTORY_KEY).length).toBeLessThanOrEqual(600_000)
    const { entries } = readHistory(store)
    expect(entries).toHaveLength(count)
    expect(entries).toEqual(expected)
  })

it('fits the exact escaped UTF-16 budget without retaining layouts for evicted scans', () => {
  const store = storage()
  const current = saveScan(store, scan(stockpile, 1000))
  const first = scan(base, 3000), second = scan(base, 2000)
  const added = [first, second]
  first.raw += '\r\n"\\\t🚚'
  const initial = planImport(current, added)
  first.raw += ' '.repeat(600_000 - initial.raw.length)
  const exact = planImport(current, added)
  expect(exact.raw.length).toBe(600_000)
  expect(JSON.stringify(JSON.parse(exact.raw))).toBe(exact.raw)
  expect(JSON.parse(exact.raw).layouts).toHaveLength(2)
  expect(exact.removed).toEqual([])

  first.raw += 'x'
  const over = planImport(current, added)
  expect(over.removed).toEqual(current.entries)
  expect(JSON.parse(over.raw).layouts).toHaveLength(1)
  expect(commitImport(store, over).issue).toBe('')
  const { entries } = readHistory(store)
  expect(entries).toEqual(added)
  expect(entries[0].report.items.SoldierSupplies).not.toBe(entries[1].report.items.SoldierSupplies)
})

it('previews every eviction, writes once and refuses a stale confirmation from another tab', () => {
  const store = storage()
  const first = scan(base, 1000), second = scan(stockpile, 2000)
  saveScan(store, first)
  saveScan(store, second)
  const large = scan(base.replace('Baccae Ridge', 'Other'), 3000)
  large.raw += ' '.repeat(565_000)
  const plan = planImport(readHistory(store), [large])
  expect(plan.removed.map(s => s.id)).toEqual([first.id])
  const changed = deleteScan(store, first.id)
  expect(commitImport(store, plan).issue).toMatch(/changed/)
  expect(readHistory(store)).toEqual(changed)
  const fresh = planImport(changed, [large])
  let writes = 0
  const writable = { ...store, setItem(...args) { writes++; store.setItem(...args) } }
  expect(commitImport(writable, fresh).issue).toBe('')
  expect(writes).toBe(1)
  expect(readHistory(store).entries).toEqual([large,changed.entries[0]])
})

it('never saves a partial batch on overflow or storage failures', () => {
  const store = storage()
  const current = saveScan(store, scan(base, 1000))
  const large = scan(stockpile, 2000)
  large.raw += ' '.repeat(300_000)
  const overflow = planImport(current, [large, { ...large, id:'other' }])
  expect(overflow.issue).toMatch(/fit|too large/)
  expect(commitImport(store, overflow).issue).toBeTruthy()
  expect(readHistory(store)).toEqual(current)
  const blocked = { ...store, setItem() { throw new Error('full') } }
  expect(commitImport(blocked, planImport(current, [large])).issue).toMatch(/blocked/)
  expect(readHistory(store)).toEqual(current)
})

it('retains the original parsed layout and raw text independently across a mixed history rewrite', () => {
  const store = storage()
  const old = { ...scan(base, 1000), shard:'baker', war:'26' }
  old.report.items = { RenamedCode: { count:100 }, UnavailableCode: { count:0 } }
  const parsedOnly = scan(stockpile, 2000)
  delete parsedOnly.raw
  store.setItem(HISTORY_KEY, JSON.stringify({ version:1, entries:[parsedOnly, old] }))
  const recent = scan(stockpile.replace('Regiment Reserve', 'Public').replaceAll('\n', '\r\n'), 3000)
  saveScan(store, recent)
  const rows = readHistory(store).entries
  expect(rows).toEqual([recent, parsedOnly, old])
  const shirts = row => row.report.items['SoldierSupplies-crated']
  expect(shirts(rows[0])).not.toBe(shirts(rows[1]))
  deleteScan(store, parsedOnly.id)
  expect(readHistory(store).entries).toEqual([recent, old])
  deleteScan(store, recent.id)
  expect(readHistory(store).entries).toEqual([old])
})

it('skips damaged count vectors rather than shifting, merging or guessing item keys', () => {
  const store = storage()
  const good = scan(base, 1)
  const row = (id, layout, items) => ({...good, id, report:{ ...good.report, layout, items }})
  store.setItem(HISTORY_KEY, JSON.stringify({version:2, layouts:[['A','B'], ['A','A'], ['__proto__'], [42]], entries:[
    row('a', 0, [11,0]), row('b', 0, [11]), row('c', 1, [1,2]), row('d', 2, [1]), row('e', 7, []),
    row('f', 0, [3,0.5]), row('g', 0, [1,'2']), row('h', 3, [0]), row('i', '0', [1,2]),
  ]}))
  const out = readHistory(store)
  expect(out.issue).toMatch(/damaged/)
  expect(out.entries).toEqual([{ ...good, id:'a', report:{ ...good.report, items:{A:{count:11}, B:{count:0}} } }])
})

describe('storage failures and deletion', () => {
  it('retains the prior disk state and unrelated keys when saves or removal fail', () => {
    const store = storage()
    store.setItem('settings', '{"version":2}')
    const original = scan(base)
    saveScan(store, original)
    const readOnly = { ...store, setItem() { throw new Error('quota') }, removeItem() { throw new Error('blocked') } }
    expect(saveScan(readOnly, scan(stockpile)).issue).toMatch(/full or blocked/)
    expect(clearHistory(readOnly).entries).toEqual([original])
    expect(readHistory(store).entries).toEqual([original])
    expect(readHistory(undefined).issue).toMatch(/unavailable/)
    expect(readHistory({ getItem() { throw new Error('denied') } }).issue).toMatch(/unavailable/)
    expect(store.getItem('settings')).toBe('{"version":2}')
  })

  it('salvages valid scans but clears only the history key', () => {
    const store = storage()
    const first = scan(base)
    const second = scan(stockpile, first.savedAt + 1)
    const bad = { ...first, id: 'invalid', report: { ...first.report, items: { hasOwnProperty: { count: 8 } } } }
    store.setItem('settings', 'not even JSON')
    store.setItem(HISTORY_KEY, JSON.stringify({ version: 1, entries: [null, first, bad, second, first] }))
    expect(readHistory(store).entries).toEqual([second, first])
    expect(readHistory(store).issue).toMatch(/damaged/)
    expect(deleteScan(store, first.id).entries).toEqual([second])
    expect(clearHistory(store).entries).toEqual([])
    expect(store.getItem(HISTORY_KEY)).toBeNull()
    expect(store.getItem('settings')).toBe('not even JSON')
  })

  it('does not silently replace unrecognized or invalid stored data', () => {
    const store = storage()
    for (const raw of ['{', '{"version":2,"entries":[]}']) {
      store.setItem(HISTORY_KEY, raw)
      expect(saveScan(store, scan(base)).canClear).toBe(true)
      expect(store.getItem(HISTORY_KEY)).toBe(raw)
      expect(clearHistory(store).issue).toBe('')
    }
  })
})
