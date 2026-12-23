// One independently decodable, conquest-relative day. Treat decoded arrays as
// immutable: successive observations share all unchanged pairs and marker lists.
export const LEGACY_HISTORY_ICONS = new Set([33, 52, 88, 45, 46, 47, 56, 57, 58])
export const HISTORY_ICONS = new Set([
  ...LEGACY_HISTORY_ICONS,
  11, 27, 28, 35, 53, 84, 97, // other stationary structures
  12, 17, 18, 19, 34, 39, 51, 89, // industry
  20, 21, 23, 32, 38, 40, 61, 62, 75, // resources
])

// Coverage is all-or-nothing across the active roster, never inferred per hex.
// A map with no extended icon provides no evidence of extended coverage.
export function hasExtendedMarkers(markers) {
  return !!markers && Object.values(markers).some(items => items.some(item => !LEGACY_HISTORY_ICONS.has(item[2])))
}

export const DAY_MS = 86_400_000
const teams = new Set(['NONE', 'WARDENS', 'COLONIALS'])
const count = n => Number.isSafeInteger(n) && n >= 0
const coord = n => Number.isFinite(n) && n >= 0 && n <= 1
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const list = (value, limit) => Array.isArray(value) && value.length <= limit
const validDay = n => count(n) && n <= 999

function check(ok) {
  if (!ok) throw new Error('Invalid war history')
}

function identity(war) {
  check(record(war) && typeof war.warId === 'string' && war.warId.length <= 128 && war.warId.trim() &&
    count(war.warNumber) && war.warNumber > 0 && war.warNumber <= 999999 &&
    count(war.anchorMs) && war.anchorMs > 0 && war.anchorMs < 8_640_000_000_000_000 - 1000 * DAY_MS)
}

export function validateHistoryIndex(raw) {
  check(record(raw) && raw.schemaVersion === 1 && Object.keys(raw).length === 2 && list(raw.wars, 4096))
  const numbers = new Set()
  let partitions = 0
  for (const war of raw.wars) {
    identity(war)
    check(Object.keys(war).length === 4 && !numbers.has(war.warNumber) && list(war.days, 1000) && war.days.length)
    numbers.add(war.warNumber)
    partitions += war.days.length
    check(partitions <= 100000)
    let last = -1
    for (const day of war.days) {
      check(validDay(day) && day > last)
      last = day
    }
  }
  return raw
}

function marker(item) {
  check(list(item, 5) && item.length === 5 && coord(item[0]) && coord(item[1]) &&
    HISTORY_ICONS.has(item[2]) && teams.has(item[3]) && count(item[4]))
}

// Marker edits use slots, not coordinates: even co-located markers are distinct.
// Delete in descending old-list order, then insert in ascending new-list order.
function applyEdits(before, remove, insert) {
  check(list(remove, before.length) && list(insert, 512) && insert.length % 2 === 0)
  const result = before.slice()
  let last = result.length
  for (const slot of remove) {
    check(count(slot) && slot < last)
    result.splice(slot, 1)
    last = slot
  }
  last = -1
  for (let j = 0; j < insert.length; j += 2) {
    const slot = insert[j], item = insert[j + 1]
    check(count(slot) && slot > last && slot <= result.length)
    marker(item)
    result.splice(slot, 0, item)
    last = slot
  }
  check(result.length <= 256)
  return result
}

export function decodeDay(raw) {
  return readDay(raw, false)
}

