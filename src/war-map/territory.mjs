import { siteCells } from './geometry.mjs'
import { point } from './model.mjs'
import { matchSubregion } from './subregions.mjs'

export const baseKind = code => [56, 57, 58].includes(code) ? 'town' : [45, 46, 47].includes(code) ? 'relic' : null
export const controlTone = owner => ({ WARDENS: 'warden', COLONIALS: 'colonial', NONE: 'neutral' })[owner] ?? 'unknown'
export const baseOwner = site => site.flags & 20 ? null : site.teamId // construction/scorched markers are not evidence of control

const fadeSeconds = 3 * 86_400

// Use the same confirmed takeover and clock as the base label. Missing dates
// and older holdings keep their normal tint; a replay never uses wall time.
export function captureTint({ tone, takenAt }, at) {
  if ((tone !== 'warden' && tone !== 'colonial') || !Number.isSafeInteger(takenAt)) return
  const age = at - takenAt
  if (age >= 0 && age < fadeSeconds) {
    const t = age / fadeSeconds
    // Half intensity after four hours, normal fill at 72 hours.
    return { '--capture': (1 - t) / (1 + 16 * t) }
  }
}

export function currentControlSites(region, radius, times) {
  return region.sites.flatMap(site => {
    const kind = baseKind(site.iconType)
    if (!kind) return []
    const match = matchSubregion(region.id, kind, site.name, site)
    const [px, py] = match ? point(region, match.seed, radius) : [site.px, site.py]
    return [{ ...site, px, py, owner: baseOwner(site), takenAt: times?.get(match?.id) }]
  })
}

// One partition per region per mounted map. Seeks and fresh observations often
// change control without moving a seed. Keep no report, tint or estimate here.
function partition(region, radius, sites, square, cache) {
  const { id, cx, cy } = region
  const last = cache?.get(id)
  if (last && last.cx === cx && last.cy === cy && last.radius === radius && last.square === square &&
      last.seeds.length === sites.length && last.seeds.every(({ i, px, py }, index) => {
        const site = sites[index]
        return site.i === i && site.px === px && site.py === py
      })) return last.cells
  // FoxholeStats computes Euclidean distance in (0..1, 0..1), then stretches to the region.
  const cells = siteCells(region, radius, sites, square ? 1 : 4 / 3, square)
  cache?.set(id, { cx, cy, radius, square, cells, seeds:sites.map(({ i, px, py }) => ({ i, px, py })) })
  return cells
}

// One anchored base does not justify painting the entire hex its faction color.
export function territoryCells(region, radius, sites, square = false, cache) {
  const cells = partition(region, radius, sites, square, cache)
  const pointKey = ({ px, py }) => `${px},${py}`
  const positions = new Map()
  for (const site of sites) {
    const p = pointKey(site), tone = controlTone(site.owner), prior = positions.get(p)
    // Co-located bases may agree on ownership but not on when it changed.
    positions.set(p, {
      tone: prior && prior.tone !== tone ? 'unknown' : tone,
      takenAt: prior && prior.takenAt !== site.takenAt ? undefined : site.takenAt,
    })
  }
  return cells.map(cell => ({ ...cell, ...(cells.length < 2 ? { tone:'unknown' } : positions.get(pointKey(cell))) }))
}
