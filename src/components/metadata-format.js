import { itemDetailRows } from './item-detail-rows.mjs'
import { structureDetailRows } from './structure-detail-rows.mjs'
import { vehicleDetailRows } from './vehicle-detail-rows.mjs'
import { stockpileDetailRows } from './stockpile-detail-rows.mjs'
import { vehicleArmamentRows } from './vehicle-armament-rows.mjs'
// Per-class, wiki-style formatting of raw metadata.json entries.
// The raw entries carry many internal keys (objectPath, *ProfileType,
// mapIconType, physics internals) that are noise to end-users. This module
// extracts the fields the official Foxhole wiki shows in its infoboxes
// (fetched via the wiki.gg API) and labels them cleanly with units.

const NOISE_TOP = new Set([
  'objectPath', 'iconPath', 'subTypeIconPath', 'mapIconType', 'uiCategory',
  'chassisName', 'itemProfileType', 'vehicleProfileType',
  'vehicleMovementProfileType', 'profileType', 'itemCategory',
  'equipmentSlot', 'itemType', 'displayName', 'description',
  'isLarge', 'canBeCrated', 'vehiclesPerCrateBonus', 'boostSpeedModifier',
  'boostGasUsageModifier', 'depthCutoffForSwimDamage', 'shippableType',
  'vehicleBuildType', 'canUseStructures', 'supportsVehicleMounts',
  'buildLocationType', 'maxHealth', 'blueprintSeats',
])

// Sub-objects that are fully internal / physics detail.
const NOISE_SUBS = new Set([
  'itemProfile', 'vehicleProfile', 'vehicleMovementProfile', 'structureProfile',
  'productionCategories', 'fuelTank',
])

function crateLine(v) {
  return v.quantityPerCrate != null ? v.quantityPerCrate : null
}

