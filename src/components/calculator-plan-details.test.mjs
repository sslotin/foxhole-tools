// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { h, nextTick } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { calculatorKey, loadCalculatorPreview, serializeCalculatorState } from '../facility-calc/store.mjs'
import FacDesired from './FacDesired.vue'
import FacilityCalc from './FacilityCalc.vue'

let view
afterEach(() => { view.unmount(); vi.restoreAllMocks() })

function mountPlan () {
  const state = loadCalculatorPreview({ version: 1, desired: [
    { codeName: 'MaintenanceSupplies', qty: 2000 },
    { codeName: 'FacilityMaterials3', qty: 8 },
    { codeName: 'LargeShipBattleshipW', qty: 1 },
  ] })
  view = mount({ render: () => h('div', [h(FacDesired), h(FacilityCalc)]) }, {
    attachTo: document.body,
    global: { provide: { [calculatorKey]: state } },
  })
  return state
}

it('keeps ingredient names and power assumptions on the compact chain', async () => {
  const state = mountPlan()
  await view.get('[data-res="Energy"].input-row').trigger('mouseenter')
  const before = serializeCalculatorState(state)
  const summary = view.get('.summary')
  expect(summary.find('h3').exists()).toBe(false)
  for (const cell of summary.findAll('.mod-cost')) {
    expect(cell.get('img').attributes('alt')).toBe(cell.attributes('title'))
    expect(cell.text()).not.toContain(cell.attributes('title'))
  }
  const icon = view.get('.recipe-anno [data-res="FacilityMaterials2"] img')
  expect(icon.attributes('alt')).toBe('Processed Construction Materials')
  expect(view.find('.detail-note').exists()).toBe(false)
  expect(view.get('.power-chip img').attributes('alt')).toBe('Generates')
  expect(view.get('.power-chip').attributes('title')).toContain('one cycle generates')
  expect(view.get('.power-list .pw').attributes('title')).toContain('of energy to complete the batch')
  expect(serializeCalculatorState(state)).toEqual(before)
})

it('keeps focus with moved resources and a surviving quantity after keyboard removal', async () => {
  mountPlan()
  for (const code of ['Energy', 'Metal']) {
    const row = () => view.get(`button[data-res="${code}"]`)
    row().element.focus()
    for (const expected of ['inter-row', 'input-row']) {
      await row().trigger('click')
      expect(row().classes()).toContain(expected)
      expect(document.activeElement).toBe(row().element)
    }
  }
  const remove = view.findAll('.rm')[1]
  remove.element.focus()
  await remove.trigger('click')
  expect(document.activeElement).toBe(view.findAll('.qty-input')[1].element)
})

it('anchors the tapped recipe when the stacked totals grow above it', async () => {
  const state = mountPlan()
  const panel = view.get('.fc-right').element
  panel.style.overflowY = 'visible'
  const scroll = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
  await view.get('.input-row[data-res="Energy"]').trigger('focus')
  const plant = view.get('button.recipe-row')
  vi.spyOn(plant.element, 'getBoundingClientRect').mockImplementation(() => ({ top: state.energyImported ? 90 : 320 }))
  await plant.trigger('click')
  expect(scroll).toHaveBeenCalledWith(0, 230)
})

it('restores a long target list after inspecting an ingredient', async () => {
  mountPlan()
  const panel = view.get('.fc-right').element
  panel.style.overflowY = 'auto'
  panel.scrollTop = 470
  const energy = view.get('.input-row[data-res="Energy"]')
  await energy.trigger('mouseenter')
  await nextTick()
  expect(panel.scrollTop).toBe(0)
  await view.get('.fac-calc').trigger('mouseleave')
  await nextTick()
  expect(panel.scrollTop).toBe(470)
})
