// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import MapTimeline from './MapTimeline.vue'
import { timestamp } from './model.mjs'

enableAutoUnmount(afterEach)

const start = 1_700_000_000
const end = start + 48 * 3600
const cursor = start + 600
const bounds = { start, end, cursor }
const range = wrapper => wrapper.get('input[type="range"]')
const graphStart = wrapper => wrapper.get('input[aria-label="Graph start"]')
const labels = wrapper => wrapper.findAll('.time-label strong').map(label => label.text())
const button = (wrapper, text) => wrapper.findAll('button').find(b => b.text() === text)

it('prefixes only dates outside the current local year and keeps seconds', () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2025-01-01T00:00:00'))
    const format = iso => timestamp(Date.parse(iso) / 1000)
    expect(format('2025-09-21T21:02:49')).toBe('Sun Sep 21 21:02:49')
    expect(format('2024-12-31T23:59:59')).toBe('(2024) Tue Dec 31 23:59:59')
    expect(format('2025-01-01T00:00:00')).toBe('Wed Jan 1 00:00:00')
  } finally { vi.useRealTimers() }
})

it('centers elapsed war time between the dates independently of graph zoom and forecast time', async () => {
  const wrapper = mount(MapTimeline, { props:{ ...bounds, cursor:start+86400+3*3600+5*60+59 } })
  const duration = () => wrapper.get('.time-label strong + .duration:not(:last-child)').text()
  expect(duration()).toBe('1d 3h 5m')
  await wrapper.setProps({ from:start+86400 })
  expect(duration()).toBe('1d 3h 5m')
  await wrapper.setProps({ cursor:start })
  expect(duration()).toBe('0d 0h 0m')
  await wrapper.setProps({ cursor:end, warStart:start-600 })
  expect(duration()).toBe('2d 0h 10m')
  await wrapper.setProps({ end:start })
  expect(wrapper.find('.duration').exists()).toBe(false)
})

it('wheels map time by five minutes across the timeline, stopping at the playable bounds', async () => {
  const wrapper = mount(MapTimeline, { props: bounds })
  function wheel(deltaY, options = {}, target = range(wrapper)) {
    // happy-dom's WheelEvent drops mouse modifiers such as Ctrl.
    const event = Object.assign(new Event('wheel', { bubbles:true, cancelable:true }), { deltaY, deltaX:0, ...options })
    target.element.dispatchEvent(event)
    return event.defaultPrevented
  }
  expect(wheel(120)).toBe(true)
  expect(wheel(-3, { deltaMode:1 }, wrapper.get('.time-label'))).toBe(true)
  expect(wheel(-100, { ctrlKey:true })).toBe(false)
  expect(wheel(1, { deltaX:100 })).toBe(false)
  await wrapper.setProps({ cursor:start + 10 })
  wheel(1)
  await wrapper.setProps({ cursor:end - 10 })
  wheel(-1)
  await wrapper.setProps({ cursor:end })
  wheel(-1)
  expect(wrapper.emitted('seek')).toEqual([[cursor - 300,true],[cursor + 300,true],[start,true],[end,true]])
  expect(wrapper.emitted('from')).toBeUndefined()
  await wrapper.setProps({ end:start })
  expect(wheel(100)).toBe(false)
})

it('marks elapsed 24-hour boundaries independently of the cursor and tier estimates', async () => {
  const wrapper = mount(MapTimeline, { props: bounds })
  expect(wrapper.get('.slider-lane path').attributes('d')).toBe('M500 0V100')
  await wrapper.setProps({ end:start + 60 * 3600, cursor:end })
  expect(wrapper.get('.slider-lane path').attributes('d')).toBe('M400 0V100M800 0V100')
  await wrapper.setProps({ end:start + 3600 })
  expect(wrapper.find('.slider-lane svg').exists()).toBe(false)
})

