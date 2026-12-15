import { expect, it } from 'vitest'
import { legacyOption, legacyOptions, stationRecipes, refineryYield } from './legacy.mjs'

it('uses actual Factory queue membership, crate size and base time', () => {
  expect(legacyOption('factory', 'FacilityMaterials1')).toBeUndefined()
  expect(legacyOption('factory', 'RifleAmmo')).toMatchObject({
    crates: 1, output: 40, seconds: 50, inputs: [{ codeName: 'Cloth', quantity: 80 }],
  })
})

it('keeps MPF base costs and work separate from delivery bonuses and charged materials', () => {
  expect(legacyOption('mpf', 'TruckW')).toMatchObject({ crates: 5, output: 15, seconds: 75000, inputs: [{ codeName: 'Cloth', quantity: 1500 }] })
  expect(legacyOption('mpf', 'MediumTankC')).toMatchObject({ crates: 5, output: 25, seconds: 101250, inputs: [{ codeName: 'Wood', quantity: 2025 }] })
  const rifle = legacyOption('mpf', 'RifleAmmo')
  expect(rifle).toMatchObject({ crates: 9, output: 360, inputs: [{ codeName: 'Cloth', quantity: 720 }] })
  expect(rifle.discounted[0].quantity).toBe(440)
  expect(rifle.seconds).toBe(4500)
  expect(rifle.timing).toContain('not the queue completion time')
  expect(legacyOption('mpf', 'RelicTruck')).toBeUndefined()
})

it('truncates the running MPF cost after every discount for both order sizes', () => {
  // 375 per pack: 1875 → 1837 → 1762 → 1649 → 1499 → 1311, not 1312.5.
  const crane = stationRecipes('Crane').find(r => r.facilityKey === 'MassProduction')
  expect(crane.inputs).toEqual([{ codeName: 'Cloth', quantity: 1311 }])
  for (const { inputs, discounted, crates } of legacyOptions('mpf')) {
    // Independent integer calculation for U68's 10% steps capped at 50%.
    const expected = inputs.map(({ codeName, quantity }) => {
      let cost = quantity
      for (let i = 1; i <= crates; i++) cost -= Math.ceil(quantity * Math.min(i, 5) / (10 * crates))
      return { codeName, quantity: cost }
    })
    expect(discounted).toEqual(expected)
  }
})

it('estimates refinery output from the authored yield but never treats speed as a duration', () => {
  const row = legacyOption('refinery', 'Metal:Cloth')
  expect(row.queue).toMatchObject({ yieldModifier: 0.5, speedModifier: 250 })
  expect(row.seconds).toBeUndefined()
  expect(row.inputs).toBeUndefined()
  expect(refineryYield(row.queue, 400)).toBe(200)
  expect(refineryYield(row.queue, 0)).toBe(null)
  expect(refineryYield({}, 400)).toBe(null)
  expect(legacyOptions('refinery')).toHaveLength(10)
  expect(legacyOption('yard', 'ShippingContainer')).toMatchObject({ output: 1, inputs: [{ codeName: 'Cloth', quantity: 100 }] })
  expect(legacyOption('garage', 'Freighter')).toBeUndefined()
  expect(legacyOption('garage', 'TruckW')).toMatchObject({ output: 1, inputs: [{ codeName: 'Cloth', quantity: 100 }] })
})

it('adapts products to common recipe channels without changing the order quantities', () => {
  expect(stationRecipes('RifleAmmo').map(r => r.outputs[0].quantity)).toEqual([40, 360])
  expect(stationRecipes('ATRifleAmmo').map(r => r.outputs[0].quantity)).toEqual([1, 9])
  expect(stationRecipes('MediumTankC').find(r => r.facilityKey === 'MassProduction').outputs[0].quantity).toBe(25)
  expect(stationRecipes('TruckW').map(r => r.outputs[0].quantity)).toEqual([1, 15])
  expect(stationRecipes('Cloth')[0].inputs).toEqual([{ codeName: 'Metal', quantity: 1 }])
  expect(stationRecipes('Cloth')[0].outputs[0].quantity).toBe(0.5)
  expect(stationRecipes('AbandonedWard')).toEqual([])
})
