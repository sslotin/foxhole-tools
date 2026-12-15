// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import MapWorkspace from './MapWorkspace.vue'
import MapCanvas from './MapCanvas.vue'
import { ATLAS_URL, INDEX_URL, timestamp } from '../war-replay/model.mjs'

vi.mock('./use-live-map.mjs', () => ({ useLiveMap: () => ({ value:null }) }))

const region = { id: 'DeadLandsHex', name: 'Deadlands', cx: 100, cy: 100 }
const depot = { x: .5, y: .5, iconType: 33, name: 'Deadlands Depot', flags: 0, teamId: 'WARDENS' }
const capture = { schemaVersion: 1, historical: true, shard: 'Able', warNumber: 20, capturedAt: '2023-11-14T23:13:20Z',
  regions: { [region.id]: { mapItems: [depot] } } }
const startAt = 1_700_000_000, endAt = startAt + 3600
const war = { id: 'able-20', shard: 'able', war: 20, label: 'WC20', file: 'able-20.json', startAt, endAt }
const atlas = { schemaVersion: 1, geometry: { width: 200, height: 200, hexRadius: 100 }, regions: [region],
  iconTypes: { 33: { name: 'Storage depot', category: 'stockpile' } } }
const fixtures = {
  [INDEX_URL]: { schemaVersion: 1, shards: [{ id: 'able', name: 'Able' }], wars: [war] },
  [ATLAS_URL]: atlas,
  // The replay must have its own footprint; it cannot borrow the live atlas.
  '/replay/geography/able.json': { schemaVersion: 1, eras: [{ firstWar: war.war, lastWar: war.war, regions: [region] }] },
  '/map/live.json': capture,
  '/replay/able-20.json': { schemaVersion: 1, ...war, regions: [region], sites: [], map: [], graph: [[startAt, 0, 0, 0, 0]] },
}
let wrapper
async function open(url = '/') {
  history.replaceState(null, '', url)
  vi.stubGlobal('fetch', vi.fn(async path => ({ ok: Object.hasOwn(fixtures, path), json: async () => fixtures[path] })))
  wrapper = mount(MapWorkspace, { attachTo: document.body, props: { managed: true } })
  // The first mount also compiles the lazy map chunk on a cold Vitest worker.
  await vi.waitFor(() => expect(wrapper.find('.present-map .surface').exists()).toBe(true), { timeout:3000 })
}
afterEach(() => {
  wrapper?.unmount()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  history.replaceState(null, '', '/')
})
function key(target, key) {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key })
  target.dispatchEvent(event)
  return event.defaultPrevented
}
async function seekHistory() {
  await wrapper.get('input[type="range"]').setValue(String(endAt - 60))
  await vi.waitFor(() => expect(wrapper.find('.history-surface').exists()).toBe(true))
}

it('only lets the displayed map take type-to-search after moving from present to history', async () => {
  await open()
  expect(wrapper.get('.map-timeline .time-label strong:last-child').text()).toBe(timestamp(Date.parse(capture.capturedAt) / 1000))
  expect(wrapper.findAll('option[value="able-20"]').map(o => o.text())).toEqual(['WC20'])
  await wrapper.get('input[type="search"]').setValue('previous query')
  await seekHistory()
  expect(key(document.body, 'd')).toBe(true)
  await flushPromises()
  const field = wrapper.get('input[type="search"]').element
  expect(field.value).toBe('d')
  expect(document.activeElement).toBe(field)
  expect(wrapper.find('.present-map input[type="search"]').exists()).toBe(false)
  await wrapper.get('input[type="range"]').setValue(String(endAt))
  expect(wrapper.get('input[type="search"]').element.value).toBe('')
})

