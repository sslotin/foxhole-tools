import { expect, it } from 'vitest'
import { structureDetailRows } from './structure-detail-rows.mjs'

function rowsFor(metadata) {
  const rows = []
  structureDetailRows(metadata, (...args) => rows.push(args))
  return rows
}

it('formats verified player-facing values without replacing the intact rows or publishing raw flags', () => {
  expect(rowsFor({
    structureData: { maxHealth: 3000, storedItemCapacity: 15 },
    huskData: { codeName: 'StructureDestroyed', maxHealth: 4500, armourType: 'Tier2Structure', decayStartHours: 36, decayDurationHours: 24 },
    mapIntelType: 'Facility', validBuildTools: ['Hammer', 'ConstructionEquipment'], validBuildToolsMask: 33,
    powerGrid: { powerDeltaKw: -1250, maxConnections: 1 }, liquidStorage: [{ codeName: 'Oil', capacityLiters: 5000 }],
  })).toEqual([
    ['Husk HP', '4,500', 'huskData.maxHealth'],
    ['Husk armour', 'Tier 2 Structure', 'huskData.armourType'],
    ['Husk decay starts', '36 h', 'huskData.decayStartHours'],
    ['Husk decay duration', '24 h', 'huskData.decayDurationHours'],
    ['Build tool flags', 'Hammer, Construction Equipment', 'validBuildTools'],
    ['Map intel type', 'Facility', 'mapIntelType'],
    ['Base power draw', '1.25 MW', 'powerGrid.powerDeltaKw'],
    ['Max. power connections', '1', 'powerGrid.maxConnections'],
    ['Liquid tank (5,000 L)', 'Oil', 'liquidStorage', 'Oil'],
  ])
})

it('converts Unreal centimeters and the half-angle and keeps independent intel ranges separate', () => {
  expect(rowsFor({
    mapIntelTargets: ['Air'], detectionRadius: 33000, halfDetectionAngle: 40,
    listeningRadiusMin: 15000, listeningRadiusMax: 40000,
    maintenance: { maxRange: 10000, stockpileCapacity: 32000 },
  })).toEqual([
    ['Intel targets', 'Air', 'mapIntelTargets'],
    ['Detection radius', '330 m', 'detectionRadius'],
    ['Detection arc', '80°', 'halfDetectionAngle'],
    ['Min. listening radius', '150 m', 'listeningRadiusMin'],
    ['Max. listening radius', '400 m', 'listeningRadiusMax'],
    ['Max. maintenance range', '100 m', 'maintenance.maxRange'],
    ['Maintenance supply capacity', '32,000', 'maintenance.stockpileCapacity'],
  ])
  expect(rowsFor({ validBuildToolsMask: 128, mapIntelType: 'None', huskData: { decayDurationHours: 0 } })).toEqual([])
})
