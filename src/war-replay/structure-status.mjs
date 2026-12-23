import { upperBound } from './model.mjs'

const teams = ['NONE','WARDENS','COLONIALS']
const time = t => Number.isSafeInteger(t) && t > 0 && t <= 8.64e12
const valid = (team, flags) => Number.isInteger(team) && team >= 0 && team < teams.length &&
  Number.isSafeInteger(flags) && flags >= 0

// Both offline sources use indices in the same ordered location file. Detect
// stale or mixed deployments before applying any status to those indices.
export function layoutId(positions) {
  const text = [...positions.keys()].sort().map(id => `${id}:` + positions.get(id).map(s =>
    `${Math.round(s.x * 1e8)},${Math.round(s.y * 1e8)},${s.iconType}`).join(';')).join('|')
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
  return hash >>> 0
}

export function archiveStatuses(positions, war, snapshots, events) {
  const histories = new Map()
  if (!positions || (!snapshots && !events)) return histories
  const id = layoutId(positions)
  function read(file, frames) {
    if (file?.schemaVersion !== 1 || file.war !== war || file.layoutId !== id || !file.regions) return
    // Validate a source independently. Missing snapshots must not hide valid
    // events, or vice versa. A point observation wins a tie with an event.
    const pending = []
    for (const [region, rows] of Object.entries(file.regions)) {
      const sites = positions.get(region)
      if (!sites || !Array.isArray(rows)) return
      let last = 0
      for (const row of rows) {
        if (!Array.isArray(row) || !time(row[0]) || row[0] < last) return
        const [at, index, team, flags] = row
        last = at
        if (frames) {
          if (row.length !== 2 || !Array.isArray(index) || index.length !== sites.length) return
          for (const [i, pair] of index.entries()) {
            if (!Array.isArray(pair) || pair.length !== 2 || !valid(...pair)) return
            pending.push([sites[i],at,...pair])
          }
        } else {
          if (row.length !== 4 || !Number.isInteger(index) || !sites[index] || !valid(team,flags)) return
          pending.push([sites[index],at,team,flags])
        }
      }
    }
    for (const [site, at, team, flags] of pending) {
      if (!histories.has(site)) histories.set(site, [])
      histories.get(site).push({ at, teamId:teams[team], flags })
    }
  }
  read(events, false)
  read(snapshots, true)
  for (const rows of histories.values()) rows.sort((a,b) => a.at - b.at)
  return histories
}

const when = row => row.at
const markerKey = (x,y,icon) => `${icon}:${x}:${y}`
// Day decoding shares unchanged marker lists. Index only visible regions,
// never all markers in the war on each movement of the slider.
const indexes = new WeakMap()
function markerIndex(rows) {
  if (!indexes.has(rows)) {
    const byKey = new Map()
    for (const [x,y,icon,teamId,flags] of rows) {
      const key = markerKey(x,y,icon)
      byKey.set(key, byKey.has(key) ? null : {teamId,flags})
    }
    indexes.set(rows,byKey)
  }
  return indexes.get(rows)
}

export function statusAt(histories, latest, full, cursor) {
  return site => {
    const rows = histories.get(site)
    const dated = rows?.[upperBound(rows,cursor,when) - 1]
    const sample = [33,52,88].includes(site.iconType) ? latest : full
    if (!sample?.markers) return dated
    const at = Math.floor(sample.at / 1000)
    if (at > cursor || dated?.at > at) return dated
    // A missing or ambiguous marker in a full report ends the previous
    // observation. Do not assign the surrounding town's team to a building.
    const items = sample.markers[site.region]
    const state = items && markerIndex(items).get(markerKey(site.x, site.y, site.iconType))
    if (state) return { ...state, at }
  }
}
