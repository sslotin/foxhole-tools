// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { mount,flushPromises } from '@vue/test-utils'
import MapWorkspace from './MapWorkspace.vue'

vi.mock('../war-replay/WarReplay.vue',()=>({__esModule:true,default:{props:['embedded','faction'],template:'<div data-testid="map" :data-faction="faction">map timeline</div>'}}))
let wrapper
afterEach(()=>{wrapper?.unmount();history.replaceState(null,'','/')})
it('sets the page title only for the standalone workspace', () => {
  wrapper = mount(MapWorkspace)
  expect(document.title).toBe('war map · foxhole tools')
  expect(wrapper.find('.navigation').exists()).toBe(true)
})
it('uses one managed map with no separate mode switcher', async()=>{
  document.title='User shell'
  wrapper=mount(MapWorkspace,{props:{managed:true,faction:'warden'}})
  await vi.waitFor(()=>expect(wrapper.get('[data-testid="map"]').attributes('data-faction')).toBe('warden'))
  expect(wrapper.find('.navigation').exists()).toBe(false)
  expect(wrapper.find('[aria-label="Map mode"]').exists()).toBe(false)
  expect(document.title).toBe('User shell')
})
it('opens the full map without carrying over the embedding page’s state',async()=>{
  history.replaceState(null,'','/?mode=replay&replay=charlie-15');wrapper=mount(MapWorkspace,{props:{embedded:true}})
  expect(wrapper.get('a').attributes('href')).toBe('/')
  history.replaceState(null,'','/?region=KalokaiHex');window.dispatchEvent(new PopStateEvent('popstate'));await flushPromises()
  expect(wrapper.get('a').attributes('href')).toBe('/')
})
