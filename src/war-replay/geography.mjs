import { normalizePlace } from '../war-map/model.mjs'

export const geographyFile = shard => shard === 'able' ? 'able' : ['baker', 'charlie'].includes(shard) ? 'shards' : null

export function geographyFor(raw, war) {
  if (raw?.schemaVersion !== 1 || !war) return null
  if (war.shard !== 'able') return raw.wars?.[war.id] ?? null
  if (!Array.isArray(raw.eras)) return null
  const matches = raw.eras.filter(era => Number.isInteger(era?.firstWar) && Number.isInteger(era.lastWar)
    && era.firstWar <= war.war && war.war <= era.lastWar)
  return matches.length === 1 ? matches[0] : null
}

const regionId = id => typeof id === 'string' && /^[a-z][a-z0-9-]{0,63}$/i.test(id)
const coordinate = n => Number.isFinite(n) && Math.abs(n) <= 10_000
const nameKey = name => normalizePlace(name.trim())

export function replayAtlas(atlas, war, historicalGeography, layout) {
  if (!atlas) return null
  const airborne = historicalGeography?.airborne
  const notYetBuilt = airborne && war?.shard === airborne.shard && war.war < airborne.firstWar
    ? new Set(airborne.introducedRegions) : new Set()
  const fallback = { ...atlas, regions: atlas.regions.filter(r => !notYetBuilt.has(r.id)) }
  if (!Array.isArray(layout?.regions) || layout.regions.length > 80) return fallback
  const shape = layout.shape === 'square' ? 'square' : 'hex'
  if (!layout.regions.length && shape !== 'square') return fallback

  const modern = new Map(atlas.regions.map(r => [r.id, r]))
  const known = new Map()
  for (const r of layout.regions) {
    if (!regionId(r?.id) || known.has(r.id) || notYetBuilt.has(r.id)) return fallback
    const base = modern.get(r.id)
    const { name = base?.name, cx = base?.cx, cy = base?.cy, status, aliases } = r
    if (typeof name !== 'string' || !name.trim() || !coordinate(cx) || !coordinate(cy)
        || status !== undefined && !['active', 'disabled', 'unknown'].includes(status)) return fallback
    known.set(r.id, { id: r.id, name, cx, cy, status,
      aliases: Array.isArray(aliases) ? aliases.filter(a => typeof a === 'string' && a.trim()) : [] })
  }
  const complete = layout.complete !== false
  if (!complete) for (const r of fallback.regions) if (!known.has(r.id)) known.set(r.id, { ...r, status: 'unknown' })
  const regions = [...known.values()]
  const sources = Array.isArray(layout.sources) ? layout.sources.filter(s => {
    try { return typeof s?.label === 'string' && new URL(s.url).protocol === 'https:' } catch { return false }
  }) : []
  const history = { label: typeof layout.label === 'string' ? layout.label : 'historical map layout', complete, sources,
    note: typeof layout.note === 'string' ? layout.note : undefined,
    at: Number.isSafeInteger(layout.at) && layout.at > 0 ? layout.at : undefined }
  if (!regions.length) return { ...atlas, regions, history }
  const radius = atlas.geometry.hexRadius, halfHeight = shape === 'square' ? radius : Math.sqrt(3) * radius / 2
  const left = Math.min(...regions.map(r => r.cx)) - radius, right = Math.max(...regions.map(r => r.cx)) + radius
  const top = Math.min(...regions.map(r => r.cy)) - halfHeight, bottom = Math.max(...regions.map(r => r.cy)) + halfHeight
  // Keep the native frame exact when the historical footprint already matches it.
  const nativeFrame = shape === 'hex' && [left, top, right - atlas.geometry.width, bottom - atlas.geometry.height]
    .every(offset => Math.abs(offset) < 1e-6)
  if (nativeFrame) return { ...atlas, regions, history }
  return { ...atlas, geometry: { ...atlas.geometry, shape, width: right - left, height: bottom - top },
    cameraOrigin: [left, top], regions: regions.map(r => ({ ...r, cx: r.cx - left, cy: r.cy - top })), history }
}

export function locateSites(sites, atlas) {
  if (!atlas) return []
  const regions = new Map(atlas.regions.map(r => [r.id, r]))
  const aliases = new Map()
  if (atlas.history) for (const r of atlas.regions) {
    for (const name of [r.id, r.name, ...(r.aliases ?? [])]) {
      const key = nameKey(name)
      aliases.set(key, aliases.has(key) && aliases.get(key) !== r ? null : r)
    }
  }
  return sites.flatMap(s => {
    const region = regions.get(s.region) ?? (s.region && aliases.get(nameKey(s.region)))
      ?? (s.regionLabel && aliases.get(nameKey(s.regionLabel)))
    if (!region || region.status === 'disabled') return []
    return [region.id === s.region ? s : { ...s, region: region.id, coordinates: null }]
  })
}
