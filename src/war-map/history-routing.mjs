import { siteIdentity } from '../war-replay/openings.mjs'
import { regionsIndex, validPoint } from './model.mjs'
import { matchSubregion, nativeSites } from './subregions.mjs'
import { storageTypes } from './routing-graph.mjs'

const unavailable = { snapshot:null, rows:[] }
const previous = new WeakMap()
const faction = owner => owner === 'WARDENS' || owner === 'COLONIALS'

function sameWorld(atlas, historical) {
  if (atlas?.regions?.length !== 53 || historical?.regions?.length !== 53 || historical.cameraOrigin ||
      historical.geometry?.shape === 'square' || historical.history?.complete === false ||
      !['width','height','hexRadius'].every(key => atlas.geometry[key] === historical.geometry?.[key])) return false
  const regions = new Map(historical.regions.map(r => [r.id, r]))
  return atlas.regions.every(({ id, cx, cy }) => {
    const r = regions.get(id)
    return r && (r.status === undefined || r.status === 'active') && cx === r.cx && cy === r.cy
  })
}

// A private routing snapshot, never a marker feed. Keep unknown anchors so an
// isolated report cannot extend its control across missing neighboring cells.
export function historyRouting(atlas, history) {
  if (history?.shard !== 'able' || !Number.isInteger(history.warNumber) || history.warNumber < 132 ||
      !sameWorld(atlas, history.atlas)) return unavailable
  const { observations, openingSites, cursor, warNumber } = history
  const owners = new Map()
  // The caller supplies only this war's cursor-visible opening. Use direct
  // matches on the same shaded anchors, never inferred neighbor colors.
  for (const opening of openingSites ?? []) {
    if (!validPoint(opening.coordinates) || !opening.name || opening.at > cursor) continue
    const site = matchSubregion(opening.region, opening.kind, opening.name, opening.coordinates)
    if (!site || siteIdentity(site) !== siteIdentity(opening) ||
        !history.anchors?.get(site.region)?.some(anchor => anchor.id === site.id)) continue
    owners.set(site, !owners.has(site) && faction(opening.owner) ? opening.owner : null)
  }
  const reported = new Set()
  for (const { id } of atlas.regions) {
    for (const report of observations?.get(id)?.sites ?? []) {
      if (!report.name || report.at > cursor || report.region && report.region !== id) continue
      const site = matchSubregion(id, report.kind, report.name)
      if (!site) continue
      // Even an ambiguous or unplaced loss must suppress the opening.
      const placed = validPoint(report.coordinates) && matchSubregion(id, report.kind, report.name, report.coordinates) === site
      owners.set(site, placed && !reported.has(site) && faction(report.owner) ? report.owner : null)
      reported.add(site)
    }
  }
  // The replay clock and casualty charts tick independently of control reports.
  const last = previous.get(atlas)
  const key = atlas.regions.flatMap(r => nativeSites(r.id).map(s => owners.get(s)?.[0] ?? '-')).join('')
  if (last?.key === key && last.context.snapshot.warNumber === warNumber) return last.context
  const regions = {}
  for (const { id } of atlas.regions) {
    regions[id] = { mapItems:nativeSites(id).map(site => ({ ...site.coordinates, seed:site.seed,
      name:site.name, iconType:site.kind === 'town' ? 56 : 45, teamId:owners.get(site) ?? null })) }
  }
  const snapshot = { warNumber, regions, history:true }
  const context = { snapshot, rows:regionsIndex(atlas, snapshot) }
  previous.set(atlas, { key, context })
  return context
}

// Only the loaded graph supplies storage positions. Look up their containing
// Voronoi cells in normalized coordinates, never the nearest *owned* cell.
// These are candidate route origins, not evidence a facility existed or worked.
export function historyOrigins(rows, accessKeys) {
  const areas = new Map(rows.map(r => [r.id, r]))
  const origins = new Map()
  for (const key of accessKeys) {
    const [region, iconType, x, y] = JSON.parse(key)
    const area = areas.get(region)
    if (!area || area.sites.length < 2) continue
    let best = Infinity, teamId = null
    for (const site of area.sites) {
      const d = (site.seed.x - x) ** 2 + (site.seed.y - y) ** 2
      if (d < best) { best = d; teamId = site.teamId }
      else if (d === best) teamId = null
    }
    if (!faction(teamId)) continue
    if (!origins.has(region)) origins.set(region, { id:region, name:area.name, sites:[] })
    const name = `Approximate ${storageTypes[iconType]} site · area control only`
    origins.get(region).sites.push({ iconType, x, y, teamId, name })
  }
  return [...origins.values()]
}
