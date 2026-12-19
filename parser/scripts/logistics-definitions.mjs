import gameEnums from './overrides/game-enums.json' with { type: 'json' }

const BLUEPRINTS = 'War/Content/Blueprints/'
const entries = value => Array.isArray(value) ? value : []
const code = value => typeof value === 'string' && value !== '' && value.toLowerCase() !== 'none'
const enumMember = value => typeof value === 'string' && value ? value.split('::').at(-1) : undefined
const cdo = data => data?.find(entry => entry.Name?.startsWith('Default__'))
const identity = key => key
const hasFields = value => Object.keys(value).length > 0
const present = value => Number.isFinite(value) || typeof value === 'boolean'

function fields(source, keys) {
  const out = {}
  for (const key of keys) {
    if (!present(source?.[key])) continue
    const name = key.replace(/^b(?=[A-Z])/, '').replace(/^./, c => c.toLowerCase())
    out[name] = source[key]
  }
  return out
}

function resourceCost(bundle, canon = identity) {
  return [bundle?.Resource, ...entries(bundle?.OtherResources)].flatMap(material =>
    code(material?.CodeName) && Number.isFinite(material.Quantity) && material.Quantity > 0
      ? [{ codeName: canon(material.CodeName), quantity: material.Quantity }] : [])
}

function exportObject(ref, local, resolveRef) {
  const match = /^(War\/Content\/[^.]+)\.(\d+)$/.exec(ref?.ObjectPath ?? '')
  if (!match) return
  const [, pkg, slot] = match
  const data = local.some(entry => entry.Package === pkg || entry.Outer?.ObjectPath?.startsWith(`${pkg}.`))
    ? local : resolveRef(ref.ObjectPath)
  const name = ref.ObjectName?.split("'")[1]?.split(/[:.]/).at(-1)
  const found = data?.[Number(slot)]
  return !name || found?.Name === name ? found : data?.find(entry => entry.Name === name)
}

const ITEM_ROW_FIELDS = ['QuantityPerCrate', 'CrateProductionTime', 'SingleRetrieveTime', 'CrateRetrieveTime', 'ResearchLevel']
const STRUCTURE_ROW_FIELDS = [
  'MaxHealth', 'DecayStartHours', 'DecayDurationHours', 'RepairCost', 'StructuralIntegrity', 'StoredItemCapacity',
  'RamDamageReceivedFlags', 'bCanBeHarvested', 'IsVaultable',
]
const UNIFORM_TEMPLATE_FIELDS = [
  'ItemHolderCapacity', 'StackSize', 'StackFilter', 'EncumbranceFilter', 'EncumbranceModifier', 'DetectionChance',
  'SnowStormMitigation', 'RainStormMitigation', 'BleedChanceModifier', 'DeepWaterSpeedModifier',
  'bAllowRegimentFriendlyFire', 'bAllowPilotingAircraft', 'bAllowWalkingInPlane',
]

function rawCosts(materials, codeField) {
  return materials.flatMap(material => code(material?.[codeField]) && Number.isFinite(material.Quantity)
    ? [{ codeName: material[codeField], quantity: material.Quantity }] : [])
}

function unboundUniformTemplates(resolveRef, metadata) {
  const bound = new Set(Object.values(metadata).map(item => item.uniformData?.type).filter(code))
  const templates = cdo(resolveRef(`${BLUEPRINTS}Character/BPUniforms.0`))?.Properties
  return Object.fromEntries(Object.entries(gameEnums.EUniformType).flatMap(([type, index]) => {
    if (type === 'MAX' || bound.has(type)) return []
    const row = templates?.[`Data[${index}]`] ?? templates?.Data?.[index]
    if (!row) return []
    const template = fields(row, UNIFORM_TEMPLATE_FIELDS)
    const damageMitigation = entries(row.DamageMitigation).flatMap(({ Key, Value }) => {
      const damageType = enumMember(Key)
      return code(damageType) && Number.isFinite(Value?.Mitigation) ? [{ damageType, mitigation: Value.Mitigation }] : []
    })
    if (damageMitigation.length) template.damageMitigation = damageMitigation
    return hasFields(template) ? [[type, template]] : []
  }))
}

