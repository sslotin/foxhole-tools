import { matchSubregion } from '../war-map/subregions.mjs'
import { baseKind, baseOwner } from '../war-map/territory.mjs'

const faction = team => team === 'WARDENS' || team === 'COLONIALS'

// Keep the last non-neutral owner through build/neutral intervals, even when
// the particular poll that saw the change rolls out of the replay buffer.
export function baseControl(map, time, previous) {
  const controls = new Map()
  for (const [region, record] of Object.entries(map.regions ?? {})) {
    for (const marker of record.mapItems ?? []) {
      const kind = baseKind(marker.iconType)
      const site = kind && matchSubregion(region, kind, null, marker)
      if (!site) continue
      const id = site.id, prior = previous?.get(id)
      const owner = controls.has(id) ? null : baseOwner(marker)
      if (!faction(owner)) {
        controls.set(id, prior && { ...prior, held:false })
      } else if (prior?.owner === owner) {
        controls.set(id, { ...prior, held:true, seen:time })
      } else {
        controls.set(id, { owner, held:true, seen:time, after:prior?.seen, takenAt:prior && time })
      }
    }
  }
  return controls
}

// Event timestamps can be more precise than our first poll of the new owner.
// Never carry an old takeover across a newer sighting of the opposing faction.
export function captureAges(controls, observations, at) {
  const times = new Map()
  for (const [id, state] of controls) if (state?.held && state.takenAt) times.set(id, state.takenAt)
  for (const [region, row] of observations) for (const site of row.sites) {
    if (!site.takenAt || site.at > at) continue
    const match = matchSubregion(region, site.kind, site.name, site.coordinates)
    const state = match && controls.get(match.id)
    if (state?.held && state.owner === site.owner && site.takenAt > (state.after ?? 0)) times.set(match.id, site.takenAt)
  }
  return { at, times }
}