function readDay(raw, reserve) {
  identity(raw)
  const { schemaVersion, anchorMs, day, names, rows } = raw
  check(schemaVersion === 1 && Object.keys(raw).length === 7 && validDay(day) &&
    list(rows, 384) && rows.length && list(names, 256) && names.length)
  const unused = new Set(names)
  check(unused.size === names.length)
  for (const name of names) check(typeof name === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(name) &&
    name !== 'HomeRegionW' && name !== 'HomeRegionC')
  const nameAt = i => {
    check(count(i) && i < names.length)
    return names[i]
  }
  const start = anchorMs + day * DAY_MS
  const samples = []
  let offset = -1, edits = 0, markers = {}, regions = {}
  for (const row of rows) {
    check(list(row, 4) && row.length >= 3)
    const [elapsed, counters, map, dropped = []] = row
    const changes = map === null ? [] : map
    check(count(elapsed) && elapsed > offset && elapsed < DAY_MS && list(dropped, names.length) &&
      list(counters, names.length * 3) && counters.length % 3 === 0 && list(changes, names.length * 3) && changes.length % 3 === 0)
    offset = elapsed
    if (counters.length || dropped.length) regions = { ...regions }
    // A counter-only observation invalidates the entire map baseline. The
    // next successful poll must supply a fresh list for every active region.
    if (map === null) markers = null
    else if (!markers || changes.length || dropped.length) markers = { ...markers }
    const seen = new Set()
    for (const i of dropped) {
      const name = nameAt(i)
      check(Object.hasOwn(regions, name))
      delete regions[name]
      if (markers) delete markers[name]
      seen.add(i)
    }
    for (let j = 0; j < counters.length; j += 3) {
      const i = counters[j], w = counters[j + 1], c = counters[j + 2]
      check(!seen.has(i) && count(w) && count(c))
      seen.add(i)
      regions[nameAt(i)] = [w, c]
    }
    seen.clear()
    for (let j = 0; j < changes.length; j += 3) {
      const i = changes[j], name = nameAt(i), remove = changes[j + 1], insert = changes[j + 2]
      check(!seen.has(i) && Object.hasOwn(regions, name) && list(insert, 512))
      edits += insert.length / 2
      check(edits <= (reserve ? 24000 : 32000))
      seen.add(i)
      markers[name] = applyEdits(Object.hasOwn(markers, name) ? markers[name] : [], remove, insert)
    }
    const roster = Object.keys(regions)
    check(roster.length)
    let total = 0
    for (const name of roster) {
      if (markers) {
        check(Object.hasOwn(markers, name))
        total += markers[name].length
      }
      unused.delete(name)
    }
    check(total <= 4096)
    samples.push({ at: start + elapsed, regions, markers })
  }
  check(!unused.size && new TextEncoder().encode(JSON.stringify(raw)).length <= (reserve ? 1536 : 2048) * 1024)
  return samples
}

function markerEdits(before, after) {
  check(list(after, 256))
  const remove = [], insert = []
  let cursor = 0
  for (let j = 0; j < after.length; j++) {
    const item = after[j]
    marker(item)
    let match = cursor
    while (match < before.length && !item.every((value, k) => value === before[match][k])) match++
    if (match === before.length) insert.push(j, item)
    else {
      while (cursor < match) remove.push(cursor++)
      cursor++
    }
  }
  while (cursor < before.length) remove.push(cursor++)
  return [remove.reverse(), insert]
}

function append(raw, previous, { at, regions, markers }) {
  check(count(at) && record(regions) && (markers === null || record(markers)))
  const roster = Object.keys(regions)
  check(roster.length <= 256 && (!markers || Object.keys(markers).length === roster.length))
  const counters = [], changes = [], dropped = []
  for (const name of roster) {
    let i = raw.names.indexOf(name)
    if (i < 0) i = raw.names.push(name) - 1
    const pair = regions[name]
    check(list(pair, 2) && pair.length === 2)
    const known = previous && Object.hasOwn(previous.regions, name)
    if (!known || pair[0] !== previous.regions[name][0] || pair[1] !== previous.regions[name][1]) counters.push(i, ...pair)
    if (!markers) continue
    check(Object.hasOwn(markers, name))
    const baseline = known && previous.markers?.[name]
    const [remove, insert] = markerEdits(baseline || [], markers[name])
    if (!baseline || remove.length || insert.length) changes.push(i, remove, insert)
  }
  for (const name of Object.keys(previous?.regions ?? {})) {
    if (!Object.hasOwn(regions, name)) dropped.push(raw.names.indexOf(name))
  }
  const row = [at - raw.anchorMs - raw.day * DAY_MS, counters, markers ? changes : null]
  if (dropped.length) row.push(dropped)
  raw.rows.push(row)
}

export function encodeDay({ warId, warNumber, anchorMs, day }, samples) {
  check(list(samples, 384))
  const raw = { schemaVersion: 1, warId, warNumber, anchorMs, day, names: [], rows: [] }
  for (let i = 0; i < samples.length; i++) append(raw, samples[i - 1], samples[i])
  decodeDay(raw)
  return raw
}

export function appendDay(raw, sample) {
  const last = decodeDay(raw).at(-1)
  if (last.at >= sample.at) return null
  const next = { ...raw, names: raw.names.slice(), rows: raw.rows.slice() }
  append(next, last, sample)
  // A run of failed polls forces repeated full reseeds. Leave the final
  // quarter of both budgets for base/storage updates and casualty counters.
  readDay(next, hasExtendedMarkers(sample.markers))
  return next
}
