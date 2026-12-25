// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import ReplayGraphs from './ReplayGraphs.vue'
import { controlReferences, hourlyGraph, smoothRates, timestamp } from './model.mjs'

const start = 1_700_000_000
const graph = [
  [start + 100, 1, 3, 0, 25],
  [start + 200, null, null, null, 50],
  [start + 5000, 2, 2, 300, 400],
  [start + 6000, 999, 1, 500, 600],
]
function charts(props = {}) {
  const wrapper = mount(ReplayGraphs, { props: {
    graph, start, end: start + 10_000, cursor: start + 5100, count: 3,
    references: [[[100, 750], [200, 500]]], ...props,
  } })
  const plots = wrapper.findAll('svg')
  // Default cursor is at +5100 seconds: each pixel spans 100 seconds.
  for (const plot of plots) plot.element.getBoundingClientRect = () => ({ left: 10, width: 51 })
  return { wrapper, plots, read: () => wrapper.get('.readout').text() }
}

it('compares every earlier war on the same shard, including partial records only to their last observation', () => {
  const wars = Array.from({length:14}, (_,i) => ({ id:`able-${i+1}`, shard:'able', war:i+1, partial:i===1 }))
  wars.push({id:'charlie-1', shard:'charlie', war:1})
  const series = Object.fromEntries(wars.map(w => [w.id, [[0,500],[w.war*10,450]]]))
  const references = controlReferences(wars, wars[12], series)
  expect(references).toHaveLength(12)
  expect(references[1]).toEqual([[0,500],[20,450]])
  const { plots:[control, casualties] } = charts({ paired:true, directRates:true, references })
  expect(control.findAll('.ghost')).toHaveLength(12)
  expect(control.findAll('.ghost')[1].attributes('d')).toMatch(/L2\.00000,54\.40$/)
  expect(control.findAll('.series')).toHaveLength(1)
  expect(control.get('.series').classes()).toContain('warden')
  expect(casualties.findAll('.series')).toHaveLength(2)
  expect(casualties.find('.ghost').exists()).toBe(false)
  const regional = Object.fromEntries(wars.map(w => [w.id, [[100,2,2],[120,1,3]]]))
  expect(controlReferences(wars,wars[12],regional,true)).toHaveLength(12)
})

it('clips comparison commands on rewind and reprojects replacement series, origins and bounds', async () => {
  const references = [[[0,500],[100,750],[150,null],[200,250],[25000,500]],[[200,1000]]]
  const { wrapper, plots:[control] } = charts({ references, referenceStart:start-50, cursor:start+150, count:1 })
  const paths = () => control.findAll('.ghost').map(p => p.attributes('d'))
  expect(paths()).toEqual(['M5.00000,28.00h.001M15.00000,72.00h.001','M15.00000,6.00h.001'])
  await wrapper.setProps({cursor:start+149})
  expect(paths()).toEqual(['M5.00000,28.00h.001'])
  await wrapper.setProps({cursor:start+25000,end:start+50000,referenceStart:start})
  expect(paths()).toEqual(['M0.00000,50.00h.001L2.00000,28.00M4.00000,72.00h.001M500.00000,50.00h.001','M4.00000,6.00h.001'])
  await wrapper.setProps({references:[[[0,0],[30000,500]]]})
  expect(paths()).toEqual(['M0.00000,94.00h.001'])
  await wrapper.setProps({count:0})
  expect(paths()).toEqual([])
})

it('smooths casualty lines by elapsed time, preserving raw readouts and resetting each faction at gaps', async () => {
  const reports = [[start,1,1,0,80],[start+3600,1,1,100,null],[start+5400,1,1,0,30],[start+9001,1,1,100,0]]
  const rows = smoothRates(reports)
  expect(rows[1].slice(3)).toEqual([50,null])
  expect(rows[2][3]).toBeCloseTo(50 / Math.sqrt(2))
  expect(rows[2][4]).toBe(30)
  expect(rows[3]).toEqual(reports[3])
  expect(smoothRates(reports.slice(0,2))).toEqual(rows.slice(0,2))
  const {wrapper, plots:[control,rates], read} = charts({paired:true, graph:reports, count:2, cursor:start+3600, directRates:true})
  expect(control.get('.series').attributes('d')).toContain('H360.00000V')
  expect(rates.get('.series').attributes('d')).toContain('L360.00000,39.00')
  expect(wrapper.findAll('.graph > .values')[1].text()).toContain('wardens 100')
  await rates.trigger('pointermove',{clientX:61})
  expect(read()).toContain('wardens 100')
  expect(reports[1][3]).toBe(100)
})

