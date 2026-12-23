// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { parseCSV } from '../../parser/csv-parser.js'
import { snapshot } from '../components/scan-history.mjs'
import ScanRail from './ScanRail.vue'

enableAutoUnmount(afterEach)
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

const baseCSV = readFileSync('parser/examples/u68_base.csv', 'utf8')
const stockCSV = readFileSync('parser/examples/u68_stockpile.csv', 'utf8')
const savedAt = new Date(2026, 11, 8, 23, 19).getTime()
const able = { shard: 'able', war: '142' }
// Set up known local clocks, including midnight, in any test runner zone.
const gameStamp = local => local.toISOString().slice(0,19).replace(/[-:]/g, '.').replace('T', '-')
function scan(id, offset, { csv = baseCSV, scope = able } = {}) {
  const stamp = gameStamp(new Date(2026, 11, 7, 9, 44, 10 + offset))
  const exported = csv.replace(/,2026\.12\.07-09\.\d{2}\.\d{2}/, `,${stamp}`)
  return { ...snapshot(parseCSV(exported), exported, savedAt + offset * 1000), ...scope, id }
}
const time = (wrapper, id) => wrapper.get(`[data-scan-id="${id}"]`)
const times = wrapper => wrapper.findAll('.time-box').map(button => button.attributes('data-scan-id'))
const trigger = wrapper => wrapper.get('.more-scans')

function rail(props, mobile = false) {
  let resize
  const query = new EventTarget()
  query.matches = mobile
  vi.stubGlobal('matchMedia', () => query)
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback) { resize = width => callback([{ contentRect: { width } }]) }
    observe() {} unobserve() {} disconnect() {}
  })
  const wrapper = mount(ScanRail, { attachTo: document.body, props: { mode: 'frontline', scans: [], shared: true,
    targetIds: [], sourceIds: [], ...props } })
  return { wrapper, async width(value) { resize(value); await nextTick() }, async mobile(value) {
    query.matches = value
    query.dispatchEvent(new Event('change'))
    await nextTick()
  } }
}

it('pins both selected captures at narrow widths and distinguishes repeated exports within a minute', async () => {
  const scans = [scan('target', 1), scan('reference', 2), ...[3,4,5,6].map(i => scan(`${i}`, i)), scan('new', 7)]
  const { wrapper, width } = rail({ scans: scans.slice(0, 6), targetIds: ['target'], sourceIds: ['reference'] }, true)
  await width(160)
  expect(times(wrapper)).toEqual(['6', '5', '4', 'reference', 'target'])
  expect(time(wrapper, 'target').text()).toContain('09:44:11')
  expect(time(wrapper, 'reference').text()).toContain('09:44:12')
  expect(time(wrapper, 'target').classes()).toContain('target')
  expect(time(wrapper, 'reference').classes()).toContain('source')
  expect(time(wrapper, 'reference').attributes('aria-label')).toBe('exported 2026-12-07 09:44:12, reference')
  expect(trigger(wrapper).attributes('aria-label')).toBe('show more scans (1)')
  await wrapper.setProps({ scans, targetIds: ['new'] })
  expect(times(wrapper)).toEqual(['new', '6', '5', '4', 'reference'])
  expect(time(wrapper, 'new').attributes('aria-pressed')).toBe('true')
})

it.each(['frontline', 'midline'])('filters %s groups by location and midline stockpile name without changing roles or merging shared scans', async mode => {
  const csv = mode === 'frontline' ? baseCSV : stockCSV
  const local = scan('local', 1, { csv })
  const shared = { ...scan('shared', 2, { csv }), shared: true }
  const other = scan('other', 3, { csv: csv.replace('Kalokai', 'Origin').replace('Baccae Ridge', 'Finis').replace(' - Public - ', ' - First Reserve - ') })
  const { wrapper } = rail({ mode, scans: [local, shared, other], targetIds: ['local'], shared: false })
  const input = wrapper.get('input[type=search]')
  expect(input.attributes('placeholder')).toBe(mode === 'frontline' ? '3 scans in 3 bases' : '3 scans in 3 depots')
  await input.setValue('  rIDGe ')
  expect(times(wrapper)).toEqual(['shared', 'local'])
  expect(wrapper.get('.shared-scans').find('.remove').exists()).toBe(false)
  await input.setValue('ori')
  expect(times(wrapper)).toEqual(['other'])
  await input.setValue('  rEsErVe ')
  expect(times(wrapper)).toEqual(mode === 'midline' ? ['other'] : [])
  await input.setValue('Public')
  expect(times(wrapper)).toEqual(mode === 'midline' ? ['shared', 'local'] : [])
  for (const excluded of ['Town Base', 'Seaport', 'Able', '09:44']) {
    await input.setValue(excluded)
    expect(times(wrapper)).toEqual([])
    expect(wrapper.get('[role=status]').text()).toBe('no matching scans')
  }
  await input.trigger('keydown', { key: 'Escape' })
  expect(times(wrapper)).toEqual(['shared', 'other', 'local'])
  expect(time(wrapper, 'local').classes()).toContain('target')
  expect(wrapper.emitted('select')).toBeUndefined()
})

