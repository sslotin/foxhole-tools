// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { DOMWrapper, enableAutoUnmount, mount } from '@vue/test-utils'
import ReportWorkspace from '../reports/ReportWorkspace.vue'
import { PROFILE_KEY } from '../reports/profiles.mjs'

function scan(id, counts) {
  return { id, savedAt: Date.UTC(2026, 11, 6), shard: 'able', war: '142', report: {
    hex: 'Origin', subhex: id, stockpileType: 'Seaport', stockpileName: 'Public', coords: null, isStockpile: true,
    items: Object.fromEntries(Object.entries(counts).map(([code, count]) => [`${code}-crated`, { count }])),
  } }
}

function mountPlan(profile, alternate, target, source) {
  const entries = [{ id: 'default', profile: { warden: true, ...profile } }]
  if (alternate) entries.push({ id: 'custom-1', profile: alternate })
  localStorage.setItem(PROFILE_KEY, JSON.stringify({ midline: { entries } }))
  const scans = [scan('target', target)]
  if (source) scans.push(scan('source', source))
  return mount(ReportWorkspace, { props: { mode: 'midline', scans, currentId: 'target' } })
}

const item = name => `[data-item-code="${name}"]`
const quantity = (wrapper, code) => new DOMWrapper(wrapper.get(item(code)).element.parentElement.querySelector('input[type="number"]'))
const total = (wrapper, kind = 'needed') => parseInt(wrapper.get(`.totals .${kind}`).text())
const autofill = wrapper => wrapper.get('input[aria-label="Crates to autofill"]')

enableAutoUnmount(afterEach)
afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

it('does not replace a manual plan on focus or when no eligible target can be supplied', async () => {
  const wrapper = mountPlan({ order:['SoldierSupplies', 'Bandages'], targetShirtCrates:0 }, null, {}, { Bandages:8 })
  await quantity(wrapper, 'SoldierSupplies').setValue('17')
  const input = autofill(wrapper)
  await input.trigger('click')
  expect(total(wrapper)).toBe(17)
  const fill = wrapper.get('.autofill-button button')
  expect(fill.element.disabled).toBe(true)
  expect(wrapper.get('.autofill').text()).toMatch(/set.*target/i)
  await wrapper.get('input[type="range"]').setValue('200')
  await input.trigger('click')
  expect(total(wrapper)).toBe(17)
  expect(fill.element.disabled).toBe(false)
  await wrapper.get(item('Bandages')).trigger('click')
  await wrapper.get('[data-scan-id="source"]').trigger('click', { shiftKey:true })
  expect(wrapper.get('.autofill-button button').element.disabled).toBe(true)
  expect(wrapper.get('.autofill').text()).toMatch(/source/)
  await autofill(wrapper).trigger('click')
  expect(total(wrapper)).toBe(17)
})

it('keeps projected stocks proportional beyond displayed targets, replacing the manual plan', async () => {
  const wrapper = mountPlan({ order:['SoldierSupplies', 'Bandages'], targets:{ SoldierSupplies:2, Bandages:4 } }, null, { SoldierSupplies:5, Bandages:1 })
  await quantity(wrapper, 'Bandages').setValue('13')
  await quantity(wrapper, 'SoldierSupplies').setValue('17')
  await autofill(wrapper).setValue('4')
  await autofill(wrapper).setValue('42')
  expect(total(wrapper)).toBe(42)
  // 48 crates after transfer: 16 and 32, both at eight times the target.
  const planned = { SoldierSupplies:11, Bandages:31 }
  expect(wrapper.vm.shareState().state.shoppingList).toEqual(planned)
  await quantity(wrapper, 'Bandages').setValue('5')
  await wrapper.get('.autofill-button button').trigger('click')
  expect(wrapper.vm.shareState().state.shoppingList).toEqual(planned)
  expect(wrapper.get('.autofill').text()).not.toMatch(/undo|available/)
})

