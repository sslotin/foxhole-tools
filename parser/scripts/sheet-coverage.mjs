const DATA_PATH = 'War/Content/Blueprints/Data'
const materialPattern = /^PhysicalMaterial'([^']+)'$/
const hasText = value => typeof value === 'string' && value !== ''
const finiteFields = (source, mapping) => Object.fromEntries(Object.entries(mapping)
  .filter(([key]) => Number.isFinite(source?.[key]))
  .map(([key, target]) => [target, source[key]]))

const REFINERY_FIELDS = {
  SpeedModifier: 'speedModifier',
  YieldModifier: 'yieldModifier',
  MaxRefinedItemCount: 'maxRefinedItemCount',
  TransferStackSize: 'transferStackSize',
}

function itemCode(ref, { collectProperties, resolveRef }) {
  const path = ref?.ObjectPath
  const className = /^BlueprintGeneratedClass'([^']+)'$/.exec(ref?.ObjectName ?? '')?.[1]
  if (typeof path !== 'string' || !className) return
  const asset = resolveRef(path)
  const defaults = asset?.filter(entry => entry.Name?.startsWith('Default__'))
  if (defaults?.length !== 1 || defaults[0].Type !== className || defaults[0].Name !== `Default__${className}`) return
  const { CodeName } = collectProperties(asset, ['CodeName'])
  if (typeof CodeName === 'string' && CodeName !== '' && CodeName.toLowerCase() !== 'none') return CodeName
}

// Native refinery queues are not facility recipes. These are serialized modifiers, not durations or batch sizes.
export function refineryDetails(data, context) {
  const { RefinableItems } = context.collectProperties(data, ['RefinableItems'])
  if (!Array.isArray(RefinableItems)) return {}
  const refineryQueues = RefinableItems.flatMap(row => {
    const sourceCodeName = itemCode(row?.SourceItemClass, context)
    const outputCodeName = itemCode(row?.RefinedItemClass, context)
    if (!sourceCodeName || !outputCodeName) return []
    return [{ sourceCodeName, outputCodeName, ...finiteFields(row, REFINERY_FIELDS) }]
  })
  return refineryQueues.length ? { refineryQueues } : {}
}

const blueprintDefaults = (resolveRef, name) => resolveRef(`${DATA_PATH}/${name}.0`)
  ?.find(entry => entry.Name === `Default__${name}_C`)?.Properties

export function worldDetails({ resolveRef }) {
  const defaults = name => blueprintDefaults(resolveRef, name)
  const details = {}
  const maps = defaults('BPMapList')?.MapDatabase
  if (Array.isArray(maps)) details.maps = maps.flatMap(row => {
    const { Key, Value } = row ?? {}
    if (!hasText(Key) || !Value || !hasText(Value.WorldConquestMapId)) return []
    const map = { codeName: Key, worldConquestMapId: Value.WorldConquestMapId }
    if (hasText(Value.DisplayName?.SourceString)) map.displayName = Value.DisplayName.SourceString
    const gridCoord = finiteFields(Value.GridCoord, { X: 'x', Y: 'y' })
    if (Object.hasOwn(gridCoord, 'x') && Object.hasOwn(gridCoord, 'y')) map.gridCoord = gridCoord
    if (typeof Value.bIsInHexGrid === 'boolean') map.isInHexGrid = Value.bIsInHexGrid
    if (typeof Value.bIsIsland === 'boolean') map.isIsland = Value.bIsIsland
    if (hasText(Value.Image?.ObjectPath)) map.imageObjectPath = Value.Image.ObjectPath
    return [map]
  })
  const movement = defaults('BPGlobalMovementModifiersInfo')
  if (movement) {
    details.surfaceMovementModifiers = Object.fromEntries(Object.entries({ vehicle: movement.VehicleData, motorboat: movement.MotorboatData })
      .filter(([, rows]) => Array.isArray(rows)).map(([kind, rows]) => [kind, rows.flatMap(row => {
        const material = materialPattern.exec(row?.PhysicalMaterial?.ObjectName ?? '')?.[1]
        if (!material || !hasText(row.PhysicalMaterial.ObjectPath)) return []
        return [{ material, materialObjectPath: row.PhysicalMaterial.ObjectPath, ...finiteFields(row, {
          StaminaDrainModifier: 'staminaDrainModifier', MovementSpeedModifier: 'movementSpeedModifier',
        }) }]
      })]))
  }
  return details
}

