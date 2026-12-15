import { siteCells } from './geometry.mjs'
import { point } from './model.mjs'
import { matchSubregion } from './subregions.mjs'

export const baseKind = code => [56, 57, 58].includes(code) ? 'town' : [45, 46, 47].includes(code) ? 'relic' : null
export const controlTone = owner => ({ WARDENS: 'warden', COLONIALS: 'colonial', NONE: 'neutral' })[owner] ?? 'unknown'
export const baseOwner = site => site.flags & 20 ? null : site.teamId // construction/scorched markers are not evidence of control

export function currentControlSites(region, radius) {
  return region.sites.flatMap(site => {
    const kind = baseKind(site.iconType)
    if (!kind) return []
    const match = matchSubregion(region.id, kind, site.name, site)
    const [px, py] = match ? point(region, match.seed, radius) : [site.px, site.py]
    return [{ ...site, px, py, owner: baseOwner(site) }]
  })
}

// One anchored base does not justify painting the entire hex its faction color.
export function territoryCells(region, radius, sites, square = false) {
  // FoxholeStats computes Euclidean distance in (0..1, 0..1), then stretches to the region.
  const cells = siteCells(region, radius, sites, square ? 1 : 4 / 3, square)
  const pointKey = ({ px, py }) => `${px},${py}`
  const positions = new Map(), ids = new Map()
  for (const site of sites) {
    const p = pointKey(site), tone = controlTone(site.owner)
    positions.set(p, positions.has(p) && positions.get(p) !== tone ? 'unknown' : tone)
    ids.set(site.i, p)
  }
  return cells.map(cell => ({ ...cell, tone: cells.length < 2 ? 'unknown' : positions.get(ids.get(cell.id)) }))
}
