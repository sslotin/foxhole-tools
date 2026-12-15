// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, expect, it } from 'vitest'
import Shippable from './Shippable.vue'
import { defaultSettings } from './report-settings.mjs'

enableAutoUnmount(afterEach)

it.each([
  ['TruckW', { countSingular: 2, countCrated: 1 }, { countSingular: 7, countCrated: 2 }, '5', '13'],
  ['ShippingContainer', { countSingular: 4 }, { countCrated: 2 }, '4', '6'],
  ['MediumTankC', { countSingular: 1, countCrated: 2 }, { countSingular: 2, countCrated: 3 }, '11', '17'],
  ['LandingCraftC', { countCrated: 2 }, undefined, '6', '0'],
  // The Talos has a native bonus field but no MPF pack; it must not inherit the Falchion multiplier.
  ['MediumTankLargeC', { countCrated: 1 }, { countSingular: 1 }, '3', '1'],
])('displays uncrated source and target totals for %s', (name, source, target, sourceTotal, targetTotal) => {
  const row = mount(Shippable, {
    props: { name },
    global: { provide: {
      sourceStockpile: { [name]: source },
      targetStockpile: target ? { [name]: target } : {},
      settings: defaultSettings(),
    } },
  })
  expect(row.get('.source-count').text()).toBe(sourceTotal)
  expect(row.get('.target-count').text()).toBe(targetTotal)
})
