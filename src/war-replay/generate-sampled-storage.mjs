// Run with Node after refreshing the named snapshot. Only exact, unique
// positions and names cross this boundary, never the snapshot's war state.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { matchSubregion } from '../war-map/subregions.mjs'

const snapshot = JSON.parse(readFileSync(new URL('../../public/map/snapshot.json', import.meta.url)))
// Refinery locations rotate. Include the named WC143 layout pinned by
// replay-structure-events.py as well; only exact marker positions match.
const page = readFileSync(new URL('../../tmp/war-independent/archive/able-143-FbMCBk/world.html', import.meta.url), 'utf8')
if (createHash('sha256').update(page).digest('hex') !== '78fa6149c421515be35ff0f336206736b5878b1b2afb8736255b096edc3e4a95') {
  throw Error('Unexpected WC143 archive')
}
const [world, ...regions] = JSON.parse(/\bvar jsStates\s*=\s*(\[.*?\]);\s*\n/.exec(page)[1])
if (world.mapName !== 'Conquest_Total') throw Error('Expected the frozen WC143 world')
for (const { mapName, mapItems } of regions) {
  const existing = snapshot.regions[mapName].mapItems
  for (const item of mapItems.mapItems) {
    if (item.iconType !== 17) continue
    const match = existing.find(m => m.iconType === 17 && m.x === item.x && m.y === item.y)
    if (!match) existing.push(item)
    else if (match.name !== item.name) throw Error(`Conflicting refinery: ${mapName} ${item.name}`)
  }
}
const suffixes = new Map([[17,' Refinery'], [33,' Storage Facility'], [52,' Seaport'], [88,' Aircraft Depot']])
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
