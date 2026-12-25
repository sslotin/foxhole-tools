import { articleType } from './detail-layout.mjs'
import { formatEntry } from './metadata-format.js'

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
const numberFormat = new Intl.NumberFormat('en', { maximumFractionDigits: 3 })
const text = (id, label, read) => ({ id, label, read })
const number = (id, label, read, unit = '', scale = 1) => text(id, label, ctx => {
  const n = read(ctx.v)
  if (!Number.isFinite(n)) return
  const value = n * scale
  return { value, text: `${numberFormat.format(value)}${unit}` }
})
const detail = (label, heading = label) => text(label, heading, ({ details, metadata, v }) => {
  const row = details().find(r => r.label === label)
  if (row?.items?.length) return row.items.map(i => metadata[i.code]?.displayName ?? i.name ?? i.code).join(', ')
  if (row?.code) return metadata[row.code]?.displayName ?? row.code
  const raw = row?.path?.split('.').reduce((data, key) => data?.[key], v)
  return Number.isFinite(raw) ? { value: raw, text: row.value } : row?.value
})
const links = (id, label, codes) => text(id, label, ({ v, metadata }) => {
  const names = [...new Set(codes(v))].filter(Boolean).map(code => metadata[code]?.displayName ?? code)
  return names.length ? names.join(', ') : undefined
})
const positive = n => n > 0 ? n : undefined
const className = text('class', 'Type', ({ v }) => v.chassisName)
const faction = text('faction', 'Faction', ({ v }) => v.warden === true ? 'Warden' : v.warden === false ? 'Colonial' : undefined)
const crate = number('crate', 'Per crate', v => positive(v.quantityPerCrate))
const pallet = number('pallet', 'Per pallet', v => positive(v.palletAmount))
const weight = number('weight', 'Carried weight', v => v.encumbrance)
const slot = detail('Slot')
const health = number('health', 'Health (HP)', v => v.vehicleData?.maxHealth ?? v.structureData?.maxHealth ?? v.maxHealth)
const inventory = number('inventory', 'Inventory slots', v => v.vehicleData?.itemHolderCapacity ?? v.structureData?.storedItemCapacity)
const size = text('size', 'Shippable size', ({ v }) => v.shippableType)
const buildTools = detail('Build tool flags', 'Build tools')
const construction = text('construction', 'Build location', ({ production }) => {
  const places = [...new Set(production().filter(r => ['build', 'facility-out'].includes(r.kind)).map(r => r.label))]
  return places.length ? places.join(', ') : undefined
})
const materials = (id, label, kind) => text(id, label, ({ production, metadata }) => {
  const inputs = production().find(r => r.kind === kind)?.inputs
  return inputs?.length ? inputs.map(({ codeName, quantity }) => `${quantity} × ${metadata[codeName]?.displayName ?? codeName}`).join(', ') : undefined
})
const factoryCost = materials('factory-cost', 'Factory cost / crate', 'factory')
const buildCost = materials('build-cost', 'Direct build cost', 'build')
const crew = text('crew', 'Documented crew stations', ({ v }) => {
  if (v.seatData?.stations?.length) {
    const value = v.seatData.crewStations
    if (Number.isFinite(value)) return { value, text: `${value}${v.seatData.incomplete ? ' (partial)' : ''}` }
  }
})
const ammo = detail('Ammo')
const mountedAmmo = links('mounted-ammo', 'Documented ammo', v => (v.armaments ?? []).flatMap(a => [...(a.ammoCodeNames ?? []), a.secondaryAmmoCodeName]))
const armor = number('armor', 'Armor durability (HP)', v => positive(v.vehicleData?.tankArmour))
const speed = key => text(`speed-${key}`, `${key === 'offRoad' ? 'Off-road' : key[0].toUpperCase() + key.slice(1)} speed (m/s)`, ({ v }) => {
  const value = positive(v.vehicleSpeed?.[key])
  if (Number.isFinite(value)) return { value, text: `${v.vehicleSpeed.basis?.[key]?.estimated ? '≈' : ''}${numberFormat.format(value)}` }
})
const reload = detail('Reload')
const hull = [health, inventory, buildCost]
const world = [health, buildCost, number('repair', 'Repair (Basic Materials)', v => v.structureData?.repairCost), buildTools]
const handling = [ammo, detail('Range'), number('magazine', 'Magazine', v => positive(v.mountData?.maxAmmo ?? v.weaponData?.maxAmmo)), reload]
const ammoData = v => v.ammoData ?? v.ammoStats