it('reuses visible crate totals and heading sizes across selection changes, but follows edits and replacement inventories', async () => {
  const row = scan('stock', 1, { csv: stockCSV })
  const read = vi.fn(() => 21)
  const items = { 'SoldierSupplies-crated': { get count() { return read() } } }
  const scans = Array.from({ length: 8 }, (_, i) => ({ ...row, id: String(i), savedAt: savedAt + i,
    report: { ...row.report, items } }))
  const profile = { order: ['SoldierSupplies'], hiddenCrates: [] }
  const { wrapper, width } = rail({ mode: 'midline', scans, profile })
  const count = id => time(wrapper, id).get('.scan-crates').text()
  const measure = vi.fn(() => 150)
  Object.defineProperty(wrapper.get('.site-meta').element.parentElement, 'clientWidth', { get: measure })
  await width(170)
  expect(measure).toHaveBeenCalled()
  measure.mockClear()
  read.mockClear()
  await wrapper.setProps({ targetIds: ['7'], sourceIds: ['6'] })
  await wrapper.setProps({ profile: { ...profile, targetShirtCrates: 300 } })
  expect(count('7')).toBe('21c')
  expect(read).not.toHaveBeenCalled()
  await trigger(wrapper).trigger('click')
  expect(read).toHaveBeenCalledTimes(3)
  expect(measure).not.toHaveBeenCalled()
  await wrapper.setProps({ profile: { ...profile, hiddenCrates: ['SoldierSupplies'] } })
  expect(count('7')).toBe('0c')
  await wrapper.setProps({ profile, scans: scans.map(s => s.id !== '7' ? s : { ...s,
    report: { ...s.report, items: { 'SoldierSupplies-crated': { count: 8 } } } }) })
  expect(count('7')).toBe('8c')
  expect(count('6')).toBe('21c')
  expect(measure).toHaveBeenCalled()
})

it('shows five timeline rows with one heading per date before older history', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 12))
  const scans = [1,2,3,4,5,6].map(i => scan(`${i}`, i))
  scans[4].exportedAt = gameStamp(new Date(2026, 11, 8, 14))
  scans[5].exportedAt = gameStamp(new Date(2026, 11, 8, 14, 0, 5))
  const { wrapper } = rail({ scans })
  expect(wrapper.get('.scan-filter input').attributes('placeholder')).toBe('6 scans in 1 base')
  expect(times(wrapper)).toEqual(['6','5','4','3','2'])
  expect(wrapper.findAll('.scan-date').map(el => el.text())).toEqual(['Tue Dec 8','Mon Dec 7'])
  expect(trigger(wrapper).attributes('aria-label')).toBe('show older scans')
  await trigger(wrapper).trigger('click')
  expect(times(wrapper)).toEqual(['6','5','4','3','2','1'])
  expect(wrapper.findAll('.scan-date').map(el => el.text())).toEqual(['Tue Dec 8','Mon Dec 7'])
})

