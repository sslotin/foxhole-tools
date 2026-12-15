const MPF_PACKAGE = 'War/Content/Blueprints/Structures/BPMassProduction'
const PUBLIC_CLIENT = 'a7f1ec8b2c0efb533a9b5e8390538a6057eee6306164a2a4e624e2a3a16a52a7'
// Native auto-add rules, pack coefficients and time inputs were verified for this client only.
const VEHICLE_EXCLUSIONS = new Set([
  'relicarmouredcar', 'reliclighttank', 'relicscoutvehicle', 'relictruck', 'relicmediumtank',
])
const VEHICLE_BUILD_TYPES = new Set(['VehicleFactory', 'Shipyard'])
const BASE_PACK_SIZE = 3
const TIMED_RESOURCES = new Set(['cloth', 'wood'])
const SECONDS_PER_TIMED_RESOURCE = 5

function factoryComponent(resolveRef) {
  const data = resolveRef(`${MPF_PACKAGE}.0`)
  const cdo = data?.find(entry => entry.Name === 'Default__BPMassProduction_C')
  const ref = cdo?.Properties?.SpecializedFactoryComponent
  const [pkg, slot] = ref?.ObjectPath?.split('.') ?? []
  const component = pkg === MPF_PACKAGE && /^\d+$/.test(slot) && data[Number(slot)]
  if (component?.Type === 'SpecializedFactoryComponent' && component.Name === 'SpecializedFactoryComponent' &&
      ref.ObjectName === `SpecializedFactoryComponent'${cdo.Name}:${component.Name}'`) return component.Properties
}

function caseIndex(rows) {
  const out = new Map()
  for (const [key, row] of Object.entries(rows ?? {})) {
    const lower = key.toLowerCase()
    out.set(lower, out.has(lower) ? null : row)
  }
  return out
}

function packInputs(bundle, buildCycles) {
  if (!bundle?.Resource || !Array.isArray(bundle.OtherResources) ||
      !Number.isSafeInteger(buildCycles) || buildCycles <= 0) return
  const out = new Map()
  for (const resource of [bundle.Resource, ...bundle.OtherResources]) {
    const { CodeName: codeName, Quantity: quantity } = resource ?? {}
    if (quantity === 0) continue
    if (!codeName || typeof codeName !== 'string' || codeName.toLowerCase() === 'none' ||
        !Number.isSafeInteger(quantity) || quantity <= 0) return
    const lower = codeName.toLowerCase()
    const prior = out.get(lower)
    const packed = (prior?.quantity ?? 0) + quantity * buildCycles * BASE_PACK_SIZE
    if (packed > 0x7fff) return
    out.set(lower, { codeName: prior?.codeName ?? codeName, quantity: packed })
  }
  if (out.size) return [...out.values()]
}

/** Base per-pack fields, independent of order discounts, faction, tech or current queue. */
export function mpfDefinitions({ gameBuild, resolveRef, metadata, vehicleData, structureData }) {
  if (gameBuild?.steamBuildId !== '26986104' || gameBuild.clientSha256 !== PUBLIC_CLIENT) return {}
  const config = factoryComponent(resolveRef)
  if (config?.bIsMassProductionSupported !== true) return {}
  const vehicles = caseIndex(vehicleData), structures = caseIndex(structureData)
  const timeMultiplier = config.ProductionTimeMultiplier
  const out = {}
  for (const [codeName, entry] of Object.entries(metadata)) {
    const lower = codeName.toLowerCase()
    let queueType, buildType, row, buildCycles
    if (config.bAutoAddVehicleProductionCategory === true && entry.itemType === 'vehicle' && !entry.frameOf &&
        VEHICLE_BUILD_TYPES.has(entry.vehicleBuildType) && !VEHICLE_EXCLUSIONS.has(lower)) {
      queueType = 'Vehicles'
      buildType = entry.vehicleBuildType
      row = vehicles.get(lower)
      buildCycles = row?.ResourcesPerBuildCycle
    } else if (config.bAutoAddStructureProductionCategory === true && entry.itemType === 'structure' &&
        entry.buildLocationType === 'ConstructionYard') {
      queueType = 'Structures'
      buildType = entry.buildLocationType
      row = structures.get(lower)
      buildCycles = 1
    }
    const baseInputs = packInputs(row?.ResourceAmounts, buildCycles)
    if (!baseInputs) continue
    const amount = baseInputs.reduce((sum, item) => TIMED_RESOURCES.has(item.codeName.toLowerCase()) ? sum + item.quantity : sum, 0)
    out[codeName] = { queueType, buildType, basePackSize: BASE_PACK_SIZE, baseInputs }
    // Do not infer the order's minimum-time clamp for packs with no timed resources.
    if (amount > 0 && Number.isFinite(timeMultiplier) && timeMultiplier > 0) {
      out[codeName].baseWorkSeconds = amount * SECONDS_PER_TIMED_RESOURCE * timeMultiplier
    }
  }
  return out
}