const enumLabel = v => v?.replace(/^[^:]+::/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2')

// Small-arms damage is probabilistic: rolls uniformly between base and 1.5×.
// Wiki-like display shows the range rather than the flat base value.
function firearmDamageRange(d) {
  if (d == null) return null
  const hi = Math.floor(d * 1.5)
  return `${d}-${hi}`
}

// Wiki "accuracy" is the half-angle cone (baseline..max apex half-angle).
function accuracyCone(v) {
  const w = v.weaponData || v.mountData
  if (!w) return null
  const lo = w.baselineApexHalfAngle, hi = w.maxApexHalfAngle
  if (lo == null || hi == null) return null
  if (lo === 0 && hi === 0) return null
  return `${lo}°–${hi}°`
}

// Returns { class, rows:[{label,value}], usedPaths:Set }.
export function formatEntry(codeName, v) {
  const used = new Set()
  const rows = []
  const push = (label, value, path, link) => {
    if (value === undefined || value === null || value === '') return
    const row = { label, value }
    if (typeof link === 'string') row.code = link
    else if (Array.isArray(link)) row.items = link
    rows.push(row)
    if (path) used.add(path)
  }

  const cls = classify(v)
  // Subheader = the game's own chassisName (e.g. "Rifle", "Raw Material"),
  // falling back to the coarse class for items lacking one.
  const subhead = v.chassisName || cls

  if (v.warden != null) push('Faction', v.warden ? 'Warden' : 'Colonial', 'warden')
  if (v.techId && v.techId !== 'None') push('Tech ID', v.techId, 'techId')
  for (const [label, key] of [['Item category','itemCategory'], ['Item profile','itemProfileType'], ['Build category','buildCategory'], ['Vehicle class','vehicleProfileType'], ['Movement class','vehicleMovementProfileType'], ['Structure profile','profileType']]) {
    if (v[key] && v[key] !== 'None') push(label, enumLabel(v[key]), key)
  }

  switch (cls) {
    case 'Firearm':
    case 'Mount/Deployed':
    case 'Melee Weapon': {
      const w = v.weaponData, a = v.ammoData, me = v.meleeData, md = v.mountData
      if (a?.damage != null) {
        // Apply the weapon's damage multiplier to the ammo base, then show
        // the probabilistic range for small arms (Firearm / Mount).
        const mult = (w?.damageMultiplier != null && w.damageMultiplier !== 1) ? w.damageMultiplier : 1
        const base = Math.floor(a.damage * mult)
        const dmg = ['LightKinetic', 'HeavyKinetic', 'AntiTankKinetic'].includes(a.damageType?.type?.split('::').pop()) ? firearmDamageRange(base) : base
        push('Damage', dmg + (a.damageType?.displayName ? ` (${a.damageType.displayName})` : ''), 'ammoData.damage')
      }
      if (me) {
        if (me.quickAttack) push('Quick attack', `${me.quickAttack.damage} dmg / ${me.quickAttack.delay}s`, 'meleeData.quickAttack')
        if (me.longAttack) push('Charged attack', `${me.longAttack.damage} dmg / ${me.longAttack.delay}s`, 'meleeData.longAttack')
      }
      if (md?.maxAmmo) push('Magazine', md.maxAmmo, 'mountData.maxAmmo')
      else if (w?.maxAmmo) push('Magazine', w.maxAmmo, 'weaponData.maxAmmo')
      if (md?.coverProvided != null) push('Cover', `${md.coverProvided}`, 'mountData.coverProvided')
      const cone = accuracyCone(v)
      if (cone) push('Accuracy', cone, 'weaponData.maxApexHalfAngle')
      if (v.equipmentSlot && v.equipmentSlot !== 'None') push('Slot', v.equipmentSlot, 'equipmentSlot')
      break
    }
    case 'Grenade/Thrown': {
      const g = v.grenadeData, a = v.ammoData
      if (a?.damage != null) push('Damage', a.damage + (a.damageType?.displayName ? ` (${a.damageType.displayName})` : ''), 'ammoData.damage')
      if (g?.grenadeFuseTimer != null) push('Fuze', `${g.grenadeFuseTimer}s`, 'grenadeData.grenadeFuseTimer')
      // GrenadeRangeLimit is in cm; divide by 100. Hide when 0.
      if (g?.grenadeRangeLimit != null && g.grenadeRangeLimit > 0) push('Range', `${g.grenadeRangeLimit / 100}m`, 'grenadeData.grenadeRangeLimit')
      if (v.equipmentSlot && v.equipmentSlot !== 'None') push('Slot', v.equipmentSlot, 'equipmentSlot')
      break
    }
    case 'Ammunition': {
      const a = v.ammoData
      if (a?.damage != null) push('Damage', a.damage + (a.damageType?.displayName ? ` (${a.damageType.displayName})` : ''), 'ammoData.damage')
      break
    }
    case 'Material/Supply':
    case 'Tool/Equip': {
      if (v.equipmentSlot && v.equipmentSlot !== 'None') push('Slot', v.equipmentSlot, 'equipmentSlot')
      break
    }
    case 'Land Vehicle':
    case 'Ship':
    case 'Aircraft': {
      const vd = v.vehicleData
      // Health + disable moved to the "Resistances" block (ItemDetail renders
      // item.resistances). Mark used so they aren't listed as unformatted.
      if (vd?.maxHealth != null) {
        used.add('vehicleData.maxHealth')
        used.add('minorDamagePercent')
      }
      // Armour: rendered in the Resistances block (ItemDetail), not the main
      // infobox. Keep the fields marked used so they aren't listed as unformatted.
      if (vd?.tankArmour != null || v.armourType) {
        used.add('vehicleData.tankArmour')
        used.add('armourType')
      }
      // Operational values are rendered once, from the joined vehicle details.
      break
    }
    case 'Structure': {
      const sd = v.structureData
      // Health + armour type moved to the "Resistances" block (ItemDetail
      // renders item.resistances). Mark used so they aren't unformatted.
      if (sd?.maxHealth != null) {
        used.add('structureData.maxHealth')
        used.add('armourType')
      }
      if (sd?.decayStartHours != null && sd.decayStartHours !== 0) push('Decay starts', `${sd.decayStartHours.toFixed(1).replace(/\.0$/, '')}h`, 'structureData.decayStartHours')
      if (sd?.decayDurationHours != null && sd.decayDurationHours !== 0) push('Decay over', `${sd.decayDurationHours.toFixed(1).replace(/\.0$/, '')}h`, 'structureData.decayDurationHours')
      if (sd?.storedItemCapacity != null && sd.storedItemCapacity !== 0) push('Inventory', `${sd.storedItemCapacity}`, 'structureData.storedItemCapacity')
      if (v.mountData) push('Has mount', 'yes', 'mountData')
      break
    }
    case 'Misc': {
      break
    }
  }

  if (v.itemType === 'item') {
    itemDetailRows(v, push, rows)
    if ((v.ammoData ?? v.ammoStats)?.explosionRadius > 0) {
      const damage = rows.find(r => r.label === 'Damage')
      if (damage) damage.label = 'Nominal damage'
      if (v.ammoData?.flatImpactDamage != null) {
        push('Flat payload impact', `≈${Number(v.ammoData.flatImpactDamage.toFixed(2))} HP before modifiers (${v.ammoData.impactBumpCm} cm offset)`, 'ammoData.flatImpactDamage')
      }
    }
  }
  if (v.frameOf) push('Completed aircraft', v.frameOf, 'frameOf', v.frameOf)
  else if (v.itemType === 'vehicle') { vehicleDetailRows(v, push); vehicleArmamentRows(v, push) }
  if (v.itemType === 'structure') structureDetailRows(v, push)
  stockpileDetailRows(v, push)

  // Build / MPF / Factory costs are surfaced in the dedicated "Production"
  // infobox (see production-recipes.js), not here. Mark the fields used so they
  // don't appear in the unformatted-fields list.
  if (v.buildCost && v.buildCost.length) used.add('buildCost')
  if (v.crateCost && v.crateCost.length) used.add('crateCost')

  // Repair cost (unified for vehicles + structures): paid in Basic Materials
  // (Cloth); rendered above the Upgrade from row (or alone when no build cost).
  const repairCostVal = v.vehicleData?.repairCost ?? v.structureData?.repairCost
  if (repairCostVal != null) {
    const repairItems = [{ qty: repairCostVal, code: 'Cloth', name: 'Basic Materials' }]
    push('Repair cost', repairItems, v.vehicleData?.repairCost != null ? 'vehicleData.repairCost' : 'structureData.repairCost', repairItems)
  }
  if (v.upgradeFromCodeName) {
    const src = v.upgradeFromCodeName
    push('Upgrade from', src, 'upgradeFromCodeName', src)
  }
  const cl = crateLine(v)
  if (cl != null) { push('Crate size', cl, 'quantityPerCrate') }
  if (v.palletAmount != null) push('Per pallet', v.palletAmount, 'palletAmount')
  if (v.volumeLiters != null) {
    const fallback = v.transportSources?.volumeLiters?.startsWith('Legacy')
    push('Volume', `${v.volumeLiters} L${fallback ? ' (calculator fallback)' : ''}`, 'volumeLiters')
  }
  if (v.crateProductionTime > 0 && v.productionCategories) push('Base crate production time', `${v.crateProductionTime} s`, 'crateProductionTime')
  if (v.singleRetrieveTime > 0) push('Single retrieval time', `${v.singleRetrieveTime} s`, 'singleRetrieveTime')
  if (v.crateRetrieveTime > 0) push('Crate retrieval time', `${v.crateRetrieveTime} s`, 'crateRetrieveTime')

  return { class: subhead, rows, used, missing: missingFields(cls, new Set(rows.map(r => r.label))) }
}

// Behavourial class from itemType + which combat/transport sub-objects exist.
// A "grenade" is a weapon whose magazine is 0 (thrown), distinguished from
// firearms that merely also carry a grenadeData sub-object with zeroed fields.
export function classify(v) {
  if (v.frameOf) return 'Aircraft frame'
  if (v.itemType === 'structure') return 'Structure'
  if (v.itemType === 'vehicle') {
    if (v.airData) return 'Aircraft'
    if (v.shipData) return 'Ship'
    return 'Land Vehicle'
  }
  if (v.weaponData?.maxAmmo === 0 && v.grenadeData) return 'Grenade/Thrown'
  if (v.weaponData && v.ammoData) return 'Firearm'
  if (v.weaponData && v.meleeData) return 'Melee Weapon'
  if (v.weaponData && (v.mountData || v.itemComponent?.deployCodeName)) return 'Mount/Deployed'
  // Firearm fallback: a weapon with weaponData but no ammoData link (e.g.
  // SniperRifleC, whose ammo reference is absent from the exports) still
  // renders Range/Accuracy from weaponData. Damage/Ammo stay absent (no ammo).
  if (v.weaponData) return 'Firearm'
  if (v.grenadeData) return 'Grenade/Thrown'
  if (v.ammoData) return 'Ammunition'
  if (v.itemComponent && v.crateCost) return 'Tool/Equip'
  if (v.crateCost) return 'Material/Supply'
  return 'Misc'
}

// Class-specific hints only; the per-revision wiki audit is separate from the UI.
const WIKI_FIELDS = {
  'Firearm': ['Fire rate', 'Reload', 'Firing mode', 'Range'],
  'Mount/Deployed': ['Fire rate', 'Reload', 'Firing mode', 'Range'],
  'Melee Weapon': ['Damage Type', 'Firing mode'],
  'Grenade/Thrown': ['Damage Type', 'Firing mode'],
  'Ammunition': ['Weight'],
  'Material/Supply': ['Uses'],
  'Tool/Equip': [],
  'Misc': ['Uses'],
  'Land Vehicle': ['Crew', 'Passengers', 'Off-road Speed', 'Fire Rate'],
  'Ship': ['Armour HP', 'Crew', 'Passengers', 'Min/Max Pen Chance', 'Trigger Mines', 'Water Speed'],
  'Aircraft': ['Crew', 'Air Speed', 'Intel Range', 'Fire Rate'],
  // Structures vary dramatically: neither intelligence nor a build tool is
  // universal, and armour is shown in the separate Resistances panel.
  'Structure': [],
}

// Which wiki fields for this class are NOT present in our formatted rows?
// `surfaced` is the set of displayed label names.
export function missingFields(cls, surfacedLabels) {
  const want = WIKI_FIELDS[cls]
  if (!want) return []
  return want.filter(f => !surfacedLabels.has(f)).sort()
}

// List raw fields that were NOT surfaced by the infobox, with their values.
export function unformattedFields(codeName, v, used) {
  const fmtVal = x => (typeof x === 'object' && x !== null) ? JSON.stringify(x) : String(x)
  const out = []
  for (const [k, val] of Object.entries(v)) {
    if (NOISE_TOP.has(k)) continue
    if (NOISE_SUBS.has(k)) continue
    if (used.has(k)) continue
    if (typeof val === 'object' && val !== null) {
      // nested object: list its own keys if not consumed
      for (const sk of Object.keys(val)) {
        if (used.has(`${k}.${sk}`)) continue
        out.push({ k: `${k}.${sk}`, v: fmtVal(val[sk]) })
      }
    } else if (!used.has(k)) {
      out.push({ k, v: fmtVal(val) })
    }
  }
  out.sort((a, b) => a.k.localeCompare(b.k))
  return out
}