it('restarts clipped lines at the preceding report without drawing through a missing value or into the future', async () => {
  const reports = [[start,1,1,40,0],[start+100,3,1,50,null],[start+200,1,3,null,10],[start+300,1,1,500,0]]
  const { wrapper, plots:[control, rates] } = charts({paired:true, native:true, directRates:true,
    graph:reports, cursor:start+350, count:4, from:start+110})
  const line = (plot, team = 'warden') => plot.get(`.series.${team}`).attributes('d')
  expect(line(control)).toBe('M10.00000,28.00h.001H20.00000V72.00H30.00000V50.00H35')
  expect(line(rates)).toBe('M10.00000,85.20h.001M30.00000,6.00h.001H35')
  expect(line(rates,'colonial')).toBe('M20.00000,92.24h.001L30.00000,94.00H35')
  await wrapper.setProps({cursor:start+250,count:3})
  expect(line(rates)).toBe('M10.00000,6.00h.001')
  expect(line(rates,'colonial')).toBe('M20.00000,76.40h.001H25')
  await wrapper.setProps({from:start+220})
  expect(rates.find('.series.warden').exists()).toBe(false)
  expect(line(rates,'colonial')).toBe('M20.00000,6.00h.001H25')
  await wrapper.setProps({graph:[[start+200,1,1,10,5]],count:1})
  expect(line(rates)).toBe('M20.00000,6.00h.001H25')
})

it('plots the weighted native rate directly without a second hour of smoothing', () => {
  const reports = [[start,1,1,0,0],[start+600,1,1,100,0]]
  const { wrapper, plots:[,rates] } = charts({paired:true, graph:reports, count:2, cursor:start+600, directRates:true, native:true})
  expect(rates.get('.series').attributes('d')).toContain('L60.00000,6.00')
  expect(wrapper.findAll('.graph h3')[1].attributes('title')).toContain('4:2:1')
})

it('marks only the actual top gridline of the casualty scale, recalculating it with the visible range', async () => {
  const reports = [[start,1,1,12001,4],[start+4000,1,1,321,7],[start+5000,1,1,300,0]]
  const { wrapper } = charts({paired:true, directRates:true, graph:reports})
  const [control, rates] = wrapper.findAll('.graph')
  expect(control.find('.rate-ceiling').exists()).toBe(false)
  expect(rates.get('.rate-ceiling').text()).toBe('20,000/h')
  await wrapper.setProps({from:start+4000})
  expect(rates.get('.rate-ceiling').text()).toBe('400/h')
  await wrapper.setProps({count:0})
  expect(rates.find('.rate-ceiling').exists()).toBe(false)
})

it('does not fill a missing live rate with the previous historical aggregate', async () => {
  const report = [start,2,3,300,0,500,700]
  const graph = [report,[start+200,2,3,null,null,502,710]]
  const { wrapper, plots:[,rates], read } = charts({native:true, paired:true, directRates:true, graph, count:2, cursor:start+200})
  const figures = wrapper.findAll('.graph > .values')[1]
  expect(figures.text()).toContain('wardens — (502 total)')
  expect(figures.text()).toContain('colonials — (710 total)')
  await rates.trigger('pointermove',{clientX:61})
  expect(read()).toContain('Missing at this report')
})

it('shows shares beside their counts without a second row, extra axes or zoom hints', async () => {
  const { wrapper } = charts({paired:true, count:1, cursor:start + 100})
  const [control, rates] = wrapper.findAll('.graph')
  expect(control.get('.values .warden').text()).toBe('wardens 1 (25.0%)')
  expect(control.get('.values .colonial').text()).toBe('colonials 3 (75.0%)')
  expect(rates.get('.values').text()).not.toContain('%')
  expect(wrapper.find('.share, .heading span, .scale, svg text').exists()).toBe(false)
  await wrapper.setProps({graph:[[start,0,0,1,1]]})
  expect(control.get('.values').text()).not.toContain('%')
})

