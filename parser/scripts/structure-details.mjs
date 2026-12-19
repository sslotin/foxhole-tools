import { structureArmaments } from './vehicle-armaments.mjs'
import gameEnums from './overrides/game-enums.json' with { type: 'json' }

const KEYS = [
  'CodeName', 'BaseStructureClass', 'ValidBuildTools', 'MapIntelligenceType', 'MapIntelType',
  'DetectionRadius', 'MapIntelligenceSource', 'MapIntelligenceSourceComponent',
  'MapIntelContainerFlags', 'ListeningRadiusMin', 'ListeningRadiusMax', 'ListeningAreaComponent',
  'BaseTunnelConnectionRange', 'TunnelConnectionRange', 'MaxRange', 'DecaySupplyDrain',
  'GenericStockpileComponent', 'PowerGridInfo', 'FuelTanks',
]

const enumMember = value => typeof value === 'string' && value ? value.split('::').at(-1) : undefined
const isMask = value => Number.isSafeInteger(value) && value >= 0 && value <= 0xffffffff

function decodeFlags(mask, members) {
  if (!isMask(mask)) return []
  // Skip zero and composite aliases, e.g. EMapIntelContainerFlag::All.
  return Object.entries(members)
    .filter(([, flag]) => flag > 0 && (flag & (flag - 1)) === 0 && (mask & flag) === flag)
    .map(([name]) => name)
}

function assignNumber(out, key, value) {
  if (Number.isFinite(value)) out[key] = value
}

// Follow the named object reference, not the first component of this type in
// the package (which could be a template, its SCS metadata, or another seat).
function componentProperties(ref, type, data, resolveRef) {
  const match = /^(.*)\.(\d+)$/.exec(ref?.ObjectPath ?? '')
  if (!match) return undefined
  const [, pkg, slot] = match
  const local = data.some(e => e.Package === pkg || e.Outer?.ObjectPath?.startsWith(`${pkg}.`))
  const component = (local ? data : resolveRef(ref.ObjectPath))?.[Number(slot)]
  if (component?.Type === type) return component.Properties ?? undefined
  return undefined
}

function structureRow(rows, codeName) {
  if (Object.hasOwn(rows, codeName)) return rows[codeName]
  // Unreal FNames are case-insensitive. Fail closed on ambiguous exports.
  const matches = Object.keys(rows).filter(key => key.toLowerCase() === codeName.toLowerCase())
  return matches.length === 1 ? rows[matches[0]] : undefined
}

function linkedHusk(props, { resolveRef, structureData, collectProperties }) {
  const path = props.BaseStructureClass?.ObjectPath
  if (!path) return undefined
  const pkg = resolveRef(path)
  if (!pkg?.length) return undefined
  const { CodeName, ArmourType } = collectProperties(pkg, ['CodeName', 'ArmourType'])
  if (!CodeName || CodeName === 'None' || CodeName.toLowerCase() === props.CodeName?.toLowerCase()) return undefined
  const row = structureRow(structureData, CodeName)
  if (!row) return undefined
  // BaseStructureClass is the destroyed actor class. Some fort modifications
  // collapse to a plain bunker husk, so a reverse code-name match isn't valid.
  const husk = { codeName: CodeName }
  assignNumber(husk, 'maxHealth', row.MaxHealth)
  assignNumber(husk, 'decayStartHours', row.DecayStartHours)
  assignNumber(husk, 'decayDurationHours', row.DecayDurationHours)
  const armourType = enumMember(ArmourType)
  if (armourType && armourType !== 'None') husk.armourType = armourType
  return husk
}

function maintenanceStockpileCapacity(configs) {
  for (const config of configs ?? []) {
    // This is the explicitly dedicated item stockpile, not the normal inventory
    // slot count or the quantity limit on a general-purpose base stockpile.
    if (config.Type !== 'EStockpileEntryType::Items' || config.ValidEntriesOverride?.length !== 1 ||
      config.ValidEntriesOverride[0] !== 'MaintenanceSupplies') continue
    if (config.QuantityOverrides?.length || config.TotalQuantityOverrides?.length) continue
    const limits = [config.QuantityLimit, config.TotalQuantityLimit].filter(n => Number.isFinite(n) && n > 0)
    if (limits.length) return Math.min(...limits)
  }
  return undefined
}

