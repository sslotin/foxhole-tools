// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { reactive, ref, watch } from 'vue'
import StockpileReport from './StockpileReport.vue'
import { defaultSettings } from './report-settings.mjs'
import { planCrateAutofill } from './stockpile-autofill.mjs'

function mountReport({ source, target = {}, goals = { SoldierSupplies: 4 }, amount = 310 } = {}) {
  const entry = counts => ({ report: { stockpileName: 'Public', items: Object.fromEntries(
    Object.entries(counts).map(([name, count]) => [`${name}-crated`, { count }]),
  ) } })
  const shoppingList = reactive({})
  const autofillCount = ref(amount)
  const wrapper = mount(StockpileReport, {
    props: { profile: { order: Object.keys(goals), targets: goals } },
    global: { provide: {
      settings: reactive(defaultSettings()), workspaceShoppingList: shoppingList, workspaceAutofillCount: autofillCount,
      submissions: ref([entry(target), entry(source ?? {})]), targetStockpiles: ref([0]), sourceStockpiles: ref(source ? [1] : []),
    } },
  })
  return { wrapper, shoppingList, autofillCount }
}

enableAutoUnmount(afterEach)

function originalAutofill(rows, requested, hasSources) {
  const targeted = rows.filter(row => row.target > 0)
  const limit = hasSources ? targeted.reduce((sum, row) => sum + row.inSource, 0) : 9999
  const count = Math.max(0, Math.min(Math.floor(requested || 0), limit, 9999))
  const plan = new Map()
  for (let i = 0; i < count; i++) {
    let bestName, bestRatio = Infinity
    for (const { name, target, onHand, inSource } of targeted) {
      const added = plan.get(name) ?? 0
      if (!hasSources || added < inSource) {
        const ratio = (onHand + added) / target
        if (ratio < bestRatio || (ratio === bestRatio && name < bestName)) {
          bestName = name
          bestRatio = ratio
        }
      }
    }
    if (bestName === undefined) break
    plan.set(bestName, (plan.get(bestName) ?? 0) + 1)
  }
  return { count, plan }
}

it('keeps filling proportionally above target while respecting source limits', () => {
  const rows = [
    { name: 'Zulu', target: 8, onHand: 3, inSource: 1 },
    { name: 'Able', target: 4, onHand: 1, inSource: 6 },
    { name: 'Baker', target: 2, onHand: 0, inSource: 2 },
    { name: 'Over', target: 2, onHand: 6, inSource: 20 },
    { name: 'Ignored', target: 0, onHand: 0, inSource: 50 },
  ]
  const result = planCrateAutofill(rows, 14, true)
  expect(result).toEqual(originalAutofill(rows, 14, true))
  expect(Object.fromEntries(result.plan)).toEqual({ Zulu: 1, Able: 6, Baker: 2, Over: 5 })
  expect(planCrateAutofill(rows, 120, true).count).toBe(29)
})

it('breaks equal ratios by code name, not row order, including above target', () => {
  const rows = [
    { name: 'Zulu', target: 3, onHand: 4, inSource: 0 },
    { name: 'Able', target: 6, onHand: 8, inSource: 0 },
  ]
  const result = planCrateAutofill(rows, 1, false)
  expect(result).toEqual(originalAutofill(rows, 1, false))
  expect(Object.fromEntries(result.plan)).toEqual({ Able: 1 })
  expect(planCrateAutofill(rows, 17, true)).toEqual({ count: 0, plan: new Map() })
})

it('matches the original proportional allocation on deterministic varied inputs', () => {
  let seed = 0x94cfe3da
  const randomInt = max => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor(seed / 2 ** 32 * max)
  }
  for (let i = 0; i < 300; i++) {
    const rows = Array.from({ length: randomInt(16) }, (_, j) => ({
      name: `Code${15 - j}`, target: randomInt(21), onHand: randomInt(25), inSource: randomInt(23),
    }))
    const request = i % 53 ? randomInt(160) - 5 + randomInt(2) / 2 : 12000
    const hasSources = Boolean(randomInt(2))
    const result = planCrateAutofill(rows, request, hasSources)
    const expected = originalAutofill(rows, request, hasSources)
    expect(result.count, `case ${i}`).toBe(expected.count)
    expect([...result.plan], `first allocation order, case ${i}`).toEqual([...expected.plan])
  }
})

it('fills on first click and caps against targeted source stock even above target', async () => {
  const { wrapper, shoppingList, autofillCount } = mountReport({
    source: { SoldierSupplies: 5, BloodPlasma: 100 }, target: { SoldierSupplies: 2 }, goals: { SoldierSupplies: 4, BloodPlasma: 0 },
  })
  expect(wrapper.get('.autofill').text()).not.toContain('available')
  const input = wrapper.get('.autofill-button input')
  await input.trigger('click')
  expect(input.element.value).toBe('5')
  expect(autofillCount.value).toBe(5)
  expect(shoppingList).toEqual({ SoldierSupplies: 5, BloodPlasma: 0 })
  await input.setValue('17.7')
  expect(input.element.value).toBe('5')
  expect(autofillCount.value).toBe(5)
})

it('keeps normalized numeric state and DOM in sync for decimal, empty, and oversized input', async () => {
  const { wrapper, shoppingList, autofillCount } = mountReport({ amount: 3 })
  const input = wrapper.get('.autofill-button input')
  const amounts = [], quantities = []
  const stopAmount = watch(autofillCount, value => amounts.push(value), { flush: 'sync' })
  const stopQuantity = watch(() => shoppingList.SoldierSupplies, value => quantities.push(value), { flush: 'sync' })
  try {
    for (const [raw, count] of [['3.75', 3], ['', 0], ['19999', 9999], ['10000', 9999]]) {
      await input.setValue(raw)
      expect(autofillCount.value).toBe(count)
      expect(input.element.value).toBe(String(count))
      expect(shoppingList.SoldierSupplies).toBe(count)
    }
    expect(amounts).toEqual([0, 9999])
    expect(quantities).toEqual([3, 0, 9999])
  } finally {
    stopAmount()
    stopQuantity()
  }
})
