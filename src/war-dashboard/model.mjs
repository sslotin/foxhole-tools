import regions from './regions.json' with { type: 'json' }

const hour = 3_600_000
// FoxholeStats' WC142 jsLocalIndex: doubled-row coordinates for flat-topped hexes.
const key = text => String(text).toLowerCase().replace(/[^a-z0-9]/g, '').replace(/hex$/, '').replace(/^the/, '')
export const hexes = Object.entries(regions).map(([id, [name, x, y]]) => ({ id, name, x: 10 + 15*x, y: 9 + Math.sqrt(75)*y }))
const byName = new Map(hexes.flatMap(h => [[key(h.id), h], [key(h.name), h]]))
export const regionName = region => byName.get(key(region))?.name ?? region
export const kinds = { depot: 'storage depot', seaport: 'seaport', 'aircraft-depot': 'aircraft depot' }
export const milestones = { 4: 'sledge', 5: 'T2', 10: 'T3' }

export function fresh(iso, now, maxMinutes = 60) {
  const age = now - Date.parse(iso)
  return age >= -60_000 && age <= maxMinutes * 60_000
}
export function activeWar(feed, now) {
  return feed?.warStatus === 'active' && fresh(feed.asOf, now) && Date.parse(feed.startTime) <= now && !(Date.parse(feed.endTime) <= now)
}
export function interval(anchor, band) {
  const start = Date.parse(anchor)
  if (!Number.isFinite(start) || !band?.n) return null
  return { low: start + band.low*hour, mid: start + band.mid*hour, high: start + band.high*hour, n: band.n }
}
export function techRows(start, bands) {
  const tiers = new Map()
  for (const b of bands.tech) {
    const row = tiers.get(b.tier) ?? { tier: b.tier }
    row[b.track] = interval(start, b)
    tiers.set(b.tier, row)
  }
  return [...tiers.values()].sort((a,b) => a.tier-b.tier)
}
export function pendingRebuild(site, observedAt, bands) {
  if (!Object.hasOwn(kinds, site.kind) || !['neutral', 'flip'].includes(site.cohort)) return null
  const group = site.kind === 'aircraft-depot' ? 'aircraftDepot' : 'firstIndustry'
  const band = bands.infrastructure[group]?.[site.cohort]
  if (!band || (band.base && band.base !== site.base)) return null
  // Condition on still pending at the observation, not at the viewer's wall clock.
  const age = (Date.parse(observedAt) - Date.parse(site.capturedAt)) / hour
  if (!Number.isFinite(age) || age < 0) return null
  const later = band.completionHours.filter(h => h >= age)
  const n = later.length
  const q = p => {
    const i = p*(n-1), lo = Math.floor(i)
    return later[lo] + (i-lo)*(later[Math.ceil(i)]-later[lo])
  }
  const eta = n >= 5 ? interval(site.capturedAt, { n, low:q(.025), mid:q(.5), high:q(.975) }) : null
  return { ...site, region:regionName(site.region), eta, n, age }
}
export function siteRows(feed, activity, bands, now) {
  if (!activeWar(activity, now) || feed?.warNumber !== activity.warNumber || feed?.status !== 'ok' || !fresh(feed.asOf, now)) return []
  return feed.sites.flatMap(site => {
    const row = Date.parse(site.capturedAt) <= now && pendingRebuild(site, feed.asOf, bands)
    return row ? [row] : []
  }).sort((a,b) => (a.eta?.mid ?? Infinity)-(b.eta?.mid ?? Infinity) || a.site.localeCompare(b.site))
}
export function usableRates(feed, now) {
  const c = feed?.coverage
  return ['ok', 'partial'].includes(c?.status) && fresh(c.windowEnd, now, feed.historical ? 60 : (c.maxAgeMinutes ?? 25))
}
export function busyHexes(feed, now) {
  if (!activeWar(feed, now) || !usableRates(feed, now)) return []
  return feed.casualties.filter(({warden,colonial}) => [warden,colonial].every(n => Number.isFinite(n) && n>=0))
    .map(r => ({ ...r, region: regionName(r.region), total: r.warden + r.colonial }))
    .filter(r => r.total >= 100).sort((a,b) => b.total-a.total || a.region.localeCompare(b.region))
}
