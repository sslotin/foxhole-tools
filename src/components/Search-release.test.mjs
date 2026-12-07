// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import Search from './Search.vue'

it('keeps the production landing page to search and introduction, even on an old replay link', () => {
  history.replaceState(null, '', '/?war=wc142')
  const page = mount(Search)
  try {
    expect(page.get('.frontpage').element.children).toHaveLength(2)
    expect(page.find('input.search').exists()).toBe(true)
    expect(page.get('.app-title small').text()).toBe('u68-dec7')
    const links = page.findAll('.links a').map(a => a.text())
    expect(links).toContain('metadata')
    expect(links).not.toContain('changelog')
    expect(links).not.toContain('source')
  } finally { page.unmount(); history.replaceState(null, '', '/') }
})
