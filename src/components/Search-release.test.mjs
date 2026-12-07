// @vitest-environment happy-dom
import { mount, shallowMount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { calc } from '../facility-calc/store.mjs'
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
    expect(page.get('footer a[href="/metadata.json"]').text()).toBe('metadata')
  } finally { page.unmount(); history.replaceState(null, '', '/') }
})

it('keeps the home heading while searching until a result is selected', async () => {
  const page = shallowMount(Search)
  const heading = () => page.find('.app-title').exists()
  async function visit(path) {
    history.pushState(null, '', path)
    window.dispatchEvent(new PopStateEvent('popstate'))
    await nextTick()
  }
  try {
    const input = page.get('input.search')
    await input.setValue('refinery'); expect(heading()).toBe(true)
    const result = page.get('.results .row')
    await result.trigger('click'); expect(heading()).toBe(false)
    await result.trigger('click'); expect(heading()).toBe(true)
    await input.setValue(''); expect(heading()).toBe(true)
    calc.active = true; await nextTick(); expect(heading()).toBe(false)
    calc.active = false; await nextTick(); expect(heading()).toBe(true)
    for (const path of ['/data/Refinery', '/data/NotInCatalog', '/other']) {
      await visit(path); expect(heading()).toBe(false)
    }
    await visit('/'); expect(heading()).toBe(true)
  } finally { page.unmount(); calc.active = false; history.replaceState(null, '', '/') }
})
