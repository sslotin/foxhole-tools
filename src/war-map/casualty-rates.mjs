const minute = 60_000
export const reportInterval = 5 * minute
export const minWindow = 30 * minute
export const maxWindow = 60 * minute

// Counter samples have their own clock. A three-second marker refresh is
// neither a new casualty observation nor evidence of zero deaths.
export function casualtySample(map) {
  const regions = {}
  for (const [id, row] of Object.entries(map.regions)) {
    const { wardens, colonials } = row.casualties
    regions[id] = [wardens, colonials]
  }
  return { at: Date.parse(map.capturedAt), regions }
}

// The optional Netlify seed can finish after the War API. Only prepend older
// observations, never overwrite a local sample or bridge a locally observed reset.
export function earlierSamples(seed, map, before) {
  if (!seed || map.phase !== 'Conquest' || seed.warId !== map.warId || seed.warNumber !== map.warNumber ||
      seed.anchorMs !== map.anchorMs || !Array.isArray(seed.samples) || seed.samples.length > 30) return []
  const result = []
  let last = map.anchorMs - 1
  for (const sample of seed.samples) {
    if (!Number.isSafeInteger(sample?.at) || sample.at <= last || !sample.regions ||
        typeof sample.regions !== 'object' || Array.isArray(sample.regions)) return []
    if (sample.at >= before) break
    if (before - sample.at <= maxWindow) result.push(sample)
    last = sample.at
  }
  return result
}

const valid = n => Number.isSafeInteger(n) && n >= 0

// Prefer a full hour, shortening the window only on startup or after a reset.
// A missing region breaks continuity independently of the rest of the map.
export function applyCasualtyRates(map, samples) {
  const { at } = samples.at(-1)
  for (const [id, row] of Object.entries(map.regions)) {
    const { wardens, colonials } = row.casualties
    let since = at, w = wardens, c = colonials
    for (let i = samples.length - 2; i >= 0; i--) {
      const sample = samples[i], pair = sample.regions[id]
      if (at - sample.at > maxWindow || !Array.isArray(pair) || pair.length !== 2 ||
          !valid(pair[0]) || !valid(pair[1]) || pair[0] > w || pair[1] > c) break
      since = sample.at
      ;[w, c] = pair
    }
    if (at - since < minWindow) continue
    row.casualtyRate = { since, at,
      wardens: Math.round((wardens - w) * 3_600_000 / (at - since)),
      colonials: Math.round((colonials - c) * 3_600_000 / (at - since)),
    }
  }
}