/** Raw table records are independent of actor/item catalog eligibility. Keys are the original FNames. */
export function logisticsDefinitions({ structureData, itemData, resolveRef, metadata }) {
  const structures = Object.fromEntries(Object.entries(structureData).map(([rowCode, row]) => {
    const detail = fields(row, STRUCTURE_ROW_FIELDS)
    if (typeof row.bIsDamagedWhileDrivingOver === 'boolean') detail.damagedWhileDrivingOver = row.bIsDamagedWhileDrivingOver
    for (const [field, key] of [['ResourceAmounts', 'buildCost'], ['AltResourceAmounts', 'alternateBuildCost']]) {
      const bundle = row[field]
      if (bundle) detail[key] = rawCosts([bundle.Resource, ...entries(bundle.OtherResources)], 'CodeName')
    }
    return [rowCode, detail]
  }))
  const items = Object.fromEntries(Object.entries(itemData).map(([rowCode, row]) => [rowCode, {
    ...fields(row, ITEM_ROW_FIELDS),
    ...(Array.isArray(row.CostPerCrate) ? { crateCost: rawCosts(row.CostPerCrate, 'ItemCodeName') } : {}),
  }]))
  const uniformTemplates = resolveRef && metadata ? unboundUniformTemplates(resolveRef, metadata) : {}
  return { structures, items, ...(hasFields(uniformTemplates) ? { uniformTemplates } : {}) }
}


const BUILD_FLAGS = ['bRequiresShovelToBuild', 'bAllowNearEnemy', 'bDisableModificationSlotValidation', 'bClearModificationsOnDowngrade', 'bIsBlankFortPiece']
const OPERATING_FIELDS = [
  'BaseShelterBonus', 'PowerConsumed', 'RequiredPowerForFiring', 'RequiredPowerForRotation',
  'EmplacedTrackingModifier', 'EmplacedIncomingDamageModifier', 'bRotateDropLocation',
  'bDropsLargeMaterialsWhenDestroyed', 'MaxDepthBelowSurface', 'MaxHeightAboveSurface',
  'bCanDeployBelowSurface', 'MinDeploymentDepth', 'MaxDeploymentDepth', 'MaxOccupantFiringArcDeviation',
  'InitialDelay', 'ExplosionDelay', 'bCanBeHidden',
]
const AI_FIELDS = ['MaximumRange', 'MaximumReachability', 'MinDistance', 'MaxDistance', 'AllowedTargetTypes', 'FiringConeAngle']
const AI_DAMAGE_FIELDS = [
  'WeaponDamage', 'BestJitterConeHalfAngle', 'WorstJitterConeHalfAngle', 'FiringPeriod',
  'TimeToFullFireRateAndAccuracy', 'EnemyPursueDuration', 'ArmourDamageModifier', 'TargetStabilityReductionPerShot',
]
const PROBE_FIELDS = ['FireProbeCooldownTime', 'bCanInterruptListening', 'bRainAffectsListeningRadius']
const SEAT_FLAGS = ['bProvidesFullCover', 'bTeleportBack', 'bCheckForPlayersOnOccupy', 'bOccupantCrouches', 'bIsExposed']
const TANK_FLAGS = ['bCanRefuelFromTanker', 'bCanSiphon']

function scsTemplates(data, resolveRef) {
  return data.filter(entry => entry.Type === 'SCS_Node')
    .map(entry => exportObject(entry.Properties?.ComponentTemplate, data, resolveRef))
}

function declaredStructureSeats(data, resolveRef) {
  // Only actual local SCS seat templates; do not treat unrelated exports or inherited overrides as extra seats.
  return [...new Set(scsTemplates(data, resolveRef))].flatMap(seat => {
    const props = seat?.Properties
    if (seat?.Type !== 'StructureSeatComponent' || !code(props?.MountCodeName)) return []
    return [{ mountCodeName: props.MountCodeName, ...fields(props, ['Index', ...SEAT_FLAGS]) }]
  })
}

function aiTurret(component, { resolveRef, collectProperties }) {
  if (!['AITurretComponent', 'AIGunTurretComponent', 'AIArtilleryGunTurretComponent'].includes(component?.Type)) return
  const props = component.Properties
  const out = fields(props, AI_FIELDS)
  if (component.Type === 'AIArtilleryGunTurretComponent') {
    Object.assign(out, fields(props, ['ExplosionRadius', 'DamageDelay', 'bReduceRangeAtNight', 'bIgnoreLineOfSight']))
  }
  for (const [field, key] of [['DamageAttributes', 'primary'], ['DamageAttributesAlternate', 'alternate']]) {
    const damage = props?.[field]
    const stats = fields(damage, AI_DAMAGE_FIELDS)
    const path = damage?.DamageType?.ObjectPath
    if (path?.startsWith('War/Content/')) {
      const blueprint = resolveRef(path)
      const type = blueprint && enumMember(collectProperties(blueprint, ['Type']).Type)
      if (code(type)) stats.damageType = type
    }
    if (hasFields(stats)) out[key] = stats
  }
  if (hasFields(out)) return out
}