it('keeps the disclosure before the revealed history and preserves focus while expanding and collapsing', async () => {
  const { wrapper, width } = rail({ scans: [scan('old', 1), ...[2,3,4,5,6].map(i => scan(`${i}`, i))] }, true)
  await width(190)
  const toggle = trigger(wrapper)
  toggle.element.focus()
  await toggle.trigger('click')
  expect(trigger(wrapper).element).toBe(toggle.element)
  expect(document.activeElement).toBe(toggle.element)
  expect(toggle.attributes('aria-expanded')).toBe('true')
  expect(toggle.element.nextElementSibling.querySelector('.time-box')).toBe(time(wrapper, 'old').element)
  const scroller = wrapper.get('aside').element
  scroller.scrollTop = 90
  await wrapper.setProps({ sourceIds: ['old'] })
  expect(toggle.element.nextElementSibling.querySelector('.time-box')).toBe(time(wrapper, 'old').element)
  expect(scroller.scrollTop).toBe(90)
  await toggle.trigger('click')
  expect(times(wrapper)).toEqual(['6', '5', '4', '3', 'old'])
  expect(toggle.attributes('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(toggle.element)
})

it('supports normal button activation, alternate activation, and a focus fallback if deselection hides the timestamp', async () => {
  const oldest = scan('old', 1)
  const { wrapper, width } = rail({ scans: [oldest, ...[2,3,4,5,6].map(i => scan(`${i}`, i))], sourceIds: ['old'] }, true)
  await width(190)
  const selected = time(wrapper, 'old')
  await selected.trigger('click')
  await selected.trigger('click', { altKey: true })
  await selected.trigger('keydown', { key: 'Enter', shiftKey: true, repeat: true })
  await selected.trigger('keydown', { key: 'Enter', shiftKey: true })
  await selected.trigger('keydown', { key: ' ', shiftKey: true })
  expect(wrapper.emitted('select')).toEqual([[oldest, false], ...Array.from({ length: 3 }, () => [oldest, true])])

  await wrapper.setProps({ sourceIds: [] })
  expect(times(wrapper)).toEqual(['6', '5', '4', '3', '2'])
  // Use native focus on a pinned old scan, then drive the actual select/props contract.
  await wrapper.setProps({ sourceIds: ['old'], onSelect: () => wrapper.setProps({ sourceIds: [] }) })
  time(wrapper, 'old').element.focus()
  await time(wrapper, 'old').trigger('click', { shiftKey: true })
  expect(document.activeElement).toBe(trigger(wrapper).element)
})

it.each(['frontline', 'midline'])('keeps long-press selection without mouse or keyboard scan menus (%s)', async mode => {
  const csv = mode === 'midline' ? stockCSV : baseCSV
  const scans = [scan('a', 1, { csv }), scan('b', 2, { csv })]
  const { wrapper } = rail({ mode, scans })
  expect(wrapper.find('.remove').exists()).toBe(false)
  await time(wrapper, 'a').trigger('contextmenu')
  await time(wrapper, 'a').trigger('keydown', { key: 'ContextMenu' })
  expect(wrapper.emitted('details')).toBeUndefined()
  await wrapper.setProps({ shared: false })
  const point = {clientX:40,clientY:120}
  const touch = (type, ms, points) => {
    const event = new Event(type, {cancelable:true})
    Object.defineProperty(event,'timeStamp',{value:ms})
    Object.assign(event, points)
    time(wrapper,'a').element.dispatchEvent(event)
    return event.defaultPrevented
  }
  touch('touchstart',0,{touches:[point]})
  await time(wrapper,'a').trigger('contextmenu', {pointerType:'touch'})
  expect(touch('touchend',600,{touches:[],changedTouches:[point]})).toBe(true)
  touch('touchstart',800,{touches:[point]})
  expect(touch('touchend',1400,{touches:[],changedTouches:[{...point,clientY:180}]})).toBe(false)
  expect(wrapper.emitted('select')).toEqual([[scans[0],true]])
  expect(wrapper.emitted('details')).toBeUndefined()
  const button = time(wrapper, 'a')
  await button.trigger('contextmenu')
  await button.trigger('keydown', { key: 'F10', shiftKey: true })
  await button.trigger('keydown', { key: 'ContextMenu', repeat: true })
  expect(wrapper.emitted('details')).toBeUndefined()
  expect(wrapper.emitted('select')).toHaveLength(1)
  await button.trigger('click', { altKey: true })
  await button.trigger('keydown', { key: 'Enter', shiftKey: true })
  expect(wrapper.emitted('select')).toEqual(Array.from({ length: 3 }, () => [scans[0], true]))
  await wrapper.get('.remove-base').trigger('click')
  expect(wrapper.emitted('remove')).toEqual([[[scans[1], scans[0]]]])
})

it('puts shared history above local history and expands matching sites independently', async () => {
  const shared = [1, 2, 3, 4, 5, 6].map(i => ({ ...scan(`shared:${i - 1}`, i), shared: true }))
  const local = [1, 2, 3, 4, 5, 6].map(i => scan(`local-${i}`, i))
  const { wrapper } = rail({ scans: [...local, ...shared], shared: false }, true)
  await nextTick()
  const panel = wrapper.get('.scan-groups > .shared-scans:first-child')
  const localGroup = wrapper.get('.scan-groups > .scan-group')
  expect(panel.attributes('aria-label')).toBe('shared')
  expect(panel.get('.shared-label').text()).toBe('shared')
  expect(panel.findAll('.scan-group')).toHaveLength(1)
  expect(times(panel)).toEqual(shared.slice(1).reverse().map(s => s.id))
  expect(times(localGroup)).toEqual(local.slice(1).reverse().map(s => s.id))
  await trigger(panel).trigger('click')
  expect(times(panel)).toEqual(shared.map(s => s.id).reverse())
  expect(trigger(localGroup).attributes('aria-expanded')).toBe('false')
  await trigger(localGroup).trigger('click')
  await trigger(panel).trigger('click')
  expect(times(localGroup)).toEqual(local.map(s => s.id).reverse())
  expect(trigger(panel).attributes('aria-expanded')).toBe('false')
  await wrapper.setProps({ scans: local })
  expect(wrapper.find('.shared-scans').exists()).toBe(false)
  expect(wrapper.get('.scan-groups > .scan-group:first-child').element).toBe(localGroup.element)
})

it('keeps shared rows selectable but only local rows manageable outside a read-only view', async () => {
  const shared = [1, 2].map(i => ({ ...scan(`shared:${i - 1}`, i, { csv: stockCSV }), shared: true }))
  const local = [3, 4].map(i => scan(`local-${i}`, i, { csv: stockCSV }))
  const { wrapper } = rail({ mode: 'midline', scans: [...local, ...shared], shared: false, profile: { order: [] },
    targetIds: ['shared:0'], sourceIds: ['local-3'] }, true)
  const panel = wrapper.get('.shared-scans')
  const button = time(panel, 'shared:0')
  const localButton = time(wrapper, 'local-3')
  expect(panel.find('.remove').exists()).toBe(false)
  expect(button.classes()).toContain('target')
  expect(localButton.classes()).toContain('source')
  expect(localButton.attributes('aria-label')).toMatch(/, source$/)
  await button.trigger('click')
  await button.trigger('keydown', { key: 'Enter', shiftKey: true })
  expect(wrapper.emitted('select')).toEqual([[shared[0], false], [shared[0], true]])
  await button.trigger('contextmenu')
  await button.trigger('keydown', { key: 'F10', shiftKey: true })
  const count = button.get('.scan-crates')
  const point = { clientX: 5, clientY: 5 }
  await count.trigger('touchstart', { touches: [point] })
  await count.trigger('touchend', { touches: [], changedTouches: [point] })
  expect(wrapper.emitted('details')).toBeUndefined()
  await wrapper.get('.remove-base').trigger('click')
  expect(wrapper.emitted('remove')).toEqual([[[...local].reverse()]])

  await wrapper.get('.selected-only').trigger('click')
  expect(times(wrapper)).toEqual(['shared:0', 'local-3'])
  await wrapper.setProps({ targetIds: ['local-3'], sourceIds: [], shared: true })
  expect(wrapper.find('.shared-scans').exists()).toBe(false)
  expect(wrapper.find('.remove').exists()).toBe(false)
  await wrapper.get('.selected-only').trigger('click')
  expect(times(wrapper)).toEqual(['shared:1', 'shared:0', 'local-4', 'local-3'])
})

it.each(['frontline','midline'])('groups %s exports by local day across midnight, including shared scans', mode => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 8, 0, 5))
  const csv = mode === 'frontline' ? baseCSV : stockCSV
  const scans = [new Date(2026,11,7,23,59,59), new Date(2026,11,8,0,0,1)].map((date,i) =>
    ({ ...scan(String(i), i, { csv }), exportedAt:gameStamp(date), shared:true }))
  const { wrapper } = rail({ mode, scans })
  expect(time(wrapper,'0').get('.scan-date').text()).toBe('Mon Dec 7')
  expect(time(wrapper,'0').get('.scan-time').text()).toBe('23:59:59')
  expect(time(wrapper,'1').find('.scan-date').exists()).toBe(false)
  expect(time(wrapper,'1').get('.scan-time').text()).toBe('00:00:01')
})

