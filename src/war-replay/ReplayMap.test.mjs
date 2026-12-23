// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import MapCanvas from '../war-map/MapCanvas.vue'
import ReplayMap from './ReplayMap.vue'
import { mapAt } from './model.mjs'
import { historyRows } from '../war-map/history-rows.mjs'
import { point } from '../war-map/model.mjs'

const radius = 100, height = Math.sqrt(3) * radius
const hex = { id:'TestHex', name:'Test region', cx:radius, cy:height/2 }
const atlas = { geometry:{ width:200, height, hexWidth:200, hexHeight:height, hexRadius:radius }, regions:[hex], history:{} }
const pair = { wardens:419, colonials:203 }
const rate = { wardens:81, colonials:33 }
const report = (id, x, owner, kind = 'town') => ({ id, kind, owner, at:1, name:`Site ${id}`, coordinates:{ x, y:.5 } })
const reports = [report(1,.44,'WARDENS'), report(2,.55,'COLONIALS','relic'), report(3,.5,'NONE')]
const record = sites => new Map([[hex.id, { sites, WARDENS:1, COLONIALS:1, NONE:1, unknown:0 }]])
const props = { atlas, observations:record(reports), cursor:864000, hasRegional:true,
  casualties:{ regions:{ [hex.id]:[pair,rate] }, fresh:true }, modernArt:true, rdz:true }
const zoomToDetails = async wrapper => {
  const surface = wrapper.get('.surface')
  await surface.trigger('keydown', { key:'+' })
  expect(wrapper.find('.site').exists()).toBe(false)
  await surface.trigger('keydown', { key:'+' })
}

it('uses present terrain, reported cell classes, typography, heat and marker sizes at the same camera pose', async () => {
  const liveSites = reports.map(site => {
    const [px,py] = point(hex, site.coordinates, radius)
    return { ...site.coordinates, px, py, i:site.id, name:site.name, teamId:site.owner,
      iconType:site.kind === 'relic' ? 45 : 56, flags:0, category:'base' }
  })
  const present = mount(MapCanvas, { props:{ atlas, regions:[{ ...hex, sites:liveSites, casualties:pair, casualtyRate:rate }], layer:'all', rdz:true } })
  const replay = mount(ReplayMap, { props })
  const attr = (w, selector, name) => w.findAll(selector).map(e => e.attributes(name))
  expect(attr(replay,'.surface','viewBox')).toEqual(attr(present,'.surface','viewBox'))
  expect(replay.get('.terrain-art image').attributes('href')).toBe('/map/terrain/overview.webp')
  expect(attr(replay,'.terrain-art image','href')).toEqual(attr(present,'.terrain-art image','href'))
  expect(replay.get('.rdz-band').attributes('d')).toBe(present.get('.rdz-band').attributes('d'))
  expect(replay.get('.casualty-count').text()).toBe(present.get('.casualty-count').text())
  expect(replay.get('.frontline').attributes('color')).toBe(present.get('.frontline').attributes('color'))
  expect(attr(replay,'.subhex','points')).toEqual(attr(present,'.subhex','points'))
  expect(attr(replay,'.subhex','class')).toEqual(attr(present,'.subhex','class'))
  expect(attr(replay,'.subhex','style')).toEqual([undefined, undefined, undefined])
  await replay.get('.hex').trigger('click')
  expect(replay.emitted('region')).toEqual([[hex.id]])
  expect(replay.find('.site').exists()).toBe(false)
  expect(replay.find('.subhex.highlight').exists()).toBe(false)
  await zoomToDetails(present)
  await zoomToDetails(replay)
  expect(attr(replay,'.surface','viewBox')).toEqual(attr(present,'.surface','viewBox'))
  expect(attr(replay,'.terrain-detail','href')).toEqual(['/map/terrain/TestHex.webp'])
  expect(attr(replay,'.terrain-art image','href')).toEqual(attr(present,'.terrain-art image','href'))
  expect(attr(replay,'.site','transform')).toEqual(attr(present,'.site','transform'))
  expect(attr(replay,'.site-icon','href')).toEqual(attr(present,'.site-icon','href'))
  expect(attr(replay,'.site-icon','width')).toEqual(attr(present,'.site-icon','width'))
  expect(replay.findAll('.site')).toHaveLength(3)
  present.unmount()
  replay.unmount()
})