it('shows an exact local range and seeks to either endpoint, committing only on change', async () => {
  const wrapper = mount(MapTimeline, { props: bounds })
  const slider = range(wrapper)
  expect(wrapper.findAll('input')).toHaveLength(2)
  expect(wrapper.get('section').attributes('aria-label')).toBe('Map timeline')
  expect(slider.attributes()).toMatchObject({ min: String(start), max: String(end), step: '1', 'aria-label': 'Map time', 'aria-valuetext': timestamp(cursor) })
  expect(slider.element.valueAsNumber).toBe(cursor)
  expect(labels(wrapper)).toEqual([timestamp(start), timestamp(cursor)])
  const play = wrapper.get('.duration button')
  expect(play.attributes('aria-label')).toBe('play')
  await play.trigger('click')
  expect(wrapper.emitted('playback')).toHaveLength(1)
  await wrapper.setProps({ playing:true })
  expect(play.attributes('aria-label')).toBe('stop')

  for (const time of [start, end]) {
    slider.element.valueAsNumber = time
    await slider.trigger('input')
    await wrapper.setProps({ cursor: time })
    expect(slider.attributes('aria-valuetext')).toBe(timestamp(time))
    expect(slider.element.valueAsNumber).toBe(time)
    expect(labels(wrapper)).toEqual([timestamp(start), timestamp(time)])
  }
  expect(wrapper.emitted('seek')).toEqual([[start, false], [end, false]])
  expect(wrapper.emitted('commit')).toBeUndefined()
  await slider.trigger('change')
  expect(wrapper.emitted('commit')).toEqual([[]])
})

async function drag(slider, ...times) {
  await slider.trigger('pointerdown')
  for (const time of times) {
    slider.element.valueAsNumber = time
    await slider.trigger('input')
  }
}

it('seeks once per drag frame without letting an unrelated render reset the native thumb', async () => {
  vi.useFakeTimers()
  try {
    const wrapper = mount(MapTimeline, { props:{ ...bounds, playing:true } })
    const slider = range(wrapper)
    await drag(slider, cursor + 1, cursor + 2, cursor + 3)
    expect(wrapper.emitted('stop')).toHaveLength(1)
    expect(wrapper.emitted('seek')).toBeUndefined()
    await wrapper.setProps({ playing:false, end:end + 60 })
    expect(slider.element.valueAsNumber).toBe(cursor + 3)
    vi.advanceTimersToNextFrame()
    expect(wrapper.emitted('seek')).toEqual([[cursor + 3, false]])
    await wrapper.setProps({ cursor:cursor + 3 })
    slider.element.valueAsNumber = end
    await slider.trigger('input')
    expect(wrapper.emitted('seek')).toHaveLength(1)
    await slider.trigger('pointerup')
    expect(wrapper.emitted('seek').at(-1)).toEqual([end, false])
    await slider.trigger('change')
    vi.advanceTimersToNextFrame()
    expect(wrapper.emitted('commit')).toHaveLength(1)
    expect(wrapper.emitted('seek')).toHaveLength(2)
  } finally { vi.useRealTimers() }
})

it('flushes before change commits and drops stale drag frames on keyboard, war change or unmount', async () => {
  vi.useFakeTimers()
  try {
    const calls = []
    const wrapper = mount(MapTimeline, { props:{ ...bounds,
      onSeek:time => calls.push(time), onCommit:() => calls.push('commit'), onKeys:event => calls.push(event.key),
    } })
    const slider = range(wrapper)
    await drag(slider, end)
    await slider.trigger('change')
    await drag(slider, start)
    await slider.trigger('keydown', { key:'Home' })
    expect(slider.element.valueAsNumber).toBe(cursor)
    await drag(slider, cursor + 1)
    await wrapper.setProps({ start:start - 60 })
    vi.advanceTimersToNextFrame()
    await drag(slider, cursor + 2)
    wrapper.unmount()
    vi.advanceTimersToNextFrame()
    expect(calls).toEqual([end, 'commit', 'Home'])
  } finally { vi.useRealTimers() }
})

