// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import atlas from '../../public/map/atlas.json' with { type: 'json' }
import { regionsIndex } from './model.mjs'
import { historyRows } from './history-rows.mjs'
import { nativeSites } from './subregions.mjs'
import { searchPlaces } from './place-search.mjs'
import MapCanvas from './MapCanvas.vue'

const main = 'DeadLandsHex', neighbor = 'CallahansPassageHex', distant = 'BasinSionnachHex'
const marker = (name, x, y, iconType = 56) => ({ name, x, y, iconType, flags:0, teamId:'WARDENS' })
const regions = regionsIndex(atlas, { regions: {
  [main]: { mapItems:[marker('Test base', .42, .34), marker('Test relic', .58, .54, 45)], casualties: { wardens:0, colonials:0 } },
  [neighbor]: { mapItems:[marker('Nearby base', .5, .82)] },
  [distant]: { mapItems:[marker('Distant base', .5, .5)] },
} })
const region = id => regions.find(hex => hex.id === id)
let wrapper
function open(extra = {}) {
  wrapper = mount(MapCanvas, { props:{ atlas, regions, layer:'all', ...extra } })
  const svg = wrapper.get('svg')
  // Match the native SVG's default meet projection, including its letterbox.
  svg.element.getBoundingClientRect = () => ({ left:100, top:50, width:800, height:450 })
  const matrix = () => {
    const [x,y,w,h] = view(svg)
    const scale = Math.min(800/w, 450/h)
    return new DOMMatrix([scale, 0, 0, scale, 100 + (800-w*scale)/2-x*scale, 50 + (450-h*scale)/2-y*scale])
  }
  svg.element.getScreenCTM = matrix
  vi.stubGlobal('DOMPoint', class {
    constructor(x,y) { this.x=x; this.y=y }
    matrixTransform(m) { return { x:this.x*m.a+m.e, y:this.y*m.d+m.f } }
  })
  const screen = (x,y) => {
    const p = new DOMPoint(x,y).matrixTransform(matrix())
    return { clientX:p.x, clientY:p.y }
  }
  return {svg,screen}
}
const view = svg => svg.attributes('viewBox').split(' ').map(Number)
const tile = id => `.terrain-detail[href="/map/terrain/${id}.webp"]`
const visibleSites = () => wrapper.findAll('.site title').map(t => t.text().split(' · ')[0])
function pointer(svg, type, init = {}) {
  svg.element.dispatchEvent(new PointerEvent(type, { bubbles:true, pointerId:1, button:0, isPrimary:true, ...init }))
  return nextTick()
}
afterEach(() => { wrapper.unmount(); vi.unstubAllGlobals(); vi.useRealTimers() })

it('makes only active linked seaports selectable at overview zoom during water logi', async () => {
  const mapItems = [marker('Linked',.5,.5,52),marker('No water stop',.4,.4,52),{ ...marker('Scorched',.6,.6,52),flags:4 }]
  const waterStops = new Set([.5,.6].map(x => JSON.stringify([main,52,x,x])))
  open({ regions:regionsIndex(atlas,{regions:{ [main]:{mapItems} }}),routeTool:'map',waterStops })
  expect(visibleSites()).toEqual(['Linked'])
  await wrapper.get('image.transfer-port').trigger('click',{detail:1})
  expect(wrapper.emitted('route-waypoint')[0][0]).toMatchObject({region:main,storage:{iconType:52,x:.5,y:.5}})
  await wrapper.setProps({waterStops:null})
  expect(visibleSites()).toEqual([])
  await wrapper.setProps({waterStops,region:region(main),layer:'resource'})
  expect(visibleSites()).toEqual(['Linked'])
  await wrapper.setProps({layer:'all'})
  expect(visibleSites()).toEqual(['No water stop','Scorched','Linked'])
  expect(wrapper.findAll('.transfer-port')).toHaveLength(1)
  await wrapper.setProps({waterStops:null,layer:'resource'})
  expect(visibleSites()).toEqual([])
})

it('follows the pointer with the time only, without a corner popup or stale preview', async () => {
  const {svg} = open({ routeTool:'map', routeHoverDrawing:{shape:[], waypoints:[], etas:[{time:'1m 12s',depot:'Depot'}]} })
  expect(wrapper.find('.cursor-eta,.route-readout').exists()).toBe(false)
  await pointer(svg,'pointermove',{clientX:500,clientY:275})
  const label = () => svg.get('.cursor-eta')
  expect(label().text()).toBe('1m 12s')
  const initial = label().attributes('transform')
  await pointer(svg,'pointermove',{clientX:590,clientY:280})
  expect(label().attributes('transform')).not.toBe(initial)
  expect(wrapper.find('.ruler-drawing,.route-readout').exists()).toBe(false)
  await pointer(svg,'pointerleave')
  expect(wrapper.find('.cursor-eta').exists()).toBe(false)
})

