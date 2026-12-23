// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { nextTick } from 'vue'
import App from '../App.vue'

vi.mock('./services.mjs', async original => ({ ...await original(), sendEvent: async () => {}, getShare: () => new Promise(() => {}) }))
vi.mock('../tips/TipsPage.vue', async () => { throw new Error('module download failed') })
vi.mock('../war-map/MapWorkspace.vue', () => ({ default:{template:'<main class="ready-map" />'} }))
const { ocr } = vi.hoisted(() => ({ ocr:vi.fn() }))
vi.mock('./tech-scan.mjs', async () => { ocr(); throw new Error('module download failed') })
enableAutoUnmount(afterEach)
afterEach(() => {
  history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})

it('paints the map and sidebar frame synchronously, before the map module resolves', async () => {
  const app = mount(App)
  const board = app.get('.war-replay[aria-busy="true"] .replay-board')
  expect(board.get('.map-slot [role="status"]').text()).toMatch(/loading map/i)
  expect(board.findAll('.replay-side .loading-graphs > div')).toHaveLength(2)
  await vi.waitFor(() => expect(app.find('.ready-map').exists()).toBe(true))
  expect(app.find('.loading-graphs').exists()).toBe(false)
})

it('sets the tab icon on entry, navigation and history changes without waiting for shares', async () => {
  const icon = document.createElement('link')
  icon.rel = 'icon'
  icon.href = '/favicon.png'
  document.head.append(icon)
  try {
    history.replaceState(null, '', '/base/7kX3r')
    const app = mount(App)
    expect(icon.getAttribute('href')).toBe('/favicons/frontline.png')
    await app.get('a[href="/about"]').trigger('click')
    expect(icon.getAttribute('href')).toBe('/favicons/about.png')
    for (const [path, mode] of [['/stock/7kX3r', 'midline'], ['/calc/7kX3r', 'calc'], ['/data/Refinery', 'data'], ['/tips', 'tips'], ['/', 'map']]) {
      history.replaceState(null, '', path)
      window.dispatchEvent(new PopStateEvent('popstate'))
      expect(icon.getAttribute('href')).toBe(mode === 'map' ? '/favicon.png' : `/favicons/${mode}.png`)
    }
  } finally { icon.remove() }
})

it('keeps navigation usable and offers a deliberate reload if a page module fails', async () => {
  history.replaceState(null, '', '/tips')
  const onError = vi.fn()
  const app = mount(App, { global:{ config:{ errorHandler:onError } } })
  await flushPromises()
  expect(app.get('.page-failure[role="alert"]').text()).toMatch(/unsaved/)
  expect(app.get('.page-failure button').text()).toContain('reload')
  await app.get('a[href="/about"]').trigger('click')
  expect(location.pathname).toBe('/about')
  expect(app.find('.page-failure').exists()).toBe(false)
})

it('does not stay on reading screenshot when recognition code is unavailable', async () => {
  history.replaceState(null, '', '/tech')
  const app = mount(App)
  await vi.waitFor(() => expect(app.find('.tech-page').exists()).toBe(true))
  expect(app.find('input[type=file]').exists()).toBe(false)
  const event = new Event('paste', { cancelable:true })
  Object.defineProperty(event, 'clipboardData', { value:{ files:[new File(['test'], 'scan.png', { type:'image/png' })] } })
  document.dispatchEvent(event)
  await flushPromises()
  await nextTick()
  expect(ocr).toHaveBeenCalledOnce()
  expect(app.get('.tech-page [role="status"]').text()).toMatch(/could not load/)
})
