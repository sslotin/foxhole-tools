import { describe, expect, it } from 'vitest'
import { logisticsItemDetails } from './logistics-definitions.mjs'

const pkg = 'War/Content/Blueprints/Structures/BPFixture'
const ref = (index, type, name, path = pkg) => ({ ObjectPath: `${path}.${index}`, ObjectName: `${type}'BPFixture_C:${name}'` })
const asset = props => [{ Name: 'Default__BPFixture_C', Package: pkg, Properties: props }]
const context = {
  resolveRef: () => { throw Error('unexpected external reference') },
  collectProperties: data => data[0].Properties,
  codeName: 'Fixture',
}
const mat = (CodeName, Quantity) => ({ CodeName, Quantity })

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
