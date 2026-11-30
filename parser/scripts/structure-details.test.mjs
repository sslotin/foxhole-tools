import { describe, expect, it } from 'vitest'
import { structureDetails } from './structure-details.mjs'

const ref = ObjectPath => ({ ObjectPath })
const pkg = (name, Properties, parent, components = []) => [
  { Type: 'BlueprintGeneratedClass', Name: name, SuperStruct: parent && ref(parent) },
  { Type: name, Name: `Default__${name}`, Package: name, Properties },
  ...components,
]

function dependencies(packages = {}, structureData = {}) {
  const resolveRef = path => packages[path.split('.')[0]] ?? null
  function collectProperties(data, keys) {
    const [cls, defaults] = data
    const parent = cls.SuperStruct && resolveRef(cls.SuperStruct.ObjectPath)
    const out = parent ? collectProperties(parent, keys) : {}
    for (const key of keys) {
      if (Object.hasOwn(defaults.Properties, key)) out[key] = defaults.Properties[key]
    }
    return out
  }
  return { resolveRef, collectProperties, structureData }
}

const component = (Type, Properties) => ({ Type, Properties })

describe('structureDetails', () => {
  it('joins the referenced (possibly shared) husk class and inherited armour without replacing intact stats', () => {
    const ruinBase = pkg('RuinBase', { ArmourType: 'EArmourType::Trench' })
    const ruin = pkg('Ruin', { CodeName: 'RuinCode', UpgradeStructureCodeName: 'OtherBunker' }, 'RuinBase.0')
    const normal = pkg('Tower', { CodeName: 'Tower', BaseStructureClass: ref('Ruin.0') })
    const rows = {
      Tower: { MaxHealth: 100 },
      ruincode: { MaxHealth: 150, DecayStartHours: 0, DecayDurationHours: 24 },
    }
    expect(structureDetails(normal, dependencies({ Ruin: ruin, RuinBase: ruinBase }, rows))).toEqual({
      huskData: { codeName: 'RuinCode', maxHealth: 150, decayStartHours: 0, decayDurationHours: 24, armourType: 'Trench' },
    })
  })

  it('omits husks with dangling, self-referencing, or ambiguous class-to-table links', () => {
    const normal = pkg('Tower', { CodeName: 'Tower', BaseStructureClass: ref('Ruin.0') })
    const sameCode = pkg('Ruin', { CodeName: 'tower' })
    const rareCode = pkg('Ruin', { CodeName: 'ruinCode' })
    expect(structureDetails(normal, dependencies())).toEqual({})
    expect(structureDetails(normal, dependencies({ Ruin: sameCode }, { Tower: { MaxHealth: 10 } }))).toEqual({})
    expect(structureDetails(normal, dependencies({ Ruin: rareCode }, { RuinCode: {}, RUINCODE: {} }))).toEqual({})
  })

  it('keeps the full build mask and decodes only verified individual flags', () => {
    const base = pkg('Base', { ValidBuildTools: 512 | 4 | 16 })
    const child = pkg('Child', {}, 'Base.0')
    expect(structureDetails(child, dependencies({ Base: base }))).toEqual({
      validBuildToolsMask: 532, validBuildTools: ['Material', 'AdvancedVehicle'],
    })
    expect(structureDetails(pkg('Child', { ValidBuildTools: 0 }, 'Base.0'), dependencies({ Base: base })))
      .toEqual({ validBuildToolsMask: 0 })
  })

  it('resolves the inherited detector component, not an unrelated child component, and keeps listening ranges distinct', () => {
    const source = component('MapIntelligenceSourceComponent', { DetectionRadius: 24000, HalfDetectionAngle: 40, ContainerFlags: 3 })
    const decoy = component('MapIntelligenceSourceComponent', { DetectionRadius: 123 })
    const base = pkg('Base', { MapIntelligenceSource: ref('Base.3'), MapIntelligenceType: 'EMapIntelligenceType::Defense' }, null, [decoy, source])
    const child = pkg('Child', {
      ListeningRadiusMin: 15000, ListeningRadiusMax: 40000, ListeningAreaComponent: ref('Child.3'),
    }, 'Base.0', [decoy, component('ListeningAreaComponent', { ListeningRadius: 10000 })])
    expect(structureDetails(child, dependencies({ Base: base }))).toEqual({
      mapIntelType: 'Defense', detectionRadius: 24000, halfDetectionAngle: 40,
      listeningRadiusMin: 15000, listeningRadiusMax: 40000, listeningRadius: 10000,
      mapIntelContainerFlags: 3, mapIntelTargets: ['Ground', 'Air'],
    })
    const wrongSlot = pkg('Child', { MapIntelligenceSourceComponent: ref('Child.2'), DetectionRadius: 0 }, null, [component('OtherType', source.Properties)])
    expect(structureDetails(wrongSlot, dependencies())).toEqual({ detectionRadius: 0 })
  })

  it('extracts exact facility power, liquid tanks and dedicated maintenance capacity without inventing defaults', () => {
    const stockpile = component('GenericStockpileComponent', { Configs: [{
      Type: 'EStockpileEntryType::Items', QuantityLimit: 32000, TotalQuantityLimit: 10000, ValidEntriesOverride: ['MaintenanceSupplies'],
    }] })
    const tunnel = pkg('Tunnel', { GenericStockpileComponent: ref('Tunnel.2'), MaxRange: 10000, DecaySupplyDrain: 0 }, null, [stockpile])
    const facility = pkg('Facility', { PowerGridInfo: { PowerDelta: -1250, MaxConnections: 1 }, FuelTanks: [
      { FuelItemCodeName: 'Oil', FuelCapacity: 5000 }, { FuelItemCodeName: 'Water', FuelCapacity: 1000 }, { FuelItemCodeName: 'None', FuelCapacity: 10 },
    ] })
    expect(structureDetails(tunnel, dependencies())).toEqual({ maintenance: { maxRange: 10000, decaySupplyDrain: 0, stockpileCapacity: 10000 } })
    expect(structureDetails(facility, dependencies())).toEqual({
      powerGrid: { powerDeltaKw: -1250, maxConnections: 1 },
      liquidStorage: [{ codeName: 'Oil', capacityLiters: 5000 }, { codeName: 'Water', capacityLiters: 1000 }],
    })
    expect(structureDetails(pkg('Well', { PowerGridInfo: { MaxConnections: 1 }, MaxRange: 5000 }), dependencies()))
      .toEqual({ powerGrid: { maxConnections: 1 } })
  })
})
