// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { h, nextTick } from 'vue'
import { afterEach, expect, it } from 'vitest'
import FacDesired from './FacDesired.vue'
import FacilityCalc from './FacilityCalc.vue'
import { addDesired, calculatorKey, loadCalculatorPreview, serializeCalculatorState } from '../facility-calc/store.mjs'
import { MAX_TARGET_QTY, resolveCalculator } from '../facility-calc/state.mjs'

let wrapper
afterEach(() => wrapper?.unmount())

function mountPlan(choices = {}, withEditor = false) {
  const state = loadCalculatorPreview({ version: 1, desired: [{ codeName: 'MaintenanceSupplies', qty: 1 }], ...choices })
  wrapper = mount({ render: () => h('div', [withEditor && h(FacDesired), h(FacilityCalc)]) }, {
    global: { provide: { [calculatorKey]: state } },
  })
  return { w: wrapper, state }
}

it('offers crate units only for multi-item crates and defaults artillery to rounds', async () => {
  const { w, state } = mountPlan({ desired: [] }, true)
  const codes = ['RifleAmmo', 'LightArtilleryAmmo', 'HeavyArtilleryAmmo', 'LRArtilleryAmmo', 'Diesel', 'TruckW', 'MediumTankC', 'ShippingContainer']
  for (const code of codes) addDesired(code, undefined, state)
  await nextTick()
  const rows = w.findAll('.pin-row')
  expect(rows.map(r => r.get('input').element.value)).toEqual(codes.map(() => '1'))
  expect(w.findAll('.crate-toggle')).toHaveLength(3)
  expect(rows.slice(0, 3).map(r => r.get('.crate-toggle').attributes('aria-pressed'))).toEqual(['true', 'false', 'false'])
  const shell = rows[1]
  await shell.get('input').setValue('7')
  const before = resolveCalculator(state).raw.HeavyExplosive
  await shell.get('.crate-toggle').trigger('click')
  expect(shell.get('input').element.value).toBe('7')
  expect(shell.get('.crate-toggle').attributes('title')).toContain('35 items')
  expect(resolveCalculator(state).raw.HeavyExplosive - before).toBe(56)
  await shell.get('.crate-toggle').trigger('click')
  expect(resolveCalculator(state).raw.HeavyExplosive).toBe(before)
})

it('ignores a crate flag on vehicles and structures even when supplied by a share', () => {
  const desired = ['MediumTankC', 'ShippingContainer'].map(codeName => ({ codeName, qty: 3 }))
  const state = loadCalculatorPreview({ version: 1, desired: desired.map(t => ({ ...t, inCrates: true })) })
  expect(state.desired).toEqual(desired)
})

it('converts whole pieces back to native crate recipes and preserves legacy share quantities', async () => {
  const { w, state } = mountPlan({ desired: [] }, true)
  addDesired('ATRifleAmmo', undefined, state)
  await nextTick()
  const legacy = loadCalculatorPreview({ version: 1, desired: [{ codeName:'ATRifleAmmo', qty:1 }] })
  const cost = resolveCalculator(legacy).raw
  expect(resolveCalculator(state).raw).toEqual(cost)
  await w.get('.crate-toggle').trigger('click')
  expect(w.get('input').element.value).toBe('1')
  expect(resolveCalculator(state).raw.Metal).toBeCloseTo(cost.Metal / 10)
  await w.get('input').setValue('5')
  expect(resolveCalculator(state).raw.Metal).toBeCloseTo(cost.Metal / 2)
  const share = loadCalculatorPreview(serializeCalculatorState(state))
  expect(share.desired).toEqual([{ codeName:'ATRifleAmmo', qty:5, inCrates:false }])
  expect(resolveCalculator(share).raw).toEqual(resolveCalculator(state).raw)
  wrapper.unmount()
  wrapper = mount(FacilityCalc, { props: { readonly: true }, global: { provide: { [calculatorKey]: share } } })
  expect(wrapper.get('.products .qty').text()).toBe('5')
  share.desired[0].inCrates = true
  await nextTick()
  expect(wrapper.get('.products .qty').text()).toBe('5c')
  expect(resolveCalculator(share).raw.Metal).toBeCloseTo(cost.Metal * 5)
})

it('cross-highlights shared products and recipe outputs in either direction', async () => {
  const share = loadCalculatorPreview({ version: 1, desired: [{ codeName: 'RifleAmmo', qty: 1 }] })
  wrapper = mount(FacilityCalc, { props: { readonly: true }, global: { provide: { [calculatorKey]: share } } })
  const product = wrapper.get('.products .fac-item')
  const output = wrapper.get('.io-outputs [data-res="RifleAmmo"]')
  for (const chip of [product, output]) {
    await chip.get('img').trigger('mouseover')
    expect(product.classes()).toContain('hl-input')
    expect(output.classes()).toContain('hl-input')
    await wrapper.trigger('mouseleave')
    expect(wrapper.find('.hl-input').exists()).toBe(false)
  }
})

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
