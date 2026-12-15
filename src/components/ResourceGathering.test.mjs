// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import ResourceGathering from './ResourceGathering.vue'

const metadata = { First: { displayName: 'First material' }, Extra: { displayName: 'Extra material' } }
const resourceFields = {
  fields: {
    SomeField: {
      displayName: 'Some Field',
      settings: { maxConcurrentNodes: 0, resourcesPerReplenishment: 0, checkTechForSecondaryResource: false, chanceToSpawnSecondaryNormalized: 0.125 },
    },
  },
  nodes: { BPExtraTier2_C: { settings: { baseAmount: 12, numNextTierResourcesToSpawn: 0 } } },
  byCode: {
    First: { fields: [{ fieldId: 'SomeField', roles: ['primary'] }], nodeIds: [] },
    Extra: { fields: [{ fieldId: 'SomeField', roles: ['nextTierCandidate'] }], nodeIds: ['BPExtraTier2_C'] },
  },
}

it('renders raw settings, but not a field secondary roll for a next-tier-only item', async () => {
  const panel = mount(ResourceGathering, { props: { resourceFields, metadata, codeName: 'First' } })
  expect(panel.text()).toContain('not live respawn times, drop odds or actual yields')
  expect(panel.text()).toContain('zero configured concurrent nodes')
  expect(panel.findAll('dd').map(el => el.text())).toEqual(['0', '0', 'No', '0.125'])
  await panel.setProps({ codeName: 'Extra' })
  expect(panel.text()).toContain('Next-tier node candidate')
  expect(panel.text()).toContain('Extra Tier 2')
  expect(panel.text()).not.toContain('secondary roll coefficient')
  expect(panel.findAll('dd').map(el => el.text())).toEqual(['0', '0', '12', '0'])
  await panel.setProps({ codeName: 'AnotherItem' })
  expect(panel.find('section').exists()).toBe(false)
})
