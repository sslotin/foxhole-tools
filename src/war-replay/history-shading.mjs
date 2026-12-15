import { insideHex } from '../war-map/geometry.mjs'
import { point, validPoint } from '../war-map/model.mjs'
import { controlTone } from '../war-map/territory.mjs'
import { siteIdentity } from './openings.mjs'

// Inputs are the cursor's mapAt result and the opening visible at that cursor,
// never a war's event list. Estimates belong to rendered cells, not site records.
export function historyShading(atlas, anchors, observations, openingSites) {
  const estimates = new Map()
  if (!anchors) return estimates
  const { hexRadius: radius, shape } = atlas.geometry, square = shape === 'square'
  const opening = new Map((openingSites ?? []).map(site => [siteIdentity(site), site]))
  const evidence = [], gaps = []
  for (const region of atlas.regions) {
    if (region.status === 'disabled' || region.status === 'unknown') continue
    const reports = Map.groupBy(observations.get(region.id)?.sites ?? [],
      site => siteIdentity({ ...site, region: region.id }))
    // A clipped-out marker or two anchors sharing one cell cannot provide
    // independent evidence. Use the same positions as the rendered partition.
    const positions = new Map()
    for (const site of anchors.get(region.id) ?? []) {
      const position = site.seed ?? site.coordinates
      if (!validPoint(position)) continue
      const [x, y] = point(region, position, radius, square)
      if (!square && !insideHex([x, y], region, radius)) continue
      const location = `${x},${y}`
      positions.set(location, positions.has(location) ? null : { site, x, y })
    }
    for (const item of positions.values()) {
      if (!item) continue
      const { site, x, y } = item, key = siteIdentity(site), records = reports.get(key)
      if (records?.length > 1) continue
      const anchor = { id: site.id, region, x, y }
      // Even a null report (loss) supersedes the opening. Explicit neutral
      // positions neither receive estimates nor supply faction evidence.
      const owner = records ? records[0].owner : opening.get(key)?.owner
      if (owner === 'WARDENS' || owner === 'COLONIALS') {
        const tone = controlTone(owner)
        evidence.push({ ...anchor, tone })
        if (!records) estimates.set(site.id, tone)
      } else if (!records && owner == null) gaps.push(anchor)
    }
  }

  // Require two agreeing neighbors closer than any opposing one. Both the
  // regions and the anchors must be within one hex width; never propagate
  // estimates into the next region as if they were fresh evidence.
  const range = (2 * radius) ** 2
  for (const gap of gaps) {
    const nearby = []
    for (const source of evidence) {
      const dx = source.region.cx - gap.region.cx, dy = source.region.cy - gap.region.cy
      if (dx * dx + dy * dy > range) continue
      const distance = (source.x - gap.x) ** 2 + (source.y - gap.y) ** 2
      if (distance <= range) nearby.push({ distance, tone: source.tone })
    }
    nearby.sort((a, b) => a.distance - b.distance)
    if (nearby.length < 2) continue
    const [first, second] = nearby
    if (!nearby.some(n => n.distance <= second.distance && n.tone !== first.tone)) estimates.set(gap.id, first.tone)
  }
  return estimates
}