it('keeps local save times distinct from local export times and separates independent base coordinates', async () => {
  const undatedCSV = baseCSV.replace('2026.12.07-09.43.59', '')
  const dated = scan('dated', 2)
  const undated = scan('undated', 1, { csv: undatedCSV })
  const other = scan('other', 3, { csv: baseCSV.replace('0.4504978', '0.4505978') })
  const { wrapper } = rail({ scans: [dated, other, undated], targetIds: ['undated'] })
  const section = id => time(wrapper, id).element.closest('.scan-group')
  expect(section('dated')).toBe(section('undated'))
  expect(section('dated').textContent).toContain('Town Base #1')
  expect(section('other').textContent).toContain('Town Base #2')
  expect(time(wrapper, 'undated').text()).toContain('23:19')
  expect(time(wrapper, 'undated').attributes('aria-label')).toBe('saved 2026-12-08 23:19:01, target')
  expect(time(wrapper, 'dated').attributes('aria-label')).toBe('exported 2026-12-07 09:44:12')
  await wrapper.setProps({ scans:[{ ...dated, exportedAt:'2026.02.31-10.00.00' }] })
  expect(time(wrapper, 'dated').attributes('aria-label')).toBe('saved 2026-12-08 23:19:02')
})

it('keeps partial legacy labels separate when removing a location', async () => {
  const scans = [{}, { shard: 'able' }, { shard: 'baker' }, { war: '142' }].map((scope, i) =>
    scan(String(i), i, { csv: stockCSV, scope }))
  const { wrapper } = rail({ mode: 'midline', scans, shared: false })
  expect(wrapper.get('.scan-filter input').attributes('placeholder')).toBe('4 scans in 4 depots')
  await wrapper.get('.remove-base').trigger('click')
  expect(wrapper.emitted('remove')[0][0].map(s => s.id)).toEqual(['3'])
})