it('updates the cursor and preview without rebuilding region or marker layers', async () => {
  const name = vi.fn(() => 'Region'), siteName = vi.fn(() => 'Base')
  const site = { ...region(main).sites[0], get name() { return siteName() } }
  const hex = { ...region(main), sites:[site], get name() { return name() } }
  const {svg,screen} = open({ regions:[hex], routeTool:'map', minimal:true })
  async function preview() {
    name.mockClear(); siteName.mockClear()
    await pointer(svg,'pointermove',screen(site.px,site.py))
    await wrapper.setProps({routeHoverDrawing:{shape:[], waypoints:[], etas:[{time:'1m 23s'}]}})
    expect(svg.get('.cursor-eta').text()).toBe('1m 23s')
    expect(name).not.toHaveBeenCalled()
    expect(siteName).not.toHaveBeenCalled()
  }
  expect(svg.get('.hex-title').text()).toBe('Region')
  await preview()
  await wrapper.setProps({region:hex})
  expect(visibleSites()).toEqual(['Base'])
  await preview()
  await wrapper.setProps({layer:'resource'})
  expect(visibleSites()).toEqual([])
})

it('keeps the committed ETA at a click and instructions or errors in the inspector', async () => {
  const routeDrawing = {shape:[], waypoints:[], etas:[{time:'1m 12s'}], instruction:'Select the arrival seaport marker.'}
  const {svg} = open({routeTool:'map', hasRouteWaypoints:true, routeDrawing})
  await svg.trigger('click',{detail:1,clientX:500,clientY:275})
  expect(svg.get('.cursor-eta').text()).toBe('1m 12s')
  expect(wrapper.get('.canvas-help').text()).toContain('arrival seaport')
  await pointer(svg,'pointermove',{clientX:520,clientY:285})
  expect(svg.find('.cursor-eta').exists()).toBe(false)
  await wrapper.setProps({routeIssue:'Choose a different arrival seaport.'})
  expect(wrapper.get('.canvas-help').text()).toContain('Choose a different arrival seaport.')
  expect(wrapper.get('.canvas-help').text()).not.toContain('Select the arrival')
})

it('draws both sides of an ocean route without a line through the continent', () => {
  const shape = [[100,50],[80,40],[1820,40],[1800,50]]
  const ocean = 'The Oarbreaker Isles → Lykos Isle'
  const routeDrawing = {shape, breaks:[2], ocean, water:true, waypoints:[],
    etas:[{id:'barge',vehicle:'barge',metres:123,borders:1,time:'0m 32s'}]}
  open({routeTool:'map', hasRouteWaypoints:true, routeDrawing})
  expect(wrapper.findAll('.route-line').map(e => e.attributes('points'))).toEqual(['100,50 80,40','1820,40 1800,50'])
  expect(wrapper.get('.route-lines').attributes()).toMatchObject({ stroke:'#ccc', opacity:'.55' })
  expect(wrapper.findAll('.route-lines polyline')).toHaveLength(2)
  expect(wrapper.find('.route-outline').exists()).toBe(false)
  expect(wrapper.findAll('.ocean-exit')).toHaveLength(2)
  expect(wrapper.find('.route-readout').exists()).toBe(false)
})

it('offers one-step undo on a route without changing Escape or keyboard panning', async () => {
  const {svg} = open({ routeTool:'map' })
  expect(wrapper.find('.undo-waypoint').exists()).toBe(false)
  await wrapper.setProps({ hasRouteWaypoints:true })
  await wrapper.get('.undo-waypoint').trigger('click')
  await svg.trigger('keydown',{key:'Backspace'})
  expect(wrapper.emitted('route-undo')).toHaveLength(2)
  await wrapper.setProps({ routeBusy:true })
  expect(wrapper.get('.undo-waypoint').element.disabled).toBe(true)
  await svg.trigger('keydown',{key:'Backspace'})
  expect(wrapper.emitted('route-undo')).toHaveLength(2)
  await svg.trigger('keydown',{key:'Escape'})
  expect(wrapper.emitted('route-exit')).toHaveLength(1)
})

it('wheel zooms in both directions around an off-centre pointer without scrolling the page', async () => {
  const {svg,screen} = open()
  const anchor = [862, 590]
  const start = view(svg)
  const position = screen(...anchor)
  async function scroll(delta) {
    const event = new MouseEvent('wheel', { ...position, bubbles:true, cancelable:true })
    Object.defineProperties(event, { deltaY:{ value:delta }, deltaMode:{ value:0 } })
    svg.element.dispatchEvent(event)
    await nextTick()
    expect(event.defaultPrevented).toBe(true)
  }
  await scroll(-160)
  expect(view(svg)[2]).toBeLessThan(start[2])
  expect(screen(...anchor).clientX).toBeCloseTo(position.clientX)
  expect(screen(...anchor).clientY).toBeCloseTo(position.clientY)
  await scroll(160)
  expect(view(svg)[2]).toBeCloseTo(start[2])
  expect(wrapper.find('[aria-label="Zoom in"]').exists()).toBe(false)
  expect(wrapper.find('[aria-label="Zoom out"]').exists()).toBe(false)
})

it('formats and colors each faction’s hourly and cumulative figures separately', () => {
  open({ regions:[{ ...region(main), casualtyRate:{wardens:2005,colonials:7995}, casualties:{wardens:9999,colonials:123321} }] })
  expect(wrapper.get('.hourly').text()).toBe('2005/h 7995/h')
  expect(wrapper.findAll('.unit').map(n => n.text())).toEqual(['/h', '/h'])
  expect(wrapper.get('.cumulative').text()).toBe('9999 123,321')
  expect(wrapper.findAll('.casualty-count > tspan .w').map(n => n.text())).toEqual(['2005/h','9999'])
  expect(wrapper.findAll('.casualty-count > tspan .c').map(n => n.text())).toEqual(['7995/h','123,321'])
  expect(wrapper.get('.region-name title').text()).toContain('Warden 9999, Colonial 123,321 total')
})

