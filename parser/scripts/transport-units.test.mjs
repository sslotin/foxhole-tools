import { describe, expect, it } from 'vitest'
import { deriveTransportUnits } from './transport-units.mjs'

const nativeFuel = { ObjectName: "Class'FuelItemComponent'", ObjectPath: '/Script/War' }
const path = type => `War/Content/Blueprints/Items/${type}`
const ref = type => ({ ObjectName: `BlueprintGeneratedClass'${type}_C'`, ObjectPath: `${path(type)}.0` })
const blueprint = (type, Properties, SuperStruct) => [
  { Type: 'BlueprintGeneratedClass', Name: `${type}_C`, SuperStruct },
  { Type: `${type}_C`, Name: `Default__${type}_C`, Properties },
]
const pickup = (code, component, bIsLiquid = true) => blueprint(`${code}Pickup`, {
  CodeName: code, bIsLiquid, ItemComponentClass: ref(component),
})
const pallet = (overrides = {}) => [
  ...blueprint('BPMaterialPlatform', {
    CodeName: 'MaterialPlatform',
    GenericStockpileComponent: {
      ObjectName: "ReplicatedGenericStockpileComponent'Default__BPMaterialPlatform_C:GenericStockpileComponent'",
    },
  }),
  { Type: 'ReplicatedGenericStockpileComponent', Name: 'Decoy', Properties: { Configs: [] } },
  { Type: 'ReplicatedGenericStockpileComponent', Name: 'GenericStockpileComponent', Properties: { Configs: [{
    Type: 'EStockpileEntryType::Items', ListType: 'EStockpileListType::None',
    QuantityLimit: 32000, TotalQuantityLimit: 120, QuantityOverrides: [],
    TotalQuantityOverrides: [{ Key: 'Shells', Value: 60 }, { Key: 'NotAllowed', Value: 1 }],
    ValidEntriesOverride: ['Beams', 'Shells', 'None'], ...overrides,
  }] } },
]
const derive = (materialPlatform, pickups = [], assets = {}) =>
  deriveTransportUnits({ materialPlatform, pickups, resolveRef: key => assets[key] })

describe('transport units from exported game assets', () => {
  it('reads the pallet CDO’s linked stockpile, using the default or the per-code total cap for allowed items', () => {
    const { byCode, provenance } = derive(pallet())
    expect(byCode).toEqual({ Beams: { palletAmount: 120 }, Shells: { palletAmount: 60 } })
    expect(provenance.Beams.palletAmount).toMatch(/BPMaterialPlatform:GenericStockpileComponent\.Configs\[0\]\.TotalQuantityLimit$/)
    expect(provenance.Shells.palletAmount).toMatch(/\.TotalQuantityOverrides$/)
  })

  it('respects a tighter item cap and does not treat malformed explicit overrides as defaults', () => {
    const { byCode } = derive(pallet({ QuantityOverrides: [{ Key: 'Beams', Value: 40 }],
      TotalQuantityOverrides: [{ Key: 'Shells', Value: '60' }] }))
    expect(byCode).toEqual({ Beams: { palletAmount: 40 } })
    expect(derive(pallet({ ListType: 'EStockpileListType::Other' })).byCode).toEqual({})
  })

  it('joins liquid pickups to the correct fuel component class and resolves exported Blueprint parents', () => {
    const { byCode, provenance } = derive(null, [pickup('Oil', 'OilComp'), pickup('Water', 'WaterComp')], {
      [path('OilComp')]: blueprint('OilComp', { FuelItemCodeName: 'Oil', FuelCapacity: 30 }, nativeFuel),
      [path('WaterComp')]: blueprint('WaterComp', { FuelItemCodeName: 'Water' }, ref('WaterCompBase')),
      [path('WaterCompBase')]: blueprint('WaterCompBase', { FuelCapacity: 50 }, nativeFuel),
    })
    expect(byCode).toEqual({ Oil: { volumeLiters: 30 }, Water: { volumeLiters: 50 } })
    expect(provenance.Water.volumeLiters).toMatch(/WaterCompBase:Default__WaterCompBase_C\.FuelCapacity$/)
  })

  it('leaves native defaults, other component types, unmatched codes, and conflicting duplicate pickups unresolved', () => {
    const { byCode } = derive(null, [pickup('Diesel', 'DieselComp'), pickup('Hydrant', 'HydrantComp', false),
      pickup('Water', 'WrongCode'), pickup('Other', 'OtherComp'), pickup('Oil', 'OilComp'), pickup('Oil', 'DupeComp'),
      pickup('Missing', 'MissingComp')], {
      [path('DieselComp')]: blueprint('DieselComp', { FuelItemCodeName: 'Diesel' }, nativeFuel),
      [path('HydrantComp')]: blueprint('HydrantComp', { FuelItemCodeName: 'Hydrant', FuelCapacity: 50 }, nativeFuel),
      [path('WrongCode')]: blueprint('WrongCode', { FuelItemCodeName: 'Diesel', FuelCapacity: 50 }, nativeFuel),
      [path('OtherComp')]: blueprint('OtherComp', { FuelItemCodeName: 'Other', FuelCapacity: 50 },
        { ...nativeFuel, ObjectName: "Class'OtherComponent'" }),
      [path('OilComp')]: blueprint('OilComp', { FuelItemCodeName: 'Oil', FuelCapacity: 30 }, nativeFuel),
      [path('DupeComp')]: blueprint('DupeComp', { FuelItemCodeName: 'Oil', FuelCapacity: 50 }, nativeFuel),
    })
    expect(byCode).toEqual({})
  })
})