it('can review just the counted shopping list without filtering the plan or removing the active editor', async () => {
  const wrapper = mountPlan({ order:['SoldierSupplies', 'Bandages', 'BloodPlasma'] }, null, { SoldierSupplies:35, Bandages:9 })
  await quantity(wrapper, 'BloodPlasma').setValue('3')
  const review = wrapper.get('.report-options button:last-child')
  await review.trigger('click')
  expect(review.attributes('aria-pressed')).toBe('true')
  expect(wrapper.findAll('.crate-list .line')).toHaveLength(1)
  expect(total(wrapper, 'target-count')).toBe(44)
  const field = quantity(wrapper, 'BloodPlasma')
  await field.trigger('focus')
  await field.setValue('')
  expect(wrapper.find(item('BloodPlasma')).exists()).toBe(true)
  await field.setValue('9')
  await field.trigger('blur')
  expect(wrapper.vm.shareView()).toMatchObject({ transfer:true, shoppingList:{BloodPlasma:9} })
  await quantity(wrapper, 'BloodPlasma').setValue('0')
  expect(wrapper.find(item('BloodPlasma')).exists()).toBe(false)
  expect(wrapper.get('.empty-plan').text()).toContain('no active crates')
  await review.trigger('click')
  expect(review.attributes('aria-pressed')).toBe('false')
  expect(wrapper.findAll('.crate-list .line')).toHaveLength(3)
})

it('keeps active zero-stock plans visible, including allocations made with hide zero enabled', async () => {
  const wrapper = mountPlan({ order: ['SoldierSupplies', 'BloodPlasma', 'RifleW'],
    targets: { SoldierSupplies: 0, BloodPlasma: 4, RifleW: 0 } }, null, { SoldierSupplies: 2 })
  await quantity(wrapper, 'BloodPlasma').setValue('3')
  await wrapper.get('.report-options button:first-child').trigger('click')
  expect(wrapper.find(item('RifleW')).exists()).toBe(false)
  expect(total(wrapper)).toBe(3)
  expect(wrapper.vm.shareView().shoppingList).toEqual({BloodPlasma:3})
  expect(quantity(wrapper, 'BloodPlasma').element.value).toBe('3')

  await quantity(wrapper, 'BloodPlasma').setValue('0')
  expect(wrapper.find(item('BloodPlasma')).exists()).toBe(false)
  await autofill(wrapper).setValue('4')
  expect(total(wrapper)).toBe(4)
  expect(quantity(wrapper, 'BloodPlasma').element.value).toBe('4')
  expect(wrapper.vm.shareView().shoppingList).toEqual({BloodPlasma:4})
})