it('centers comparisons outside each row using the lower count as denominator and the higher side’s color', async () => {
  const rows = (rate, total) => [{ ...region(main), casualtyRate:rate, casualties:total }]
  open({ regions:rows({wardens:123,colonials:100}, {wardens:300,colonials:500}) })
  const [hour, total] = wrapper.findAll('.comparison')
  expect(hour.text()).toBe('+23%')
  expect(hour.classes()).toContain('w')
  expect(total.text()).toBe('+67%')
  expect(total.classes()).toContain('c')
  for (const comparison of [hour,total]) expect(comparison.attributes('x')).toBe(wrapper.get('.hex-title').attributes('x'))
  expect(+hour.attributes('y')).toBeLessThan(+wrapper.get('.hourly').attributes('y'))
  expect(+total.attributes('y')).toBeGreaterThan(+wrapper.get('.cumulative').attributes('y'))
  await wrapper.setProps({regions:rows({wardens:0,colonials:4}, {wardens:10,colonials:10})})
  expect(wrapper.find('.comparison').exists()).toBe(false)
  await wrapper.setProps({regions:rows({wardens:9,colonials:20}, {wardens:20,colonials:10})})
  expect(wrapper.findAll('.comparison').map(n => n.text())).toEqual(['+100%'])
  await wrapper.setProps({regions:rows({wardens:10,colonials:15}, {wardens:20,colonials:9})})
  expect(wrapper.findAll('.comparison').map(n => n.text())).toEqual(['+50%'])
  await wrapper.setProps({regions:rows({wardens:50,colonials:10}, {wardens:1000,colonials:3001})})
  expect(wrapper.findAll('.comparison').map(n => n.text())).toEqual(['+400%'])
  await wrapper.setProps({regions:rows(null, {wardens:3000,colonials:1000})})
  expect(wrapper.get('.comparison').text()).toBe('+200%')
  await wrapper.setProps({regions:rows(null, {wardens:1000,colonials:1001})})
  expect(wrapper.findAll('.comparison').map(n => n.text())).toEqual(['<1%'])
})

it('always shows figures but starts the inner glow at 50 combined casualties/h', async () => {
  const rows = n => [{...region(main), casualtyRate:{wardens:23,colonials:n-23}}]
  open({regions:rows(49)})
  expect(wrapper.get('.hex-title').text()).toBe('Deadlands')
  expect(wrapper.find('.frontline').exists()).toBe(false)
  expect(wrapper.get('.hourly').text()).toBe('23/h 26/h')
  expect(wrapper.get('.cumulative').text()).toBe('0 0')
  await wrapper.setProps({regions:rows(50)})
  expect(wrapper.get('.hourly').text()).toBe('23/h 27/h')
  expect(wrapper.get('.cumulative').text()).toBe('0 0')
  expect(wrapper.get('.frontline').attributes('pointer-events')).toBe('none')
  expect(wrapper.get('.frontline [clip-path]').attributes('clip-path')).toContain(wrapper.get('.frontline clipPath').attributes('id'))
  let opacity = 0
  for (const n of [50,51,399,400,401,800,801,1200,1201,2000]) {
    await wrapper.setProps({regions:rows(n)})
    const next = Number(wrapper.get('.frontline [filter]').attributes('opacity'))
    expect(next).toBeGreaterThan(opacity)
    if ([51,400,401,801,1201].includes(n)) expect(next-opacity).toBeLessThan(.003)
    opacity = next
  }
  await wrapper.setProps({region:region(main)})
  expect(wrapper.find('.frontline').exists()).toBe(false)
})

it('culls detail in world view and shows neighboring terrain, sites and shading on the same surface', async () => {
  const {svg} = open()
  expect(wrapper.findAll('.terrain-art image')).toHaveLength(1)
  expect(visibleSites()).toEqual([])
  expect(wrapper.find('select').exists()).toBe(false)
  const deadlands = wrapper.get('[aria-label="Inspect Deadlands"]')
  expect(deadlands.get('.hourly').text()).toBe('—')
  expect(deadlands.get('.cumulative').text()).toBe('0 0')
  const y = selector => Number(deadlands.get(selector).attributes('y'))
  expect(y('.hourly')).toBeLessThan(y('.hex-title'))
  expect(y('.cumulative')).toBeGreaterThan(y('.hex-title'))
  const islands = wrapper.get('[aria-label="Inspect The Oarbreaker Isles"]')
  expect(islands.get('.hex-title').text()).toBe('The Oarbreaker Isles')
  expect(wrapper.find('[textLength],[lengthAdjust]').exists()).toBe(false)
  expect(+deadlands.get('.cumulative').attributes('font-size')).toBeLessThan(+deadlands.get('.hourly').attributes('font-size'))
  const overview = wrapper.get('image').element
  await wrapper.setProps({ region:region(main), selected:region(main).sites[0] })
  expect(wrapper.get('svg').element).toBe(svg.element)
  expect(wrapper.get('image').element).toBe(overview)
  expect(wrapper.find(tile(main)).exists()).toBe(true)
  expect(wrapper.find(tile(neighbor)).exists()).toBe(true)
  expect(wrapper.find(tile(distant)).exists()).toBe(false)
  expect(visibleSites()).toEqual(expect.arrayContaining(['Test base', 'Nearby base']))
  expect(visibleSites()).not.toContain('Distant base')
  expect(wrapper.find('.subhex.highlight').exists()).toBe(true)
  expect(wrapper.find('.hex-outline,.boundary').exists()).toBe(false)
  expect(wrapper.find('.casualty-count').exists()).toBe(false)
  expect(wrapper.get('.subhex-names').text()).toContain("Iron's End")
  expect(wrapper.get('image.site-icon').attributes('href')).toContain('/map/site-icons/')
})

