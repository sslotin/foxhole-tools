const minute = 60_000
export const reportInterval = 5 * minute
const bucket = 10 * minute
export const rateWindow = 3 * bucket
// Keep one extra bucket only to bracket the cutoff when the clocks don't align.
export const historyWindow = rateWindow + bucket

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
export function earlierSamples(seed, map, before, windowMs = historyWindow) {
  if (!seed || map.phase !== 'Conquest' || seed.warId !== map.warId || seed.warNumber !== map.warNumber ||
      seed.anchorMs !== map.anchorMs || !Array.isArray(seed.samples) || seed.samples.length > 30) return []
  const result = []
  let last = map.anchorMs - 1
  for (const sample of seed.samples) {
    if (!Number.isSafeInteger(sample?.at) || sample.at <= last || !sample.regions ||
        typeof sample.regions !== 'object' || Array.isArray(sample.regions)) return []
    if (sample.at >= before) break
    if (before - sample.at <= windowMs) result.push(sample)
    last = sample.at
  }
  return result
}

const valid = n => Number.isSafeInteger(n) && n >= 0

// Weighted time from now back to `age`: slopes 4, 2, 1, then zero.
// Splitting each observed delta by elapsed time interpolates counters at the
// bucket edges without rounding a slightly late poll into the wrong bucket.
function weightedTime(age) {
  return 2 * Math.min(age, bucket) + Math.min(age, 2 * bucket) + Math.min(age, rateWindow)
}
const hourly = weighted => Math.round(weighted * 6 / 7)

export function applyCasualtyRates(map, samples) {
  const { at } = samples.at(-1)
  for (const [id, row] of Object.entries(map.regions)) {
    let { wardens, colonials } = row.casualties
    let age = 0, w = 0, c = 0
    for (let i = samples.length - 2; i >= 0; i--) {
      const sample = samples[i], pair = sample.regions[id], older = at - sample.at
      // Don't interpolate the cutoff across a long outage, missing hex or reset.
      if (older <= age || (older > rateWindow && older - age > bucket) ||
          !Array.isArray(pair) || pair.length !== 2 || !valid(pair[0]) || !valid(pair[1]) ||
          pair[0] > wardens || pair[1] > colonials) break
      const weight = (weightedTime(older) - weightedTime(age)) / (older - age)
      w += (wardens - pair[0]) * weight
      c += (colonials - pair[1]) * weight
      if (older >= rateWindow) {
        row.casualtyRate = { since: at - rateWindow, at, wardens: hourly(w), colonials: hourly(c) }
        break
      }
      age = older
      ;[wardens, colonials] = pair
    }
  }
}
