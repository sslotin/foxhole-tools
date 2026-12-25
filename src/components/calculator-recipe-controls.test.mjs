// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { h } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import FacilityCalc from './FacilityCalc.vue'
import FacDesired from './FacDesired.vue'
import { addDesired, calculatorKey, loadCalculatorPreview, serializeCalculatorState } from '../facility-calc/store.mjs'

let wrapper
afterEach(() => { wrapper?.unmount(); vi.restoreAllMocks() })

function mountPlan(choices = {}) {
  const state = loadCalculatorPreview({ version: 1, desired: [
    { codeName: 'MaintenanceSupplies', qty: 2000 },
    { codeName: 'FacilityMaterials3', qty: 8 },
  ], ...choices })
  wrapper = mount({ render: () => h('div', [h(FacDesired), h(FacilityCalc)]) }, {
    attachTo: document.body,
    global: { provide: { [calculatorKey]: state } },
  })
  return { w: wrapper, state }
}

it('offers resource recipes without hovering or first changing an explicit import', async () => {
  const { w, state } = mountPlan({ imported: ['Metal'], skipAutoImport: ['Metal'] })
  const importRow = () => w.get('button.input-row[data-res="Metal"]')
  const quantity = importRow().get('.qty').text()
  await importRow().trigger('focus')
  expect(importRow().get('.qty').text()).toBe(quantity)
  expect(w.get('.group-label').text()).toBe('Salvage')
  const excavator = w.findAll('button.recipe-row').find(row => row.get('.fac-label').text().startsWith('Excavator'))
  expect(excavator.attributes('aria-pressed')).toBe('false')
  await excavator.trigger('click')
  expect(excavator.attributes('aria-pressed')).toBe('true')
  expect(w.get('button.inter-row[data-res="Metal"] .qty').text()).toBe(quantity)
  expect(serializeCalculatorState(state).selectedRecipes.Metal).toBeTruthy()
  await excavator.trigger('click')
  expect(importRow().get('.qty').text()).toBe(quantity)
  expect(serializeCalculatorState(state).selectedRecipes.Metal).toBeUndefined()
  await w.get('.fac-calc').trigger('mouseleave')
  expect(w.findAll('.group-label').map(label => label.text())).toEqual(['Maintenance Supplies', 'Steel Construction Materials'])
})

it('returns Escape to the ingredient button without reopening its recipes', async () => {
  const { w } = mountPlan({ desired: [{ codeName: 'RifleAmmo', qty: 1 }] })
  const material = w.get('button[data-res="Cloth"]')
  material.element.focus()
  await w.vm.$nextTick()
  expect(w.get('.group-label').text()).toBe('Basic Materials')
  const option = w.get('button.recipe-row')
  option.element.focus()
  await option.trigger('keydown', { key: 'Escape' })
  expect(document.activeElement).toBe(material.element)
  const target = w.get('button.recipe-row')
  expect(target.find('.io-outputs [data-res="RifleAmmo"]').exists()).toBe(true)
  target.element.focus()
  await target.trigger('keydown', { key: 'Escape' })
  expect(document.activeElement).toBe(target.element)
})

it('switches energy recipes on focus and clears the view after removing the last target', async () => {
  const { w, state } = mountPlan()
  await w.get('.input-row[data-res="Energy"]').trigger('focus')
  expect(w.get('.group-label').text()).toBe('Energy')
  const plant = w.findAll('button.recipe-row').find(row => row.get('.fac-label').text() === 'Sulfuric Reactor')
  await plant.trigger('click')
  expect(state.energyImported).toBe(false)
  expect(w.get('button.inter-row[data-res="Energy"] .nm').text()).toBe('MWh')
  await w.get('button[aria-label="Remove Steel Construction Materials"]').trigger('click')
  expect(w.get('.group-label').text()).toBe('Energy')
  expect(plant.attributes('aria-pressed')).toBe('true')
  await w.get('button[aria-label="Remove Maintenance Supplies"]').trigger('click')
  expect(w.find('.fc-layout').exists()).toBe(false)
  expect(state.energyImported).toBe(true)
  addDesired('MaintenanceSupplies', 10, state)
  await w.vm.$nextTick()
  expect(w.get('.group-label').text()).toBe('Maintenance Supplies')
  expect(w.get('button.input-row[data-res="Energy"] .nm').text()).toBe('MWh')
})