const PROFILES = {
  vehicleMovementProfiles: ['BPVehicleMovementProfileList', 'VehicleMovementProfileMap',
    'Mass MaxEncumbranceMassOverride BrakeForce HandbrakeForce AirResistance RollingResistance TowingResistance bSupportsManualLowGear LowSpeedEngineForceMultiplier LowGearCutoff CenterOfGravityHeight bUsesDifferentialSteering bCanRotateInPlace MuddynessDecayPerDistance MuddynessDecayPerDistanceInWater EncumbrancePerMuddyness MassPerMuddyness ExtinguishingDamageMultiplier DamageToMuddyness',
    'FrontGripCurve RearGripCurve EngineForceMultiplierCurve LowGearEngineForceMultiplierCurve MuddynessPerDistanceCurve'],
  vehicleProfiles: ['BPVehicleProfileList', 'VehicleProfileMap',
    'bUsesRollTrace bCanTriggerMine bCanTriggerInfantryMine bCanTriggerWaterMine bCanUseStructures RamDamageDealtFlags bUsesGas DrivingSpeedThreshold MaxVehicleAngle bEnableStealth DamageDrivingOverStructures DamageDrivingOverIce bIsAllowedToLoadMultiple'],
  structureProfiles: ['BPStructureProfileList', 'StructureProfileMap',
    'bSupportsAdvancedConstruction bHasDynamicStartingCondition bIsRepairable bIsOnlyMountableByFriendly bIsUpgradeRotationAllowed bIsUsableFromVehicle bAllowUpgradeWhenDamaged bCanOverlapNonBlockingFoliage bDisallowAdjacentUpgradesInIsland bIncludeInStructureIslands bCanDecayBePrevented VerticalEjectionDistance bEnableStealth bIsRuinable bBypassesRapidDecayForNearbyStructures bUsesImpactsMaterial bIsBurnable'],
  itemProfiles: ['BPItemProfileTable', 'ItemProfileTable',
    'bIsStockpilable bIsStackable bIsConvertibleToCrate bIsCratable bIsStockpiledWithAmmo bUsableInVehicle StackTransferLimit RetrieveQuantity ReserveStockpileMaxQuantity'],
}
const DAMAGE_MITIGATIONS = [
  'LightVehicle', 'Tier1Tank', 'Tier2Tank', 'Tier0Structure', 'Tier1Structure', 'Tier2Structure', 'Tier2BStructure',
  'Tier3Structure', 'Tier3BStructure', 'HeavyBuildSite', 'Tier1GarrisonHouse', 'Tier2GarrisonHouse', 'Tier3GarrisonHouse',
  'Trench', 'Tier1LargeShip', 'Tier1Ship', 'Tier2Ship', 'WorldStructureHusk', 'Ice', 'Tier1Aircraft',
]
const cleanKey = key => key.replace(/^b(?=[A-Z])/, '').replace(/^[A-Z]/, char => char.toLowerCase())

// Include definitions even when no catalog entity references them, without copying unrelated Blueprint properties.
export function catalogDefinitions({ resolveRef }) {
  const defaults = name => blueprintDefaults(resolveRef, name)
  const definitions = {}
  for (const [family, [asset, table, scalars, references = '']] of Object.entries(PROFILES)) {
    const source = defaults(asset)?.[table]
    if (!Array.isArray(source)) continue
    definitions[family] = Object.fromEntries(source.flatMap(entry => {
      const { Key, Value } = entry ?? {}
      if (!hasText(Key) || !Value) return []
      const row = {}
      for (const key of scalars.split(' ')) {
        if (typeof Value[key] === 'boolean' || Number.isFinite(Value[key])) row[cleanKey(key)] = Value[key]
      }
      for (const key of references.split(' ').filter(Boolean)) {
        if (hasText(Value[key]?.ObjectPath)) row[`${cleanKey(key)}ObjectPath`] = Value[key].ObjectPath
      }
      return [[Key, row]]
    }))
  }
  const damagePath = defaults('BPDamageProfiles')?.DataTable?.ObjectPath
  const damage = hasText(damagePath) && resolveRef(damagePath)?.find(entry => entry.Rows)?.Rows
  if (damage) {
    const fields = Object.fromEntries(DAMAGE_MITIGATIONS.map(name => [name, name]))
    definitions.damageProfiles = Object.fromEntries(Object.entries(damage).map(([key, row]) => [key, finiteFields(row, fields)]))
  }
  return definitions
}