it('offers keyboard results by the map, preserves focus behavior and leaves other controls alone', async () => {
  await open()
  const surface = wrapper.get('.surface').element
  const field = wrapper.get('input[type="search"]').element
  expect(field.closest('.map-column')).toBe(surface.closest('.map-column'))
  const focus = vi.spyOn(field, 'focus')
  const timeline = wrapper.get('input[type="range"]').element
  timeline.focus()
  expect(key(timeline, 'd')).toBe(false)
  expect(document.activeElement).toBe(timeline)
  surface.focus()
  expect(key(surface, 'd')).toBe(true)
  expect(focus).toHaveBeenLastCalledWith({ preventScroll: true })
  expect(document.activeElement).toBe(field)
  expect(key(field, 'e')).toBe(false) // Native text editing, not another shortcut.
  await wrapper.get('input[type="search"]').setValue('dead')
  expect(wrapper.get('[role="listbox"]').attributes('id')).toBe(field.getAttribute('aria-controls'))
  expect(key(field, 'ArrowDown')).toBe(true)
  await flushPromises()
  expect(wrapper.get('[role="option"][aria-selected="true"]').text()).toBe('Deadlands')
  expect(key(field, 'Enter')).toBe(true)
  await flushPromises()
  expect(wrapper.find('[role="listbox"]').exists()).toBe(false)
  expect(wrapper.getComponent(MapCanvas).props('region')).toMatchObject({ id: region.id })
  expect(location.search).toBe('')
  expect(document.activeElement).toBe(surface)
  expect(wrapper.find('[aria-label="Search map"]').exists()).toBe(false)
  expect(key(surface, 'd')).toBe(true)
  await flushPromises()
  expect(document.activeElement).toBe(field)
  await wrapper.get('input[type="search"]').setValue('dead')
  expect(key(field, 'Escape')).toBe(true)
  await flushPromises()
  expect(document.activeElement).not.toBe(field)
  expect(field.value).toBe('')
})

it('ignores legacy map parameters and keeps search, inspection and timeline changes out of history', async () => {
  await open(`/?region=${region.id}&layer=stockpile&view=archive#here`)
  const canvas = wrapper.getComponent(MapCanvas)
  expect(canvas.props('region')).toBeUndefined()
  expect(canvas.props('layer')).toBe('all')
  expect(wrapper.find('.layerbar,.inspector,.capture-info,.canvas-help').exists()).toBe(false)
  expect(location.href).toBe(`${location.origin}/`)
  const push = vi.spyOn(history, 'pushState'), replace = vi.spyOn(history, 'replaceState')
  await wrapper.get('input[type="search"]').setValue('depot')
  await wrapper.get('[role="option"]').trigger('click')
  expect(canvas.props('selected')).toMatchObject({ name: depot.name })
  await wrapper.get('.surface').trigger('keydown', { key: 'Escape' })
  expect(canvas.props('region')).toBeUndefined()
  await seekHistory()
  await wrapper.get('input[type="range"]').setValue(String(endAt))
  expect(wrapper.get('.surface').element).toBe(canvas.get('.surface').element)
  expect(push).not.toHaveBeenCalled()
  expect(replace).not.toHaveBeenCalled()
  expect(location.href).toBe(`${location.origin}/`)
})

it('resets the scrolled list and cursor on edits, keeps focus on clear and releases it on selection', async () => {
  await open()
  const input = wrapper.get('.place-search input')
  input.element.focus()
  await input.setValue('dead')
  key(input.element, 'ArrowUp')
  await flushPromises()
  const list = wrapper.get('[role="listbox"]').element
  expect(input.attributes('aria-activedescendant')).toBe(list.lastElementChild.id)
  list.scrollTop = 90
  await input.setValue('deadl')
  expect(input.attributes('aria-activedescendant')).toBeUndefined()
  expect(list.scrollTop).toBe(0)
  await wrapper.get('[aria-label="Clear place search"]').trigger('click')
  expect(input.element.value).toBe('')
  expect(document.activeElement).toBe(input.element)
  await input.setValue('depot')
  await wrapper.get('[role="option"]').trigger('click')
  expect(document.activeElement).not.toBe(input.element)
  expect(wrapper.getComponent(MapCanvas).props('selected')).toMatchObject({name:depot.name})
  expect(wrapper.find('[role="listbox"]').exists()).toBe(false)
})

it('fits search into a reduced visual viewport and reveals a map above the page after selection', async () => {
  const viewport = Object.assign(new EventTarget(), { height: 600, offsetTop: 0 })
  vi.stubGlobal('visualViewport', viewport)
  await open()
  const input = wrapper.get('.place-search input')
  const surface = wrapper.get('.surface').element
  vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue({ top: -700, height: 300 })
  const reveal = vi.spyOn(surface, 'scrollIntoView')
  vi.spyOn(input.element, 'getBoundingClientRect').mockReturnValue({ top: 120, bottom: 160, height: 40 })
  input.element.focus()
  await input.setValue('dead')
  viewport.height = 185
  viewport.dispatchEvent(new Event('resize'))
  await flushPromises()
  expect(wrapper.find('.search-panel.floating').exists()).toBe(true)
  expect(reveal).not.toHaveBeenCalled()
  key(input.element, 'Enter')
  await flushPromises()
  expect(reveal).toHaveBeenCalledWith({ block: 'center' })
  expect(wrapper.find('.search-panel.floating').exists()).toBe(false)
})