it('uses the same passive, detail-only positions and period artwork on both history canvases', async () => {
  const terrain = {TestHex:'/replay/terrain/0123456789abcdef.webp'}
  const positions = new Map([[hex.id,[{px:100,py:height/2,iconType:17,region:hex.id,name:'Refinery'}]]])
  const history = {...props,terrain,positions,modernArt:false}
  const regions = [{...hex,sites:[],labels:[]}]
  for (const w of [mount(ReplayMap,{props:history}),mount(MapCanvas,{props:{atlas,regions,history,layer:'all'}})]) {
    expect(w.findAll('.terrain-art image').map(n=>n.attributes('href'))).toEqual([terrain.TestHex])
    expect(w.find('.historical-positions').exists()).toBe(false)
    const cells = w.findAll('.subhex').length
    await zoomToDetails(w)
    const markers = w.get('.historical-positions')
    expect(markers.attributes('pointer-events')).toBe('none')
    expect(markers.get('image').attributes('href')).toBe('/map/site-icons/MapIconManufacturing.png')
    expect(markers.find('.site').exists()).toBe(false)
    expect(markers.get('title').text()).toContain('status unknown')
    const update = statusFor => w.setProps(w.props('history') ? {history:{...history,statusFor}} : {statusFor})
    await update(() => ({at:100,teamId:'WARDENS',flags:4}))
    expect(markers.get('image').attributes('href')).toContain('Manufacturing-warden.png')
    expect(markers.get('title').text()).toContain('Warden build site\nlast observed')
    expect(markers.find('path').exists()).toBe(true)
    await update(() => ({at:101,teamId:'NONE',flags:0}))
    expect(markers.get('image').attributes('opacity')).toBe('1')
    expect(markers.get('title').text()).toContain('Unclaimed')
    await update(() => undefined)
    expect(markers.get('image').attributes('opacity')).toBe('0.55')
    expect(w.findAll('.subhex')).toHaveLength(cells)
    w.unmount()
  }
})

it('culls historical icons at the same padded edge and refreshes them on pan and source changes', async () => {
  const history = { ...props, positions:new Map() }
  for (const w of [mount(ReplayMap,{props:history}),mount(MapCanvas,{props:{atlas,regions:[{...hex,sites:[],labels:[]}],history,layer:'all'}})]) {
    await zoomToDetails(w)
    const surface = w.get('.surface')
    const [left,,width] = surface.attributes('viewBox').split(' ').map(Number)
    const scale = 800 / width
    const edge = left + width + 1.65 / scale * (Math.min(7, 4 + scale * .65) + 2)
    const sites = [edge-.01, edge+.01].map((px,i) => ({px,py:hex.cy,region:hex.id,iconType:17,name:`Industry ${i}`}))
    const update = positions => w.setProps(w.props('history') ? {history:{...history,positions}} : {positions})
    const icons = () => w.findAll('.historical-positions image')
    await update(new Map([[hex.id,sites]]))
    expect(icons()).toHaveLength(1)
    const first = icons()[0].element
    await surface.trigger('keydown', { key:'ArrowRight' })
    expect(icons()).toHaveLength(2)
    expect(icons()[0].element).toBe(first)
    await update(null)
    expect(icons()).toHaveLength(0)
    w.unmount()
  }
})

