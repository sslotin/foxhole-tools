// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import ArchivedReplay from './ArchivedReplay.vue'

it('only loads the verified same-war FoxholeStats video after opening the player', async () => {
  const w = mount(ArchivedReplay, { props: { shard: 'able', war: 34 } })
  try {
    expect(w.find('video').exists()).toBe(false)
    await w.get('button').trigger('click')
    expect(w.get('video').attributes('src')).toMatch(/^https:\/\/raw\.githubusercontent\.com\/hayden-t\/foxholestats-resources\/[0-9a-f]{40}\/videos\/WC34\.mp4$/)
    await w.setProps({ war: 143 })
    expect(w.find('video').exists()).toBe(false)
    await w.setProps({ war: 33 })
    expect(w.find('button').exists()).toBe(false)
    await w.setProps({ shard: 'baker', war: 34 })
    expect(w.find('button').exists()).toBe(false)
  } finally { w.unmount() }
})