it('selects markers in an adjacent region without recentering the map', async () => {
  wrapper = mount(defineComponent({ setup() {
    const active = ref(region(main)), selected = ref()
    return () => h(MapCanvas, { atlas, regions, layer:'all', region:active.value, selected:selected.value,
      onRegion:id => { active.value=region(id) }, onSite:i => { selected.value=active.value.sites.find(s=>s.i===i) },
    })
  } }))
  const svg = wrapper.get('svg')
  await svg.trigger('keydown', {key:'ArrowUp'})
  const start = view(svg)
  await wrapper.findAll('.site').find(s => s.text().includes('Nearby base')).trigger('click')
  expect(wrapper.getComponent(MapCanvas).props('selected').name).toBe('Nearby base')
  expect(wrapper.find('.marker').exists()).toBe(false)
  expect(view(svg)).toEqual(start)
})

it('highlights only matching subhex backgrounds for labels and nearby facilities', async () => {
  const left = {region:main, point:{x:.4,y:.32}}, right = {region:main, point:{x:.59,y:.55}}
  open({matches:[left,right]})
  expect(wrapper.findAll('.subhex.highlight')).toHaveLength(2)
  await wrapper.setProps({matches:[left]})
  expect(wrapper.get('.subhex.highlight').classes()).toContain('warden')
  await wrapper.setProps({matches:[]})
  expect(wrapper.find('.subhex.highlight').exists()).toBe(false)
})

it('pans by drag and keyboard, keeps coordinates across borders, and suppresses drag waypoints', async () => {
  const {svg,screen} = open({ region:region(main), routeTool:'waypoints' })
  const start = view(svg)
  const position = screen(region(main).cx, region(main).cy)
  await pointer(svg,'pointerdown',position)
  await pointer(svg,'pointermove',{ ...position, clientX:position.clientX - 40, buttons:1 })
  await pointer(svg,'pointerup',{ ...position, clientX:position.clientX - 40 })
  expect(view(svg)[0]).toBeGreaterThan(start[0])
  await svg.trigger('click',{ ...position, detail:1 })
  expect(wrapper.emitted('route-waypoint')).toBeUndefined()
  await svg.trigger('keydown',{ key:'ArrowLeft' })
  expect(view(svg)[0]).toBeLessThan(start[0])
  const p = [region(neighbor).cx, region(neighbor).cy + 45]
  const target = screen(...p)
  await pointer(svg,'pointerdown',target)
  await pointer(svg,'pointerup',target)
  await svg.trigger('click',{ ...target, detail:1 })
  const [route] = wrapper.emitted('route-waypoint')[0]
  expect(route.point[0]).toBeCloseTo(p[0]); expect(route.point[1]).toBeCloseTo(p[1])
})

it('routes clicks over passive unified overview names without selecting or centering a hex', async () => {
  const {svg,screen} = open({ minimal:true, routeTool:'map' })
  const label = svg.findAll('.region-name').find(name => name.get('.hex-title').text() === region(main).name)
  const pose = svg.attributes('viewBox')
  expect(label.attributes('role')).toBeUndefined()
  expect(label.attributes('tabindex')).toBeUndefined()
  await label.trigger('keydown', { key:'Enter' })
  await label.trigger('keydown', { key:' ' })
  await label.get('.hex-title').trigger('click', { detail:1, ...screen(region(main).cx, region(main).cy) })
  expect(wrapper.emitted('region')).toBeUndefined()
  expect(wrapper.emitted('route-waypoint')[0][0]).toMatchObject({region:main})
  expect(svg.attributes('viewBox')).toBe(pose)
  expect(svg.find('.subhex.highlight').exists()).toBe(false)
  await svg.trigger('keydown', { key:'+' })
  expect(svg.attributes('viewBox')).not.toBe(pose)
})