it('keeps long named stockpiles grouped, with manual scopes and changed labels separated', async () => {
  const name = 'Public Reserve for Long-Distance Regimental Logistics and Shipments'
  const csv = stockCSV.replace(' - Public - ', ` - ${name} - `)
  const a = scan('a', 1, { csv }), b = scan('b', 2, { csv })
  const oldWar = scan('old-war', 3, { csv, scope: { ...able, war: '141' } })
  const otherShard = scan('other-shard', 4, { csv, scope: { ...able, shard: 'baker' } })
  const original = scan('public', 5, { csv: stockCSV })
  const unknown = scan('unverified', 6, { csv, scope: {} })
  const { wrapper, width } = rail({ mode: 'midline', scans: [a, b, oldWar, otherShard, original, unknown], sourceIds: ['a'] })
  await width(300)
  const section = id => time(wrapper, id).element.closest('.scan-group')
  expect(section('a')).toBe(section('b'))
  for (const id of ['old-war', 'other-shard', 'public', 'unverified']) expect(section('a')).not.toBe(section(id))
  expect(section('a').querySelector('.stockpile-name').textContent).toBe(name)
  expect(section('a').querySelector('strong').firstChild.textContent).toBe('Seaport')
  expect(section('a').querySelector('strong .stockpile-name')).not.toBeNull()
  expect([...section('a').querySelectorAll('.site-meta > div')].map(el => el.textContent)).toEqual(['Baccae Ridge', 'Kalokai'])
  expect(section('a').querySelector('.scope').textContent).toBe('Able · war 142')
  expect(time(wrapper, 'a').classes()).toContain('source')
  expect(time(wrapper, 'a').attributes('aria-label')).toMatch(/, source$/)
  expect(time(wrapper, 'a').text()).not.toContain('source')
  expect(section('other-shard').textContent).toContain('Baker · war 142')
  expect(section('unverified').querySelector('.scope')).toBeNull()
  await wrapper.setProps({ scans: [a, b, oldWar, otherShard, original, { ...unknown, ...able }] })
  expect(section('unverified')).toBe(section('a'))
})