it('moves the graph start without seeking and leaves the cursor free to rewind past it', async () => {
  const wrapper = mount(MapTimeline, { props: bounds })
  const left = graphStart(wrapper)
  expect(left.attributes()).toMatchObject({ min:String(start), max:String(cursor - 1), step:'1', 'aria-valuetext':timestamp(start) })
  expect(left.element.valueAsNumber).toBe(start)
  expect(wrapper.get('.time-label').attributes('title')).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone)
  const from = start + 300
  await left.setValue(String(from))
  expect(wrapper.emitted('from')).toEqual([[from]])
  expect(wrapper.emitted('seek')).toBeUndefined()
  expect(wrapper.emitted('commit')).toBeUndefined()
  await wrapper.setProps({ from })
  expect(labels(wrapper)).toEqual([timestamp(from), timestamp(cursor)])
  expect(left.attributes('aria-valuetext')).toBe(timestamp(from))
  expect(range(wrapper).element.valueAsNumber).toBe(cursor)
  await range(wrapper).setValue(String(start))
  expect(wrapper.emitted('seek')).toEqual([[start, false]])
  await wrapper.setProps({ cursor:start })
  expect(left.element.valueAsNumber).toBe(start)
  expect(left.element.max).toBe(String(start))
  await wrapper.setProps({ cursor:start + 10 })
  expect(left.element.valueAsNumber).toBe(start + 9)
  await wrapper.setProps({ from:start - 20 })
  expect(left.element.valueAsNumber).toBe(start)
})

