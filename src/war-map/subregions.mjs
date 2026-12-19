import geometry from './subregions.json' with { type: 'json' }
import { normalizePlace } from './model.mjs'

const regions = new Map(Object.entries(geometry.regions).map(([region, rows]) => [region, rows.map(
  ([kind, name, x, y, sx, sy], i) => ({ id: `native-${region}-${i}`, kind, name, region, coordinates: { x, y }, seed: { x: sx, y: sy } }),
)]))
// The native Lachesis' Tally name ends in a space, producing two spaces
// before “Relic Base”. Strip the suffix before trimming the place name.
const baseName = name => normalizePlace(name.trimEnd().replace(/ (?:Town Base T[123]|Town Hall|Relic Base)$/i, '').trim())

// A rewind matches the same 431 names repeatedly. Only index native names,
// never dynamic labels, coordinates or ownership from a particular war.
const names = new Map([...regions.values()].flat().map(({ name }) => [name, baseName(name)]))

export const nativeSites = region => regions.get(region) ?? []
export const nativeSiteIndex = regions

export function matchSubregion(region, kind, name, marker) {
  // Match a location within the hex and base family. Never infer ownership from this archive.
  if (!name && !marker) return null
  const key = name && (names.get(name) ?? baseName(name))
  let match = null
  for (const site of nativeSites(region)) {
    if (site.kind !== kind || (name && names.get(site.name) !== key)) continue
    if (marker && !(Math.hypot(site.coordinates.x - marker.x, site.coordinates.y - marker.y) < .002)) continue
    if (match) return null
    match = site
  }
  return match
}