it('routes on ordinary map clicks and preserves named marker and region inspections in the standalone inspector', async () => {
  const {svg,screen} = open({ routeTool:'map' })
  const inspect = wrapper.get('[aria-label="Inspect Deadlands"] tspan')
  await inspect.trigger('click', { detail:1 })
  expect(wrapper.emitted('region')).toEqual([[main]])
  expect(wrapper.emitted('route-waypoint')).toBeUndefined()
  await wrapper.setProps({ region:region(main) })
  const targetSite = wrapper.findAll('.site').find(s => s.get('title').text().startsWith('Test base ·'))
  const site = region(main).sites[0], ground = [site.px+2,site.py+1]
  await targetSite.get('.site-hit').trigger('click', { ...screen(...ground), detail:1 })
  expect(wrapper.emitted('site')).toEqual([[site.i]])
  expect(wrapper.emitted('route-waypoint')[0][0]).toMatchObject({ point:ground.map(n => expect.closeTo(n)), region:main })

  const neighbourPoint = [region(neighbor).cx, region(neighbor).cy + 45]
  const target = screen(...neighbourPoint)
  await pointer(svg,'pointermove',target)
  const [hover] = wrapper.emitted('route-hover').at(-1)
  expect(hover.region).toBe(neighbor)
  expect(hover.point).toEqual(neighbourPoint.map(n => expect.closeTo(n)))
  expect(hover.fraction).toBeGreaterThan(0)
  await pointer(svg,'pointerdown',target)
  await pointer(svg,'pointerup',target)
  // A browser click has integer coordinates even after a subpixel pointerup.
  await svg.trigger('click', { clientX:Math.floor(target.clientX), clientY:Math.floor(target.clientY), detail:1 })
  expect(wrapper.emitted('route-waypoint').at(-1)).toEqual([hover])

  await pointer(svg,'pointermove',target)
  await svg.trigger('keydown', { key:'ArrowLeft' })
  expect(wrapper.emitted('route-hover').at(-1)).toEqual([null])
  await svg.trigger('keydown', { key:'Escape' })
  expect(wrapper.emitted('region').at(-1)).toEqual([''])
  expect(wrapper.emitted('route-exit')).toBeUndefined()
  await wrapper.setProps({ hasRouteWaypoints:true })
  await svg.trigger('keydown', { key:'Escape' })
  expect(wrapper.emitted('route-exit')).toHaveLength(1)
  vi.useFakeTimers()
  await pointer(svg,'pointerdown',target)
  vi.advanceTimersByTime(450)
  await pointer(svg,'pointerup',target)
  await svg.trigger('click', { ...target, detail:1 })
  expect(wrapper.emitted('route-waypoint')).toHaveLength(3)
  expect(wrapper.emitted('route-exit')).toHaveLength(1)
})

it('pinching at overview cannot add waypoints or leak into the next single tap', async () => {
  const {svg,screen} = open({ routeTool:'map' })
  const [x,y,w,h] = view(svg)
  const first = { pointerType:'touch', ...screen(x+w*.45,y+h/2) }
  const second = { ...first, pointerId:2, isPrimary:false, ...screen(x+w*.55,y+h/2) }
  await pointer(svg,'pointerdown',first)
  await pointer(svg,'pointerdown',second)
  await pointer(svg,'pointermove',{ ...second, clientX:second.clientX+100 })
  await pointer(svg,'pointerup',first)
  await pointer(svg,'pointerup',second)
  expect(view(svg)[2]).toBeLessThan(w)
  await svg.trigger('click',{ ...first, detail:1 })
  expect(wrapper.emitted('route-waypoint')).toBeUndefined()
  const tap = { pointerType:'touch', ...screen(region(main).cx, region(main).cy) }
  await pointer(svg,'pointerdown',tap)
  await pointer(svg,'pointerup',tap)
  await svg.trigger('click',{ ...tap, detail:1 })
  expect(wrapper.emitted('route-waypoint')).toHaveLength(1)
})

it('accepts a short tap at touch release, with or without the browser’s follow-up click', async () => {
  const {svg,screen} = open({routeTool:'map'})
  const point = [region(main).cx+.3, region(main).cy-.25]
  const tap = {pointerType:'touch', ...screen(...point)}
  for (const n of [1,2]) {
    await pointer(svg,'pointerdown',tap)
    await pointer(svg,'pointerup',tap)
    expect(wrapper.emitted('route-waypoint')).toHaveLength(n)
    expect(wrapper.emitted('route-waypoint').at(-1)[0].point).toEqual(point.map(x => expect.closeTo(x)))
  }
  await svg.trigger('click',{...tap,detail:1})
  expect(wrapper.emitted('route-waypoint')).toHaveLength(2)
  const label = wrapper.get('.region-name tspan')
  await pointer(label,'pointerdown',tap)
  await pointer(label,'pointerup',tap)
  await label.trigger('click',{...tap,detail:1})
  expect(wrapper.emitted('region')).toHaveLength(1)
  expect(wrapper.emitted('route-waypoint')).toHaveLength(2)
})

it('keeps touch selection of a verified seaport distinct from its invisible inspection hit area', async () => {
  const mapItems = [marker('Linked', .5,.5,52)]
  const waterStops = new Set([JSON.stringify([main,52,.5,.5])])
  const {screen} = open({routeTool:'map',regions:regionsIndex(atlas,{regions:{ [main]:{mapItems} }}),waterStops})
  const tap = {pointerType:'touch', ...screen(region(main).cx+1,region(main).cy)}
  for (const name of ['.transfer-port','.site-hit']) {
    const target = wrapper.get(name)
    await pointer(target,'pointerdown',tap)
    await pointer(target,'pointerup',tap)
    await target.trigger('click',{ ...tap,detail:1 })
  }
  const routes = wrapper.emitted('route-waypoint')
  expect(routes).toHaveLength(2)
  expect(routes[0][0].storage).toMatchObject({iconType:52,x:.5,y:.5})
  expect(routes[1][0].storage).toBeUndefined()
  expect(wrapper.emitted('site')).toHaveLength(2)
})