it('reveals the newly assigned source in long phone histories without moving focus or the outer rail', async () => {
  const stock = scan('first', 1, { csv: stockCSV })
  const scans = Array.from({ length: 80 }, (_, i) => ({ ...stock, id: String(i), savedAt: savedAt + i,
    report: { ...stock.report, stockpileName: `reserve ${i}` } }))
  const { wrapper, width } = rail({ mode: 'midline', scans, targetIds: ['79'] }, true)
  await width(302)
  const list = wrapper.get('.scan-groups').element
  list.getBoundingClientRect = () => ({ top: 120, bottom: 232, height: 112 })
  const source = time(wrapper, '0').element
  source.getBoundingClientRect = () => ({ top: 4900, bottom: 4944 })
  source.closest('.scan-group').getBoundingClientRect = () => ({ top: 4880 })
  const filter = wrapper.get('.selected-only').element
  filter.focus()
  await wrapper.setProps({ focusedId: '0', sourceIds: ['0'] })
  expect(list.scrollTop).toBe(4716)
  expect(wrapper.get('aside').element.scrollTop).toBe(0)
  expect(document.activeElement).toBe(filter)
  expect(filter.textContent).toContain('(2)')
})

it('offers a phone-only selection filter without changing roles or losing the rest of history', async () => {
  const unverified = scan('unverified', 1, { scope: {} }), a = scan('a', 2), b = scan('b', 3)
  const { wrapper, mobile, width } = rail({ mode: 'midline', scans: [a, b, unverified], targetIds: ['unverified'] }, true)
  await width(286)
  const filter = () => wrapper.get('.selected-only')
  expect(times(wrapper)).toEqual(['b', 'a', 'unverified'])
  expect(filter().attributes('aria-pressed')).toBe('false')
  const scroller = wrapper.get('.scan-groups').element
  scroller.scrollTop = 145
  scroller.getBoundingClientRect = () => ({ top: 118, bottom: 230, height: 112 })
  time(wrapper, 'unverified').element.getBoundingClientRect = () => ({ bottom: 255 })
  await filter().trigger('click')
  expect(times(wrapper)).toEqual(['unverified'])
  expect(scroller.scrollTop).toBe(29)
  expect(filter().attributes('aria-pressed')).toBe('true')
  expect(wrapper.emitted('select')).toBeUndefined()
  await filter().trigger('click')
  expect(scroller.scrollTop).toBe(145)
  expect(times(wrapper)).toEqual(['b', 'a', 'unverified'])
  await filter().trigger('click')
  await mobile(false)
  expect(wrapper.find('.selected-only').exists()).toBe(false)
  expect(times(wrapper)).toEqual(['b', 'a', 'unverified'])
  await mobile(true)
  expect(filter().attributes('aria-pressed')).toBe('false')
  await filter().trigger('click')
  await wrapper.setProps({ targetIds: [] })
  expect(times(wrapper)).toEqual(['b', 'a', 'unverified'])
})

it('shows only base and compact capture information, including on phones', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 7, 23, 59, 59, 999))
  const { wrapper } = rail({ scans: [scan('a', 1)], targetIds: ['a'], shared: false,
    profile: { order: ['SoldierSupplies'] } }, true)
  await nextTick()
  expect(wrapper.get('.base > :first-child').text()).toBe('Town Base')
  expect(wrapper.findAll('.base .site-meta > div').map(el => el.text())).toEqual(['Baccae Ridge', 'Kalokai'])
  expect(wrapper.get('.site-meta + .day-clock').exists()).toBe(true)
  expect(wrapper.find('.rail-heading, .scope, .selected-only, .scan-date').exists()).toBe(false)
  expect(time(wrapper, 'a').get('.scan-time').text()).toBe('09:44:11')
  expect(time(wrapper, 'a').get('.scan-crates').text()).toBe('48c')
  expect(time(wrapper, 'a').text()).not.toContain('target')
  await vi.advanceTimersByTimeAsync(1)
  expect(wrapper.get('.scan-date').text()).toBe('Mon Dec 7')
})

it('times only the selected base from its newest save, independent of the selected scan and reference', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(savedAt + 72_000)
  const older = scan('older', 1), latest = scan('latest', 7)
  const other = scan('other', 32, { csv:baseCSV.replace('Baccae Ridge', 'Mercy') })
  const { wrapper } = rail({ scans:[older, other, latest], targetIds:['older'], sourceIds:['other'] })
  const clock = () => wrapper.get('.scan-group:has(.time-box.target) .day-clock')
  expect(wrapper.findAll('.day-clock')).toHaveLength(1)
  expect(clock().text()).toBe('1:05')
  await vi.advanceTimersByTimeAsync(1_000)
  expect(clock().text()).toBe('1:06')
  await wrapper.setProps({ targetIds:['other'], sourceIds:['latest'] })
  expect(wrapper.findAll('.day-clock')).toHaveLength(1)
  expect(clock().text()).toBe('0:41')
  await wrapper.setProps({ targetIds:[], sourceIds:[] })
  expect(wrapper.find('.day-clock').exists()).toBe(false)
})

