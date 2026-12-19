// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, provide, ref, vShow, withDirectives } from 'vue'
import atlas from '../../public/map/atlas.json'
import able from '../../public/replay/geography/able.json'
import { geographyFor, replayAtlas } from '../war-replay/geography.mjs'
import ReplayMap from '../war-replay/ReplayMap.vue'
import MapCanvas from './MapCanvas.vue'
import { frame, point, regionsIndex } from './model.mjs'
import { createMapCamera, mapCameraKey } from './use-map-camera.mjs'

const main = 'DeadLandsHex'
const regions = regionsIndex(atlas, null)
const active = regions.find(r => r.id === main)
function historyAtlas(war) {
  const entry = { shard: 'able', war }
  return replayAtlas(atlas, entry, null, geographyFor(able, entry))
}
const capture = new Map([[main, { WARDENS: 1, COLONIALS: 0, NONE: 0, unknown: 0,
  sites: [{ id: 'report', name: 'Report', kind: 'town', owner: 'WARDENS', at: 1, coordinates: { x: .6, y: .45 } }],
}]])
let wrapper
const view = svg => svg.attributes('viewBox').split(' ').map(Number)
const surface = () => wrapper.get('svg[role="group"]')
const pane = { left: 20, top: 10, width: 1200, height: 525 }
let observers
function workspace(initial = 'present', retainPresent = false, region = active) {
  const mode = ref(initial), time = ref(10)
  observers = new Map()
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback) { this.callback = callback }
    observe(target) { observers.set(target, contentRect => this.callback([{ target, contentRect }])) }
    disconnect() {}
  })
  wrapper = mount(defineComponent({ setup() {
    provide(mapCameraKey, createMapCamera())
    return () => {
      const live = mode.value === 'present'
      const present = live || retainPresent ? withDirectives(h(MapCanvas, {
        atlas, regions, region, layer: 'all',
      }), [[vShow, live]]) : null
      const past = live ? null : h(ReplayMap, {
        key: mode.value, atlas: historyAtlas(mode.value), observations: capture, region: region?.id ?? '', cursor: time.value, modernArt:mode.value === 142,
      })
      return [present, past]
    }
  } }))
  return { mode, time }
}
async function size(rect = pane, svg) {
  await nextTick()
  observers.get((svg ?? surface()).element)(rect)
  await nextTick()
}
async function key(key) { await surface().trigger('keydown', { key }) }
async function scroll(svg, u, v, delta) {
  svg.element.getBoundingClientRect = () => pane
  const event = new MouseEvent('wheel', { clientX: pane.left + u * pane.width, clientY: pane.top + v * pane.height,
    bubbles: true, cancelable: true })
  Object.defineProperties(event, { deltaY: { value: delta }, deltaMode: { value: 0 } })
  svg.element.dispatchEvent(event)
  await nextTick()
  expect(event.defaultPrevented).toBe(true)
}
afterEach(() => { wrapper?.unmount(); vi.unstubAllGlobals() })

it('retains the zoom and pan in both directions across a same-size present and WC142 viewport', async () => {
  const { mode, time } = workspace()
  await size()
  const initial = view(surface())
  await key('+'); await key('ArrowRight'); await key('ArrowUp')
  const present = view(surface())
  expect(present[2]).toBeCloseTo(initial[2] / 2)
  expect(present[2] / present[3]).toBeCloseTo(pane.width / pane.height)

  mode.value = 142; await nextTick()
  expect(view(surface())).toEqual(present)
  await size()
  time.value += 1; await nextTick()
  expect(view(surface())).toEqual(present)
  const u = .32, v = .66
  await scroll(surface(), u, v, 90)
  const historic = view(surface())
  expect(historic[2]).toBeGreaterThan(present[2])
  expect(historic[0] + historic[2] * u).toBeCloseTo(present[0] + present[2] * u)
  expect(historic[1] + historic[3] * v).toBeCloseTo(present[1] + present[3] * v)
  mode.value = 'present'; await nextTick()
  expect(view(surface())).toEqual(historic)
})

it.each(['present', 142])('switches from hex labels to subhex details at 4× on %s', async mode => {
  workspace(mode, false, null)
  await size()
  // Cumulative wheel deltas of 554 and 555 straddle 4× at exp(delta * .0025).
  for (const delta of [-200, -200, -154]) await scroll(surface(), .5, .5, delta)
  expect(surface().find('.hex-title').exists()).toBe(true)
  await scroll(surface(), .5, .5, -1)
  expect(surface().find('.hex-title').exists()).toBe(false)
  expect(surface().find('.subhex-names').exists()).toBe(true)
})

it.each(['present', 142])('culls names independently of detail markers on small viewports on %s', async mode => {
  workspace(mode, false, null)
  await size({ width:240, height:300 })
  await key('+'); await key('+')
  const svg = surface()
  expect(svg.find('.hex-title').exists()).toBe(false)
  expect(svg.find('.subhex-names').exists()).toBe(false)
  if (mode === 142) expect(svg.find('.site').exists()).toBe(true)
  await size(pane)
  expect(svg.find('.subhex-names').exists()).toBe(true)
  await size({ width:240, height:300 })
  expect(svg.find('.subhex-names').exists()).toBe(false)
  if (mode === 142) expect(svg.find('.site').exists()).toBe(true)
})

it.each(['present', 142])('zooms out to half the fitted map and resets on %s', async mode => {
  workspace(mode, false, null)
  await size()
  const initial = view(surface())
  for (let i=0; i<3; i++) await scroll(surface(), .5, .5, 250)
  expect(view(surface())[2]).toBeCloseTo(initial[2] * 2)
  const left = view(surface())[0]
  await key('ArrowRight')
  expect(view(surface())[0]).toBeGreaterThan(left)
  await key('Escape')
  expect(view(surface())).toEqual(initial)
})

