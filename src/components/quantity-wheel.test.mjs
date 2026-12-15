// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { nextTick, reactive, ref } from 'vue'
import { afterEach, expect, it } from 'vitest'
import WholeQuantityInput from './WholeQuantityInput.vue'
import StockpileReport from './StockpileReport.vue'
import { defaultSettings } from './report-settings.mjs'

enableAutoUnmount(afterEach)

// Native spin-button stepping isn't emulated here. Verify the input blurs
// synchronously without consuming the scroll, before that default action.
function wheel (input) {
  const field = input.element
  expect(document.activeElement).toBe(field)
  const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100 })
  field.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(false)
  expect(document.activeElement).not.toBe(field)
}

it.each([1000, 1000000])('settles calculator drafts on wheel without stepping the quantity (max %i)', async max => {
  const editor = mount(WholeQuantityInput, { attachTo: document.body, props: { max, modelValue: 25 } })
  const field = editor.get('input')
  field.element.focus()
  wheel(field)
  expect(field.element.value).toBe('25')
  field.element.focus()
  await field.setValue('')
  wheel(field)
  expect(field.element.value).toBe('25')
  expect(editor.emitted('update:modelValue')).toBeUndefined()
  await field.setValue('46')
  expect(editor.emitted('update:modelValue')).toEqual([[46]])
})

function midline () {
  const list = reactive({ SoldierSupplies: 25 })
  const budget = ref(310)
  const report = mount(StockpileReport, {
    attachTo: document.body,
    props: { profile: { order: ['SoldierSupplies'], targets: { SoldierSupplies: 100 } } },
    global: { provide: {
      settings: reactive(defaultSettings()), workspaceShoppingList: list, workspaceAutofillCount: budget,
      submissions: ref([]), targetStockpiles: ref([]), sourceStockpiles: ref([]),
    } },
  })
  return { report, list, budget, input: report.get('.autofill-button input') }
}

it('keeps the plan-only editor through blank and replacement, and preserves step shortcuts', async () => {
  const { report, list } = midline()
  await report.get('.report-options button:last-child').trigger('click')
  const field = report.get('.line input[type="number"]')
  field.element.focus()
  wheel(field)
  expect(list.SoldierSupplies).toBe(25)
  field.element.focus()
  await field.setValue('')
  expect(document.activeElement).toBe(field.element)
  await field.setValue('46')
  wheel(field)
  await nextTick()
  expect(list.SoldierSupplies).toBe(46)
  await report.get('.increase').trigger('click', { ctrlKey: true })
  expect(list.SoldierSupplies).toBe(56)
  await report.get('.decrease').trigger('click', { ctrlKey: true })
  expect(list.SoldierSupplies).toBe(46)
  await report.get('.decrease').trigger('click', { shiftKey: true })
  expect(report.find('.line input').exists()).toBe(false)
})

it('keeps the manual plan intact on wheel and unfinished autofill input', async () => {
  const { report, list, budget, input } = midline()
  input.element.focus()
  wheel(input)
  expect(budget.value).toBe(310)
  input.element.focus()
  // Chrome exposes an unfinished exponent as an empty value with badInput.
  Object.defineProperty(input.element, 'validity', { configurable: true, value: { badInput: true } })
  await input.setValue('')
  await input.trigger('keydown', { key: 'Enter' })
  wheel(input)
  delete input.element.validity
  expect(input.element.value).toBe('310')
  expect(list.SoldierSupplies).toBe(25)
  input.element.focus()
  await input.setValue('')
  expect(list.SoldierSupplies).toBe(0)
  await input.setValue('46')
  wheel(input)
  expect(list.SoldierSupplies).toBe(46)
  expect(budget.value).toBe(46)
  expect(report.get('.autofill').findAll('button')).toHaveLength(1)
})
