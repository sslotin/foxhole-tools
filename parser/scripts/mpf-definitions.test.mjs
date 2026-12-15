import { describe, expect, it } from 'vitest'
import { mpfDefinitions } from './mpf-definitions.mjs'

const pkg = 'War/Content/Blueprints/Structures/BPMassProduction'
const gameBuild = { steamBuildId: '26986104', clientSha256: 'a7f1ec8b2c0efb533a9b5e8390538a6057eee6306164a2a4e624e2a3a16a52a7' }
const resource = (CodeName, Quantity) => ({ CodeName, Quantity })
const build = (Resource, ...OtherResources) => ({ ResourceAmounts: { Resource, OtherResources } })
const vehicle = vehicleBuildType => ({ itemType: 'vehicle', vehicleBuildType })
const structure = buildLocationType => ({ itemType: 'structure', buildLocationType })

function run({ metadata, vehicleData, structureData, config, ...overrides }) {
  const data = [{ Name: 'Default__BPMassProduction_C', Properties: { SpecializedFactoryComponent: {
    ObjectName: "SpecializedFactoryComponent'Default__BPMassProduction_C:SpecializedFactoryComponent'", ObjectPath: `${pkg}.2`,
  } } }, { Type: 'SpecializedFactoryComponent', Name: 'Unlinked', Properties: { ProductionTimeMultiplier: 100 } }, {
    Type: 'SpecializedFactoryComponent', Name: 'SpecializedFactoryComponent', Properties: {
      bAutoAddVehicleProductionCategory: true, bAutoAddStructureProductionCategory: true, bIsMassProductionSupported: true,
      ProductionTimeMultiplier: 10, ...config,
    },
  }]
  return mpfDefinitions({ gameBuild, resolveRef: path => path === `${pkg}.0` ? data : null,
    metadata, vehicleData, structureData, ...overrides })
}

describe('public U68 native shippable MPF pack definitions', () => {
  it('uses the linked queue, case-insensitive game rows, all ingredients, native build cycles and timed materials only', () => {
    expect(run({
      metadata: { FREIGHTER: { ...vehicle('Shipyard'), vehiclesPerCrateBonus: 2, buildCost: [resource('Wrong', 99)] }, Pallet: structure('ConstructionYard') },
      vehicleData: { Freighter: { ...build(resource('Cloth', 100), resource('Wood', 2), resource('Other', 4)), ResourcesPerBuildCycle: 5 } },
      structureData: { Pallet: build(resource('Wood', 20)) },
    })).toEqual({
      FREIGHTER: { queueType: 'Vehicles', buildType: 'Shipyard', basePackSize: 3,
        baseInputs: [{ codeName: 'Cloth', quantity: 1500 }, { codeName: 'Wood', quantity: 30 }, { codeName: 'Other', quantity: 60 }], baseWorkSeconds: 76500 },
      Pallet: { queueType: 'Structures', buildType: 'ConstructionYard', basePackSize: 3,
        baseInputs: [{ codeName: 'Wood', quantity: 60 }], baseWorkSeconds: 3000 },
    })
  })

  it('excludes native relic exceptions, facility/world/refit rows, unfinished frames and ambiguous case matches', () => {
    const metadata = { relictruck: vehicle('VehicleFactory'), Alternative: vehicle('VehicleFacility'), Field: vehicle('BuildableAnywhere'),
      Frame: { ...vehicle('VehicleFactory'), frameOf: 'Aircraft' }, Unproven: vehicle(), Ambiguous: vehicle('VehicleFactory'), Box: structure('Anywhere') }
    const row = { ...build(resource('Wood', 20)), ResourcesPerBuildCycle: 1 }
    const vehicleData = Object.fromEntries([...Object.keys(metadata), 'ambiguous'].map(name => [name, row]))
    expect(run({ metadata, vehicleData, structureData: { Box: row } })).toEqual({})
  })

  it('fails closed outside the verified build and skips inactive auto-add or malformed rows', () => {
    const metadata = { Truck: vehicle('VehicleFactory'), NoCycles: vehicle('VehicleFactory'), Malformed: structure('ConstructionYard') }
    const vehicleData = { Truck: { ...build(resource('Cloth', 100)), ResourcesPerBuildCycle: 1 }, NoCycles: build(resource('Cloth', 20)) }
    const structureData = { Malformed: build(resource('Wood', -5)) }
    expect(run({ metadata, vehicleData, structureData, gameBuild: { ...gameBuild, clientSha256: 'wrong' } })).toEqual({})
    expect(run({ metadata, vehicleData, structureData, config: { bAutoAddVehicleProductionCategory: false } })).toEqual({})
    expect(run({ metadata, vehicleData, structureData, config: { bIsMassProductionSupported: false } })).toEqual({})
    expect(Object.keys(run({ metadata, vehicleData, structureData }))).toEqual(['Truck'])
  })

  it('omits a time when no source establishes a positive base work time', () => {
    const metadata = { Pack: structure('ConstructionYard') }
    const structureData = { Pack: build(resource('Other', 5)) }
    expect(run({ metadata, structureData }).Pack).not.toHaveProperty('baseWorkSeconds')
    expect(run({ metadata, structureData: { Pack: build(resource('Wood', 5)) }, config: { ProductionTimeMultiplier: undefined } }).Pack)
      .not.toHaveProperty('baseWorkSeconds')
  })
})
