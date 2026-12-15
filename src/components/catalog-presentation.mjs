import { articleType } from './detail-layout.mjs'
import { articleRows } from './article-rows.mjs'
import { formatEntry } from './metadata-format.js'

/** Supported catalog and tooltip designs. Unknown IDs fall back to compact. */
export const CATALOG_DESIGNS = Object.freeze(['compact', 'technical', 'editorial'])
export const normalizeCatalogDesign = design => CATALOG_DESIGNS.includes(design) ? design : 'compact'

const priorities = {
  'Aircraft frame': ['Completed aircraft'],
  'Ammunition': ['Damage', 'Nominal damage', 'Explosion radius', 'Crate size', 'Weight'],
  'Melee weapon': ['Quick attack', 'Charged attack', 'Charge time', 'Weight'],
  'Thrown weapon': ['Nominal damage', 'Damage', 'Fuze', 'Explosion radius', 'Weight'],
  'Uniform': ['Uniform inventory capacity', 'Uniform stack size', 'Uniform stack filter', 'Uniform encumbrance modifier'],
  'Medical equipment': ['Healing per application', 'Tool reach', 'Slot', 'Weight', 'Crate size'],
  'Equipment': ['Tool reach', 'Intel range', 'Task', 'Slot', 'Weight', 'Crate size'],
  'Material or supply': ['Crate size', 'Per pallet', 'Weight'],
}
const weaponFacts = ['Ammo', 'Magazine', 'Range', 'Reload', 'Firing mode', 'Weight']
const vehicleFacts = ['Health', 'Build cost', 'Inventory', 'Documented seats', 'Fuel capacity']
const structureFacts = ['Build cost', 'Health', 'Base power draw', 'Base power output', 'Detection radius', 'Inventory']
const itemFacts = ['Slot', 'Weight', 'Crate size']
const nameOf = (catalog, code, fallback) => catalog[code]?.displayName || fallback || code
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 })
const clean = value => typeof value === 'string' && value.trim() !== ''

function factValue(row, catalog) {
  if (row.items?.length) return row.items.map(({ code, name, qty }) =>
    `${Number.isFinite(qty) ? `${number.format(qty)} × ` : ''}${nameOf(catalog, code, name)}`).join(' · ')
  if (row.code) return nameOf(catalog, row.code, row.value)
  if (Number.isFinite(row.value)) return number.format(row.value)
  if (clean(row.value)) return row.value.trim()
}

/** A short, player-facing subset of the detail formatters, not a second source of stats. */
export function catalogPresentation(code, catalog, facilities, { entry = catalog[code], formatted, limit = 4 } = {}) {
  if (!entry || !Object.hasOwn(catalog, code)) return null
  const type = articleType(entry, facilities?.[code])
  const faction = entry.warden === true ? 'Warden' : entry.warden === false ? 'Colonial' : null
  const subtype = clean(entry.chassisName) && entry.chassisName.toLowerCase() !== type.toLowerCase() ? entry.chassisName : null
  const summary = {
    name: nameOf(catalog, code), type, subtype, faction, description: clean(entry.description) ? entry.description.trim() : null,
    facts: [],
  }
  if (entry.isFamily) {
    // A group tooltip describes the group, not the stats of an arbitrary tier.
    if (entry.familyMembers?.length) summary.facts.push({ label: 'Upgrade tiers', value: number.format(entry.familyMembers.length) })
    return summary
  }

  const rows = formatted ?? [...formatEntry(code, entry).rows, ...articleRows(entry)]
  const materials = entry.buildCost?.filter(x => x?.codeName && Number.isFinite(x.quantity) && x.quantity > 0)
  const buildCost = materials?.length && { items: materials.map(x => ({ code: x.codeName, name: x.displayName, qty: x.quantity })) }
  const labels = priorities[type] ?? (entry.itemType === 'vehicle' ? vehicleFacts : entry.itemType === 'structure' ? structureFacts
    : ['Weapon', 'Deployable weapon'].includes(type) ? weaponFacts : itemFacts)
  for (const label of labels) {
    const row = label === 'Build cost' ? buildCost : rows.find(r => r.label === label)
    const value = row && factValue(row, catalog)
    if (value) summary.facts.push({ label, value })
    if (summary.facts.length >= limit) break
  }
  return summary
}
