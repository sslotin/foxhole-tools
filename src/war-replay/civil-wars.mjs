const HOUR = 3600
const count = n => Number.isFinite(n) && n >= 0

// A marker becomes knowable at the end of the first qualifying interval. Later
// intervals can extend its merge window but never change its time or faction.
export function civilWars(rows, start = rows[0]?.[0], maxGap = Infinity) {
  const events = []
  if (!Number.isFinite(start)) return events
  let lastEnd = -Infinity
  for (let i = 1; i < rows.length; i++) {
    const [from, w0, c0] = rows[i - 1]
    const [end, w1, c1] = rows[i]
    if (end > start + 240 * HOUR) break
    const dt = end - from
    if (!Number.isFinite(dt) || dt <= 0 || dt > maxGap || from < start || ![w0, c0, w1, c1].every(count)) continue
    const w = w1 - w0, c = c1 - c0
    if (w < 0 || c < 0) continue
    const faction = w * HOUR > 50 * dt && c * HOUR < 5 * dt ? 'WARDENS'
      : c * HOUR > 50 * dt && w * HOUR < 5 * dt ? 'COLONIALS' : null
    if (!faction) continue
    if (from - lastEnd >= 2 * HOUR) events.push([Math.floor(end), faction, []])
    // Keep a checkpoint per qualifying interval so rewind never reveals later
    // losses. As in the original detector, gaps add neither time nor casualties.
    const checkpoints = events.at(-1)[2]
    const [, seconds, wardens, colonials] = checkpoints.at(-1) ?? [0, 0, 0, 0]
    checkpoints.push([Math.floor(end), seconds + dt, wardens + w, colonials + c])
    lastEnd = end
  }
  return events
}