it('autofills only the active profile and retains paused plans in the shared workspace', async () => {
  const original = { SoldierSupplies: 2, BloodPlasma: 3, Bandages: 4, RifleW: 5 }
  const targets = { SoldierSupplies: 10, BloodPlasma: 10, Bandages: 10, RifleW: 10 }
  const wrapper = mountPlan({ order: Object.keys(original), targets }, {
    order: ['SoldierSupplies', 'BloodPlasma', 'RifleW'], targets, warden: false,
    hiddenCrates: ['BloodPlasma'], hideFiltered: true,
  }, { SoldierSupplies: 2, BloodPlasma: 1, Bandages: 2, RifleW: 3 },
    { SoldierSupplies: 20, BloodPlasma: 7, Bandages: 8, RifleW: 9 })
  await wrapper.get('[data-scan-id="source"]').trigger('click', { shiftKey: true })
  for (const [code, amount] of Object.entries(original)) await quantity(wrapper, code).setValue(String(amount))
  expect(total(wrapper)).toBe(14)
  expect(total(wrapper, 'source-count')).toBe(44)
  expect(total(wrapper, 'target-count')).toBe(8)

  const profile = wrapper.get('select[aria-label="report profile"]')
  expect(profile.text()).not.toContain('custom #1')
  await wrapper.get('.faction').trigger('click')
  await profile.setValue('custom-1')
  for (const code of ['BloodPlasma', 'Bandages', 'RifleW']) expect(wrapper.find(item(code)).exists()).toBe(false)
  expect(total(wrapper)).toBe(2)
  expect(total(wrapper, 'source-count')).toBe(20)
  expect(total(wrapper, 'target-count')).toBe(2)
  expect(wrapper.vm.shareView().shoppingList).toEqual(original)

  await autofill(wrapper).setValue('7')
  expect(quantity(wrapper, 'SoldierSupplies').element.value).toBe('7')
  expect(total(wrapper)).toBe(7)
  const updated = { ...original, SoldierSupplies: 7 }
  expect(wrapper.vm.shareState().state.shoppingList).toEqual(updated)
  expect(wrapper.get('.paused-plan').text()).toContain('12 paused crates · not counted')
  expect(wrapper.vm.shareView().shoppingList).toEqual(updated)

  const filtered = wrapper.get('.report-options button:nth-child(2)')
  await filtered.trigger('click')
  expect(wrapper.get(item('BloodPlasma')).attributes('aria-pressed')).toBe('false')
  expect(total(wrapper)).toBe(7)
  expect(wrapper.get('.paused-plan').text()).toContain('12 paused crates')
  await filtered.trigger('click')
  await wrapper.get('button.stockpile-filter').trigger('click') // Mixed → show all in this category.
  expect(quantity(wrapper, 'BloodPlasma').element.value).toBe('3')
  expect(total(wrapper)).toBe(10)
  expect(wrapper.get('.paused-plan').text()).toContain('9 paused crates')
  expect(wrapper.vm.shareView().shoppingList).toEqual(updated)

  await wrapper.get('.faction').trigger('click')
  expect(profile.element.selectedOptions[0].textContent).toBe('previous default')
  for (const [code, amount] of Object.entries(updated)) expect(quantity(wrapper, code).element.value).toBe(String(amount))
  expect(total(wrapper)).toBe(19)
  expect(wrapper.find('.paused-plan').exists()).toBe(false)

  // Deliberately disabling a row still clears it, unlike switching views.
  await wrapper.get(item('BloodPlasma')).trigger('click')
  await wrapper.get(item('BloodPlasma')).trigger('click')
  expect(quantity(wrapper, 'BloodPlasma').element.value).toBe('0')
  expect(total(wrapper)).toBe(16)
})

it.each([false, true])('limits filters to the active faction (opposing crate hidden: %s)', async hidden => {
  const hiddenCrates = hidden ? ['RifleW'] : []
  const order = ['Bandages', 'RifleW']
  const wrapper = mountPlan({ order }, {
    order, warden: false, hiddenCrates, filters: [{ name: 'rifles', codes: ['RifleW'] }],
  }, { Bandages: 3, RifleW: 8 })
  await quantity(wrapper, 'RifleW').setValue('5')
  await quantity(wrapper, 'Bandages').setValue('2')
  await wrapper.get('.faction').trigger('click')
  await wrapper.get('select[aria-label="report profile"]').setValue('custom-1')

  const [everything, rifles] = wrapper.findAll('button.stockpile-filter')
  expect(rifles.element.disabled).toBe(true)
  expect(rifles.get('i').text()).toBe('0')
  expect(everything.get('i').text()).toBe('3')
  expect(everything.attributes('aria-pressed')).toBe('true')
  await everything.trigger('click')
  expect(everything.attributes('aria-pressed')).toBe('false')
  expect(wrapper.vm.shareView().shoppingList).toEqual({ RifleW: 5 })
  expect(wrapper.get('.paused-plan').text()).toContain('5 paused crates')
  await everything.trigger('click')
  expect(wrapper.vm.shareState().state.profile.hiddenCrates).toEqual(hiddenCrates)
  await wrapper.get('.faction').trigger('click')
  expect(quantity(wrapper, 'RifleW').element.value).toBe('5')
  expect(total(wrapper)).toBe(5)
})