it('does not turn a browser-enlarged touch target into a storage entrance beside the actual tap', async () => {
  const mapItems = [marker('Linked', .5,.5,52)]
  const waterStops = new Set([JSON.stringify([main,52,.5,.5])])
  const {svg,screen} = open({routeTool:'map',regions:regionsIndex(atlas,{regions:{ [main]:{mapItems} }}),waterStops})
  const p = [region(main).cx+16,region(main).cy]
  const tap = {pointerType:'touch', ...screen(...p)}
  const markerTarget = wrapper.get('.transfer-port')
  const before = document.elementFromPoint
  document.elementFromPoint = () => svg.element
  try {
    await pointer(markerTarget,'pointerdown',tap)
    await pointer(markerTarget,'pointerup',tap)
    await markerTarget.trigger('click',{...tap,detail:1})
    const routes = wrapper.emitted('route-waypoint')
    expect(routes).toHaveLength(1)
    expect(routes[0][0].storage).toBeUndefined()
    expect(routes[0][0].point).toEqual(p.map(x => expect.closeTo(x)))
    expect(wrapper.emitted('site')).toBeUndefined()
  } finally { document.elementFromPoint = before }
})

it('lets a stationary touch preview and slide along a route without committing, even after release', async () => {
  vi.useFakeTimers()
  const {svg,screen} = open({routeTool:'map',hasRouteWaypoints:true})
  const tap = {pointerType:'touch', ...screen(region(main).cx,region(main).cy)}
  const target = [region(main).cx+24,region(main).cy+10]
  const slide = {pointerType:'touch', ...screen(...target)}
  const original = view(svg)
  await pointer(svg,'pointerdown',tap)
  vi.advanceTimersByTime(500)
  expect(wrapper.emitted('route-hover').at(-1)[0]?.region).toBe(main)
  await pointer(svg,'pointermove',slide)
  await pointer(svg,'pointerup',slide)
  await pointer(svg,'pointerleave',slide)
  await svg.trigger('click',{...slide,detail:1})
  expect(wrapper.emitted('route-hover').at(-1)[0].point).toEqual(target.map(x => expect.closeTo(x)))
  expect(wrapper.emitted('route-waypoint')).toBeUndefined()
  expect(view(svg)).toEqual(original)
  await pointer(svg,'pointerdown',tap)
  expect(wrapper.emitted('route-hover').at(-1)).toEqual([null])
  await pointer(svg,'pointerup',tap)
  expect(wrapper.emitted('route-waypoint')).toHaveLength(1)
})

it('cancels the touch preview timer on pan, pinch, cancellation or hiding the map', async () => {
  vi.useFakeTimers()
  const {svg,screen} = open({routeTool:'map',visible:true})
  const tap = {pointerType:'touch', ...screen(region(main).cx,region(main).cy)}
  for (const action of ['pan','pinch','cancel','hide']) {
    await pointer(svg,'pointerdown',tap)
    if (action === 'pan') await pointer(svg,'pointermove',{ ...tap,clientX:tap.clientX-25 })
    if (action === 'pinch') await pointer(svg,'pointerdown',{ ...tap,pointerId:2,isPrimary:false })
    if (action === 'cancel') await pointer(svg,'pointercancel',tap)
    if (action === 'hide') await wrapper.setProps({visible:false})
    vi.advanceTimersByTime(500)
    await pointer(svg,'pointerup',tap)
    if (action === 'pinch') await pointer(svg,'pointerup',{ ...tap,pointerId:2,isPrimary:false })
    if (action === 'hide') await wrapper.setProps({visible:true})
  }
  expect(wrapper.emitted('route-hover').every(([position]) => !position)).toBe(true)
  expect(wrapper.emitted('route-waypoint')).toBeUndefined()
})

it('shows straight-line distance alongside the route preview with exactly one selected point', async () => {
  const {svg,screen} = open({ region:region(main), routeTool:'map' })
  const a = [region(main).cx, region(main).cy], b = [a[0]+50,a[1]]
  await pointer(svg,'pointermove',screen(...b))
  expect(wrapper.find('.ruler-drawing').exists()).toBe(false)
  const routeDrawing = { waypoints:[a], shape:[], etas:[] }
  await wrapper.setProps({ hasRouteWaypoints:true, routeDrawing, routeHoverDrawing:{ extension:true, shape:[a,b], waypoints:[], etas:[{time:'0m 43s'}] } })
  expect(wrapper.get('.ruler-drawing text').text()).toBe('546 m')
  expect(wrapper.get('.cursor-eta').text()).toBe('0m 43s')
  expect(+wrapper.get('.cursor-eta').attributes('y')).toBeLessThan(-15)
  expect(wrapper.get('.hover-route .route-lines .route-line')).toBeTruthy()
  expect(wrapper.get('.hover-route .route-lines').attributes()).toMatchObject({ stroke:'#ddd', opacity:'.55' })
  expect(wrapper.get('.route-drawing:not(.hover-route) .route-lines').attributes('stroke')).toBe('#ccc')
  await wrapper.setProps({ routeDrawing:{ ...routeDrawing, waypoints:[a,b] } })
  expect(wrapper.find('.ruler-drawing').exists()).toBe(false)
  await wrapper.setProps({ routeDrawing })
  expect(wrapper.find('.ruler-drawing').exists()).toBe(true)
  await pointer(svg,'pointerleave',screen(...b))
  expect(wrapper.find('.ruler-drawing').exists()).toBe(false)
})

