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
      const duplicate = controls.has(id)
      const owner = duplicate ? null : baseOwner(marker)
      if (!faction(owner)) {
        // Missing and ambiguous markers are not evidence of a neutral interval.
        const neutralAt = !duplicate && (owner === 'NONE' || (marker.flags & 20)) ? time : undefined
        controls.set(id, neutralAt != null || prior ? { ...prior, held:false, neutralAt } : undefined)
      } else if (prior?.owner === owner) {
        controls.set(id, { ...prior, held:true, seen:time, neutralAt:undefined })
      } else {
        controls.set(id, { owner, held:true, seen:time, after:prior?.seen, takenAt:faction(prior?.owner) ? time : undefined })
      }
    }
  }
  return controls
}

// Event timestamps can be more precise than our first poll of the new owner.
// Never carry an old takeover across a newer sighting of the opposing faction.
export function captureAges(controls, observations, at) {
  const times = new Map(), lastOwners = new Map(), lastSeen = new Map()
  for (const [id, state] of controls) {
    if (state?.held && state.takenAt) times.set(id, state.takenAt)
    if (state?.neutralAt <= at && faction(state.owner)) {
      lastOwners.set(id, state.owner)
      lastSeen.set(id, state.seen)
    }
  }
  for (const [region, row] of observations) for (const site of row.sites) {
    if (site.at > at) continue
    const match = matchSubregion(region, site.kind, site.name, site.coordinates)
    const state = match && controls.get(match.id)
    if (state?.held && state.owner === site.owner && site.takenAt > (state.after ?? 0)) times.set(match.id, site.takenAt)
    // Native neutral evidence must be present in this frame, including on
    // rewind. Compare when the faction was seen, not when neutral was reported.
    if (!site.coordinates || !(state?.neutralAt <= at && site.at <= state.neutralAt)) continue
    const held = faction(site.owner)
    const team = held ? site.owner : site.lastOwner
    const seen = held ? site.at : site.lastOwnerAt
    if (held && seen === state.neutralAt) continue
    if (faction(team) && seen > (lastSeen.get(match.id) ?? -Infinity)) {
      lastOwners.set(match.id, team)
      lastSeen.set(match.id, seen)
    }
  }
  return { at, times, lastOwners }
}
