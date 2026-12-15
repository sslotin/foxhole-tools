// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { h } from 'vue'
import { afterEach, expect, it } from 'vitest'
import FacDesired from './FacDesired.vue'
import FacilityCalc from './FacilityCalc.vue'
import { calculatorKey, loadCalculatorPreview, serializeCalculatorState } from '../facility-calc/store.mjs'
import { MAX_TARGET_QTY } from '../facility-calc/state.mjs'

let wrapper
afterEach(() => wrapper?.unmount())

function mountPlan(choices = {}, withEditor = false) {
  const state = loadCalculatorPreview({ version: 1, desired: [{ codeName: 'MaintenanceSupplies', qty: 1 }], ...choices })
  wrapper = mount({ render: () => h('div', [withEditor && h(FacDesired), h(FacilityCalc)]) }, {
    global: { provide: { [calculatorKey]: state } },
  })
  return { w: wrapper, state }
}

it('uses the same whole quantity in the editor, plan and shared state', async () => {
  const { w, state } = mountPlan({}, true)
  const input = w.get('input.qty-input')
  await input.setValue('2e0')
  expect(state.desired[0].qty).toBe(2)
  // Preserve the draft notation so the user can continue typing the exponent.
  expect(input.element.value).toBe('2e0')
  await input.setValue('2e03')
  expect(state.desired[0].qty).toBe(2000)
  const metal = w.get('.input-row[data-res="Metal"]')
  expect(metal.get('.qty').text()).toBe('15000')
  expect(metal.get('.ship').text()).toBe('3rc')
  expect(serializeCalculatorState(state)).toMatchObject({ desired: [{ codeName: 'MaintenanceSupplies', qty: 2000 }], energyImported: true })
  await input.trigger('blur')
  expect(input.element.value).toBe('2000')
})

it('ignores invalid edits and restores the last valid quantity on blur', async () => {
  const { w, state } = mountPlan({}, true)
  const input = w.get('input.qty-input')
  await input.setValue('')
  await input.trigger('blur')
  expect(input.element.value).toBe('1')
  await input.setValue('10')
  for (const invalid of ['', '0', '-1', '1.5', String(MAX_TARGET_QTY + 1)]) {
    await input.setValue(invalid)
    expect(state.desired[0].qty).toBe(10)
    expect(w.get('.input-row[data-res="Metal"] .qty').text()).toBe('75')
    await input.trigger('blur')
    expect(input.element.value).toBe('10')
  }
  await input.setValue(String(MAX_TARGET_QTY))
  expect(state.desired[0].qty).toBe(MAX_TARGET_QTY)
})

it('imports a pinned basic resource when its intermediate row is clicked', async () => {
  const { w, state } = mountPlan()
  await w.get('.input-row[data-res="Metal"]').trigger('mouseenter')
  const excavator = w.findAll('.recipe-row').find(row => row.get('.fac-label').text().startsWith('Excavator'))
  expect(excavator.classes()).not.toContain('active')
  await excavator.trigger('click')
  expect(excavator.classes()).toContain('active')
  await w.get('.inter-row[data-res="Metal"]').trigger('click')
  expect(state.selectedRecipes.Metal).toBeUndefined()
  expect(excavator.classes()).not.toContain('active')
  expect(w.get('.input-row[data-res="Metal"] .qty').text()).toBe('8')
})

it('can produce a basic resource explicitly imported in a shared plan', async () => {
  const { w, state } = mountPlan({ imported: ['Metal'], skipAutoImport: ['Metal'] })
  await w.get('.input-row[data-res="Metal"]').trigger('click')
  expect(state.imported).not.toContain('Metal')
  expect(w.get('.inter-row[data-res="Metal"] .qty').text()).toBe('8')
})

it('switches between same-building power recipes and returns to imported MWh', async () => {
  const { w, state } = mountPlan()
  const imported = () => w.get('.input-row[data-res="Energy"]')
  await imported().trigger('mouseenter')
  expect(imported().get('.fac-item .nm').text()).toBe('MWh')
  const [oil, coal] = w.findAll('.recipe-row').filter(row => row.get('.fac-label').text() === 'Sulfuric Reactor')
  await oil.trigger('click')
  expect(oil.classes()).toContain('active')
  expect(coal.classes()).not.toContain('active')
  await coal.trigger('click')
  expect(oil.classes()).not.toContain('active')
  expect(coal.classes()).toContain('active')
  const produced = w.get('.inter-row[data-res="Energy"]')
  expect(produced.get('.fac-item .nm').text()).toBe('MWh')
  expect(produced.find('.recipe-anno [data-res="Water"]').exists()).toBe(true)
  await coal.trigger('click')
  expect(state.energyImported).toBe(true)
  expect(state.selectedRecipes.Energy).toBeUndefined()
  expect(imported().get('.qty').text()).toBe('<0.1')
})