it('forwards navigation keys to the parent', async () => {
  const wrapper = mount(MapTimeline, { props: bounds })
  const slider = range(wrapper)
  const keys = ['Home', 'End', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']
  for (const key of keys) {
    await slider.trigger('keydown', { key })
    await graphStart(wrapper).trigger('keydown', { key })
  }
  expect(wrapper.emitted('from-keys').map(([event]) => event.key)).toEqual(keys)
  expect(wrapper.emitted('keys').map(([event]) => event.key)).toEqual(keys)
})

it('uses the capture label only when bounds are unavailable', async () => {
  const capture = timestamp(end)
  const wrapper = mount(MapTimeline, { props: { capture } })
  expect(wrapper.find('input, button').exists()).toBe(false)
  expect(wrapper.text()).toBe(capture)
  await wrapper.setProps(bounds)
  expect(labels(wrapper)).toEqual([timestamp(start), timestamp(cursor)])
  expect(range(wrapper).element.disabled).toBe(false)
})

it('labels the successful local capture at the live endpoint, leaving rewind times unmodified', async () => {
  const capture = timestamp(end)
  const wrapper = mount(MapTimeline, { props: { ...bounds, cursor:end, capture, updated:true } })
  expect(labels(wrapper)).toEqual([timestamp(start), capture])
  await wrapper.setProps({updated:false, cursor})
  expect(labels(wrapper)).toEqual([timestamp(start), timestamp(cursor)])
})

it('shows a fixed timestamp for a single-second range', () => {
  const wrapper = mount(MapTimeline, { props: { start, end: start, cursor: end } })
  expect(wrapper.text()).toBe(timestamp(start))
  expect(range(wrapper).attributes()).toMatchObject({ min: String(start), max: String(start) })
  expect(wrapper.findAll('input')).toHaveLength(1)
  expect(range(wrapper).element.disabled).toBe(true)
})

it('emphasizes only the archived train tier on vehicles and keeps aluminum milestones', async () => {
  const rows = ['aluminum', 'vehicle'].flatMap(track => [1,4,5,6,10].map(tier =>
    ({ track, tier, mid:tier*4, sd:1, n:8, low:1, high:45,
      fitted: { p5:tier*4-2, p50:tier*4, p95:tier*4+2 } })))
  const wrapper = mount(MapTimeline, { props: { ...bounds, tech:{ startMs:start*1000, rows } } })
  const tracks = wrapper.findAll('.track')
  expect(tracks.map(track => track.findAll('.milestone').map(b => b.text()))).toEqual([['T4','T5','T10'],['T6']])
  expect(tracks[0].get('button').text()).toBe('T1')
  for (const [track, tier, note] of [
    [tracks[0], 'T4', 'sledge hammers usually unlock here'],
    [tracks[0], 'T5', 'T2 facilities usually unlock here'],
    [tracks[0], 'T10', 'T3 facilities usually unlock here'],
    [tracks[1], 'T6', 'trains usually unlock here'],
  ]) {
    const tick = button(track, tier)
    expect(tick.attributes('aria-label')).toContain(note)
    await tick.trigger('pointerenter', { pointerType:'mouse' })
    expect(tooltip().querySelector('.estimate-note').textContent).toBe(note)
  }
  for (const tick of [button(tracks[0], 'T6'), button(tracks[1], 'T4')]) {
    await tick.trigger('pointerenter', { pointerType:'mouse' })
    expect(tooltip().querySelector('.estimate-note')).toBeNull()
  }
})

it('identifies each track and estimated local jump even when both have a T5', () => {
  const row = { tier:5, mid:12, sd:1, n:8, low:10, high:14 }
  const rows = ['aluminum', 'vehicle'].map(track => ({ ...row, track }))
  const wrapper = mount(MapTimeline, { props: { ...bounds, tech:{ startMs:start*1000, rows } } })
  const labels = wrapper.findAll('.ticks button').map(b => b.attributes('aria-label'))
  expect(labels[0]).toContain('Aluminum')
  expect(labels[1]).toContain('Iron')
  for (const label of labels) expect(label).toContain(timestamp(start + 12 * 3600))
})

it('keeps the timeline usable if an optional tech row or prior pair is malformed', async () => {
  const valid = { track:'aluminum', tier:1, mid:6, sd:1, n:8, low:4, high:8,
    fitted:{ p5:5, p50:null, p95:7 } }
  const rows = [null, { ...valid, previous:{ sd:1, n:6 } }, { ...valid, tier:2, high:null },
    { ...valid, tier:3, sd:-1 }, { ...valid, tier:4, n:4 },
    { ...valid, mid:60, high:70, track:'unknown' }, { ...valid, mid:60, high:59 },
    { ...valid, mid:1e15, high:1e15 }, { ...valid, mid:60, high:70, n:4 }]
  const wrapper = mount(MapTimeline, { props: { ...bounds, tech:{ startMs:start*1000, rows } } })
  expect(wrapper.findAll('.ticks button').map(b => b.text())).toEqual(['T1'])
  expect(wrapper.get('.ticks button').attributes('title')).toBeUndefined()
  expect(wrapper.find('.future').exists()).toBe(false)
  await wrapper.get('.ticks button').trigger('pointerenter', { pointerType:'mouse' })
  expect(estimateLabels()).toEqual(['median:'])
  await range(wrapper).setValue(String(start + 1200))
  expect(wrapper.emitted('seek')).toEqual([[start + 1200, false]])
})

it('retains accessible track names without displaying labels next to the ticks', async () => {
  const row = { tier: 2, mid: 12, sd: 1, n: 8, low: 10, high: 14 }
  const wrapper = mount(MapTimeline, { props: { ...bounds, tech: {
    startMs: start * 1000, first: 108, last: 126, rows: [
      { ...row, track: 'aluminum' }, { ...row, track: 'vehicle', mid: 18, low: 16, high: 20 },
    ],
  } } })
  const [aluminum, vehicle] = wrapper.findAll('.track')
  expect(wrapper.find('.track-label').exists()).toBe(false)
  expect(aluminum.attributes('aria-label')).toBe('weapons & structures')
  expect(vehicle.attributes('aria-label')).toBe('vehicles')
  expect(wrapper.text()).not.toMatch(/Warden estimates|Aluminum|Iron|weapons & structures|vehicles/)
  const lane = wrapper.get('.slider-lane').element
  expect(lane.contains(range(wrapper).element)).toBe(true)
  expect(aluminum.element.nextElementSibling).toBe(lane)
  expect(lane.nextElementSibling).toBe(vehicle.element)
  const tick = vehicle.get('button')
  await tick.trigger('click')
  const time = start + 18 * 3600
  expect(wrapper.emitted('seek')).toEqual([[time, true]])
  await wrapper.setProps({ cursor: time })
  expect(tick.element.style.left).toBe(range(wrapper).element.style.getPropertyValue('--progress'))
})

const previewRow = { track: 'aluminum', tier: 2, mid: 13, sd: 2, n: 8, low: 10, high: 18,
  fitted: { p5: 11, p50: 14, p95: 17 } }
const previewTech = rows => ({ startMs: (start - 2 * 3600) * 1000, first: 108, last: 126, rows })
const tooltip = () => document.body.querySelector('[role="tooltip"]')
const estimateLabels = () => Array.from(tooltip().querySelectorAll('dt'), dt => dt.textContent)

it('previews future estimates by mouse, keyboard and touch without seeking', async () => {
  const wrapper = mount(MapTimeline, { attachTo:document.body, props: { ...bounds, tech: previewTech([
    { ...previewRow, low:47, mid:49, high:60, fitted:{ p5:49, p50:55, p95:61 } },
    { ...previewRow, tier:1, low:0, mid:1, fitted:{ p5:0, p50:1, p95:2 } },
  ]) } })
  expect(wrapper.findAll('.ticks button')).toHaveLength(1)
  const tick = button(wrapper, 'T2')
  expect(tick.attributes('aria-disabled')).toBe('true')
  expect(tick.element.disabled).toBe(false)
  await tick.trigger('pointerenter', { pointerType:'mouse' })
  expect(estimateLabels()).toEqual(['early:', 'median:', 'late:'])
  expect(tooltip().textContent).toContain(timestamp(start + 53 * 3600))
  await tick.trigger('click')
  await tick.trigger('pointerleave', { pointerType:'mouse' })
  tick.element.focus()
  await wrapper.vm.$nextTick()
  expect(tick.attributes('aria-describedby')).toBe(tooltip().id)
  expect(estimateLabels()).toEqual(['early:', 'median:', 'late:'])
  tick.element.blur()
  await wrapper.vm.$nextTick()
  expect(tooltip()).toBeNull()
  await tick.trigger('pointerdown', { pointerType:'touch' })
  await tick.trigger('click')
  expect(estimateLabels()).toEqual(['early:', 'median:', 'late:'])
  expect(tooltip().textContent).toContain(timestamp(start + 53 * 3600))
  expect(wrapper.emitted('seek')).toBeUndefined()
  expect(labels(wrapper)).toEqual([timestamp(start), timestamp(cursor)])
})

it('immediately shows the fitted local window on hover without moving the slider', async () => {
  const wrapper = mount(MapTimeline, { props: { ...bounds, tech: previewTech([previewRow]) } })
  const tick = button(wrapper, 'T2')
  const slider = range(wrapper).element
  expect(tick.element.style.left).toBe('25%')
  expect(tick.attributes('title')).toBeUndefined()
  expect(tooltip()).toBeNull()
  await tick.trigger('pointerenter', { pointerType: 'mouse' })
  expect(tooltip().parentElement).toBe(document.body)
  expect(tick.attributes('aria-describedby')).toBe(tooltip().id)
  expect(tooltip().textContent).toContain('Aluminum · T2')
  expect(tooltip().textContent).toContain('Estimated unlock')
  expect(tooltip().textContent).not.toMatch(/Warden|WC108|P5|P95/)
  expect(estimateLabels()).toEqual(['early:', 'median:', 'late:'])
  const estimates = [9, 12, 15].map(hours => start + hours * 3600)
  const times = Array.from(tooltip().querySelectorAll('time'))
  expect(times.map(time => time.textContent)).toEqual(estimates.map(timestamp))
  expect(times.map(time => time.dateTime)).toEqual(estimates.map(t => new Date(t * 1000).toISOString()))
  expect(slider.valueAsNumber).toBe(cursor)
  expect(wrapper.emitted('seek')).toBeUndefined()
  expect(wrapper.get('.slider-lane path').attributes('d')).toBe('M500 0V100')
  await tick.trigger('pointerleave', { pointerType: 'mouse' })
  expect(tooltip()).toBeNull()
  expect(range(wrapper).element).toBe(slider)
})

it('switches between hovered and focused ticks and dismisses on Escape or blur', async () => {
  const rows = [previewRow, { ...previewRow, track: 'vehicle' }]
  const wrapper = mount(MapTimeline, { attachTo: document.body, props: { ...bounds, tech: previewTech(rows) } })
  const [aluminum, iron] = wrapper.findAll('.ticks button')
  aluminum.element.focus()
  await wrapper.vm.$nextTick()
  expect(tooltip().textContent).toContain('Aluminum')
  await iron.trigger('pointerenter', { pointerType: 'mouse' })
  expect(tooltip().textContent).toContain('Iron')
  await iron.trigger('pointerleave', { pointerType: 'mouse' })
  expect(tooltip().textContent).toContain('Aluminum')
  await aluminum.trigger('keydown', { key: 'Escape' })
  expect(tooltip()).toBeNull()
  iron.element.focus()
  await wrapper.vm.$nextTick()
  expect(tooltip().textContent).toContain('Iron')
  range(wrapper).element.focus()
  await wrapper.vm.$nextTick()
  expect(tooltip()).toBeNull()
  expect(wrapper.emitted('seek')).toBeUndefined()
})

it('shows a tapped estimate immediately, including when historical SD is zero', async () => {
  const wrapper = mount(MapTimeline, { props: { ...bounds, tech: previewTech([
    { ...previewRow, sd: 0, fitted: { p5: 14, p50: 14, p95: 14 } },
  ]) } })
  const tick = button(wrapper, 'T2')
  await tick.trigger('pointerenter', { pointerType: 'touch' })
  expect(tooltip()).toBeNull()
  await tick.trigger('pointerdown', { pointerType: 'touch' })
  // Some touch browsers report a plain click, with no pointerType of its own.
  await tick.trigger('click')
  const time = start + 12 * 3600
  expect(wrapper.emitted('seek')).toEqual([[time, true]])
  expect(tooltip().textContent).toContain('Estimated unlock')
  await wrapper.setProps({ cursor: time })
  expect(tooltip()).not.toBeNull()
  await wrapper.setProps({ cursor: time + 1 })
  expect(tooltip()).toBeNull()
  await tick.trigger('click', { pointerType: 'touch' })
  expect(tooltip()).not.toBeNull()
  document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }))
  await wrapper.vm.$nextTick()
  expect(tooltip()).toBeNull()
})

