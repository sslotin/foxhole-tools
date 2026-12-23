import { expect, it } from 'vitest'
import { appendDay, DAY_MS, decodeDay, encodeDay, hasExtendedMarkers, validateHistoryIndex } from './history-codec.mjs'

const identity = { warId: 'native', warNumber: 143, anchorMs: 1800000000123 }
const partition = { ...identity, day: 2 }
const at = identity.anchorMs + 2 * DAY_MS
const items = [33, 52, 88, 45, 46, 47, 56, 57, 58].map((icon, i) =>
  [0.10000000000000002, 0, icon, ['NONE', 'COLONIALS', 'WARDENS'][i % 3], i * 4])
const sample = { at, regions: { A: [0, 3], B: [1, 2] }, markers: { A: items, B: [] } }
const first = () => encodeDay(partition, [sample])

it('round trips exact markers including co-located sites, flag changes, removals and roster changes', () => {
  const changed = [items[1], [1, 0, 52, 'WARDENS', 16], ...items.slice(3)]
  const input = [sample, { ...sample, at: at + 1 },
    { at: at + 3, regions: { A: [2, 4], B: [1, 2] }, markers: { A: changed, B: [] } },
    { at: at + 4, regions: { A: [1, 0], C: [2, 3] }, markers: { A: [], C: items } },
    { ...sample, at: at + DAY_MS - 1 },
  ]
  const raw = encodeDay(partition, structuredClone(input))
  expect(raw.rows[1]).toEqual([1, [], []])
  expect(raw.rows[2]).toEqual([3, [0, 2, 4], [0, [2, 0], [1, changed[1]]]])
  const decoded = decodeDay(JSON.parse(JSON.stringify(raw)))
  expect(decoded).toEqual(input)
  expect(decoded[1].regions).toBe(decoded[0].regions)
  expect(decoded[1].markers).toBe(decoded[0].markers)
  expect(decoded[2].markers.B).toBe(decoded[0].markers.B)
  expect(decoded[2].regions.B).toBe(decoded[0].regions.B)
  expect(decoded[2].markers.A[0]).toBe(decoded[0].markers.A[1])
  const initial = first()
  expect(input.slice(1).reduce(appendDay, initial)).toEqual(raw)
  expect(initial).toEqual(first())
  expect(appendDay(raw, sample)).toBeNull()
})

it('can start without a map and requires fresh observations after any map gap', () => {
  const missing = { ...sample, markers: null }
  const input = [missing, { ...sample, at: at + 1 }, { ...missing, at: at + 2 }, { ...sample, at: at + 3 }]
  const raw = encodeDay(partition, input)
  expect(decodeDay(raw)).toEqual(input)
  expect(raw.rows[1][2]).toEqual(raw.rows[3][2])
  raw.rows[3][2] = []
  expect(() => decodeDay(raw)).toThrow()
})

it('keeps a busy 53-region day compact and does not synthesize missing observations', () => {
  const names = Array.from({ length: 53 }, (_, i) => `Map${i}`)
  const markers = Object.fromEntries(names.map(name => [name, items]))
  const samples = Array.from({ length: 288 }, (_, i) => ({
    at: at + i * 300000, markers,
    regions: Object.fromEntries(names.map((name, j) => [name, [i * 1000 + j, i * 2000 + j]])),
  }))
  samples.splice(2, 7)
  const raw = encodeDay(partition, samples)
  expect(JSON.stringify(raw).length).toBeLessThan(320000)
  expect(decodeDay(raw).map(row => row.at)).toEqual(samples.map(row => row.at))
})

it('stores a full day of 53-region extended markers with frequent status changes as sparse edits', () => {
  const names = Array.from({ length: 53 }, (_, i) => `Map${i}`)
  const sites = [...items, ...Array.from({ length: 41 }, (_, j) =>
    [(j + 1) / 43, 0.456789, 35, 'COLONIALS', 0])]
  const samples = Array.from({ length: 288 }, (_, i) => ({
    at: at + i * 300000,
    markers: Object.fromEntries(names.map(name => [name, [...sites.slice(0, -1), [1, 1, 35, 'WARDENS', i % 2]]])),
    regions: Object.fromEntries(names.map((name, j) => [name, [i * 1000 + j, i * 2000 + j]])),
  }))
  const raw = appendDay(encodeDay(partition, samples.slice(0, -1)), samples.at(-1))
  expect(JSON.stringify(raw).length).toBeLessThan(1200000)
  const rows = decodeDay(raw)
  expect(rows).toHaveLength(288)
  expect(rows.at(-1)).toEqual(samples.at(-1))
  expect(rows[287].markers.Map0[0]).toBe(rows[0].markers.Map0[0])
  expect(hasExtendedMarkers(null)).toBe(false)
  expect(hasExtendedMarkers(sample.markers)).toBe(false)
  expect(hasExtendedMarkers(rows[287].markers)).toBe(true)
})

it('rejects invalid epochs, counters, roster and layers before storage', () => {
  for (const patch of [{ at: at - 1 }, { at: at + DAY_MS }, { regions: { A: [2, 3] } }, { markers: { A: [] } },
    { regions: { A: [-1, 2], B: [0, 0] } }, { markers: { A: Array(257).fill(items[0]), B: [] } }]) {
    expect(() => encodeDay(partition, [{ ...sample, ...patch }])).toThrow()
  }
  expect(() => encodeDay(partition, [sample, sample])).toThrow()
  expect(() => encodeDay(partition, [])).toThrow()
  for (const item of [[0, 1, 99, 'NONE', 0], [1, 1, 33, 'A', 1], [-1, 0, 56, 'NONE', 0], [0, 1, 45, 'NONE', -1]]) {
    expect(() => encodeDay(partition, [{ ...sample, markers: { A: [item], B: [] } }])).toThrow()
  }
})

it('rejects malformed, out-of-bounds, duplicate and incomplete deltas', () => {
  for (const patch of [{ schemaVersion: 2 }, { warNumber: 0 }, { day: 1000 }, { anchorMs: -1 }, { warId: '' },
    { names: ['HomeRegionW', 'B'] }, { names: ['A', 'A'] }, { names: ['__proto__', 'B'] }, { extra: 'x' },
    { rows: Array(385).fill([]) }, { rows: [[0, [0, 2, 3], []]] }]) {
    expect(() => decodeDay({ ...first(), ...patch })).toThrow()
  }
  for (const row of [[0, [], []], [DAY_MS, [], []], [1, [1, 0, 0, 1, 2, 3], []], [1, [2, 0, 1], []],
    [1, [], [0, [999], []]], [1, [], [1, [], [1, items[0]]]], [1, [], [0, [0, 0], []]], [1, [], [], [1, 1]],
    [1, [], [0, [], [0, items[0], 0, items[1]]]], [1, [], [1, [], [], 1, [], []]]]) {
    const raw = first()
    raw.rows.push(row)
    expect(() => decodeDay(raw)).toThrow()
  }
})

it('accepts only unambiguous bounded index entries and available ascending day offsets', () => {
  const entry = { ...identity, days: [0, 3] }
  const index = wars => ({ schemaVersion: 1, wars })
  expect(validateHistoryIndex(index([entry]))).toEqual(index([entry]))
  for (const days of [[], [3, 0], [1, 1], [-1], [1000], [0.5], ['0']]) {
    expect(() => validateHistoryIndex(index([{ ...entry, days }]))).toThrow()
  }
  expect(() => validateHistoryIndex(index([entry, { ...entry, warId: 'other' }]))).toThrow()
})