it('follows dated victory changes independently of the aggregate sample clock', async () => {
  const { wrapper, plots:[control], read } = charts({paired:true, count:1, cursor:start+180,
    victory:[[start+140,20,19,34],[start+160,21,19,34],[start+190,22,18,34]]})
  const [scores, casualties] = wrapper.findAll('.graph > .values')
  expect(scores.get('.warden').text()).toBe('wardens 1 (25.0%, 21/34)')
  expect(scores.get('.colonial').text()).toBe('colonials 3 (75.0%, 19/34)')
  expect(casualties.text()).not.toContain('/34')
  await control.trigger('pointermove',{clientX:52.5})
  expect(read()).toContain('wardens 1 (25.0%, 20/34)')
  await control.trigger('pointermove',{clientX:44})
  expect(read()).not.toContain('/34')
})

it('crops both plots to the timeline without shifting the elapsed day boundaries', async () => {
  const { wrapper, plots } = charts({end:start + 60 * 3600, cursor:start + 48 * 3600, from:start + 12 * 3600})
  for (const plot of plots) {
    expect(plot.attributes('viewBox')).toBe('200 0 600 100')
    expect(plot.get('.days').attributes('d')).toBe('M400 0V100M800 0V100')
  }
  await wrapper.setProps({from:start,cursor:start,count:0})
  for (const plot of plots) {
    expect(plot.attributes('viewBox')).toBe('0 0 1000 100')
    expect(plot.find('.days').exists()).toBe(false)
  }
})

it('numbers elapsed war days in both plots without restarting at graph zoom or a tab-only start', async () => {
  const { wrapper } = charts({paired:true,warStart:start-86400,end:start+3*86400,cursor:start+2.5*86400})
  const labels = () => wrapper.findAll('.day-mark').map(n=>n.text())
  expect(labels()).toEqual(['2','3','2','3'])
  await wrapper.setProps({from:start+1.5*86400})
  expect(labels()).toEqual(['3','3'])
  expect(wrapper.get('.day-mark').element.style.left).toBe('50%')
  await wrapper.setProps({cursor:start+1.75*86400})
  expect(labels()).toEqual([])
})

it('distinguishes recovered world estimates from missing totals and native rates', async () => {
  const { wrapper, plots:[,rate], read } = charts({paired:true, native:true, directRates:true,
    recovery:{first:start+50,last:start+150}, graph:[[start+100,1,1,100,200,null,null]], count:1, cursor:start+100})
  expect(wrapper.findAll('.graph > .values')[1].attributes('title')).toContain('WCSitrep estimate')
  await rate.trigger('focus')
  expect(read()).toContain('WCSitrep estimate')
  expect(read()).not.toContain('total')
})

it('fills a window between reports with the last valid step, and maps inspection and clicks to that range', async () => {
  const { wrapper, plots, read } = charts({from:start+5020,directRates:true})
  for (const plot of plots) {
    expect(plot.get('.series').attributes('d')).toMatch(/^M500\.00000,.*H510$/)
    await plot.trigger('pointermove',{clientX:35.5})
    expect(read()).toContain(timestamp(start+5060))
    await plot.trigger('click',{clientX:35.5})
  }
  expect(wrapper.emitted('seek')).toEqual([[start+5060],[start+5060]])
  await wrapper.setProps({cursor:start+9500,graph:graph.slice(0,3)})
  expect(plots[1].get('.series').attributes('d')).not.toContain('H950')
})

it('previews the last report at or before the exact seek time and preserves subpixel clicks', async () => {
  const { wrapper, plots: [control, casualties], read } = charts()
  const paths = () => wrapper.findAll('.series,.ghost').map(p => p.attributes('d'))
  const before = paths()
  await control.trigger('pointermove', { clientX: 11.75 })
  expect(read()).toContain(timestamp(start + 175))
  expect(read()).toContain(`Last report ${timestamp(start + 100)}`)
  expect(read()).toContain('wardens 1 (25.0%)')
  expect(read()).toContain('colonials 3 (75.0%)')
  expect(control.get('.probe').attributes('x1')).toBe('17.5')
  expect(control.attributes('viewBox')).toBe('0 0 510 100')
  expect(paths()).toEqual(before)
  await control.trigger('pointerleave')
  expect(wrapper.find('.readout').exists()).toBe(false)
  await casualties.trigger('pointerdown', { clientX: 11.75, pointerType: 'touch' })
  expect(read()).toContain('Tap to seek')
  expect(read()).toContain('Missing at this report')
  await casualties.trigger('pointercancel')
  expect(wrapper.find('.readout').exists()).toBe(false)
  expect(wrapper.emitted('seek')).toBeUndefined()
  await control.trigger('pointerdown', { clientX: 11.75 })
  await control.trigger('pointerup', { clientX: 11.75 })
  await control.trigger('pointerleave')
  await control.trigger('click', { clientX: 11 })
  expect(wrapper.emitted('seek')).toEqual([[start + 175]])
})