it('uses the newest saved time advertised by the selected shared frontline site', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(savedAt + 72_000)
  const selected = { ...scan('shared:0', 2), shared: true }
  const reference = { ...scan('shared:1', 1), shared: true, latestAt: savedAt + 12_000 }
  const local = scan('local', 32)
  const { wrapper } = rail({ scans: [local, selected, reference], targetIds: [selected.id], sourceIds: [reference.id] })
  const panel = wrapper.get('.shared-scans')
  expect(wrapper.findAll('.day-clock')).toHaveLength(1)
  expect(panel.get('.day-clock').text()).toBe('1:00')
  await wrapper.setProps({ scans: [local, selected, { ...reference, latestAt: undefined }] })
  expect(panel.get('.day-clock').text()).toBe('1:10')
  await wrapper.setProps({ targetIds: [local.id] })
  expect(panel.find('.day-clock').exists()).toBe(false)
  expect(wrapper.get('.day-clock').text()).toBe('0:40')
})

it.each(['frontline', 'midline'])('fits the widest location across panels and restores the preferred type size (%s)', async mode => {
  const csv = mode === 'midline' ? stockCSV : baseCSV
  const shared = { ...scan('shared:0', 1, { csv }), shared: true }
  const { wrapper, width } = rail({ mode, scans: [shared, scan('b', 2, { csv: csv.replace('Kalokai', 'Origin') })] })
  const list = wrapper.get('.scan-groups').element
  const labels = wrapper.findAll('.site-meta')
  let space = 150
  labels.forEach(({ element }, i) => {
    Object.defineProperty(element.parentElement, 'clientWidth', { get:() => space - (i ? 0 : 14) })
    Object.defineProperty(element, 'scrollWidth', { value:i ? 170 : 245 })
  })
  await width(space)
  expect(parseFloat(list.style.getPropertyValue('--location-size'))).toBeCloseTo(12 * 135 / 245)
  await width(space = 260)
  expect(list.style.getPropertyValue('--location-size')).toBe('')
})

it('updates map-style years at local midnight and uses local save instants without an export', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 59))
  const { wrapper } = rail({ scans: [{ ...scan('old', 1), exportedAt: null }] })
  expect(wrapper.get('.scan-time').text()).toBe('23:19:01')
  expect(wrapper.get('.scan-date').text()).toBe('Tue Dec 8')
  await vi.advanceTimersByTimeAsync(1000)
  expect(wrapper.get('.scan-date').text()).toBe('(2026) Tue Dec 8')
})

it.each([false, true])('reveals a repeat on mount and replays its flash without moving focus (phone: %s)', async mobile => {
  const scans = [scan('old', 1), scan('middle', 2), scan('new', 3)]
  const { wrapper, width } = rail({ scans, targetIds: ['new'], repeat: { id: 'old', revision: 1 } }, mobile)
  await width(mobile ? 340 : 155)
  const button = time(wrapper, 'old')
  const flash = button.get('.repeat-flash').element
  const scroller = wrapper.get('.scan-groups').element
  const outer = wrapper.get('aside').element
  scroller.getBoundingClientRect = () => ({ top: 100, bottom: 220, height: 120 })
  button.element.getBoundingClientRect = () => ({ top: 530, bottom: 574 })
  const current = time(wrapper, 'new').element
  current.focus()
  await wrapper.setProps({ repeat: { id: 'old', revision: 2 } })
  expect(button.get('.repeat-flash').element).not.toBe(flash)
  expect(scroller.scrollTop).toBe(358)
  expect(outer.scrollTop).toBe(0)
  expect(document.activeElement).toBe(current)
  await button.get('.repeat-flash').trigger('animationend')
  expect(wrapper.find('.repeat-flash').exists()).toBe(false)
  await wrapper.setProps({ repeat: null })
  expect(wrapper.find('.repeat-flash').exists()).toBe(false)
  expect(times(wrapper)).toEqual(['new', 'middle', 'old'])
})