function tank(storage) {
  if (!code(storage?.FuelItemCodeName) || !Number.isFinite(storage.FuelCapacity)) return null
  return { codeName: storage.FuelItemCodeName, capacityLiters: storage.FuelCapacity, ...fields(storage, TANK_FLAGS) }
}

/** Merge after the existing item, stockpile and structure detail hooks. No recipe eligibility is inferred. */
export function logisticsItemDetails(data, { item, codeName, itemData = {}, structureData = {},
  collectProperties, resolveRef, tableRow = (table, key) => table[key] }) {
  if (item?.itemType === 'item') {
    const props = collectProperties(data, ['bIsLiquid'])
    return { ...fields(tableRow(itemData, codeName), ITEM_ROW_FIELDS), ...fields(props, ['bIsLiquid']) }
  }
  if (item?.itemType !== 'structure') return {}
  const stockpileNames = item.stockpileComponents?.map(component => component.name) ?? []
  const props = collectProperties(data, [
    'UpgradeStructureCodeName', 'ConversionCodeNames', 'TechComponentIDs', 'ConcreteSettler', 'ClaimStatus',
    'ReservePower', 'WaterTank', 'FuelTanks', 'ProbeType', 'Health', 'RequiredResourceFieldCodeName',
    'AITurretComponent', 'IgnoreDamageFromStructures', ...BUILD_FLAGS, ...OPERATING_FIELDS, ...PROBE_FIELDS, ...stockpileNames,
  ])
  const row = tableRow(structureData, codeName)
  const out = { ...fields(row, ['RamDamageReceivedFlags']) }
  const build = fields(props, BUILD_FLAGS)
  const altCost = resourceCost(row?.AltResourceAmounts)
  if (altCost.length) build.alternateBuildCost = altCost
  if (code(props.UpgradeStructureCodeName)) build.upgradeStructureCodeName = props.UpgradeStructureCodeName
  if (code(props.RequiredResourceFieldCodeName)) build.requiredResourceFieldCodeName = props.RequiredResourceFieldCodeName
  const conversions = entries(props.ConversionCodeNames).filter(code)
  if (conversions.length) build.conversionCodeNames = conversions
  const tech = entries(props.TechComponentIDs).map(enumMember).filter(code)
  if (tech.length) build.techComponentIds = tech
  Object.assign(build, fields(props.ConcreteSettler, ['ConcreteSettleDurationMins']))
  const claim = fields(props.ClaimStatus, ['bIsEnabled', 'bCanBeDemolished', 'bCanBuildSiteBeDemolished', 'DemolishDurationHours'])
  if (hasFields(claim)) build.claim = claim
  if (hasFields(build)) out.structureBuild = build

  const operating = fields(props, OPERATING_FIELDS)
  if (Number.isFinite(props.Health) && props.Health !== (item.maxHealth ?? row?.MaxHealth)) operating.initialHealth = props.Health
  const ignoredDamage = entries(props.IgnoreDamageFromStructures).filter(code)
  if (ignoredDamage.length) operating.ignoreDamageFromStructures = ignoredDamage
  const turret = aiTurret(exportObject(props.AITurretComponent, data, resolveRef), { collectProperties, resolveRef })
  if (turret) operating.aiTurret = turret
  if (Number.isFinite(props.ReservePower?.MaxAmount)) operating.reservePowerMaxAmount = props.ReservePower.MaxAmount
  const probe = fields(props, PROBE_FIELDS)
  if (props.ProbeType) probe.type = enumMember(props.ProbeType)
  if (hasFields(probe)) operating.probe = probe
  const seats = declaredStructureSeats(data, resolveRef)
  if (seats.length) operating.declaredSeats = seats
  const water = tank(props.WaterTank)
  if (water) operating.waterTank = water
  if (hasFields(operating)) out.structureOperating = operating

  const tanks = entries(props.FuelTanks).map(tank).filter(Boolean)
  if (tanks.length) out.liquidStorage = tanks
  if (stockpileNames.length) {
    const components = item.stockpileComponents.map(component => {
      const object = exportObject(props[component.name], data, resolveRef)
      if (object?.Type !== component.type) return component
      const extra = fields(object.Properties, ['RetrieveDurationModifier', 'bAllowDirectRetrievals'])
      return hasFields(extra) ? { ...component, ...extra } : component
    })
    if (components.some((component, i) => component !== item.stockpileComponents[i])) out.stockpileComponents = components
  }
  return out
}

