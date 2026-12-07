// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import Search from './Search.vue'

it('keeps the production landing page to search and introduction, even on an old replay link', () => {
  history.replaceState(null, '', '/?war=wc142')
  const page = mount(Search)
  try {
    expect(Array.from(page.get('.frontpage').element.children, el => el.className)).toEqual(['panel', 'detail', 'links'])
    expect(page.find('input.search').exists()).toBe(true)
    expect(page.get('.app-title small').text()).toBe('u68-dec7')
    expect(page.findAll('.frontpage > footer:last-child a').map(a => a.text())).toEqual(['logi guide', 'metadata', 'message me'])
  } finally { page.unmount(); history.replaceState(null, '', '/') }
})