/** New fields to merge onto intact structure metadata, not onto structureData. */
export function structureDetails(data, dependencies) {
  const { resolveRef, collectProperties } = dependencies
  const props = collectProperties(data, KEYS)
  const out = {}
  const armaments = structureArmaments(data, dependencies)
  if (armaments.length) out.armaments = armaments
  const huskData = linkedHusk(props, dependencies)
  if (huskData) out.huskData = huskData
  if (isMask(props.ValidBuildTools)) {
    out.validBuildToolsMask = props.ValidBuildTools
    const tools = decodeFlags(props.ValidBuildTools, gameEnums.EBuildTool)
    if (tools.length) out.validBuildTools = tools
  }

  const mapIntelType = enumMember(props.MapIntelligenceType ?? props.MapIntelType)
  if (mapIntelType) out.mapIntelType = mapIntelType
  const source = componentProperties(props.MapIntelligenceSource ?? props.MapIntelligenceSourceComponent,
    'MapIntelligenceSourceComponent', data, resolveRef)
  assignNumber(out, 'detectionRadius', source?.DetectionRadius ?? props.DetectionRadius)
  assignNumber(out, 'halfDetectionAngle', source?.HalfDetectionAngle)
  assignNumber(out, 'listeningRadiusMin', props.ListeningRadiusMin)
  assignNumber(out, 'listeningRadiusMax', props.ListeningRadiusMax)
  const listeningArea = componentProperties(props.ListeningAreaComponent, 'ListeningAreaComponent', data, resolveRef)
  assignNumber(out, 'listeningRadius', listeningArea?.ListeningRadius)
  const containerFlags = source?.ContainerFlags ?? props.MapIntelContainerFlags
  if (isMask(containerFlags)) {
    out.mapIntelContainerFlags = containerFlags
    const targets = decodeFlags(containerFlags, gameEnums.EMapIntelContainerFlag)
    if (targets.length) out.mapIntelTargets = targets
  }
  assignNumber(out, 'baseTunnelConnectionRange', props.BaseTunnelConnectionRange)
  assignNumber(out, 'tunnelConnectionRange', props.TunnelConnectionRange)

  const stockpile = componentProperties(props.GenericStockpileComponent, 'GenericStockpileComponent', data, resolveRef)
  const maintenance = {}
  const maintenanceCapacity = maintenanceStockpileCapacity(stockpile?.Configs)
  if (maintenanceCapacity !== undefined) {
    maintenance.stockpileCapacity = maintenanceCapacity
    assignNumber(maintenance, 'maxRange', props.MaxRange)
  }
  assignNumber(maintenance, 'decaySupplyDrain', props.DecaySupplyDrain)
  if (Object.keys(maintenance).length) out.maintenance = maintenance

  const powerGrid = {}
  // PowerDelta is signed kW (same field and convention as the recipe index).
  assignNumber(powerGrid, 'powerDeltaKw', props.PowerGridInfo?.PowerDelta)
  assignNumber(powerGrid, 'maxConnections', props.PowerGridInfo?.MaxConnections)
  if (Object.keys(powerGrid).length) out.powerGrid = powerGrid
  if (Array.isArray(props.FuelTanks)) {
    const liquidStorage = props.FuelTanks
      .filter(tank => tank?.FuelItemCodeName && tank.FuelItemCodeName !== 'None' && Number.isFinite(tank.FuelCapacity))
      .map(tank => ({ codeName: tank.FuelItemCodeName, capacityLiters: tank.FuelCapacity }))
    if (liquidStorage.length) out.liquidStorage = liquidStorage
  }
  return out
}