/** Shared station settings: join with the item's existing productionCategories, not a second catalog of queue membership. */
export function factoryDefinitions({ resolveRef }) {
  const out = {}
  for (const codeName of ['Factory', 'MassProduction']) {
    const data = resolveRef(`${BLUEPRINTS}Structures/BP${codeName}.0`)
    const ref = cdo(data)?.Properties?.SpecializedFactoryComponent
    if (!ref) continue
    const component = exportObject(ref, data, resolveRef)
    if (component?.Type !== 'SpecializedFactoryComponent') continue
    const definition = fields(component.Properties, [
      'MaxOrderSize', 'MaxQueueSize', 'MaxCompletedOrders', 'CompletedOrderExpiryTime', 'ProductionTimeMultiplier',
      'MassProductionDiscountPerItem', 'MassProductionMaxDiscount', 'bIsMassProductionSupported',
      'bAutoAddVehicleProductionCategory', 'bAutoAddStructureProductionCategory',
    ])
    if (hasFields(definition)) out[codeName] = definition
  }
  return out
}

function modTierCosts(slot, field, canon) {
  return Object.fromEntries(entries(slot.Tiers).flatMap(({ Key, Value }) => {
    const tier = enumMember(Key)
    const amounts = resourceCost(Value?.[field], canon)
    return code(tier) && amounts.length ? [[tier, Object.fromEntries(amounts.map(r => [r.codeName, r.quantity]))]] : []
  }))
}

export function facilityModificationFields(slot, canon = identity) {
  if (!slot) return {}
  const detail = fields(slot, ['bIsRemovable', 'bVehicleBlocksRemoval', 'bHiddenByDefault', 'InfrastructureAmount'])
  if (slot.TechID) detail.techId = enumMember(slot.TechID)
  if (slot.InfrastructureType) detail.infrastructureType = enumMember(slot.InfrastructureType)
  if (slot.Description?.SourceString) detail.description = slot.Description.SourceString
  const removal = modTierCosts(slot, 'RemoveCostOverride', canon)
  if (hasFields(removal)) detail.removeCostsByTier = removal
  return detail
}

/** Catalog joins for slot modifications with no corresponding facility recipe bucket. */
export function nonProductionFacilityDefinitions({ resolveRef, metadata, facilities, canon = identity }) {
  const out = {}
  for (const [codeName, item] of Object.entries(metadata)) {
    if (item.itemType !== 'structure') continue
    const data = resolveRef(`${BLUEPRINTS}Structures/Facilities/BP${codeName}.0`)
    const owner = cdo(data)?.Properties
    if (owner?.CodeName !== codeName) continue
    const slot = exportObject(owner.UpgradeSlotComponent, data, resolveRef)
    const mods = {}
    for (const component of new Set([slot, ...scsTemplates(data, resolveRef)])) {
      if (component?.Type !== 'ModificationSlotComponent') continue
      const path = component.Properties?.DataClass?.ObjectPath
      if (!path?.startsWith('War/Content/')) continue
      for (const { Key, Value } of entries(cdo(resolveRef(path))?.Properties?.Modifications)) {
        const mod = enumMember(Key)
        if (!code(mod) || mod === 'Default' || !Value || Object.hasOwn(facilities[codeName]?.modifications ?? {}, mod)) continue
        const cost = modTierCosts(Value, 'ResourceAmounts', canon)
        const name = Value.DisplayName?.SourceString
        mods[mod] = { ...(name ? { displayName: name } : {}), ...facilityModificationFields(Value, canon),
          ...(hasFields(cost) ? { buildCostsByTier: cost } : {}) }
      }
    }
    if (hasFields(mods)) out[codeName] = mods
  }
  return out
}

const CHANNELS = [['Item', 'item'], ['Crate', 'crate'], ['Liquid', 'liquid']]

/** Same normalized recipe edges as before, with the original inventory channel intact. */
export function parseFacilityConversion(entry, canon = identity) {
  const direction = side => CHANNELS.flatMap(([field, channel]) => entries(entry[field + side])
    .map(edge => ({ codeName: canon(edge.CodeName), quantity: edge.Quantity, limit: edge.Limit || 0, channel })))
  return {
    inputs: direction('Input'), outputs: direction('Output'), duration: entry.Duration,
    powerDelta: entry.PowerDelta, consumeResourceNodes: entry.bConsumeResourceNodes,
    ...(Number.isFinite(entry.PowerDelta) ? { configuredPowerDelta: entry.PowerDelta } : {}),
  }
}

/** Roles before calculator aggregation and synthetic aircraft-frame/depot normalizations. */
export function facilityAssemblyFields(assembly, canon = identity) {
  const detail = {}
  for (const [field, key] of [['CodeName', 'outputCodeName'], ['RequiredCodeName', 'requiredCodeName'], ['CrateCodeName', 'crateCodeName']]) {
    if (code(assembly[field])) detail[key] = canon(assembly[field])
  }
  return hasFields(detail) ? { assembly: detail } : {}
}
