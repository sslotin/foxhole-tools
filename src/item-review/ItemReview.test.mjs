// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import ItemReview from './ItemReview.vue'

it('previews independent page and tooltip designs on one real item, with a reproducible URL', async () => {
  history.replaceState(null, '', '/item-review?item=Cloth&page=technical&tip=editorial')
  const w = mount(ItemReview)
  try {
    expect(w.findAll('.cards .item-tooltip-card')).toHaveLength(3)
    expect(w.get('.article article').attributes('data-design')).toBe('technical')
    expect(w.get('input[name="tooltip-design"][value="editorial"]').element.checked).toBe(true)
    await w.get('input[name="tooltip-design"][value="compact"]').setValue(true)
    await w.get('input[type="search"]').setValue('R-1 Hauler'); await w.get('.matches button').trigger('click')
    expect(w.get('.try a').attributes('href')).toBe('/data/TruckC')
    expect(Object.fromEntries(new URLSearchParams(location.search))).toEqual({ item:'TruckC', page:'technical', tip:'compact' })
  } finally { w.unmount(); history.replaceState(null, '', '/') }
})
