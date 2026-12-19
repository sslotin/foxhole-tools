import { RATE_FRESHNESS_SECONDS, upperBound } from './model.mjs'

export function timeScale(start, end) {
  const duration = Math.max(1, end - start)
  return t => Math.max(0, Math.min(1, (t - start) / duration)) * 1000
}

export function rateCeiling(rows, first, count = rows.length) {
  let peak = 0
  for (let i = first; i < Math.min(rows.length, count); i++) {
    peak = Math.max(peak, rows[i][3] ?? 0, rows[i][4] ?? 0)
  }
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, peak)) - .001))
  return Math.max(1, Math.ceil(peak / unit) * unit)
}

// Keep one path per scale, not a string for every possible seek. Each offset
// points just past a complete row, including rows with no visible reading.
export function seriesPath(rows, x, value, ceiling, stepped = false) {
  const offsets = new Uint32Array(rows.length + 1)
  const move = (pos, y) => `M${pos},${y}h.001`
  const height = n => (94 - 88 * n / ceiling).toFixed(2)
  let previous, path = ''
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i], n = value(row)
    if (n == null) previous = undefined
    else {
      const pos = x(row[0]).toFixed(5), y = height(n)
      if (previous == null || row[0] - previous > RATE_FRESHNESS_SECONDS) path += move(pos, y)
      else path += stepped ? `H${pos}V${y}` : `L${pos},${y}`
      previous = row[0]
    }
    offsets[i + 1] = path.length
  }
  return (first, count = rows.length, cursor) => {
    const end = Math.min(rows.length, count)
    if (end <= first) return ''
    // Cropping a continuous line turns its first command into a move. A
    // missing first report already forced a move at the next valid point.
    const start = rows[first], n = value(start)
    const head = n == null ? '' : move(x(start[0]).toFixed(5), height(n))
    const last = rows[end - 1], age = cursor - last[0]
    const tail = value(last) != null && age > 0 && age <= RATE_FRESHNESS_SECONDS ? `H${x(cursor)}` : ''
    return head + path.slice(offsets[first + 1], offsets[end]) + tail
  }
}

// The viewBox moves in fixed war coordinates. Format the earlier wars once
// per time scale, then expose only complete commands through the cursor.
export function comparisonPaths(series, start, end, origin = start) {
  const x = timeScale(start, end)
  const traces = series.map(rows => {
    const times = new Float64Array(rows.length), offsets = new Uint32Array(rows.length + 1)
    let previous, path = '', length = 0, through = start
    for (const [age, p] of rows) {
      const t = origin + age
      if (t > end) break
      // A late or missing point must never let a later command appear early.
      through = Math.max(through, t)
      if (t < start || p == null) { previous = undefined; continue }
      const pos = `${x(t).toFixed(5)},${(94 - 88 * p / 1000).toFixed(2)}`
      path += previous != null && age - previous <= 21600 ? `L${pos}` : `M${pos}h.001`
      previous = age
      times[length++] = through
      offsets[length] = path.length
    }
    const stamps = times.subarray(0, length)
    return cursor => path.slice(0, offsets[upperBound(stamps, cursor, t => t)])
  })
  return cursor => traces.map(trace => trace(cursor)).filter(Boolean)
}
