import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const blueprints = 'War/Content/Blueprints'
const materialPlatformPath = `${blueprints}/Structures/BPMaterialPlatform`
const fuelItemClass = "Class'FuelItemComponent'"
const positiveInt = value => Number.isSafeInteger(value) && value > 0
const itemCode = value => typeof value === 'string' && value !== '' && value !== 'None'
const classDefault = (asset, type) => asset?.find(e => e.Type === type && e.Name === `Default__${type}`)

function blueprintRef(ref) {
  const type = /^BlueprintGeneratedClass'([^']+)'$/.exec(ref?.ObjectName)?.[1]?.split('.').pop()
  const path = /^(War\/Content\/[\w/-]+)\.[\w]+$/.exec(ref?.ObjectPath)?.[1]
  return type && path ? { type, path } : null
}

function liquidCapacity(pickup, resolveRef) {
  if (pickup?.bIsLiquid !== true || !itemCode(pickup.CodeName)) return
  const seen = new Set()
  let ref = blueprintRef(pickup.ItemComponentClass)
  let code, capacity, source
  while (ref && !seen.has(ref.path)) {
    seen.add(ref.path)
    const asset = resolveRef(ref.path)
    const cdo = classDefault(asset, ref.type)
    const parent = asset?.find(e => e.Name === ref.type && e.Type === 'BlueprintGeneratedClass')?.SuperStruct
    if (!cdo) return
    const props = cdo.Properties ?? {}
    if (code === undefined) code = props.FuelItemCodeName
    if (capacity === undefined && Object.hasOwn(props, 'FuelCapacity')) {
      capacity = props.FuelCapacity
      source = `${ref.path}:${cdo.Name}.FuelCapacity`
    }
    if (parent?.ObjectPath === '/Script/War' && parent.ObjectName === fuelItemClass) {
      // Native defaults (e.g. Diesel in U68) are not serialized in the Blueprint.
      if (code === pickup.CodeName && positiveInt(capacity)) return { capacity, source }
      return
    }
    ref = blueprintRef(parent)
  }
}

function* palletCapacities(asset) {
  const platform = classDefault(asset, 'BPMaterialPlatform_C')?.Properties
  if (platform?.CodeName !== 'MaterialPlatform') return
  const stockpileName = /:([^':]+)'$/.exec(platform.GenericStockpileComponent?.ObjectName)?.[1]
  const stockpile = asset.find(e => e.Type === 'ReplicatedGenericStockpileComponent' && e.Name === stockpileName)
  const configs = stockpile?.Properties?.Configs
  if (!Array.isArray(configs)) return
  const items = configs.filter(e => e?.Type === 'EStockpileEntryType::Items')
  if (items.length !== 1) return
  const config = items[0]
  // The pallet holds only one item type at once. Use its explicit allowlist and
  // total cap (including per-item replacements), not crate size or station limits.
  if (config.ListType !== 'EStockpileListType::None' || !Array.isArray(config.ValidEntriesOverride) ||
      !Array.isArray(config.TotalQuantityOverrides) || !Array.isArray(config.QuantityOverrides)) return
  const overrides = entries => {
    const map = new Map()
    for (const entry of entries) {
      if (itemCode(entry?.Key)) map.set(entry.Key, map.has(entry.Key) ? null : entry.Value)
    }
    return map
  }
  const totalOverrides = overrides(config.TotalQuantityOverrides)
  const quantityOverrides = overrides(config.QuantityOverrides)
  const origin = `${materialPlatformPath}:${stockpileName}.Configs[${configs.indexOf(config)}]`
  for (const code of new Set(config.ValidEntriesOverride)) {
    if (!itemCode(code)) continue
    const total = totalOverrides.has(code) ? totalOverrides.get(code) : config.TotalQuantityLimit
    const quantity = quantityOverrides.has(code) ? quantityOverrides.get(code) : config.QuantityLimit
    if (!positiveInt(total) || !positiveInt(quantity)) continue
    const field = quantity < total
      ? (quantityOverrides.has(code) ? 'QuantityOverrides' : 'QuantityLimit')
      : (totalOverrides.has(code) ? 'TotalQuantityOverrides' : 'TotalQuantityLimit')
    yield [code, Math.min(total, quantity), `${origin}.${field}`]
  }
}

export function deriveTransportUnits({ materialPlatform, pickups, resolveRef }) {
  const byCode = Object.create(null)
  const provenance = Object.create(null)
  function record(code, field, value, source) {
    byCode[code] ??= {}
    provenance[code] ??= {}
    byCode[code][field] = value
    provenance[code][field] = source
  }
  for (const [code, amount, source] of palletCapacities(materialPlatform)) record(code, 'palletAmount', amount, source)
  const liquids = new Map()
  for (const asset of pickups) {
    const type = asset.find(e => e.Type === 'BlueprintGeneratedClass')?.Name
    const pickup = classDefault(asset, type)?.Properties
    const result = liquidCapacity(pickup, resolveRef)
    if (!result) continue
    if (!liquids.has(pickup.CodeName)) liquids.set(pickup.CodeName, result)
    else if (liquids.get(pickup.CodeName)?.capacity !== result.capacity) liquids.set(pickup.CodeName, null)
  }
  for (const [code, result] of liquids) {
    if (result) record(code, 'volumeLiters', result.capacity, result.source)
  }
  return { byCode, provenance }
}

export function collectTransportUnits({ exportsRoot }) {
  function readAsset(pkg) {
    try { return JSON.parse(readFileSync(join(exportsRoot, `${pkg}.json`), 'utf8')) }
    catch (error) {
      if (error.code !== 'ENOENT') throw error
      return null
    }
  }
  function* pickups(dir) {
    for (const entry of readdirSync(join(exportsRoot, dir), { withFileTypes: true, throwIfNoEntry: false }) ?? []) {
      const name = `${dir}/${entry.name}`
      if (entry.isDirectory()) yield* pickups(name)
      else if (entry.isFile() && entry.name.endsWith('.json')) yield readAsset(name.slice(0, -5)) ?? []
    }
  }
  return deriveTransportUnits({
    materialPlatform: readAsset(materialPlatformPath), pickups: pickups(`${blueprints}/ItemPickups`), resolveRef: readAsset,
  })
}
