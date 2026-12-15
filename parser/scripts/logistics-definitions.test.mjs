import { describe, expect, it } from 'vitest'
import { facilityAssemblyFields, facilityModificationFields, factoryDefinitions, logisticsDefinitions, logisticsItemDetails, nonProductionFacilityDefinitions, parseFacilityConversion } from './logistics-definitions.mjs'

const pkg = 'War/Content/Blueprints/Structures/BPFixture'
const ref = (index, type, name, path = pkg) => ({ ObjectPath: `${path}.${index}`, ObjectName: `${type}'BPFixture_C:${name}'` })
const asset = props => [{ Name: 'Default__BPFixture_C', Package: pkg, Properties: props }]
const context = {
  resolveRef: () => { throw Error('unexpected external reference') },
  collectProperties: data => data[0].Properties,
  codeName: 'Fixture',
}
const mat = (CodeName, Quantity) => ({ CodeName, Quantity })

describe('raw logistics definitions', () => {
  it('retains off-catalog row identity, explicit limits and distinct costs without creating eligible items', () => {
    const structureData = {
      ArrayFixture: { MaxHealth: 50, StoredItemCapacity: 0, RamDamageReceivedFlags: 0, bCanBeHarvested: false,
        bIsDamagedWhileDrivingOver: false, ResourceAmounts: { Resource: mat('Excavation', 25), OtherResources: [mat('Cloth', 0)] },
        AltResourceAmounts: { Resource: mat('FacilityMaterials1', 4), OtherResources: [mat('None', 0)] },
        PrivateField: true,
      },
      SourcePlaceholder: { ResourceAmounts: { Resource: mat('None', 0) } },
    }
    const itemData = { LegacyMaterial: { QuantityPerCrate: 1, ResearchLevel: 0,
      CostPerCrate: [{ ItemCodeName: 'RelicMaterials', Quantity: -2 }, { ItemCodeName: 'None', Quantity: 0 }],
    }, Unconfigured: {} }
    expect(logisticsDefinitions({ structureData, itemData })).toEqual({
      structures: {
        ArrayFixture: { maxHealth: 50, storedItemCapacity: 0, ramDamageReceivedFlags: 0, canBeHarvested: false,
          damagedWhileDrivingOver: false, buildCost: [{ codeName: 'Excavation', quantity: 25 }, { codeName: 'Cloth', quantity: 0 }],
          alternateBuildCost: [{ codeName: 'FacilityMaterials1', quantity: 4 }],
        },
        SourcePlaceholder: { buildCost: [] },
      },
      items: { LegacyMaterial: { quantityPerCrate: 1, researchLevel: 0, crateCost: [{ codeName: 'RelicMaterials', quantity: -2 }] }, Unconfigured: {} },
    })
  })

  it('exposes an authored unbound uniform by enum type, rather than inventing a pickup code', () => {
    const resolveRef = path => path.endsWith('Character/BPUniforms.0') ? asset({
      'Data[1]': { ItemHolderCapacity: 8 }, 'Data[4]': { ItemHolderCapacity: 3,
        DamageMitigation: [{ Key: 'EDamageType::PoisonGas', Value: { Mitigation: 0.5, SFX: null } }],
      },
    }) : null
    const tables = { structureData: {}, itemData: {}, resolveRef }
    expect(logisticsDefinitions(tables)).not.toHaveProperty('uniformTemplates')
    const definitions = logisticsDefinitions({ ...tables, metadata: { AmmoUniformW: { uniformData: { type: 'AmmoW' } } } })
    expect(definitions).toEqual({ structures: {}, items: {}, uniformTemplates: {
      ChemicalW: { itemHolderCapacity: 3, damageMitigation: [{ damageType: 'PoisonGas', mitigation: 0.5 }] },
    } })
  })
})

