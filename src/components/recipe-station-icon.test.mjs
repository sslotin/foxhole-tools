// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { afterEach, expect, it } from 'vitest'
import { calculatorKey, loadCalculatorPreview } from '../facility-calc/store.mjs'
import FacilityCalc from './FacilityCalc.vue'
import ItemDetail from './ItemDetail.vue'

const mpfIcon = '/map/site-icons/MapIconMassProductionFactory.png'
const factoryIcon = '/icons/Factory.png'
let view
afterEach(() => view?.unmount())

function catalogIcon(section, label) {
  const row = view.findAll(`.section-target[id$="-${section}"] .recipe-row`)
    .find(row => row.get('.fac-label').text() === label)
  return row?.get('.fac-icon').attributes('src')
}

it('distinguishes Factory and Mass Production Factory on item recipe cards', async () => {
  view = mount(ItemDetail, { props: { codeName: 'RifleAmmo' } })
  expect(catalogIcon('production', 'Factory')).toBe(factoryIcon)
  expect(catalogIcon('production', 'Mass Production Factory')).toBe(mpfIcon)

  await view.setProps({ codeName: 'TruckW' })
  expect(catalogIcon('production', 'Garage')).toBe('/icons/MapIconVehicle.png')
  expect(catalogIcon('production', 'Mass Production Factory')).toBe(mpfIcon)
})

it('uses the Mass Production Factory icon on its building production cards', () => {
  view = mount(ItemDetail, { props: { codeName: 'MassProduction' } })
  expect(catalogIcon('buildingRecipes', 'Mass Production Factory')).toBe(mpfIcon)
})

it('uses the same station icon in the recipe picker and facilities summary', () => {
  const state = loadCalculatorPreview({ version: 1,
    desired: [{ codeName: 'RifleAmmo', qty: 360 }],
    selectedRecipes: { RifleAmmo: 'MassProduction::0' },
  })
  view = mount(FacilityCalc, { global: { provide: { [calculatorKey]: state } } })
  const icon = (row, key) => view.get(`${row} .fac-icon[data-item-code="${key}"]`).attributes('src')
  expect(icon('.recipe-row', 'Factory')).toBe(factoryIcon)
  expect(icon('.recipe-row', 'MassProduction')).toBe(mpfIcon)
  expect(icon('.power-row', 'MassProduction')).toBe(mpfIcon)
})