const definitions = [
  ['Weapon', 'Weapons', [className, ...handling, weight, crate]],
  ['Deployable weapon', 'Deployable weapons', [...handling, weight, crate]],
  ['Thrown weapon', 'Thrown weapons', [detail('Range'), number('fuze', 'Fuze (s)', v => v.grenadeData?.grenadeFuseTimer), weight, crate, factoryCost]],
  ['Melee weapon', 'Melee weapons', [slot, detail('Quick attack'), detail('Charged attack'), weight, crate]],
  ['Ammunition', 'Ammunition', [className, text('damage-type', 'Damage type', ({ v }) => ammoData(v)?.damageType?.displayName), number('base-damage', 'Base damage', v => ammoData(v)?.damage), number('blast-radius', 'Blast radius (m)', v => positive(ammoData(v)?.explosionRadius), '', 0.01), crate, factoryCost]],
  ['Equipment', 'Equipment', [className, detail('Task'), slot, detail('Tool reach'), weight, crate]],
  ['Medical equipment', 'Medical equipment', [slot, number('healing', 'Healing / application', v => v.utilityData?.healAmountPerApplication), weight, crate, factoryCost]],
  ['Uniform', 'Uniforms', [className, detail('Uniform stack filter', 'Stackable categories'), number('stack-size', 'Stack size', v => v.uniformData?.stackSize), detail('Uniform encumbrance filter', 'Weight modifier applies to'), detail('Uniform encumbrance modifier', 'Weight modifier'), crate]],
  ['Material or supply', 'Materials & supplies', [className, crate, pallet, detail('Volume'), weight]],
  ['Item', 'Other items', [className, slot, weight, crate, pallet]],
  ['Land vehicle', 'Land vehicles', [className, health, armor, crew, speed('road'), speed('offRoad'), inventory, mountedAmmo]],
  ['Field weapon', 'Field weapons', [className, health, crew, mountedAmmo, construction]],
  ['Rail vehicle', 'Rail vehicles', [className, health, crew, speed('rail'), inventory, construction]],
  ['Ship', 'Ships', [className, health, crew, speed('water'), inventory, mountedAmmo]],
  ['Aircraft', 'Aircraft', [className, health, crew, speed('air'), mountedAmmo, construction]],
  ['Aircraft frame', 'Aircraft frames', [links('completed-aircraft', 'Completed aircraft', v => [v.frameOf]), construction]],
  ['Aircraft part', 'Aircraft parts', [className, size, weight, crate, pallet, construction]],
  ['Facility', 'Facilities', [...hull, number('power', 'Base power Δ (MW)', v => v.powerGrid?.powerDeltaKw, '', 0.001), number('power-connections', 'Power connections', v => v.powerGrid?.maxConnections)]],
  ['Logistics structure', 'Logistics structures', [...hull, size, buildTools]],
  ['Shippable structure', 'Shippable structures', [className, ...hull, size, buildTools]],
  ['Bunker or trench', 'Bunkers & trenches', [...hull, buildTools, detail('Tunnel connection range')]],
  ['Defensive structure', 'Defensive structures', [...hull, buildTools, detail('Detection radius')]],
  ['Bridge', 'Bridges', world],
  ['World structure', 'World structures', [...world, number('range', 'Turret range (m)', v => v.structureOperating?.aiTurret?.maximumRange, '', 0.01)]],
  ['Resource field', 'Resource fields', [
    links('material', 'Primary material', v => [v.resourceField.primaryMaterial]),
    number('nodes', 'Max concurrent nodes', v => v.resourceField.maxConcurrentNodes),
    number('replenishment', 'Resources per replenishment', v => v.resourceField.resourcesPerReplenishment),
    number('interval', 'Replenishment setting (min)', v => v.resourceField.timeToReplenishSeconds, '', 1/60),
  ]],
  ['World base', 'World bases', [health, inventory, detail('Base tunnel connection range'), detail('Detection radius')]],
  ['Structure', 'Other structures', [className, ...hull, size, buildTools]],
]
const slug = type => type.toLowerCase().replaceAll(' ', '-')
const categoriesByType = new Map(definitions.map(([type, label, columns]) => [type, { id: slug(type), label, columns }]))
export const comparisonName = { id: 'name', label: 'Name' }