describe('logistics item and structure joins', () => {
  it('joins raw crate timing and research without manufacturing eligibility, including zero and false', () => {
    const noCost = { CostPerCrate: [{ ItemCodeName: 'None', Quantity: 0 }], QuantityPerCrate: 1,
      CrateProductionTime: 5, SingleRetrieveTime: 1.5, CrateRetrieveTime: 5, ResearchLevel: 0 }
    expect(logisticsItemDetails(asset({ bIsLiquid: true }), { ...context, item: { itemType: 'item' },
      itemData: { fixture: noCost }, tableRow: (rows, key) => rows[key.toLowerCase()] })).toEqual({
      isLiquid: true, quantityPerCrate: 1, crateProductionTime: 5, singleRetrieveTime: 1.5, crateRetrieveTime: 5, researchLevel: 0,
    })
    expect(logisticsItemDetails(asset({}), { ...context, item: { itemType: 'item' } })).toEqual({})
  })

  it('keeps alternate costs, targets and raw build/operation properties distinct from existing build cost', () => {
    const data = asset({ UpgradeStructureCodeName: 'TrenchT2', ConversionCodeNames: ['Fill', 'None'],
      TechComponentIDs: ['ETechComponentID::None', 'ETechComponentID::T3SupportBunkers'],
      ClaimStatus: { bCanBuildSiteBeDemolished: false, DemolishDurationHours: 0 },
      ConcreteSettler: { ConcreteSettleDurationMins: 1080 }, PowerConsumed: 0.001,
      WaterTank: { FuelItemCodeName: 'Water', FuelCapacity: 2000 },
      FuelTanks: [{ FuelItemCodeName: 'Diesel', FuelCapacity: 100, bCanRefuelFromTanker: true, bCanSiphon: false }],
    })
    const item = { itemType: 'structure', buildCost: [{ codeName: 'Cloth', quantity: 75 }] }
    const structureData = { Fixture: { RamDamageReceivedFlags: 0,
      AltResourceAmounts: { Resource: mat('FacilityMaterials1', 5), OtherResources: [mat('None', 1), mat('Wood', -2)] },
    } }
    expect(logisticsItemDetails(data, { ...context, item, structureData })).toEqual({
      ramDamageReceivedFlags: 0,
      structureBuild: { alternateBuildCost: [{ codeName: 'FacilityMaterials1', quantity: 5 }],
        upgradeStructureCodeName: 'TrenchT2', conversionCodeNames: ['Fill'], techComponentIds: ['T3SupportBunkers'],
        concreteSettleDurationMins: 1080, claim: { canBuildSiteBeDemolished: false, demolishDurationHours: 0 } },
      structureOperating: { powerConsumed: 0.001, waterTank: { codeName: 'Water', capacityLiters: 2000 } },
      liquidStorage: [{ codeName: 'Diesel', capacityLiters: 100, canRefuelFromTanker: true, canSiphon: false }],
    })
    expect(item.buildCost).toEqual([{ codeName: 'Cloth', quantity: 75 }])
  })

  it('joins the named AI turret and keeps alternate damage separate from its primary shot', () => {
    const damagePath = 'War/Content/Blueprints/DamageTypes/BPDamage.0'
    const data = [
      ...asset({ AITurretComponent: ref(1, 'AIGunTurretComponent', 'AITurret') }),
      { Name: 'AITurret', Type: 'AIGunTurretComponent', Properties: { MaximumRange: 3000, AllowedTargetTypes: 30,
        DamageAttributes: { WeaponDamage: 300, FiringPeriod: 7, DamageType: { ObjectPath: damagePath } },
        DamageAttributesAlternate: { WeaponDamage: 600 },
      } },
    ]
    expect(logisticsItemDetails(data, { ...context, item: { itemType: 'structure' },
      resolveRef: key => key === damagePath ? asset({ Type: 'EDamageType::ArmourPiercing' }) : null,
    })).toEqual({ structureOperating: { aiTurret: { maximumRange: 3000, allowedTargetTypes: 30,
      primary: { weaponDamage: 300, firingPeriod: 7, damageType: 'ArmourPiercing' }, alternate: { weaponDamage: 600 },
    } } })
  })

  it('uses the referenced container and the declared seat, not unrelated same-type exports', () => {
    const configs = [{ type: 'ItemCrates', totalLimit: 60 }]
    const stockpileComponents = [{ name: 'GenericStockpileComponent', type: 'GenericCrateStockpileComponent', configs }]
    const data = [
      ...asset({ GenericStockpileComponent: ref(2, 'GenericCrateStockpileComponent', 'GenericStockpileComponent') }),
      { Name: 'Template', Type: 'GenericCrateStockpileComponent', Properties: { RetrieveDurationModifier: 3 } },
      { Name: 'GenericStockpileComponent', Type: 'GenericCrateStockpileComponent',
        Properties: { RetrieveDurationModifier: 1.5, bAllowDirectRetrievals: false } },
      { Name: 'Seat', Type: 'StructureSeatComponent', Properties: { MountCodeName: 'FixtureGunner', Index: 0, bProvidesFullCover: false } },
      { Name: 'SeatTemplate', Type: 'StructureSeatComponent', Properties: { MountCodeName: 'WrongMount' } },
      { Name: 'Node', Type: 'SCS_Node', Properties: { ComponentTemplate: ref(3, 'StructureSeatComponent', 'Seat') } },
    ]
    expect(logisticsItemDetails(data, { ...context, item: { itemType: 'structure', stockpileComponents } })).toEqual({
      stockpileComponents: [{ ...stockpileComponents[0], retrieveDurationModifier: 1.5, allowDirectRetrievals: false }],
      structureOperating: { declaredSeats: [{ mountCodeName: 'FixtureGunner', index: 0, providesFullCover: false }] },
    })
  })
})

