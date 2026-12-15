import geometry from './subregions.json' with { type: 'json' }
import { normalizePlace } from './model.mjs'

const regions = new Map(Object.entries(geometry.regions).map(([region, rows]) => [region, rows.map(
  ([kind, name, x, y, sx, sy], i) => ({ id: `native-${region}-${i}`, kind, name, region, coordinates: { x, y }, seed: { x: sx, y: sy } }),
)]))
const baseName = name => normalizePlace(name.trim().replace(/ (?:Town Base T[123]|Town Hall|Relic Base)$/i, ''))

export const nativeSites = region => regions.get(region) ?? []
export const nativeSiteIndex = regions

export function matchSubregion(region, kind, name, marker) {
  // Match a location within the hex and base family. Never infer ownership from this archive.
  const matches = nativeSites(region).filter(site => site.kind === kind
    && (!name || baseName(site.name) === baseName(name))
    && (!marker || Math.hypot(site.coordinates.x - marker.x, site.coordinates.y - marker.y) < .002))
  return matches.length === 1 && (name || marker) ? matches[0] : null
}