it('prevents the context menu and undoes only one accepted waypoint, never the entire route', async () => {
  const {svg} = open({ routeTool:'map', hasRouteWaypoints:true })
  const event = new MouseEvent('contextmenu', { button:2, bubbles:true, cancelable:true })
  svg.element.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(true)
  expect(wrapper.emitted('route-undo')).toHaveLength(1)
  await wrapper.setProps({routeBusy:true})
  await svg.trigger('contextmenu')
  await wrapper.setProps({routeBusy:false,hasRouteWaypoints:false})
  await svg.trigger('contextmenu')
  expect(wrapper.emitted('route-undo')).toHaveLength(1)
  expect(wrapper.emitted('route-exit')).toBeUndefined()
})

it('never starts a deferred ruler after leaving, panning, hiding, releasing or canceling', async () => {
  vi.useFakeTimers()
  const {svg,screen} = open({ region:region(main), visible:true })
  for (const action of ['pointerleave', 'pointercancel', 'pointerup', 'pointermove', 'hide']) {
    const p = screen(region(main).cx, region(main).cy)
    await pointer(svg,'pointerdown',p)
    if (action === 'hide') await wrapper.setProps({visible:false})
    else await pointer(svg,action,{...p, clientX:p.clientX+(action === 'pointermove' ? 20 : 0)})
    await vi.advanceTimersByTimeAsync(500)
    expect(wrapper.find('.ruler-drawing').exists(), action).toBe(false)
    await pointer(svg,'pointercancel',p)
  }
})

it('routes on the historical surface without promoting anchors or unlocated reports to markers', async () => {
  const lost = { id:0, kind:'town', name:'Lost town', coordinates:{x:.45,y:.5}, owner:null, wasTeam:'WARDENS' }
  const held = { id:1, kind:'relic', name:'Held relic', coordinates:{x:.55,y:.5}, owner:'COLONIALS' }
  const anchor = { id:'gap', region:main, kind:'town', name:'Unreported anchor', coordinates:{x:.6,y:.6} }
  const observations = new Map([[main,{sites:[lost, held, { ...held, id:2, coordinates:null }]}]])
  const history = { atlas, observations, anchors:new Map([[main,[anchor]]]), openingSites:[{...anchor,owner:'WARDENS'}],
    hasRegional:true, casualties:{regions:{[main]:[{wardens:12,colonials:5},null]}} }
  const rows = historyRows(atlas,history), hex = rows.find(r => r.id === main)
  expect(hex.sites.map(s => s.type)).toEqual(['Town Base','Relic Base'])
  expect(hex.sites[0]).toMatchObject({i:0, x:.45, y:.5, teamId:null, category:'base'})
  expect(hex.sites[1].teamId).toBe('COLONIALS')
  expect(searchPlaces(rows,'Unreported anchor')).toEqual([])
  const {svg,screen} = open({regions:rows,history,minimal:true,routeTool:'map',hasRouteWaypoints:true})
  expect(svg.classes()).toContain('history-surface')
  expect(wrapper.find('.canvas-help').exists()).toBe(false)
  expect(svg.find('.native-terrain').exists()).toBe(true)
  const area = svg.get(`.hex[data-region="${main}"]`)
  const title = svg.findAll('.region-name').find(name => name.get('.hex-title').text() === hex.name)
  expect(title.attributes('role')).toBeUndefined()
  expect(title.attributes('tabindex')).toBeUndefined()
  expect(title.get('.hourly').text()).toBe('—')
  expect(title.get('.cumulative').text()).toBe('12 5')
  expect(area.get('.estimated').classes()).toContain('estimate-warden')
  const contested = () => area.get('.subhex.unknown.contested:not(.estimated)')
  expect(contested().attributes('style')).toBeUndefined()
  expect(svg.find('pattern').exists()).toBe(false)
  await wrapper.setProps({matches:searchPlaces(rows,'Lost town')})
  expect(contested().classes()).toContain('highlight')
  await wrapper.setProps({matches:null})
  expect(contested().classes()).not.toContain('highlight')
  const position = screen(hex.cx,hex.cy)
  await pointer(area.get('.hex-fill'),'pointermove',position)
  expect(wrapper.emitted('route-hover').at(-1)[0].region).toBe(main)
  const pose = svg.attributes('viewBox')
  await area.get('.hex-fill').trigger('click',{detail:1,...position})
  await title.get('.hex-title').trigger('click',{detail:1,...position})
  expect(wrapper.emitted('route-waypoint').map(([route]) => route.region)).toEqual([main, main])
  expect(wrapper.emitted('region')).toBeUndefined()
  expect(svg.attributes('viewBox')).toBe(pose)
  await wrapper.setProps({region:hex})
  expect(visibleSites()).toEqual(['Lost town','Held relic'])
  expect(svg.find('[data-route-storage]').exists()).toBe(false)
  await svg.get('.site[data-site="0"]').trigger('click',{detail:1,...screen(hex.sites[0].px,hex.sites[0].py)})
  expect(wrapper.emitted('route-waypoint')).toHaveLength(3)
  expect(wrapper.emitted('site')[0]).toEqual([0])
  await svg.trigger('keydown',{key:'Backspace'})
  expect(wrapper.emitted('route-undo')).toHaveLength(1)
})