export function catalogEntries(metadata, facilities, { includeFamilyMembers = false } = {}) {
  return Object.entries(metadata)
    .filter(([, data]) => includeFamilyMembers || !data.inFamily)
    .map(([codeName, data]) => {
      const baseCode = data.familyMembers?.[0] ?? codeName
      const base = metadata[baseCode] ?? data
      return {
        codeName, baseCode, displayName: data.displayName, description: data.description || '',
        chassisName: data.chassisName || '', itemType: data.itemType || '',
        pageType: articleType(base, facilities[baseCode] ?? facilities[codeName]),
      }
    })
}

// Keep the same canonical listing in Search and the comparison tables, while
// distinguishing same-name items of different types or factions.
export function deduplicateEntries(entries, metadata) {
  const preference = e => (metadata[e.codeName].destruction ? 4 : 0) + (metadata[e.codeName].armourType ? 2 : 0) - e.codeName.length * 0.01
  const best = new Map()
  const keyOf = e => `${e.displayName}|${e.itemType}|${metadata[e.codeName].warden}`
  for (const e of entries) {
    const key = keyOf(e)
    const cur = best.get(key)
    if (!cur || preference(e) > preference(cur)) best.set(key, e)
  }
  if (best.size === entries.length) return entries.slice()
  // A later winner keeps its own search rank, not the first match's position.
  const winners = new Set(best.values())
  return entries.filter(e => winners.has(e))
}

export function catalogCategories(entries) {
  const grouped = new Map()
  for (const entry of entries) {
    if (!grouped.has(entry.pageType)) grouped.set(entry.pageType, [])
    grouped.get(entry.pageType).push(entry)
  }
  return [...categoriesByType].flatMap(([type, category]) => grouped.has(type) ? [{ ...category, entries: grouped.get(type) }] : [])
}

export function comparisonTable(category, metadata, productionRecipes) {
  const candidates = [faction, ...category.columns]
  const rows = category.entries.map(entry => {
    const v = metadata[entry.baseCode]
    let detailRows, productionRows
    const ctx = {
      v, metadata,
      details: () => detailRows ??= formatEntry(entry.baseCode, v).rows,
      production: () => productionRows ??= productionRecipes(entry.baseCode, v, { includeUses: false }),
    }
    const cells = { [comparisonName.id]: { value: entry.displayName, text: entry.displayName } }
    for (const { id, read } of candidates) {
      const value = read(ctx)
      if (value != null && value !== '') cells[id] = typeof value === 'object' ? value : { value, text: typeof value === 'number' ? numberFormat.format(value) : value }
    }
    return { ...entry, family: entry.baseCode !== entry.codeName, cells }
  })
  const columns = [comparisonName, ...candidates.filter(({ id }) => rows.some(row => row.cells[id]))]
  return { rows, columns }
}

export function comparisonRows(rows, filter, column, descending) {
  const q = filter.trim().toLowerCase()
  const compare = (a, b) => typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(a, b)
  const matches = q ? rows.filter(r => [r.displayName, r.chassisName, r.codeName, r.cells.faction?.text]
    .some(s => s?.toLowerCase().includes(q))) : rows.slice()
  return matches.sort((a, b) => {
    const av = a.cells[column]?.value, bv = b.cells[column]?.value
    if (av == null && bv != null) return 1
    if (bv == null && av != null) return -1
    const order = av == null ? 0 : compare(av, bv)
    return (descending ? -order : order) || collator.compare(a.displayName, b.displayName) || collator.compare(a.codeName, b.codeName)
  })
}

export const itemPath = code => `/data/${encodeURIComponent(code)}`
export const categoryPath = id => `/data/category/${encodeURIComponent(id)}`
export function catalogLocation(path) {
  const [, category, encoded] = path.match(/^\/data\/(category\/)?([^/]+)\/?$/) ?? []
  if (!encoded) return null
  let id
  try { id = decodeURIComponent(encoded) } catch { id = encoded }
  return { kind: category ? 'category' : 'item', id }
}

export function followCatalogLink(event, action) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  action()
}