it.each(['present', 142])('anchors a two-finger zoom and suppresses accidental selections on %s', async mode => {
  workspace(mode)
  await size()
  const svg = surface()
  svg.element.getBoundingClientRect = () => pane
  svg.element.getScreenCTM = () => null
  const pinch = async (type, id, x, y = 220) => {
    svg.element.dispatchEvent(new PointerEvent(type, { bubbles:true, pointerType:'touch', pointerId:id,
      isPrimary:id === 1, button:0, clientX:x, clientY:y }))
    await nextTick()
  }
  const start = view(svg)
  await pinch('pointerdown', 1, 420)
  await pinch('pointerdown', 2, 620)
  await pinch('pointermove', 1, 350, 240)
  await pinch('pointermove', 2, 750, 240)
  const after = view(svg)
  expect(after[2]).toBeCloseTo(start[2] / 2)
  // The atlas point under the midpoint follows both translating fingers.
  expect(after[0] + after[2] * 530 / pane.width).toBeCloseTo(start[0] + start[2] * 500 / pane.width)
  expect(after[1] + after[3] * 230 / pane.height).toBeCloseTo(start[1] + start[3] * 210 / pane.height)
  await pinch('pointerup', 2, 750, 240)
  await pinch('pointermove', 1, 370, 240)
  expect(view(svg)[0]).toBeCloseTo(after[0] - 20 * after[2] / pane.width)
  await pinch('pointercancel', 1, 370, 240)
  const finished = view(svg)
  await pinch('pointermove', 2, 670, 240)
  expect(view(svg)).toEqual(finished)
  if (mode === 142) {
    await svg.get('.hex').trigger('click', { detail:1 })
    expect(wrapper.getComponent(ReplayMap).emitted('region')).toBeUndefined()
  }
})

it('measures between replay clicks without creating a live waypoint or using an older scale', async () => {
  const { mode } = workspace(142)
  await size()
  expect(wrapper.find('.map-actions').exists()).toBe(false)
  const svg = surface(), initial = view(svg)
  svg.element.getScreenCTM = () => new DOMMatrix()
  vi.stubGlobal('DOMPoint', class {
    constructor(x,y) { this.x=x; this.y=y }
    matrixTransform() { return this }
  })
  const event = async (type, dx) => {
    svg.element.dispatchEvent(new PointerEvent(type, { bubbles:true, pointerId:3, button:0, isPrimary:true,
      clientX:active.cx+dx, clientY:active.cy }))
    await nextTick()
  }
  const click = dx => svg.get(`.hex[data-region="${main}"] .hex-fill`).trigger('click', { detail:1, clientX:active.cx+dx, clientY:active.cy })
  await click(0)
  await event('pointermove', 30)
  expect(svg.get('.ruler-drawing circle').attributes('r')).toBe('30')
  await click(50)
  expect(view(svg)).toEqual(initial)
  expect(svg.get('.ruler-drawing circle').attributes('r')).toBe('50')
  expect(svg.get('.ruler-drawing text').text()).toContain('546 m')
  await svg.trigger('contextmenu')
  await event('pointermove', 20)
  expect(svg.get('.ruler-drawing circle').attributes('r')).toBe('20')
  expect(wrapper.getComponent(ReplayMap).emitted('region')).toHaveLength(2)
  mode.value = 83; await nextTick()
  expect(surface().find('.ruler-drawing').exists()).toBe(false)
  mode.value = 'present'; await nextTick()
  expect(surface().find('.ruler-drawing').exists()).toBe(false)
  await key('Escape')
  expect(surface().find('.ruler-drawing').exists()).toBe(false)
  expect(view(surface())).toEqual(initial)
})

it('remounts the present inspector without zooming a restored world overview', async () => {
  const { mode } = workspace(142)
  await size()
  const overview = view(surface())
  mode.value = 'present'; await nextTick()
  expect(view(surface())).toEqual(overview)
})

it('ignores zero-sized measurements from a hidden live map and reuses the visible size', async () => {
  const { mode } = workspace('present', true)
  const live = surface()
  await size()
  mode.value = 142; await nextTick()
  const replay = wrapper.findAll('svg[role="group"]')[1]
  await size({ width: 999, height: 525 }, replay)
  const before = view(replay)
  await size({ width: 0, height: 0 }, live)
  expect(view(replay)).toEqual(before)
  mode.value = 'present'; await nextTick()
  expect(view(live)).toEqual(before)
})

it('fits and projects an older footprint without changing its report placement or the modern camera', async () => {
  const { mode } = workspace()
  await size(); await key('+'); await key('ArrowLeft')
  const modern = view(surface())
  mode.value = 83; await nextTick(); await size()
  const historical = historyAtlas(83)
  const [left, top, w, h] = frame(historical)
  const [x, y, vw, vh] = view(surface())
  expect(vw / vh).toBeCloseTo(pane.width / pane.height)
  expect(vw).toBeCloseTo(Math.max(w, h * pane.width / pane.height))
  expect([x, y + vh]).toEqual([expect.closeTo(left + (w - vw) / 2), expect.closeTo(top + h)])
  const deadlands = historical.regions.find(r => r.id === main)
  expect(surface().find('.site').exists()).toBe(false)
  await key('+'); await key('+'); await key('+')
  expect(surface().get('.site').attributes('transform')).toContain(`translate(${point(deadlands, capture.get(main).sites[0].coordinates, historical.geometry.hexRadius).join(',')})`)
  await key('ArrowDown')
  const past = view(surface())
  mode.value = 'present'; await nextTick()
  expect(view(surface())).toEqual(modern)
  mode.value = 83; await nextTick()
  expect(view(surface())).toEqual(past)
})
