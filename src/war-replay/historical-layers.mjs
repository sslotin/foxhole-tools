import { computed } from 'vue'
import { insideHex } from '../war-map/geometry.mjs'
import { point, validPoint } from '../war-map/model.mjs'
import { hasExtendedMarkers } from '../war-map/history-codec.mjs'
import { sameConquest, upperBound } from './model.mjs'
import { useReplayFile } from './use-replay-file.mjs'
import { archiveStatuses, statusAt } from './structure-status.mjs'

// Fixed placements only, matching replay-resources.py. A depot icon here
// says nothing about whether it was rebuilt, its faction or its contents.
const worldSites = new Set([11,27,28,33,35,52,53,84,88,97])
function placement(atlas, hex, x, y, iconType) {
  const icon = atlas.iconTypes?.[iconType]
  if (!icon || !Number.isInteger(iconType) || !validPoint({x,y})) return
  const radius = atlas.geometry.hexRadius, [px,py] = point(hex,{x,y},radius)
  if (insideHex([px,py],hex,radius)) return { region:hex.id, x, y, px, py, iconType, name:icon.name }
}

// Static, same-war positions only. Keep these out of territory partitions,
// search, operational markers, ownership counts and the routing graph.
export function resourcePositions(raw, war, atlas, entry) {
  if (!entry || raw?.schemaVersion !== 1 || raw.war !== war || !raw.regions ||
      atlas.geometry.shape === 'square') return
  const byRegion = new Map()
  let resources = 0, industry = 0, fixed = 0
  for (const [region, rows] of Object.entries(raw.regions)) {
    const hex = atlas.regions.find(r => r.id === region)
    if (!hex || hex.status && hex.status !== 'active' || !Array.isArray(rows) || rows.length > 256) return
    const sites = []
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 3) return
      const site = placement(atlas,hex,...row)
      if (!site) return
      const { category } = atlas.iconTypes[site.iconType]
      if (category === 'resource') resources++
      else if (category === 'industry') industry++
      else if (worldSites.has(site.iconType)) fixed++
      else return
      sites.push(site)
    }
    byRegion.set(region,sites)
  }
  if (resources === entry.resources && industry === entry.industry && fixed === (entry.worldSites ?? 0)) return byRegion
}

// Only successful marker polls supply locations. Counter-only samples neither
// add sites nor erase the last observed positions. Replay clocks use seconds.
export function markerSample(samples, cursor) {
  if (!samples || cursor == null) return
  let n = upperBound(samples,cursor,s => Math.floor(s.at / 1000))
  while (n && !samples[n-1].markers) n--
  return samples[n-1]
}

export function nativePositions(war, atlas, identity, snapshot, markers) {
  if (!identity || war !== `able-${identity.warNumber}` || atlas.geometry.shape === 'square') return
  // An exact Conquest match permits the same kind of undated, passive
  // geography as a pinned file. Never fill holes in a published layout.
  const fallback = snapshot?.shard === 'Able' && snapshot.phase === 'Conquest' &&
    identity.warId && Number.isSafeInteger(identity.anchorMs) && sameConquest(snapshot,identity) &&
    snapshot.regions && atlas.regions.length === Object.keys(snapshot.regions).length &&
    atlas.regions.every(hex => Array.isArray(snapshot.regions[hex.id]?.mapItems))
  if (!fallback && !markers) return
  const positions = new Map()
  for (const hex of atlas.regions) {
    if (hex.status && hex.status !== 'active') continue
    const sites = []
    const items = fallback ? snapshot.regions[hex.id].mapItems : markers[hex.id] ?? []
    for (const item of items) {
      const {x,y,iconType} = fallback ? item : { x:item[0], y:item[1], iconType:item[2] }
      const category = atlas.iconTypes?.[iconType]?.category
      if (category !== 'resource' && category !== 'industry' && !worldSites.has(iconType)) continue
      const site = placement(atlas,hex,x,y,iconType)
      if (site) sites.push(site)
    }
    if (sites.length) positions.set(hex.id,sites)
  }
  return positions.size ? positions : undefined
}

export function periodTerrain(paths, atlas) {
  if (!paths || atlas.geometry.shape === 'square' || Object.keys(paths).length !== atlas.regions.length) return
  if (atlas.regions.every(r => /^\/replay\/terrain\/[a-f0-9]{16}\.webp$/.test(paths[r.id]))) return paths
}

export function useHistoricalLayers(json, war, atlas, { snapshot, conquest, native, cursor }) {
  function manifest(layer) {
    return useReplayFile(json, () => war.value && `/replay/${layer}/manifest.json`,
      raw => raw?.schemaVersion === 1 ? raw.wars : null, {cacheSize:1}).data
  }
  function sidecar(layer, index = manifest(layer)) {
    return useReplayFile(json, () => war.value && index.value?.[war.value]?.file === `${war.value}.json`
      ? `/replay/${layer}/${war.value}.json` : null, raw => raw, {cacheSize:3}).data
  }
  const terrain = manifest('terrain'), resources = manifest('resources')
  const data = sidecar('resources', resources), snapshots = sidecar('status'), events = sidecar('structure-events')
  const archive = computed(() => atlas.value && resourcePositions(data.value,war.value,atlas.value,resources.value?.[war.value]))
  const history = computed(() => archiveStatuses(archive.value,war.value,snapshots.value,events.value))
  // The frozen prefix can already identify a conquest while the first
  // sampled day or the static positions file is still in flight.
  const samples = computed(() => sameConquest(native.value?.war,conquest.value) ? native.value.samples : [])
  // The sampler can fall back to storage and bases late in a busy day. This
  // isn't evidence that every other structure disappeared or changed hands.
  const extended = computed(() => samples.value.filter(row => hasExtendedMarkers(row.markers)))
  const sample = computed(() => markerSample(samples.value,cursor.value))
  const full = computed(() => markerSample(extended.value,cursor.value))
  const markers = computed(() => (full.value ?? sample.value)?.markers)
  const lookup = computed(() => statusAt(history.value,sample.value,full.value,cursor.value))
  return {
    // Lazily track the clock inside the detail layer, never on the overview.
    statusFor:site => lookup.value(site),
    positions:computed(() => archive.value ?? (atlas.value && nativePositions(war.value,atlas.value,
      conquest.value,snapshot.value,markers.value))),
    terrain:computed(() => atlas.value && periodTerrain(terrain.value?.[war.value],atlas.value)),
  }
}