it('treats a short tap on the count like the timestamp, without opening details', async () => {
  const entry = scan('a', 1, { csv:stockCSV })
  const { wrapper } = rail({ mode:'midline', scans:[entry], shared:false, profile:{ order:[] } }, true)
  const count = wrapper.get('.scan-crates')
  async function tap(distance) {
    await count.trigger('touchstart', { touches:[{ clientX:5, clientY:5 }] })
    await count.trigger('touchend', { touches:[], changedTouches:[{ clientX:5, clientY:5 + distance }] })
  }
  await tap(18)
  expect(wrapper.emitted('select')).toBeUndefined()
  await tap(0)
  await count.trigger('click')
  expect(wrapper.emitted('details')).toBeUndefined()
  expect(wrapper.emitted('select')).toEqual([[entry, false]])
})

it('shows compact stockpile counts, seconds and dates starting at local midnight', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 7, 23, 59, 59, 999))
  const csv = stockCSV.replace('Soldier Supplies (Crate),0', 'Soldier Supplies (Crate),5')
  const { wrapper } = rail({ mode: 'midline', scans: [scan('a', 1, { csv })], targetIds: ['a'],
    profile: { order: ['SoldierSupplies'], hiddenCrates: [] } })
  const button = time(wrapper, 'a')
  expect(button.get('.scan-time').text()).toBe('09:44:11')
  expect(button.get('.scan-crates').text()).toBe('5c')
  expect(button.find('.scan-date').exists()).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(button.get('.scan-date').text()).toBe('Mon Dec 7')
})

it('pins all selected stockpile scans and deletes the whole group even when collapsed or filtered', async () => {
  const scans = [1, 2, 3, 4, 5, 6].map(i => scan(`${i}`, i, { csv: stockCSV }))
  const { wrapper } = rail({ mode: 'midline', scans, shared: false, targetIds: ['1', '2'], sourceIds: ['3'] }, true)
  await nextTick()
  expect(times(wrapper)).toEqual(['6', '5', '3', '2', '1'])
  expect(wrapper.findAll('.time-box.target')).toHaveLength(2)
  expect(wrapper.findAll('.time-box.source')).toHaveLength(1)
  expect(trigger(wrapper).attributes('aria-expanded')).toBe('false')
  await trigger(wrapper).trigger('click')
  expect(times(wrapper)).toEqual(['6', '5', '3', '2', '1', '4'])
  await trigger(wrapper).trigger('click')
  await wrapper.get('.remove-base').trigger('click')
  await wrapper.get('.selected-only').trigger('click')
  await wrapper.get('.remove-base').trigger('click')
  const remove = wrapper.findAll('.remove-scan').find(button => button.element.parentElement === time(wrapper, '3').element.parentElement)
  await remove.trigger('click')
  expect(wrapper.emitted('remove')).toEqual([[[...scans].reverse()], [[...scans].reverse()], [scans[2]]])
})

it('temporarily reveals a repeated unselected stockpile even with selected-only enabled', async () => {
  const scans = [scan('old', 1, { csv: stockCSV }), scan('new', 2, { csv: stockCSV })]
  const { wrapper } = rail({ mode: 'midline', scans, targetIds: ['new'] }, true)
  await nextTick()
  const filter = wrapper.get('.selected-only')
  await filter.trigger('click')
  expect(times(wrapper)).toEqual(['new'])
  filter.element.focus()
  await wrapper.setProps({ repeat: { id: 'old', revision: 1 } })
  const flash = time(wrapper, 'old').get('.repeat-flash')
  await wrapper.setProps({ repeat: { id: 'old', revision: 2 } })
  expect(time(wrapper, 'old').get('.repeat-flash').element).not.toBe(flash.element)
  expect(document.activeElement).toBe(filter.element)
  await time(wrapper, 'old').get('.repeat-flash').trigger('animationend')
  expect(times(wrapper)).toEqual(['new'])
})

it.each(['frontline', 'midline'])('omits scan details and action slots (%s)', mode => {
  const wrapper = mount(ScanRail, { props: { mode, scans: [], targetIds: [], sourceIds: [] },
    slots: { status: '<span>status</span>', default: '<span>details</span>', options: '<span>options</span>' } })
  expect(wrapper.get('aside').text()).toBe('')
  expect(wrapper.get('aside').classes().includes('frontline')).toBe(mode === 'frontline')
  expect(wrapper.text()).toBe('')
})