it('distinguishes missing fields and gaps, clamping the right edge to the replay cursor', async () => {
  const { wrapper, plots: [control, casualties], read } = charts()
  await control.trigger('pointermove', { clientX: 10 })
  expect(read()).toContain('No observations')
  await control.trigger('pointermove', { clientX: 12 })
  expect(read()).toContain('Missing at this report')
  expect(read()).not.toContain('%')
  await casualties.trigger('pointermove', { clientX: 55 })
  expect(read()).toContain('No rate reported in the past hour')
  expect(read()).not.toContain('colonials 50')
  await control.trigger('pointermove', { clientX: 70 })
  expect(read()).toContain(timestamp(start + 5100))
  expect(read()).toContain('wardens 2')
  expect(wrapper.text()).not.toContain('999')
  await control.trigger('click', { clientX: 70 })
  expect(wrapper.emitted('seek')).toEqual([[start + 5100]])
})

it('inspects only visible report times with keys, commits explicitly, and clears on range or region changes', async () => {
  const { wrapper, plots: [control], read } = charts()
  const key = key => control.trigger('keydown', { key })
  await control.trigger('focus')
  expect(read()).toContain(timestamp(start + 5100))
  await key('Home')
  expect(read()).toContain(timestamp(start + 100))
  await key('ArrowRight')
  expect(read()).toContain(timestamp(start + 200))
  await key('End')
  await key('ArrowRight')
  expect(read()).toContain(timestamp(start + 5000))
  await key('ArrowLeft')
  expect(wrapper.emitted('seek')).toBeUndefined()
  await key('Enter')
  expect(wrapper.emitted('seek')).toEqual([[start + 200]])
  await key('Home')
  await key('Escape')
  expect(wrapper.find('.readout').exists()).toBe(false)
  await key('Home')
  await wrapper.setProps({ from:start+150 })
  expect(wrapper.find('.readout').exists()).toBe(false)
  await key('Home')
  expect(read()).toContain(timestamp(start+200))
  await wrapper.setProps({ cursor: start + 250, count: 2 })
  expect(wrapper.find('.readout').exists()).toBe(false)
  await key('Home')
  await wrapper.setProps({ region: 'Deadlands', regionalRows: [] })
  expect(wrapper.find('.readout').exists()).toBe(false)
})

it('pairs raw hourly and total counts at the same report time, grouping only five or more digits', async () => {
  const { wrapper, plots:[,rates], read } = charts({paired:true, directRates:true, count:2,
    graph:[[start+3000,0,0,9999,10000,9999,null],[start+5000,0,0,2005,12345,123321,1000000]]})
  const labels = wrapper.findAll('.graph > .values')[1].text()
  expect(labels).toContain('wardens 2005 (123,321 total)')
  expect(labels).toContain('colonials 12,345 (1,000,000 total)')
  await rates.trigger('pointermove',{clientX:45})
  expect(read()).toContain('wardens 9999 (9999 total)')
  expect(read()).toContain('colonials 10,000')
  expect(read()).not.toContain('123,321')
  expect(read()).not.toContain('— total')
})

it('uses complete timestamp-matched rate sums and never substitutes cumulative losses', () => {
  const rows = [[100,1,2,1100,1200],[200,1,3,1110,1250],[300,3,4,1120,1280]]
  const overview = { times:[100,300], regions:{ a:[[500,600,4,7],[520,650,13,16]], b:[[600,600,0,9],[600,630,null,null]] } }
  expect(hourlyGraph(rows,overview)).toEqual([[100,1,2,4,16,1100,1200],[200,1,3,null,null,1110,1250],[300,3,4,null,null,1120,1280]])
})

it('normalizes older reports by elapsed time without bridging outages, resets or long gaps', () => {
  const series = [[0,0,0,10,20],[1800,0,0,10,25],[1810,0,0,null,null],[1820,0,0,12,30],[2420,0,0,1,32],[6021,0,0,100,200]]
  expect(hourlyGraph(series).map(row => row.slice(3,5))).toEqual([[null,null],[0,10],[null,null],[null,null],[null,12],[null,null]])
})