it('extends the full day grid and both tracks through the last forecast without extending native ranges', async () => {
  const rows = [
    { ...previewRow, tier:6, track:'vehicle', mid:95, high:110, fitted:{ p5:90, p50:96, p95:102 } },
    { ...previewRow, tier:5, mid:71, high:80, fitted:{ p5:66, p50:72, p95:78 } },
    { ...previewRow, tier:4, mid:47, high:50, fitted:{ p5:45, p50:48, p95:51 } },
  ]
  const wrapper = mount(MapTimeline, { props: {
    start, end, cursor:end, from:start + 3600, tech:{ startMs:start * 1000, rows },
  } })
  const available = () => wrapper.get('.slider-lane').element.style.getPropertyValue('--available')
  expect(available()).toBe('50%')
  expect(wrapper.get('.slider-lane path').attributes('d')).toBe('M250 0V100M500 0V100M750 0V100')
  expect(wrapper.findAll('.ticks button').map(tick => tick.element.style.left)).toEqual(['50%', '75%', '100%'])
  expect(wrapper.findAll('[aria-disabled="true"]').map(tick => tick.text())).toEqual(['T5', 'T6'])
  expect(range(wrapper).attributes()).toMatchObject({ min:String(start), max:String(end) })
  expect(range(wrapper).element.valueAsNumber).toBe(end)
  expect(graphStart(wrapper).element.valueAsNumber).toBe(start + 3600)
  expect(graphStart(wrapper).element.max).toBe(String(end - 1))
  await wrapper.get('.future').trigger('click')
  await button(wrapper, 'T5').trigger('click')
  await button(wrapper, 'T4').trigger('click')
  expect(wrapper.emitted('seek')).toEqual([[end, true]])
  await wrapper.setProps({ end:start + 72 * 3600 })
  expect(available()).toBe('75%')
  await button(wrapper, 'T5').trigger('click')
  expect(wrapper.emitted('seek').at(-1)).toEqual([start + 72 * 3600, true])
  await wrapper.setProps({ end:start + 120 * 3600 })
  expect(available()).toBe('100%')
  expect(wrapper.find('.future, [aria-disabled="true"]').exists()).toBe(false)
  expect(button(wrapper, 'T6').element.style.left).toBe('80%')
})

it('measures collisions on the tick axis, excluding the label gutter, without moving time positions', async () => {
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
    return { width: this.classList.contains('ticks') ? 240 : 360 }
  })
  try {
    const rows = [2, 6, 20].map(tier => ({ ...previewRow, tier, mid: tier, low: 0, high: 25,
      fitted: { p5: tier - 1, p50: tier, p95: tier + 1 } }))
    const wrapper = mount(MapTimeline, { props: { ...bounds, tech: { startMs: start * 1000, rows } } })
    await wrapper.vm.$nextTick()
    const ticks = wrapper.findAll('.ticks button')
    expect(ticks.map(tick => tick.element.style.getPropertyValue('--lane'))).toEqual(['0', '1', '0'])
    expect(ticks.map(tick => parseFloat(tick.element.style.left))).toEqual(rows.map(row => row.mid / 48 * 100))
  } finally {
    rect.mockRestore()
  }
})
