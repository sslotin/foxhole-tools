import { isScorched, isVictory } from '../war-map/model.mjs'

const teams = ['WARDENS', 'COLONIALS']
const key = (region, name) => `${region}:${name}`

// The aggregate capture columns count all controlled locations, not VPs.
// A same-war dated scoreboard establishes the roster, owner and requirement.
// Advance it only with explicit town reports, never opening colors or estimates.
export function victorySeries(seed, war, snapshot) {
  const rows = []
  if (war && Number.isSafeInteger(seed?.at) && seed.at >= war.startAt && seed.at <= war.endAt &&
      Number.isSafeInteger(seed.target) && seed.target > 0 && Array.isArray(seed.towns) && seed.towns.length >= seed.target &&
      seed.towns.every(t => Array.isArray(t) && t[0] && t[1] && teams.includes(t[2]))) {
    const towns = new Map(seed.towns.map(([region, name, team]) => [key(region, name), team]))
    if (towns.size === seed.towns.length) {
      const destroyed = new Set()
      const score = time => {
        const owners = [...towns.values()]
        rows.push([time, ...teams.map(team => owners.filter(owner => owner === team).length), seed.target - destroyed.size])
      }
      score(seed.at)
      const changes = []
      for (const site of war.sites) {
        const id = key(site.region, site.name)
        if (site.kind !== 'town' || !towns.has(id)) continue
        for (const [t, owner] of site.observations) if (t > seed.at) changes.push([t, id, owner, t === site.scorchedAt])
      }
      for (const [t, id, owner, scorched] of changes.sort((a,b) => a[0] - b[0])) {
        if (destroyed.has(id)) continue
        if (scorched) destroyed.add(id)
        else if (towns.get(id) === owner) continue
        towns.set(id, owner)
        score(t)
      }
    }
  }
  // The actual map wins at its timestamp, even if an event was missed. The
  // API's configured target excludes scorch adjustments; apply each only once.
  const at = Math.floor(Date.parse(snapshot?.capturedAt) / 1000)
  const regions = Object.values(snapshot?.regions ?? {})
  if (!Number.isFinite(at) || !regions.length || regions.some(r => !Array.isArray(r.mapItems))) return rows
  let w = 0, c = 0, scorched = 0
  for (const region of regions) {
    const towns = region.mapItems.filter(m => [56,57,58].includes(m?.iconType) && isVictory(m))
    scorched += region.scorchedVictoryTowns ?? towns.filter(isScorched).length
    for (const town of towns) {
      if (isScorched(town)) continue
      if (town.teamId === 'WARDENS') w++
      if (town.teamId === 'COLONIALS') c++
    }
  }
  const target = (snapshot.requiredVictoryTowns ?? rows[0]?.[3]) - scorched
  if (Number.isSafeInteger(target) && target > 0 && (!rows.length || at >= rows.at(-1)[0])) rows.push([at,w,c,target])
  return rows
}
