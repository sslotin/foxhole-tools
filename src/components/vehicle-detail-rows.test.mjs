import { expect, it } from 'vitest'
import { vehicleDetailRows } from './vehicle-detail-rows.mjs'

it('renders nominal, direct, strength and cost rows with the standard push protocol', () => {
  const rows = []
  vehicleDetailRows({
    vehicleData: { tankArmour: 10000, tankArmourMinPenetrationChance: 0.33, fuelCapacity: 100 },
    maxPenetrationChance: 0.67,
    vehicleSpeed: { road: 10, offRoad: 3.5, water: 6, basis: {
      road: { estimated: true }, offRoad: { estimated: true }, water: { source: 'MaxSwimSpeed' },
    } },
    vehicleProfile: { canTriggerMine: false, canTriggerInfantryMine: true, canTriggerWaterMine: true },
    vehicleFuel: { codeName: 'Coal', perMinute: 6 },
    subsystemDisableChances: { Track: 0.3, Turret2: 0.2, Turret4: 0 },
    tierCost: [{ codeName: 'Cloth', quantity: 12, displayName: 'Basic Materials' }],
  }, (...row) => rows.push(row))
  const items = [{ code: 'Cloth', qty: 12, name: 'Basic Materials' }]
  expect(rows).toContainEqual(['Tier upgrade cost', items, 'tierCost', items])
  expect(rows).toContainEqual(['Min/Max Pen Chance', '33% / 67%', 'maxPenetrationChance'])
  expect(rows).toContainEqual(['Tracks disable chance', '30%', 'subsystemDisableChances.Track'])
  expect(rows).toContainEqual(['Turret 2 disable chance', '20%', 'subsystemDisableChances.Turret2'])
  expect(rows).toContainEqual(['Trigger Mines', 'Infantry, Water', 'vehicleProfile'])
  expect(rows).toContainEqual(['Base fuel use', '6 Coal/min', 'vehicleFuel.perMinute'])
  expect(rows).toContainEqual(['Water Speed', '6.00 m/s', 'vehicleSpeed.water'])
  expect(rows).toContainEqual(['Road speed', expect.stringMatching(/^≈10\.00 m\/s \(nominal;/), 'vehicleSpeed.road'])
  expect(rows).toContainEqual(['Off-road Speed', expect.stringContaining('road × surface factor'), 'vehicleSpeed.offRoad'])
  expect(rows.some(([label]) => label.startsWith('Turret 4'))).toBe(false)
})