it('shares loss ages and last-owner stars on both historical canvases without a takeover tint', async () => {
  const sites = [{...reports[2], region:hex.id, observations:[[1,'WARDENS'],[10,null],[25,null]]}]
  const history = {...props, cursor:25, observations:mapAt(sites,25)}
  const regions = historyRows(atlas,history)
  for (const w of [mount(ReplayMap,{props:history}),mount(MapCanvas,{props:{atlas,regions,history,layer:'all'}})]) {
    await zoomToDetails(w)
    expect(w.get('.last-owner.warden').text()).toBe('*')
    expect(w.get('.capture-age').text()).toBe('<1m')
    await w.setProps(w.props('history') ? {history:{...history,cursor:70}} : {cursor:70})
    expect(w.get('.capture-age').text()).toBe('1m')
    expect(w.find('[style*="--capture"]').exists()).toBe(false)
    w.unmount()
  }
})

it('fades only confirmed takeovers on the replay clock, without resetting on upgrades', async () => {
  const hour = 3600, start = 10*hour
  const sites = reports.map(site => ({...site, region:hex.id, observations:[[1,site.owner]]}))
  sites[0].observations.push([start,'COLONIALS'],[start+hour,'COLONIALS'])
  const replay = mount(ReplayMap, {props:{...props, cursor:1, observations:mapAt(sites,1)}})
  for (const [hours,value] of [[-1,''],[0,'1'],[4,'0.5'],[18,'0.15'],[72,''],[100,''],[36,String(1/18)]]) {
    const cursor = start + hours*hour
    await replay.setProps({cursor, observations:mapAt(sites,cursor)})
    expect(replay.findAll('.subhex').map(c=>c.element.style.getPropertyValue('--capture'))).toEqual([value,'',''])
  }
  replay.unmount()
})

it('keeps unified archive hexes passive while preserving keyboard camera controls and place search', async () => {
  const replay = mount(ReplayMap, { props:{ ...props, minimal:true, modernArt:false } })
  const surface = replay.get('.surface')
  const pose = surface.attributes('viewBox')
  expect(surface.find('.terrain-art').exists()).toBe(false)
  const tile = surface.get('.hex')
  expect(tile.attributes('role')).toBe('img')
  expect(tile.attributes('aria-label')).toContain(hex.name)
  for (const attr of ['tabindex', 'aria-pressed']) expect(tile.attributes(attr)).toBeUndefined()
  await tile.get('.hex-fill').trigger('click', { detail:1 })
  await tile.trigger('keydown', { key:'Enter' })
  await tile.trigger('keydown', { key:' ' })
  expect(replay.emitted('region')).toBeUndefined()
  expect(surface.attributes('viewBox')).toBe(pose)
  expect(surface.find('.subhex.highlight').exists()).toBe(false)
  await zoomToDetails(replay)
  const zoomed = surface.attributes('viewBox')
  expect(zoomed).not.toBe(pose)
  await surface.trigger('keydown', { key:'ArrowLeft' })
  expect(surface.attributes('viewBox')).not.toBe(zoomed)
  await replay.get('input[type=search]').setValue('Site 2')
  await replay.get('[role=option]').trigger('click')
  expect(surface.findAll('.subhex.highlight')).toHaveLength(1)
  expect(surface.get('.site[data-site="2"]').attributes('aria-pressed')).toBe('true')
  expect(replay.emitted('region')).toBeUndefined()
  replay.unmount()
})

