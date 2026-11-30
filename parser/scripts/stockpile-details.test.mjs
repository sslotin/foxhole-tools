import { describe, expect, it } from 'vitest'
import { makeStockpileLookup } from './stockpile-details.mjs'

const root = 'War/Content/Blueprints/'
const native = { ObjectPath: '/Script/War' }
const reference = (path, name, index) => ({ ObjectPath: `${root}${path}.${index}`, ObjectName: `Export'${name}'` })
const blueprint = (path, props, extras = [], parent = native) => [
  { Package: root + path, Type: 'BlueprintGeneratedClass', Name: 'BP_C', SuperStruct: parent },
  { Package: root + path, Type: 'BP_C', Name: 'Default__BP_C', Properties: props },
  ...extras,
]
const component = (name, props) => ({ Type: name, Name: name, Properties: props })
const config = (type, props = {}) => ({ Type: `EStockpileEntryType::${type}`, ListType: 'EStockpileListType::None', ...props })
const table = Rows => [{ Rows }]

function fixture() {
  const packages = new Map()
  const set = (path, data) => { packages.set(root + path, data); return data }
  const resolveRef = ref => packages.get(ref.split('.')[0])
  function depot(path, extraProps) {
    const publicName = 'GenericStockpileComponent', reserveName = 'ReserveStockpileComponent'
    set(path, blueprint(path, { [publicName]: reference(path, publicName, 2), [reserveName]: reference(path, reserveName, 3) }, [
      component(publicName, { Configs: [config('Vehicles', { QuantityLimit: 1000, TotalQuantityLimit: 0 })], ...extraProps }),
      component(reserveName),
    ]))
  }
  depot('Structures/BPStorageFacility')
  depot('Structures/BPSeaport', { bAllowWaterVehicles: true })
  depot('Structures/Air/BPAircraftDepot', { bAllowAirVehicles: true })
  set('Data/BPVehicleDynamicData', table({ Land: {}, Plane: {}, Boat: {}, Float: {}, Disabled: {},
    Filtered: { ItemHolderCapacity: 3, ItemSlotFilters: [{ CodeName: 'One', ExtraCodeNames: ['Two'], StackLimit: 20 }] },
  }))
  set('Data/BPAirDynamicData', table({ Plane: {} }))
  set('Data/BPShipDynamicData', table({ Boat: {}, Plane: {} }))
  set('Data/BPItemProfileTable', [{ Name: 'Default__P', Properties: { ItemProfileTable: [
    { Key: 'EItemProfileType::Resource', Value: { bIsConvertibleToCrate: true, bIsCratable: true } },
    { Key: 'EItemProfileType::Gear', Value: { bIsConvertibleToCrate: false, bIsCratable: true, bIsStockpilable: true } },
  ] } }])
  return { set, resolveRef }
}

const inspect = (lookup, name, itemType, data = blueprint(name, {})) => lookup(data, { codeName: name, itemType })

describe('stockpile detail extraction', () => {
  it('matches uncrated vehicle medium to the three typed public depot configs', () => {
    const lookup = makeStockpileLookup(fixture())
    expect(inspect(lookup, 'Land', 'vehicle').vehicleStockpile.publicDepots).toEqual(['StorageFacility', 'Seaport', 'AircraftDepot'])
    expect(inspect(lookup, 'plane', 'vehicle').vehicleStockpile.publicDepots).toEqual(['AircraftDepot'])
    expect(inspect(lookup, 'Boat', 'vehicle').vehicleStockpile.publicDepots).toEqual(['Seaport'])
    const path = 'Vehicles/Float'
    const float = blueprint(path, { CharacterMovement: reference(path, 'CharMoveComp', 2) }, [
      { Name: 'CharMoveComp', Properties: { MaxWalkSpeed: 0, MaxSwimSpeed: 750 } },
    ])
    expect(inspect(lookup, 'Float', 'vehicle', float).vehicleStockpile.publicDepots).toEqual(['Seaport'])
  })

  it('honors inherited prohibitions and does not derive private admission from the vehicle reserve flag', () => {
    const game = fixture()
    const parent = 'Vehicles/Parent'
    game.set(parent, blueprint(parent, { bIsStockpilable: false, bIsReserveStockpiled: true }))
    const lookup = makeStockpileLookup(game)
    expect(inspect(lookup, 'Disabled', 'vehicle', blueprint('Vehicles/Child', {}, [], reference(parent, 'BP_C', 0))))
      .toEqual({ vehicleStockpile: { publicDepots: [], reserveFlag: true } })
    expect(inspect(lookup, 'Land', 'vehicle', blueprint('Vehicles/Child', {}, [], reference('Missing', 'BP_C', 0))))
      .toEqual({})
  })

  it('keeps packing separate from factory crating and loose-item stockpiling', () => {
    const lookup = makeStockpileLookup(fixture())
    const resource = { ItemProfileType: 'EItemProfileType::Resource' }
    const inspectItem = props => inspect(lookup, 'Item', 'item', blueprint('Items/Item', props))
    expect(inspectItem(resource)).toEqual({ cratePacking: { convertible: true, reservableWhenPacked: false } })
    expect(inspectItem({ ...resource, bIsReservableWhenCrated: true })).toEqual({ cratePacking: { convertible: true, reservableWhenPacked: true } })
    expect(inspectItem({ ItemProfileType: 'EItemProfileType::Gear' })).toEqual({ cratePacking: { convertible: false } })
  })

  it('preserves typed component constraints, without treating holds or filtered slots as depots', () => {
    const lookup = makeStockpileLookup(fixture())
    const path = 'Vehicles/Filtered', name = 'GenericStockpileComponent'
    const vehicle = blueprint(path, { [name]: reference(path, name, 2) }, [
      component(name, { bAreCratesDisassembled: true, Configs: [config('ReservableItemCrates', {
        QuantityLimit: 32000, TotalQuantityLimit: 16, ValidEntriesOverride: ['Three'],
      })] }),
    ])
    const details = inspect(lookup, 'Filtered', 'vehicle', vehicle)
    expect(details.cargoSlotFilters).toEqual([{ slot: 1, allowedItems: ['One', 'Two'], stackLimit: 20 }])
    expect(details.stockpileComponents).toEqual([{ name, type: name, disassembledCrates: true,
      configs: [{ type: 'ReservableItemCrates', perEntryLimit: 32000, totalLimit: 16, validEntries: ['Three'] }],
    }])
    expect(details.vehicleStockpile.publicDepots).toHaveLength(3)
  })
})
