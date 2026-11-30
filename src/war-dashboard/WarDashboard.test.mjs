// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import WarDashboard from './WarDashboard.vue'
import activity from '../../parser/examples/war-dashboard/activity.json' with { type: 'json' }

it('keeps resistance separate from the explicitly dated, interactive replay', async () => {
  const endTime = new Date().toISOString()
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ ...activity, historical: false, asOf: endTime, endTime, warStatus: 'resistance' }) }))
  history.replaceState({}, '', '/')
  const w = mount(WarDashboard, { global: { stubs: { TerritoryChart: true } } })
  try {
    await vi.waitFor(() => expect(w.text()).toContain('Resistance phase.'))
    expect(w.find('.rates').exists()).toBe(false)
    await w.findAll('button')[1].trigger('click')
    await vi.waitFor(() => expect(w.findAll('.rates tbody tr')).toHaveLength(8))
    expect(w.findAll('.research strong').map(n=>n.text().split(' · ')[0])).toEqual(['sledge','T2','T3'])
    expect(w.get('.replay').text()).toContain('not live')
    expect(w.findAll('.rebuilds tbody tr')).toHaveLength(3)
    await w.get('svg g.covered').trigger('click')
    expect(w.findAll('.rebuilds tbody tr')).toHaveLength(1)
  } finally { w.unmount(); history.replaceState({}, '', '/'); vi.unstubAllGlobals() }
})
