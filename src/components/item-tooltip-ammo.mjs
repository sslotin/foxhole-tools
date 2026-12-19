import { metadata } from '../game-data.mjs'
import { ammoRelations } from './detail-layout.mjs'

// The tooltip and Data articles read the same fixed catalog. Don't traverse it
// until either surface asks for ammunition, or rebuild it per article mount.
let relations
export function catalogAmmo() {
  return relations ??= ammoRelations(metadata)
}

// Keep fixed armament ahead of optional mounts. A hose uses water and an
// aircraft can drop a mine; not every native payload is a fired round.
export function tooltipAmmo(code) {
  const { loads, users } = catalogAmmo()
  if (!loads.has(code) && !users.has(code)) return []
  const groups = []
  function group(label, items) {
    if (items.length) groups.push({ label, items })
  }
  const ammo = loads.get(code) ?? []
  const direct = item => !['adapter', 'modular', 'payload'].includes(item.kind)
  group('Ammo', ammo.filter(item => direct(item) && item.code !== 'Water'))
  group('Uses', ammo.filter(item => direct(item) && item.code === 'Water'))
  group('Payload', ammo.filter(item => item.kind === 'payload'))
  group('Grenade adapter ammo', ammo.filter(item => item.kind === 'adapter'))
  group('Optional mount ammo', ammo.filter(item => item.kind === 'modular'))

  const firedBy = users.get(code) ?? []
  if (code === 'Water') group('Used by', firedBy.filter(direct))
  else {
    for (const [type, name] of [['item', 'Weapons'], ['vehicle', 'Vehicles'], ['structure', 'Structures']]) {
      group(`Fired by · ${name}`, firedBy.filter(item => direct(item) && metadata[item.code].itemType === type))
    }
  }
  group('Carried as payload by', firedBy.filter(item => item.kind === 'payload'))
  group('Via grenade adapter', firedBy.filter(item => item.kind === 'adapter'))
  group('Via optional mount', firedBy.filter(item => item.kind === 'modular'))
  return groups
}