it('always shows both plots, with blank values and no fabricated series without reports', async () => {
  const { wrapper, plots: [control, rates], read } = charts({
    paired: true, graph: [], count: 0, capabilities: { captures: false, casualties: false },
    region: 'Deadlands', regionSelected: true, regionalError: true, regionalRows: [[start + 100, 8, 9, 15, 17]],
  })
  expect(wrapper.findAll('h3').map(h => h.text())).toEqual(['territory', 'casualties'])
  expect(wrapper.findAll('.values strong').map(v => v.text())).toEqual(['—', '—', '—', '—'])
  expect(wrapper.find('.region-caption, .note, .observed, .series, .ghost, .scale, button').exists()).toBe(false)
  await rates.trigger('pointermove', { clientX: 35 })
  expect(read()).toContain(timestamp(start + 2500))
  expect(read()).toContain('No observations by this time')
  await rates.trigger('keydown', { key: '+' })
  expect(rates.attributes('viewBox')).toBe(control.attributes('viewBox'))
  await rates.trigger('click', { clientX: 35 })
  expect(wrapper.emitted('seek')).toEqual([[start + 2500]])
  await wrapper.setProps({ start: start + 20_000, end: start + 25_000, cursor: start + 25_000 })
  expect(rates.attributes('viewBox')).toBe('0 0 1000 100')
  expect(wrapper.find('button').exists()).toBe(false)
})

it('uses world reports and direct rates even when regional reports are supplied', async () => {
  const { wrapper, plots: [control, rates], read } = charts({
    paired: true, directRates: true, region: 'Deadlands', regionalRows: [[start + 100, 8, 9, 15, 17]],
  })
  expect(wrapper.find('.region-caption').exists()).toBe(false)
  expect(control.findAll('.ghost')).toHaveLength(1)
  expect(rates.find('.ghost').exists()).toBe(false)
  expect(wrapper.get('h3').attributes('title')).toContain('Gray: Warden share')
  expect(wrapper.findAll('.graph > .values strong').map(v => v.text())).toEqual(['2', '2', '300', '400'])
  await control.trigger('pointermove', { clientX: 11 })
  expect(read()).toContain('wardens 1 (25.0%)')
  await rates.trigger('pointermove', { clientX: 11 })
  expect(read()).toContain('wardens 0')
  expect(read()).toContain('colonials 25')
})

it('shows only hourly regional rates and expires them after an hour at the inspected time', async () => {
  const { wrapper, plots: [rates], read } = charts({ regionalRows: [[start + 100, 1234, 5678, 15, 17]] })
  expect(wrapper.findAll('.graph')).toHaveLength(1)
  expect(wrapper.get('h3').text()).toBe('casualties')
  await rates.trigger('pointermove', { clientX: 47 })
  expect(read()).toContain('wardens 15')
  await rates.trigger('pointermove', { clientX: 48 })
  expect(read()).toContain('No rate reported in the past hour')
  expect(read()).not.toContain('wardens')
  expect(wrapper.text()).toContain('wardens — (1234 total)')
})

it('ignores a tap that straddles the swap from war totals to the selected regional charts', async () => {
  const { wrapper, plots: [, totals] } = charts({ region: 'Deadlands', regionalLoading: true })
  await totals.trigger('pointerdown', { pointerType: 'touch', clientX: 11.75 })
  await wrapper.setProps({ regionalLoading: false, regionalRows: [[start + 100, 8, 9, 2, 0]] })
  expect(wrapper.find('.readout').exists()).toBe(false)
  const rates = wrapper.get('svg')
  rates.element.getBoundingClientRect = () => ({ left: 10, width: 51 })
  await totals.trigger('pointerup', { pointerType: 'touch', clientX: 11.75 })
  await rates.trigger('click', { detail: 1, clientX: 11 })
  expect(wrapper.emitted('seek')).toBeUndefined()
  await rates.trigger('pointerdown', { pointerType: 'touch', clientX: 11.75 })
  await rates.trigger('pointerup', { pointerType: 'touch', clientX: 11.75 })
  await rates.trigger('pointerleave')
  await rates.trigger('click', { detail: 1, clientX: 11 })
  expect(wrapper.emitted('seek')).toEqual([[start + 175]])
})

it('ignores compatibility clicks after a two-finger gesture', async () => {
  const { wrapper, plots:[control, rates] } = charts()
  const touch = (type,id,x) => rates.trigger(type,{pointerType:'touch',pointerId:id,clientX:x})
  await touch('pointerdown',1,14)
  await touch('pointerdown',2,48)
  await touch('pointermove',2,55)
  expect(rates.find('.selection').exists()).toBe(false)
  await touch('pointerup',1,14)
  await touch('pointerup',2,55)
  await touch('click',1,14)
  await touch('click',2,55)
  expect(rates.attributes('viewBox')).toBe('0 0 510 100')
  expect(control.attributes('viewBox')).toBe(rates.attributes('viewBox'))
  expect(wrapper.emitted('seek')).toBeUndefined()
})