it('distinguishes disabled, unverified and absent history without leaking live observations', async () => {
  const layout = { ...atlas, regions:atlas.regions.map(r => ({ ...r,
    status:r.id === main ? 'disabled' : r.id === neighbor ? 'unknown' : 'active' })) }
  const history = {atlas:layout, observations:new Map([[main,{sites:[{id:1,kind:'town',name:'Disabled town',coordinates:{x:.5,y:.5}}]}]])}
  const rows = historyRows(layout,history)
  const {svg,screen} = open({atlas:layout,history,regions:rows,routeTool:'map'})
  expect(svg.get('.hex.disabled').find('.subhex').exists()).toBe(false)
  expect(svg.get('.hex.unknown').attributes('data-region')).toBe(neighbor)
  expect(svg.find('.hex.active .hex-fill.missing').exists()).toBe(true)
  expect(svg.find('.casualty-count').exists()).toBe(false)
  expect(rows.every(r => !r.observed && !r.sites.length)).toBe(true)
  expect(rows.some(r => r.labels.length)).toBe(true)
  for (const id of [main,neighbor]) await svg.trigger('click',{detail:1,...screen(region(id).cx,region(id).cy)})
  expect(wrapper.emitted('route-waypoint')).toBeUndefined()
  await wrapper.setProps({history:null, atlas, regions})
  expect(svg.classes()).not.toContain('history-surface')
  expect(svg.find('.hex-fill').exists()).toBe(false)
  expect(wrapper.find('.canvas-help').exists()).toBe(true)
})

it('shows a live loss age beneath the starred native name at the displayed time', async () => {
  const {id} = nativeSites(main).find(s => s.name === "Iron's End")
  const ages = { at:100, times:new Map(), lastOwners:new Map([[id,'WARDENS']]), losses:new Map([[id,100]]) }
  open({region:region(main), ages})
  expect(wrapper.get('.last-owner.warden').text()).toBe('*')
  expect(wrapper.get('.capture-age').text()).toBe('<1m')
  await wrapper.setProps({ages:{...ages,at:160}})
  expect(wrapper.get('.capture-age').text()).toBe('1m')
})

it('uses native location IDs for the live capture fade and the selected time when rewinding', async () => {
  const [a,b] = nativeSites(main)
  const sites = [b,a].map(s => marker(s.name,s.coordinates.x,s.coordinates.y,s.kind === 'town' ? 56 : 45))
  const live = regionsIndex(atlas,{regions:{[main]:{mapItems:sites}}})
  const times = new Map([[a.id,100]])
  const {svg} = open({regions:live,ages:{at:100,times}})
  const tint = () => svg.findAll('.region-overlay .subhex').map(c => c.element.style.getPropertyValue('--capture'))
  expect(tint()).toEqual(['','1'])
  await wrapper.setProps({ages:{at:100 + 36*3600,times}})
  expect(tint()).toEqual(['',String(1/18)])
  const history = {atlas,cursor:100 + 54*3600,observations:new Map([[main,{sites:[
    {...a,owner:'COLONIALS',takenAt:100}, {...b,owner:'WARDENS'},
  ]}]])}
  await wrapper.setProps({history,regions:historyRows(atlas,history)})
  expect(tint()).toEqual([String(1/52),''])
  await wrapper.setProps({history:{...history,cursor:100 + 72*3600}})
  expect(tint()).toEqual(['',''])
})

it('keeps the same native cells and camera when scrubbing from a report back to static geography', async () => {
  const anchors = nativeSites(main).slice(0,2)
  const history = {atlas, useNativeSeeds:true, anchors:new Map([[main,anchors]]), observations:new Map()}
  const rows = historyRows(atlas,history)
  const current = rows.find(r => r.id === main)
  const {svg} = open({history,regions:rows,region:current})
  const cells = () => svg.findAll(`.hex[data-region="${main}"] .subhex`)
  const geometry = cells().map(c => c.attributes('points'))
  const camera = view(svg)
  expect(geometry).toHaveLength(2)
  expect(searchPlaces(rows,anchors[0].name)[0]).toHaveProperty('label')
  expect(visibleSites()).toEqual([])
  const {kind,name,coordinates} = anchors[0]
  const report = {id:0,kind,name,coordinates,owner:'WARDENS'}
  const later = {...history,observations:new Map([[main,{sites:[report]}]])}
  await wrapper.setProps({history:later,regions:historyRows(atlas,later)})
  expect(cells().map(c => c.attributes('points'))).toEqual(geometry)
  expect(cells()[0].classes()).toContain('warden')
  expect(visibleSites()).toEqual([name])
  await wrapper.setProps({history,regions:rows})
  expect(cells().every(c => c.classes().includes('unknown'))).toBe(true)
  expect(visibleSites()).toEqual([])
  expect(view(svg)).toEqual(camera)
})
