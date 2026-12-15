import { pendingRebuild } from '../war-dashboard/model.mjs'
import { isScorched, validPoint } from './model.mjs'

const minute = 60_000
const bases = { 45: 'relic', 46: 'relic', 47: 'relic', 56: 'town', 57: 'town', 58: 'town' }
const assets = { 33: 'depot', 52: 'seaport', 88: 'aircraft-depot' }
const sameMarker = (a, b) => a && validPoint(b) && a.iconType === b.iconType && a.flags === b.flags &&
  a.teamId === b.teamId && Math.hypot(a.x - b.x, a.y - b.y) < 0.00001

export function rebuildSource(snapshot) {
  if (snapshot?.shard !== 'Able') return null
  if (snapshot.historical) return snapshot.warNumber === 142 ? 'archive' : null
  return snapshot.phase === 'Conquest' ? 'live' : null
}

export function matchingRebuilds(snapshot, region, site, feed, now = Date.now()) {
  const source = rebuildSource(snapshot)
  if (!source || feed?.status !== 'ok' || feed.warNumber !== snapshot.warNumber || !Array.isArray(feed.sites) ||
      !region || !site || isScorched(site) || (site.flags & 4 && bases[site.iconType])) return []
  const captured = Date.parse(snapshot.capturedAt), feedTime = Date.parse(feed.asOf)
  if (source === 'archive' ? !feed.historical || captured !== feedTime : feed.historical ||
      Math.abs(captured - feedTime) > 60 * minute || now - feedTime > 60 * minute) return []
  if (![captured, feedTime, region.lastUpdated].every(Number.isFinite)) return []
  return feed.sites.filter(row => {
    if (row.regionId !== region.id || !['WARDENS', 'COLONIALS'].includes(row.faction) ||
        row.faction !== row.baseMarker?.teamId || bases[row.baseMarker?.iconType] !== row.base ||
        assets[row.assetMarker?.iconType] !== row.kind) return false
    const observed = Date.parse(row.observedAt), capture = Date.parse(row.capturedAt)
    if (![observed, capture].every(Number.isFinite) || capture > observed || capture > region.lastUpdated ||
        observed > feedTime || (source === 'archive' ? observed !== Math.floor(region.lastUpdated / 1000) * 1000 :
          Math.abs(observed - region.lastUpdated) > 60 * minute)) return false
    if (!sameMarker(site, row.baseMarker) && !sameMarker(site, row.assetMarker)) return false
    return region.sites.filter(s => sameMarker(s, row.baseMarker)).length === 1 &&
      region.sites.filter(s => sameMarker(s, row.assetMarker)).length === 1
  })
}

export function rebuildEstimate(site, war, bands) {
  const cutoff = bands?.trainingThroughWar?.infrastructure
  if (!Number.isInteger(cutoff) || cutoff >= war) return null
  return pendingRebuild(site, site.observedAt, bands)
}
