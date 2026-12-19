import { matchSubregion } from '../war-map/subregions.mjs'
import { baseKind, baseOwner } from '../war-map/territory.mjs'

const faction = team => team === 'WARDENS' || team === 'COLONIALS'

// Classify a single frame. Only liveSites joins its evidence to earlier polls
// and dated events, so label ages and capture cards use the same chronology.
export function baseControl(map, time) {
  const controls = new Map()
  for (const [region, record] of Object.entries(map.regions ?? {})) {
    for (const marker of record.mapItems ?? []) {
      const kind = baseKind(marker.iconType)
      const site = kind && matchSubregion(region, kind, null, marker)
      if (!site) continue
      const owner = baseOwner(marker)
      // Keep ambiguous IDs in the map so a third marker cannot resolve them.
      let state
      if (!controls.has(site.id)) {
        if (faction(owner)) state = { owner, held:true }
        else if (owner === 'NONE' || (marker.flags & 20)) state = { neutralAt:time }
      }
      controls.set(site.id, state)
    }
  }
  return controls
}

export function captureAges(controls, observations, at) {
  const times = new Map(), losses = new Map(), lastOwners = new Map()
  for (const [region, row] of observations) for (const site of row.sites) {
    if (site.at > at) continue
    const id = site.nativeId ?? matchSubregion(region, site.kind, site.name, site.coordinates)?.id
    const state = controls.get(id)
    if (state?.held && state.owner === site.owner && site.takenAt != null) times.set(id, site.takenAt)
    // Require an explicit unheld marker in this frame, even on rewind. A
    // pinned snapshot can be the first such observation after a dated hold.
    if (!site.coordinates || !(state?.neutralAt <= at && site.at <= state.neutralAt)) continue
    const held = faction(site.owner)
    if (held && site.at === state.neutralAt) continue
    const team = held ? site.owner : site.lastOwner
    if (!faction(team)) continue
    lastOwners.set(id, team)
    losses.set(id, held ? state.neutralAt : site.lostAt)
  }
  return { at, times, losses, lastOwners }
}
