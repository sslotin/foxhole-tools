import { baseControl } from './capture-ages.mjs'
import { nativeEvidence } from './live-sites.mjs'
import { sameConquest } from './model.mjs'
import { captureRate } from '../war-map/model.mjs'
import { baseKind, baseOwner } from '../war-map/territory.mjs'

function figures(map, id) {
  const { mapItems, casualties } = map.regions[id]
  const rate = captureRate(map, id)
  const counts = { WARDENS:0, COLONIALS:0 }
  for (const site of mapItems) {
    if (!baseKind(site.iconType)) continue
    const owner = baseOwner(site)
    if (Object.hasOwn(counts, owner)) counts[owner]++
  }
  return [counts.WARDENS, counts.COLONIALS, rate?.wardens ?? null, rate?.colonials ?? null,
    casualties.wardens, casualties.colonials]
}

// Keep minute checkpoints plus the actual latest frame in tab memory only.
// The poller shares unchanged marker layers. Never reuse another war's samples.
export function nativeHistory(previous, map) {
  if (!Number.isSafeInteger(map?.anchorMs) || map.phase !== 'Conquest' ||
      Object.values(map.regions).some(row => !row.casualties || !Array.isArray(row.mapItems))) return []
  const t = Math.floor(Date.parse(map.capturedAt) / 1000)
  const last = previous.at(-1)
  const same = sameConquest(last?.map, map) && t >= last.t
  const controls = baseControl(map, t)
  const points = same ? previous.filter(p => t - p.t <= 7200 && p.fixed && p.t < t) : []
  const regions = {}, total = [0,0,0,0,0,0]
  for (const id of Object.keys(map.regions)) {
    const values = figures(map, id)
    regions[id] = [t, ...values]
    // A partial sum would falsely suggest a world-wide drop in activity.
    values.forEach((v, i) => { total[i] = v == null || total[i] == null ? null : total[i] + v })
  }
  const evidence = nativeEvidence(same ? last.evidence : null, regions, controls, t)
  points.push({ t, map, controls, evidence, regions, world:[t,...total], fixed:!points.length || t - points.at(-1).t >= 60 })
  return points
}

export function withNativeRows(graph, points, region) {
  if (!points.length) return graph
  const end = graph.at(-1)?.[0] ?? 0
  const added = points.filter(p => p.t >= end).map(p => region ? p.regions[region] : p.world).filter(Boolean)
  if (!added.length) return graph
  return [...(added[0][0] === end ? graph.slice(0,-1) : graph), ...added]
}
