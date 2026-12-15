import { describe, expect, it } from 'vitest'
import { catalogDefinitions, refineryDetails, worldDetails } from './sheet-coverage.mjs'

const classRef = (packageName, className = `${packageName}_C`) => ({
  ObjectPath: `War/Content/${packageName}.0`, ObjectName: `BlueprintGeneratedClass'${className}'`,
})
const pkg = (name, props, parent) => [
  { Name: `${name}_C`, Type: 'BlueprintGeneratedClass', SuperStruct: parent && classRef(parent) },
  { Name: `Default__${name}_C`, Type: `${name}_C`, Properties: props },
]
const context = makeContext({ Source: pkg('Source', {}, 'Base'), Base: pkg('Base', { CodeName: 'ItemIn' }),
  Result: pkg('Result', { CodeName: 'ItemOut' }), Other: pkg('Other', { CodeName: 'OtherItem' }),
  Empty: pkg('Empty', { CodeName: 'None' }) })
const refinery = rows => pkg('Refinery', { RefinableItems: rows })
function makeContext(packages) {
  const resolveRef = path => packages[path.split('/').at(-1).split('.')[0]]
  function collectProperties(data, keys) {
    const [cls, cdo] = data
    const parent = cls.SuperStruct && resolveRef(cls.SuperStruct.ObjectPath)
    const result = parent ? collectProperties(parent, keys) : {}
    for (const key of keys) if (Object.hasOwn(cdo.Properties, key)) result[key] = cdo.Properties[key]
    return result
  }
  return { collectProperties, resolveRef }
}

describe('refineryDetails', () => {
  it('resolves actual and inherited pickup code names and preserves raw modifiers', () => {
    const data = refinery([
      { SourceItemClass: classRef('Source'), RefinedItemClass: classRef('Result'),
        SpeedModifier: 250, YieldModifier: 0.166667, MaxRefinedItemCount: 12500, TransferStackSize: 20 },
      { SourceItemClass: classRef('Other'), RefinedItemClass: classRef('Result'), SpeedModifier: 0, YieldModifier: '0.5' },
    ])
    expect(refineryDetails(data, context)).toEqual({ refineryQueues: [
      { sourceCodeName: 'ItemIn', outputCodeName: 'ItemOut', speedModifier: 250,
        yieldModifier: 0.166667, maxRefinedItemCount: 12500, transferStackSize: 20 },
      { sourceCodeName: 'OtherItem', outputCodeName: 'ItemOut', speedModifier: 0 },
    ] })
  })

  it('omits missing data, dangling references, and a mismatched class in a resolved package', () => {
    const RefinedItemClass = classRef('Result')
    const data = refinery([null,
      { SourceItemClass: classRef('Unexported'), RefinedItemClass },
      { SourceItemClass: classRef('Empty'), RefinedItemClass },
      { SourceItemClass: classRef('Source', 'Other_C'), RefinedItemClass },
      { SourceItemClass: { ObjectPath: classRef('Source').ObjectPath }, RefinedItemClass },
    ])
    expect(refineryDetails(refinery(undefined), context)).toEqual({})
    expect(refineryDetails(data, context)).toEqual({})
  })
})

describe('worldDetails', () => {
  it('keeps canonical map IDs, coordinates and explicit flags, not inferred ocean access', () => {
    const tables = makeContext({ BPMapList: pkg('BPMapList', { MapDatabase: [null, { Key: 'invalid' }, {
      Key: 'MapKey', Value: {
        WorldConquestMapId: 'EWorldConquestMapId::MapKey', DisplayName: { SourceString: 'Map Name' },
        GridCoord: { X: 0, Y: -2 }, bIsInHexGrid: true, bIsIsland: false, OceanBoarderConnectionsMap: [{}],
        Image: { ObjectPath: 'War/Content/Textures/MapIcon.0' },
      },
    }] }) })
    expect(worldDetails(tables)).toEqual({ maps: [{ codeName: 'MapKey', worldConquestMapId: 'EWorldConquestMapId::MapKey',
      displayName: 'Map Name', gridCoord: { x: 0, y: -2 }, isInHexGrid: true, isIsland: false,
      imageObjectPath: 'War/Content/Textures/MapIcon.0' }] })
  })

  it('preserves the source movement scope without inventing modifiers', () => {
    const surface = (name, field, value) => ({
      PhysicalMaterial: { ObjectName: `PhysicalMaterial'${name}'`, ObjectPath: `War/Content/PhysicalMaterials/${name}.0` },
      [field]: value,
    })
    const tables = makeContext({ BPGlobalMovementModifiersInfo: pkg('BPGlobalMovementModifiersInfo', {
      VehicleData: [surface('RoadPhys', 'StaminaDrainModifier', 0), {}],
      MotorboatData: [surface('WetSandPhys', 'MovementSpeedModifier', 0.1)],
    }) })
    expect(worldDetails(tables)).toEqual({ surfaceMovementModifiers: {
      vehicle: [{ material: 'RoadPhys', materialObjectPath: 'War/Content/PhysicalMaterials/RoadPhys.0', staminaDrainModifier: 0 }],
      motorboat: [{ material: 'WetSandPhys', materialObjectPath: 'War/Content/PhysicalMaterials/WetSandPhys.0', movementSpeedModifier: 0.1 }],
    } })
    expect(worldDetails(makeContext({}))).toEqual({})
  })
})

describe('catalogDefinitions', () => {
  it('uses source row IDs and explicit fields, including definitions unreferenced by any item', () => {
    const tables = makeContext({ BPVehicleMovementProfileList: pkg('BPVehicleMovementProfileList', {
      VehicleMovementProfileMap: [{ Key: 'EVehicleMovementProfile::Unused', Value: {
        bCanRotateInPlace: false, AirResistance: 0, FrontGripCurve: { ObjectPath: 'War/Content/F.0', Unrelated: 1 },
        UnrelatedField: 17,
      } }],
    }), BPDamageProfiles: pkg('BPDamageProfiles', { DataTable: classRef('DamageTable') }),
    DamageTable: [{ Rows: { SomeDamage: { LightVehicle: 0, Tier1Tank: 0.9, UnrelatedField: true } } }],
    })
    expect(catalogDefinitions(tables)).toEqual({
      vehicleMovementProfiles: { 'EVehicleMovementProfile::Unused': { canRotateInPlace: false,
        airResistance: 0, frontGripCurveObjectPath: 'War/Content/F.0' } },
      damageProfiles: { SomeDamage: { LightVehicle: 0, Tier1Tank: 0.9 } },
    })
  })
})
