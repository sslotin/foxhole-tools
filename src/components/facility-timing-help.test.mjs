// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import FacilityCalc from './FacilityCalc.vue'
import PowerChip from './PowerChip.vue'
import { addDesired, calc } from '../facility-calc/store.mjs'

it('distinguishes the batch timer from throughput in recipe and facility rows', () => {
  calc.desired = []
  addDesired('MaintenanceSupplies', 2) // Two crates of 100 supplies.
  const w = mount(FacilityCalc)
  try {
    const row = w.get('.recipe-row.active')
    const help = 'one cycle consumes 3MW for 40s (workload model assumes 5 simultaneous orders)'
    expect(row.get('.power-chip').text()).toBe('3MW × 40s (/5)')
    expect(row.get('.power-chip').attributes('title')).toBe(help)
    expect(row.get('.io-time').attributes('title')).toBe(help)
    expect(w.get('.power-row .pw').attributes('title')).toBe('this building needs to consume 0.06667MWh of energy to complete the batch (3MW for 1.33m at 5/5 orders)')
  } finally { w.unmount(); calc.desired = [] }
})

it('updates both label and help when a chip is reused for a different recipe', async () => {
  const w = mount(PowerChip, { props: { recipe: { duration: 25, powerDelta: -2000 } } })
  expect(w.text()).toContain('2MW × 25s')
  await w.setProps({ recipe: { duration: 45, powerDelta: 5000 } })
  expect(w.text()).toBe('5MW × 45s')
  expect(w.attributes('title')).toBe('one cycle generates 5MW for 45s')
  expect(w.classes()).toContain('out')
  w.unmount()
})