describe('production settings and channels', () => {
  it('joins a utility slot via its actual DataClass without duplicating recipe-backed mods', () => {
    const path = 'War/Content/Blueprints/Structures/Facilities/BPPowerPole'
    const slotPath = 'War/Content/Blueprints/Structures/Facilities/Modifications/Data/BPSharedSlot.0'
    const owner = [
      { Name: 'Default__BPPowerPole_C', Package: path, Properties: { CodeName: 'PowerPole' } },
      { Type: 'ModificationSlotComponent', Name: 'UpgradeSlot', Properties: { DataClass: { ObjectPath: slotPath } } },
      { Type: 'SCS_Node', Properties: { ComponentTemplate: ref(1, 'ModificationSlotComponent', 'UpgradeSlot', path) } },
    ]
    const slot = asset({ Modifications: [
      { Key: 'EFortModificationType::Light', Value: { DisplayName: { SourceString: 'Lamp' }, bIsRemovable: false,
        Tiers: [{ Key: 'EFortTier::T1', Value: { ResourceAmounts: { Resource: mat('FacilityMaterials1', 5) } } }],
      } },
      { Key: 'EFortModificationType::Default', Value: {} },
      { Key: 'EFortModificationType::Production', Value: {} },
    ] })
    const exports = { [`${path}.0`]: owner, [slotPath]: slot }
    expect(nonProductionFacilityDefinitions({ resolveRef: key => exports[key],
      metadata: { PowerPole: { itemType: 'structure' } }, facilities: { PowerPole: { modifications: { Production: {} } } },
    })).toEqual({ PowerPole: { Light: { displayName: 'Lamp', isRemovable: false,
      buildCostsByTier: { T1: { FacilityMaterials1: 5 } } } } })
  })

  it('extracts station settings once and not from an unreferenced factory component', () => {
    const path = 'War/Content/Blueprints/Structures/BPMassProduction'
    const data = [
      { Name: 'Default__BPMassProduction_C', Package: path, Properties: { SpecializedFactoryComponent: ref(2, 'SpecializedFactoryComponent', 'Production', path) } },
      { Type: 'SpecializedFactoryComponent', Name: 'Unlinked', Properties: { MaxOrderSize: 1 } },
      { Type: 'SpecializedFactoryComponent', Name: 'Production', Properties: {
        ProductionTimeMultiplier: 10, MaxOrderSize: 9, MassProductionMaxDiscount: 0.5,
        bAutoAddStructureProductionCategory: true, ProductionCategories: [{ Type: 'Utility' }],
      } },
    ]
    expect(factoryDefinitions({ resolveRef: pathOrRef => pathOrRef === path + '.0' ? data : null })).toEqual({
      MassProduction: { maxOrderSize: 9, productionTimeMultiplier: 10, massProductionMaxDiscount: 0.5, autoAddStructureProductionCategory: true },
    })
  })

  it('does not coalesce item, crate and liquid edges or lose explicit zero power', () => {
    const parsed = parseFacilityConversion({ Duration: 30, PowerDelta: 0, bConsumeResourceNodes: true,
      ItemInput: [{ ...mat('SAME', 20), Limit: 120 }], CrateInput: [mat('Same', 1)],
      LiquidInput: [{ ...mat('Water', 10), Limit: 40 }], LiquidOutput: [mat('Petrol', 4)],
    }, key => key.toLowerCase())
    expect(parsed).toEqual({
      duration: 30, powerDelta: 0, configuredPowerDelta: 0, consumeResourceNodes: true,
      inputs: [
        { codeName: 'same', channel: 'item', quantity: 20, limit: 120 },
        { codeName: 'same', channel: 'crate', quantity: 1, limit: 0 },
        { codeName: 'water', channel: 'liquid', quantity: 10, limit: 40 },
      ],
      outputs: [{ codeName: 'petrol', channel: 'liquid', quantity: 4, limit: 0 }],
    })
    expect(parseFacilityConversion({ Duration: 30 })).not.toHaveProperty('configuredPowerDelta')
  })

  it('keeps assembly roles separate and assigns slot removal cost by tier', () => {
    expect(facilityAssemblyFields({ CodeName: 'Plane', CrateCodeName: 'AircraftCrate', RequiredCodeName: 'None' })).toEqual({
      assembly: { outputCodeName: 'Plane', crateCodeName: 'AircraftCrate' },
    })
    expect(facilityAssemblyFields({ CodeName: 'Upgrade', RequiredCodeName: 'Vehicle' })).toEqual({
      assembly: { outputCodeName: 'Upgrade', requiredCodeName: 'Vehicle' },
    })
    expect(facilityModificationFields({ TechID: 'ETechID::None', InfrastructureType: 'EInfrastructureType::None',
      InfrastructureAmount: 0, bHiddenByDefault: false, bIsRemovable: true,
      Tiers: [{ Key: 'EFortTier::T1', Value: { ResourceAmounts: { Resource: mat('Cloth', 5) } } },
        { Key: 'EFortTier::T2', Value: { RemoveCostOverride: { Resource: mat('Wood', 2) } } }],
    })).toEqual({ techId: 'None', infrastructureType: 'None', infrastructureAmount: 0,
      hiddenByDefault: false, isRemovable: true, removeCostsByTier: { T2: { Wood: 2 } } })
  })
})
