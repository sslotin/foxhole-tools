// Run with Node after refreshing the named snapshot. Only exact, unique
// positions and names cross this boundary, never the snapshot's war state.
import { readFileSync, writeFileSync } from 'node:fs'
import { matchSubregion } from '../war-map/subregions.mjs'

const snapshot = JSON.parse(readFileSync(new URL('../../public/map/snapshot.json', import.meta.url)))
const suffixes = new Map([[33,' Storage Facility'], [52,' Seaport'], [88,' Aircraft Depot']])
const lookup = {}
for (const [region, { mapItems }] of Object.entries(snapshot.regions)) {
  const positions = new Set(), names = new Set()
  for (const { x, y, iconType, name } of mapItems) {
    const suffix = suffixes.get(iconType)
    if (!suffix) continue
    const kind = iconType === 88 ? 'relic' : 'town'
    const site = name?.endsWith(suffix) && matchSubregion(region, kind, name.slice(0, -suffix.length))
    const position = `${iconType}:${x}:${y}`, key = `${iconType}:${site?.name}`
    if (!site || positions.has(position) || names.has(key)) throw Error(`Unresolved storage: ${region} ${name}`)
    positions.add(position)
    names.add(key)
    ;(lookup[region] ??= []).push([iconType, x, y, site.name])
  }
}
writeFileSync(new URL('./sampled-storage.json', import.meta.url), JSON.stringify(lookup) + '\n')
