import { computed } from 'vue'
import { insideHex } from '../war-map/geometry.mjs'
import { point, validPoint } from '../war-map/model.mjs'
import { useReplayFile } from './use-replay-file.mjs'

// Static, same-war positions only. Keep these out of territory partitions,
// search, operational markers, ownership counts and the routing graph.
export function resourcePositions(raw, war, atlas, entry) {
  if (!entry || raw?.schemaVersion !== 1 || raw.war !== war || !raw.regions ||
      atlas.geometry.shape === 'square') return
  const radius = atlas.geometry.hexRadius, byRegion = new Map()
  let resources = 0, industry = 0
  for (const [region, rows] of Object.entries(raw.regions)) {
    const hex = atlas.regions.find(r => r.id === region)
    if (!hex || hex.status && hex.status !== 'active' || !Array.isArray(rows) || rows.length > 256) return
    const sites = []
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 3) return
      const [x,y,iconType] = row
      if (!validPoint({x,y}) || !Number.isInteger(iconType)) return
      const icon = atlas.iconTypes?.[iconType]
      if (icon?.category === 'resource') resources++
      else if (icon?.category === 'industry') industry++
      else return
      const [px,py] = point(hex,{x,y},radius)
      if (!insideHex([px,py],hex,radius)) return
      sites.push({region,px,py,iconType,name:icon.name})
    }
    byRegion.set(region,sites)
  }
  if (resources === entry.resources && industry === entry.industry) return byRegion
}

export function periodTerrain(paths, atlas) {
  if (!paths || atlas.geometry.shape === 'square' || Object.keys(paths).length !== atlas.regions.length) return
  if (atlas.regions.every(r => /^\/replay\/terrain\/[a-f0-9]{16}\.webp$/.test(paths[r.id]))) return paths
}

export function useHistoricalLayers(json, war, atlas) {
  function manifest(layer) {
    return useReplayFile(json, () => war.value && `/replay/${layer}/manifest.json`,
      raw => raw?.schemaVersion === 1 ? raw.wars : null, {cacheSize:1}).data
  }
  const terrain = manifest('terrain'), resources = manifest('resources')
  const entry = computed(() => resources.value?.[war.value])
  const { data } = useReplayFile(json, () => war.value && entry.value?.file === `${war.value}.json`
    ? `/replay/resources/${war.value}.json` : null, raw => raw, {cacheSize:3})
  return {
    positions:computed(() => atlas.value && resourcePositions(data.value,war.value,atlas.value,entry.value)),
    terrain:computed(() => atlas.value && periodTerrain(terrain.value?.[war.value],atlas.value)),
  }
}