it('keeps archive-only states distinct and keeps shading anchors out of search results', async () => {
  const missing = { ...hex, id:'GapHex', cx:250, cy:height }
  const disabled = { ...missing, id:'DisabledHex', cx:400, cy:height/2, status:'disabled' }
  const estimated = { ...report(5,.56,'COLONIALS'), region:hex.id, name:'Unreported anchor', owner:null }
  const lost = report(2,.46,'WARDENS','relic')
  const history = [reports[0], lost, reports[2], report(4,.59,null)].map(site => ({ ...site, region:hex.id,
    observations:site === lost ? [[1,site.owner],[2,null],[3,'COLONIALS']] : [[1,site.owner]] }))
  // The axis-aligned square footprint may have reports, but never modern tiles or RDZ.
  const squareAtlas = { ...atlas, geometry:{ ...atlas.geometry, shape:'square', width:500 }, regions:[hex, missing, disabled] }
  const replay = mount(ReplayMap, { props:{ ...props, atlas:squareAtlas, cursor:1, observations:mapAt(history,1),
    anchors:new Map([[hex.id,[estimated]]]), openingSites:[{ ...estimated, owner:'COLONIALS' }],
    casualties:{ regions:{ [hex.id]:[pair,null] }, fresh:false }, region:hex.id } })
  expect(replay.find('.terrain-art,.rdz-band,.frontline').exists()).toBe(false)
  expect(replay.get('.casualty-count .hourly').text()).toBe('—')
  expect(replay.find('.subhex.contested').exists()).toBe(false)
  await replay.setProps({ cursor:2, observations:mapAt(history,2) })
  expect(replay.get('.subhex.unknown.contested:not(.estimated)').attributes('style')).toBeUndefined()
  expect(replay.find('.subhex.unknown:not(.estimated,.contested)').exists()).toBe(true)
  expect(replay.find('.subhex.colonial, pattern').exists()).toBe(false)
  expect(replay.get('.subhex.estimated').classes()).toContain('estimate-colonial')
  expect(replay.find('.subhex.neutral').exists()).toBe(true)
  expect(replay.find('[data-region="GapHex"] .hex-fill.missing').exists()).toBe(true)
  expect(replay.find('[data-region="DisabledHex"].disabled .subhex').exists()).toBe(false)
  await replay.get('input[type=search]').setValue('Unreported anchor')
  expect(replay.get('.results').text()).toContain('no matching')
  await replay.get('input[type=search]').setValue('Site 2')
  expect(replay.findAll('.subhex.highlight')).toHaveLength(1)
  expect(replay.get('.subhex.contested').classes()).toContain('highlight')
  await replay.get('input[type=search]').setValue('')
  expect(replay.get('.subhex.contested').classes()).not.toContain('highlight')
  await replay.setProps({ cursor:3, observations:mapAt(history,3) })
  expect(replay.find('.subhex.contested').exists()).toBe(false)
  expect(replay.find('.subhex.colonial').exists()).toBe(true)
  replay.unmount()
})

it('restores detail at the same camera pose when toggling between native, sampled and archived frames', async () => {
  const native = [20,35,33].map((iconType,i) => ({i,iconType,px:hex.cx+i,py:hex.cy,teamId:'WARDENS',flags:0}))
  const live = {regions:[{...hex,sites:native,labels:[]}],history:undefined}
  const history = {...props,observations:new Map()}
  const replay = icons => ({regions:historyRows(atlas,history),history:{...history,
    positions:new Map([[hex.id,icons.map((iconType,i) => ({iconType,region:hex.id,px:hex.cx+i,py:hex.cy}))]])}})
  const w = mount(MapCanvas,{props:{atlas,layer:'all',...live}})
  await zoomToDetails(w)
  const surface = w.get('.surface'), camera = surface.attributes('viewBox')
  const icons = () => w.findAll('image.site-icon').map(icon => icon.attributes('href').split('/').at(-1))
  const active = ['SalvageMapIcon.png','MapIconSafehouse-warden.png','MapIconStorageFacility-warden.png']
  const passive = ['SalvageMapIcon.png','MapIconSafehouse.png','MapIconStorageFacility.png']
  expect(icons()).toEqual(active)
  for (const [next,expected] of [[replay([20,35]),passive.slice(0,2)],[replay([20,35,33]),passive],[live,active],[replay([20,35]),passive.slice(0,2)],[live,active]]) {
    await w.setProps(next)
    expect(icons()).toEqual(expected)
    expect(w.findAll('.site')).toHaveLength(next.history ? 0 : 3)
    expect(surface.attributes('viewBox')).toBe(camera)
    await surface.trigger('keydown',{key:'-'})
    expect(icons()).toHaveLength(0)
    await surface.trigger('keydown',{key:'+'})
    expect(icons()).toEqual(expected)
  }
  w.unmount()
})
