// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import MapCanvas from './MapCanvas.vue'
import WarMap from './WarMap.vue'

vi.mock('./use-live-map.mjs', () => ({ useLiveMap: () => ({ value:null }) }))

const region = { id:'DeadLandsHex', name:'Deadlands', cx:100, cy:100 }
const fixtures = {
  '/map/atlas.json': { schemaVersion:1, geometry:{ width:200, height:200, hexRadius:100 }, regions:[region] },
  '/map/live.json': { schemaVersion:1, shard:'Able', warNumber:143, capturedAt:'2026-12-11T20:43:00Z',
    regions:{ [region.id]:{ mapItems:[] } } },
}
let map
async function open() {
  const messages = []
  let worker
  vi.stubGlobal('Worker', class {
    constructor() { worker = this }
    postMessage(data) { messages.push(data) }
    terminate() {}
  })
  vi.stubGlobal('fetch', async url => ({ ok:!!fixtures[url], json:async () => fixtures[url] }))
  map = mount(WarMap, { attachTo:document.body, props:{ unified:true, managed:true } })
  await flushPromises()
  const options = map.get('.inspector details.route-options')
  const [water, filter, roads] = options.findAll('input[type=checkbox]')
  const inputs = () => Object.assign({}, ...messages.map(message => message.inputs))
  const layers = async data => { worker.onmessage({ data:{ layers:data } }); await flushPromises() }
  return { options, water, filter, roads, inputs, layers, messages }
}
afterEach(() => { map?.unmount(); vi.unstubAllGlobals() })

it('defaults to the faction truck and freighter, includes neutrals and compares only an open menu', async () => {
  const { inputs } = await open()
  const [land,naval] = map.findAll('.vehicle-trigger')
  const names = () => document.querySelector('.vehicle-list').textContent
  expect(land.text()).toContain('Dunne Transport')
  expect(naval.text()).toContain('BMS - Ironship')
  expect(naval.get('img').attributes('src')).toBe('/icons/Freighter.png')
  await land.trigger('click')
  expect(inputs().compareMode).toBe('land')
  expect(names()).toContain('R-1 Hauler')
  expect(names()).toContain('Dunne Transport')
  await map.setProps({faction:'colonial'})
  expect(land.text()).toContain('R-1 Hauler')
  expect(names()).not.toContain('Dunne Transport')
  expect(names()).toContain('Packmule Flatbed')
  await land.trigger('keydown',{key:'ArrowDown'})
  await land.trigger('keydown',{key:'Enter'})
  expect(inputs()).toMatchObject({compareMode:false,landVehicle:'flatbed'})
  await map.setProps({faction:'warden'})
  expect(land.text()).toContain('Packmule Flatbed')
  await naval.trigger('click')
  expect(inputs().compareMode).toBe('water')
  expect(names()).toContain('Mulloy LPC')
  expect(names()).not.toContain('Acheron')
  await map.setProps({visible:false})
  expect(inputs().compareMode).toBe(false)
  expect(document.querySelector('.vehicle-list')).toBeNull()
})

it('keeps route options off the map and retains the objective across modes and history', async () => {
  const { options, water, inputs, layers } = await open()
  expect(map.find('.route-toggle,.map-column .route-options').exists()).toBe(false)
  expect(options.element.open).toBe(false)
  await options.get('select').setValue('true')
  expect(inputs().shortest).toBe(true)
  await water.setValue(true)
  expect(inputs().waterLogi).toBe(true)
  expect(options.find('select').exists()).toBe(false)
  expect(options.text()).toContain('seaport icons')
  await layers({ waterStops:new Set() })
  expect(options.get('[role=status]').text()).toContain('no water stops')
  await map.setProps({ visible:false })
  expect(map.find('.route-options').exists()).toBe(false)
  await map.setProps({ visible:true })
  expect(map.get('.route-options input').element.checked).toBe(true)
  await map.get('.route-options input').setValue(false)
  expect(map.get('.route-options select').element.value).toBe('true')
})

it('shows only effective faction filtering, and distinguishes requested roads from a loaded layer', async () => {
  const { options, filter, roads, inputs, layers } = await open()
  expect(filter.element.disabled).toBe(true)
  await map.setProps({ faction:'warden' })
  await filter.setValue(true)
  await roads.setValue(true)
  expect(inputs()).toMatchObject({ faction:'WARDENS', avoidOpposing:true, showRoads:true })
  await layers({ roadLayerStatus:'Mapped roads unavailable.' })
  expect(options.get('[role=status]').text()).toContain('unavailable')
  await layers({ roadLayerStatus:'', roadLayer:'M100 100L120 100' })
  expect(map.get('.mapped-roads').attributes('d')).toBe('M100 100L120 100')
  expect(options.find('[role=status]').exists()).toBe(false)
  await map.setProps({ faction:'all' })
  expect(filter.element.checked).toBe(false)
  await map.setProps({ faction:'colonial' })
  expect(filter.element.checked).toBe(true)
})

it('dismisses the map preview without clearing waypoints, guarding the mode while a click is pending', async () => {
  const { options, water, messages } = await open()
  const canvas = map.getComponent(MapCanvas)
  canvas.vm.$emit('route-waypoint', { region:region.id, point:[100,100] })
  await options.get('summary').trigger('click')
  expect(messages.at(-1)).toMatchObject({ action:'updateHover', value:null })
  expect(water.element.disabled).toBe(true)
  expect(options.text()).toContain('clear waypoints')
  await map.get('.clear-waypoints').trigger('click')
  expect(water.element.disabled).toBe(false)
})

it('shortens only the hint when the map has less room for search', async () => {
  const observers = new Map()
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback) { this.callback = callback }
    observe(target) { observers.set(target, this.callback) }
    disconnect() {}
  })
  await open()
  const field = map.get('input[type=search]')
  const resize = async width => {
    observers.get(field.element)([{ target:field.element, contentRect:{ width } }])
    await flushPromises()
  }
  await resize(115)
  expect(field.attributes('placeholder')).toBe('find a place…')
  expect(field.attributes('aria-label')).toBe('Find a region or place')
  await field.setValue('dead')
  await resize(300)
  expect(field.attributes('placeholder')).toBe('Find a region or place…')
  expect(field.element.value).toBe('dead')
  await field.trigger('keydown', { key:'Escape' })
  expect(field.element.value).toBe('')
})
