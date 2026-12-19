import { headerFields } from './scan-fields.mjs'

const text = value => typeof value === 'string' ? value.trim() : ''
const scope = scan => scan && [text(scan.shard).toLowerCase(), text(scan.war)]
export const knownScope = scan => {
  const [shard, war] = scope(scan) ?? []
  return ['able', 'baker', 'charlie'].includes(shard) && /^[1-9]\d{0,5}$/.test(war)
}
const shardNames = { able: 'Able', baker: 'Baker', charlie: 'Charlie' }
export const scopeLabel = scan => knownScope(scan)
  ? `${shardNames[scope(scan)[0]]} · war ${scope(scan)[1]}` : ''
export const scopeConflict = (a, b) => scope(a).some((part, i) => part && scope(b)[i] && part !== scope(b)[i])

// The labels and rounded coordinates are export fields, not stable site IDs. Never
// match just a subhex or guess missing coordinates/shard/war from the time of paste.
const header = scan => headerFields.map(key => text(scan.report[key]))
const coords = scan => text(scan.report.coords)
export const sameHeader = (a, b) => headerFields.every(key => text(a.report[key]) === text(b.report[key]))
export const sameSite = (a, b) => a.report.isStockpile === b.report.isStockpile && !!coords(a) && coords(a) === coords(b)
  && sameHeader(a, b) && headerFields.every(key => text(a.report[key]) || (key === 'stockpileName' && !a.report.isStockpile))

// Use the very same ordering and site boundaries as the visible timeline.
// A pair of unlabeled exports is a useful diff, not proof of a shared war.
export function previousScan(scans, target) {
  const group = groupScans(scans).find(group => group.scans.some(scan => scan.id === target.id))
  if (!group) return
  const previous = group.scans[group.scans.findIndex(scan => scan.id === target.id) + 1]
  if (previous && !scopeConflict(target, previous)) return previous
}

export function groupScans(scans) {
  const groups = new Map()
  for (const scan of [...scans].sort((a, b) => b.savedAt - a.savedAt)) {
    const hasIdentity = sameSite(scan, scan)
    // A recipient's newer scan at the same coordinates is not part of the shared timeline.
    // History can retain just a shard or war label. Even a partial label
    // must keep destructive actions separate from conflicting or unlabeled scans.
    const site = [!!scan.shared, ...scope(scan), coords(scan), ...header(scan)]
    const key = hasIdentity ? JSON.stringify(site) : scan.id
    if (groups.has(key)) groups.get(key).scans.push(scan)
    else {
      // Public and reserve timelines at one depot share a location, not an inventory.
      // Do not combine missing coordinates, different scopes or shared and local data.
      const locationKey = hasIdentity && scan.report.isStockpile ? JSON.stringify(site.slice(0, -1)) : key
      groups.set(key, { key, locationKey, shared: !!scan.shared, scans: [scan], number: null })
    }
  }
  const districts = new Map()
  for (const group of groups.values()) {
    const [scan] = group.scans
    group.latestAt = group.scans.reduce((latest, row) => Math.max(latest, row.latestAt ?? 0), scan.savedAt)
    if (!sameSite(scan, scan) || scan.report.isStockpile) continue
    const key = JSON.stringify([!!scan.shared, ...scope(scan), ...header(scan).slice(0, 3)])
    if (!districts.has(key)) districts.set(key, [])
    districts.get(key).push(group)
  }
  for (const peers of districts.values()) {
    const locations = [...new Set(peers.map(group => coords(group.scans[0])))].sort()
    if (locations.length > 1) {
      for (const group of peers) group.number = locations.indexOf(coords(group.scans[0])) + 1
    }
  }
  return [...groups.values()]
}

// CSVs normally omit war and shard. Only explicit conflicts prevent combining
// different stockpiles. Never count two snapshots of the same stockpile.
export function stockpileReplacements(scan, selection) {
  const replacements = []
  for (const other of selection) {
    if (scan.id === other.id) continue
    if (scopeConflict(scan, other)) return null
    if (sameSite(scan, other)) replacements.push(other.id)
    else if (sameHeader(scan, other) && (!coords(scan) || !coords(other) || coords(scan) === coords(other))) return null
  }
  return replacements
}