it('seeks the inspected subpixel time even when playback advances through the click', async () => {
  const { wrapper, plots:[plot], read } = charts({paired:true})
  const point = {clientX:35.5, clientY:10, pointerType:'mouse'}
  await plot.trigger('pointerdown',point)
  await wrapper.setProps({cursor:start+6100, count:4})
  expect(read()).toContain(timestamp(start+2550))
  await plot.trigger('pointerup',{...point, clientY:13})
  await wrapper.setProps({cursor:start+6200})
  await plot.trigger('click',{detail:1, clientX:35})
  expect(wrapper.emitted('seek')).toEqual([[start+2550]])
  await plot.trigger('pointermove',point)
  expect(read()).toContain(timestamp(start+3100))
  await wrapper.setProps({cursor:start+6300})
  expect(wrapper.find('.readout').exists()).toBe(false)
})

it.each([{graph:[...graph]}, {from:start+10}, {cursor:start+5000}, {region:'Deadlands'}, {end:start+11000}])(
  'cancels a stationary click on a graph change: %o', async change => {
    const { wrapper, plots:[plot] } = charts()
    await plot.trigger('pointerdown',{clientX:35})
    await wrapper.setProps(change)
    await plot.trigger('pointerup',{clientX:35})
    await plot.trigger('click',{clientX:35,detail:1})
    expect(wrapper.emitted('seek')).toBeUndefined()
  })

it('keeps vertical drags inspection-only, including returns and motion first seen on release', async () => {
  const { wrapper, plots:[plot], read } = charts()
  for (const returns of [true,false]) {
    await plot.trigger('pointerdown',{clientX:35,clientY:10})
    if (returns) await plot.trigger('pointermove',{clientX:35,clientY:40})
    await wrapper.setProps({cursor:wrapper.props('cursor')+51})
    await plot.trigger('pointerup',{clientX:35,clientY:returns ? 10 : 40})
    expect(read()).toContain(timestamp(start+(returns ? 2525 : 2550)))
    await plot.trigger('click',{clientX:35,detail:1})
    expect(wrapper.emitted('seek')).toBeUndefined()
  }
})

it('keeps graph drags inspection-only without a reset button or accidental seek', async () => {
  const { wrapper, plots:[plot], read } = charts()
  await plot.trigger('pointerdown',{clientX:15})
  await plot.trigger('pointermove',{clientX:55})
  expect(read()).toContain(timestamp(start+4500))
  await plot.trigger('pointerup',{clientX:15})
  await plot.trigger('click',{clientX:15,detail:1})
  expect(wrapper.emitted('seek')).toBeUndefined()
  expect(plot.attributes('viewBox')).toBe('0 0 510 100')
  expect(wrapper.find('button,.selection').exists()).toBe(false)
})

it('does not seek after scrubbing, cancellation, or switching data during a gesture', async () => {
  const { wrapper, plots:[plot] } = charts()
  for (const action of ['scrub','cancel','swap','window']) {
    const pointerType = action === 'scrub' ? 'touch' : 'mouse'
    await plot.trigger('pointerdown',{clientX:12,pointerType})
    await plot.trigger('pointermove',{clientX:42,pointerType})
    if (action === 'cancel') await plot.trigger('pointercancel')
    if (action === 'swap') await wrapper.setProps({ graph:[...graph] })
    if (action === 'window') await wrapper.setProps({from:start+10})
    await plot.trigger('pointerup',{clientX:42,pointerType})
    await plot.trigger('click',{clientX:42,detail:1})
    expect(wrapper.find('.selection,.zoom-range button').exists()).toBe(false)
    expect(wrapper.emitted('seek')).toBeUndefined()
  }
})

it('keeps the timestamp under the pointer when the previously focused plot blurs', async () => {
  const { plots: [control, casualties], read } = charts()
  await control.trigger('focus')
  await casualties.trigger('pointerdown', { pointerType: 'mouse', clientX: 11.75 })
  await control.trigger('blur')
  await casualties.trigger('focus')
  expect(read()).toContain('Click to seek')
  expect(read()).toContain(timestamp(start + 175))
  expect(read()).toContain('Missing at this report')
})
