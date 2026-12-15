// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { mount,flushPromises } from '@vue/test-utils'
import atlas from '../../public/map/atlas.json' with {type:'json'}
import WarMap from './WarMap.vue'

const hex = atlas.regions.find(r=>r.id==='DeadLandsHex')
const {cx:x,cy:y,id:region} = hex
const site = {x:.5,y:.5,iconType:33,flags:0,name:'Fixture Depot',teamId:'WARDENS'}
const snapshot = {schemaVersion:1,shard:'Able',warNumber:142,capturedAt:'2026-11-15T17:32:00Z',regions:{[region]:{mapItems:[site]}}}
const graph = { schemaVersion:1, atlasBuild:atlas.source.buildId, warNumbers:[142],
  source:{label:'test only',reference:'fixture',terms:'synthetic'},
  coverage:Object.fromEntries(['road','terrain','water','rail'].map(kind=>[kind,{status:kind==='road'?'partial':'missing',note:'fixture'}])),
  nodes:[{id:'a',x:x-10,y},{id:'b',x,y}],edges:[{from:'a',to:'b',kind:'road',metres:100,borderCrossings:1}],
  access:[{region,iconType:33,x:.5,y:.5,node:'b'}],
  speeds:{'truck-empty':{road:{mps:10,quality:'measured',source:'test only'}},
    'truck-loaded':{road:{mps:5,quality:'measured',source:'legacy fixture'}}},
}
let wrapper
async function open() {
  history.replaceState(null,'',`/?region=${region}`)
  const fetch=vi.fn(async path=>({ok:true,json:async()=>path.includes('atlas')?atlas:snapshot}))
  vi.stubGlobal('fetch',fetch)
  wrapper=mount(WarMap,{props:{faction:'warden'}})
  await flushPromises()
  const svg=wrapper.get('svg')
  vi.stubGlobal('DOMPoint',class { constructor(x,y){this.x=x;this.y=y} matrixTransform(){return this} })
  svg.element.getScreenCTM=()=>new DOMMatrix()
  return {svg,fetch}
}
async function pickFile(text, size=text.length) {
  const input=wrapper.get('input[type=file]')
  Object.defineProperty(input.element,'files',{value:[{size,text:async()=>text}],configurable:true})
  await input.trigger('change')
  await flushPromises()
}
const panel=()=>wrapper.get('.routing-panel')
const tool=value=>panel().get('select').setValue(value)
async function pointer(svg,event,x,y) {
  svg.element.dispatchEvent(new PointerEvent(event,{clientX:x,clientY:y,bubbles:true}))
  // Drive the single pending hover frame deterministically.
  await flushPromises()
}
async function click(svg,x,y) {
  await svg.trigger('click',{clientX:x,clientY:y,detail:1})
}
afterEach(()=>{wrapper?.unmount();history.replaceState(null,'','/');vi.unstubAllGlobals()})

it('imports only local graphs, compares hover routes for the selected faction, and clears on exit', async()=>{
  let frame
  vi.stubGlobal('requestAnimationFrame', cb=>{frame=cb;return 7})
  vi.stubGlobal('cancelAnimationFrame',()=>{frame=null})
  const {svg,fetch}=await open()
  expect(panel().text()).toContain('load in-region road data where available')
  await pickFile(JSON.stringify(graph))
  expect(fetch.mock.calls.map(c=>c[0]).sort()).toEqual(['/map/atlas.json','/map/live.json','/replay/openings/manifest.json'])
  await tool('nearest')
  await pointer(svg,'pointermove',x-10,y)
  expect(frame).toBeTypeOf('function')
  frame();await flushPromises()
  expect(panel().text()).toContain('0m 20s')
  expect(panel().text()).not.toContain('loaded truck')
  expect(panel().text()).toContain('Fixture Depot')
  expect(panel().text()).toContain('+10 s included')
  expect(svg.find('.route-line').exists()).toBe(true)
  expect(svg.get('.route-time').text()).toBe('Dunne Transport · 0m 20s')
  await panel().findAll('select')[2].setValue('COLONIALS')
  expect(panel().text()).toContain('no matching friendly storage')
  expect(svg.find('.route-line').exists()).toBe(false)
  await panel().findAll('select')[2].setValue('WARDENS')
  expect(svg.find('.route-line').exists()).toBe(true)
  await pointer(svg,'pointerleave',x-10,y)
  expect(svg.find('.route-line').exists()).toBe(false)
  await svg.trigger('keydown',{key:'Escape'})
  expect(panel().get('select').element.value).toBe('inspect')
  expect(new URLSearchParams(location.search).get('region')).toBe(region)
})

it('draws ordered waypoint legs, undo removes the route, and invalid or oversized files stay inert',async()=>{
  const {svg}=await open()
  await pickFile('not JSON')
  expect(panel().get('[role=alert]').text()).toContain('could not read')
  await pickFile('{}',5*1024*1024+1)
  expect(panel().get('[role=alert]').text()).toContain('exceeds 5 MiB')
  await pickFile(JSON.stringify(graph))
  await tool('waypoints')
  await click(svg,x-10,y)
  await click(svg,x,y)
  expect(panel().text()).toContain('2 / 12 waypoints')
  expect(panel().text()).toContain('0m 20s')
  expect(svg.get('.route-line').attributes('points')).toBe(`${x-10},${y} ${x},${y}`)
  await panel().findAll('button').find(b=>b.text()==='undo point').trigger('click')
  expect(svg.find('.route-line').exists()).toBe(false)
  await panel().findAll('select')[1].setValue('water')
  expect(panel().text()).toContain('no network coverage for this mode')
  await pickFile(JSON.stringify({...graph,warNumbers:[141]}))
  expect(panel().text()).toContain('does not cover the selected Able war')
})
