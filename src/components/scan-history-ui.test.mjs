// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import App from '../App.vue'
import { HISTORY_KEY, readHistory, saveScan, snapshot } from './scan-history.mjs'
import { parseCSV } from '../../parser/csv-parser.js'
import { createShare, getShare, sendEvent } from '../site/services.mjs'
import base from '../../parser/examples/u68_base.csv?raw'
import stockpile from '../../parser/examples/u68_stockpile.csv?raw'

vi.mock('../site/services.mjs', () => ({ getShare: vi.fn(), createShare: vi.fn(), sendEvent: vi.fn(async () => {}) }))
vi.mock('../war-map/MapWorkspace.vue', () => ({ default: { template: '<main class="test-map">map</main>' } }))
vi.mock('../reports/ReportWorkspace.vue', () => ({ default: {
  props: ['mode', 'scans', 'currentId', 'snapshot', 'pasteRevision'],
  data: () => ({ quantity:0 }),
  computed: { selectedIds() { return this.snapshot ? ['shared:0'] : this.currentId ? [this.currentId] : [] } },
  methods: { shareView() { return this.snapshot || { items:{ Bandages: this.quantity + 1 } } } },
  template: `<main class="test-report" :data-paste="pasteRevision" :data-shared="snapshot?.targets.length">{{ mode }}: {{ scans.length }} scans · {{ currentId }}
    <button v-if="scans.length" class="remove-test-scan" @click="$emit('delete', scans[0].id)">delete</button>
    <button class="change-plan" @click="quantity++">add one</button></main>`,
} }))

let app
async function start(path = '/') {
  history.replaceState(null, '', path)
  app = mount(App, { attachTo: document.body })
  await flushPromises()
}
async function paste(text, ...files) {
  const event = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', { value: { files, getData: () => text } })
  document.dispatchEvent(event)
  await flushPromises()
  return event.defaultPrevented
}

// happy-dom memoizes methods on first access, so prototype spies can miss
// writes after an earlier test has used the same storage instance.
function failOnce(method) {
  const actual = localStorage
  const fail = vi.fn(actual[method].bind(actual)).mockImplementationOnce(() => { throw new Error('blocked') })
  vi.stubGlobal('localStorage', new Proxy(actual, { get:(store, key) => key === method ? fail : store[key] }))
  return fail
}

afterEach(() => {
  app?.unmount()
  vi.unstubAllGlobals()
  localStorage.clear()
  history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

it('replaces the old neutral map preference and toggles only the two factions', async () => {
  localStorage.setItem('foxhole.map.faction', 'all')
  await start()
  for (const team of ['warden', 'colonial', 'warden']) {
    const button = app.get('.faction')
    expect(button.attributes('aria-label')).toBe(`map faction: ${team}`)
    expect(button.get('img').attributes('src')).not.toBe('/component.png')
    await button.trigger('click')
  }
  expect(localStorage.getItem('foxhole.map.faction')).toBe('colonial')
})

it('reads history on demand and invalidates suspended reports on cross-tab changes', async () => {
  const storage = localStorage
  const get = vi.fn(storage.getItem.bind(storage))
  vi.stubGlobal('localStorage', new Proxy(storage, { get:(store, key) => key === 'getItem' ? get : store[key] }))
  const reads = () => get.mock.calls.filter(([key]) => key === HISTORY_KEY).length
  const sync = key => window.dispatchEvent(new StorageEvent('storage', { key }))
  async function visit(path) {
    history.pushState(null, '', path)
    window.dispatchEvent(new PopStateEvent('popstate'))
    await flushPromises()
  }
  await start()
  sync(HISTORY_KEY)
  await visit('/about')
  expect(reads()).toBe(0)
  await visit('/base')
  expect(reads()).toBe(1)
  expect(app.get('.test-report').text()).toContain('0 scans')
  await visit('/')
  saveScan(storage, snapshot(parseCSV(base), base))
  sync(HISTORY_KEY)
  expect(reads()).toBe(1)
  await visit('/base')
  expect(app.get('.test-report').text()).toContain('1 scans')
  expect(reads()).toBe(2)
  storage.clear()
  sync(null)
  await flushPromises()
  expect(app.get('.test-report').text()).toContain('0 scans')
})

it('routes valid CSVs from any page, stores exact raw exports, and deduplicates history', async () => {
  await start('/tips')
  await paste(base)
  expect(location.pathname).toBe('/base')
  expect(app.get('.test-report').text()).toContain('frontline: 1 scans')
  await paste(stockpile)
  const revision = () => Number(app.get('.test-report').attributes('data-paste'))
  const previous = revision()
  await paste(stockpile)
  expect(revision()).toBe(previous + 1)
  expect(location.pathname).toBe('/stock')
  expect(app.get('.test-report').text()).toContain('midline: 1 scans')
  expect(readHistory(localStorage).entries.map(s => s.raw)).toEqual([stockpile, base])
  expect(readHistory(localStorage).entries[0].savedAtUtc).toMatch(/Z$/)
  expect(sendEvent.mock.calls.map(([event]) => event).filter(e => e.type === 'scan').map(e => e.raw))
    .toEqual([base, stockpile, stockpile])
  sendEvent.mockClear()
  app.unmount()
  await start()
  expect(sendEvent).toHaveBeenCalledOnce()
  expect(sendEvent).toHaveBeenCalledWith(expect.objectContaining({ type:'page', path:'/' }))
  expect(app.find('.test-map').exists()).toBe(true)
  expect(readHistory(localStorage).entries).toHaveLength(2)
})

it('retries a temporary save failure on repaste without changing the open scan ID', async () => {
  localStorage.setItem('foxhole.analytics.id', 'test-analytics-id') // Fail the history write, not ID creation.
  failOnce('setItem')
  await start('/base')
  await paste(base)
  const openScan = app.get('.test-report').text()
  expect(openScan).toContain('frontline: 1 scans')
  expect(readHistory(localStorage).entries).toEqual([])
  await paste(base)
  const saved = readHistory(localStorage).entries
  expect(saved).toHaveLength(1)
  expect(saved[0].raw).toBe(base)
  expect(openScan).toContain(saved[0].id)
  expect(app.get('.test-report').text()).toBe(openScan)
  expect(app.find('.site-notice').exists()).toBe(false)
})

it('uses the saved ID when another tab pasted first but the storage event has not arrived', async () => {
  await start('/stock')
  const other = snapshot(parseCSV(stockpile),stockpile)
  saveScan(localStorage, other)
  await paste(stockpile)
  expect(app.get('.test-report').text()).toContain(`midline: 1 scans · ${other.id}`)
  expect(readHistory(localStorage).entries).toHaveLength(1)
  localStorage.removeItem(HISTORY_KEY)
  await paste(stockpile)
  expect(readHistory(localStorage).entries).toHaveLength(1)
  expect(app.get('.test-report').text()).toContain('midline: 1 scans')
})

it('does not interfere with ordinary text or store a rejected export', async () => {
  await start('/about')
  expect(await paste('hello, world')).toBe(false)
  expect(await paste('Region - Base - Town Base - Public,2026.01.01-08.00.00\nName,5')).toBe(true)
  expect(app.get('[role=alert]').text()).toContain('could not open export')
  expect(localStorage.getItem(HISTORY_KEY)).toBeNull()
})

it('does not open a stale file over a newer paste or navigation', async () => {
  await start('/tips')
  for (const action of [() => paste(stockpile), () => app.get('a[href="/about"]').trigger('click')]) {
    const file = Promise.withResolvers()
    expect(await paste('', { name:'base.csv', type:'text/csv', text:() => file.promise })).toBe(true)
    await action()
    const path = location.pathname
    file.resolve(base)
    await flushPromises()
    expect(location.pathname).toBe(path)
    expect(readHistory(localStorage).entries.map(s => s.raw)).toEqual([stockpile])
  }
})

it('handles unreadable and unrecognized pasted files without navigating or storing data', async () => {
  await start('/tips')
  await paste('', { name:'test.csv', type:'text/csv', text:async () => { throw new Error('file unavailable') } })
  expect(app.get('[role=alert]').text()).toContain('file unavailable')
  await paste('', { name:'test.csv', type:'text/csv', text:async () => 'ordinary data' })
  expect(app.get('[role=alert]').text()).toContain('not a supported foxhole export')
  expect(location.pathname).toBe('/tips')
  expect(localStorage.getItem(HISTORY_KEY)).toBeNull()
})

it('never publishes a stale share URL or copies it over another page’s share', async () => {
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const first = Promise.withResolvers()
  createShare.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ id:'nEw45' })
  await start('/base')
  await paste(base)
  await app.get('.share-icon').trigger('click')
  expect(createShare).toHaveBeenCalledOnce()
  await paste(stockpile)
  expect(app.get('.share-icon').element.disabled).toBe(false)
  await app.get('.share-icon').trigger('click')
  await flushPromises()
  first.resolve({ id:'pRv23' })
  await flushPromises()
  // Status must stay with the measured sticky controls on a long plan.
  expect(app.get('.topbar .share-feedback').text()).toBe('link copied to clipboard')
  expect(copy.mock.calls).toEqual([[`${location.origin}/stock/nEw45`]])
  expect(window.confirm).not.toHaveBeenCalled()
  await paste(stockpile)
  expect(app.find('.share-feedback').exists()).toBe(false)
})

it('retires the link on a same-page change, even if the request has not finished', async () => {
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const delayed = Promise.withResolvers()
  createShare.mockReturnValueOnce(delayed.promise).mockResolvedValueOnce({ id:'nEw45' })
  await start('/stock')
  await paste(stockpile)
  await app.get('.share-icon').trigger('click')
  await app.get('.change-plan').trigger('click')
  delayed.resolve({ id:'pRv23' })
  await flushPromises()
  expect(copy).not.toHaveBeenCalled()
  expect(app.find('.site-notice a').exists()).toBe(false)
  await app.get('.share-icon').trigger('click')
  await flushPromises()
  expect(copy).toHaveBeenCalledWith(`${location.origin}/stock/nEw45`)
  expect(app.find('.share-feedback').exists()).toBe(true)
  await app.get('.change-plan').trigger('click')
  expect(app.find('.share-feedback').exists()).toBe(false)
  expect(copy).toHaveBeenCalledOnce()
})

it('reports failed scan deletion and clears obsolete notices after a successful retry', async () => {
  const remove = failOnce('removeItem')
  await start('/base')
  await paste(base)
  await app.get('.remove-test-scan').trigger('click')
  expect(remove).toHaveBeenCalledWith(HISTORY_KEY)
  expect(app.get('.site-notice').text()).toContain('could not change saved history')
  expect(readHistory(localStorage).entries).toHaveLength(1)
  await app.get('.remove-test-scan').trigger('click')
  expect(readHistory(localStorage).entries).toHaveLength(0)
  expect(app.find('.site-notice').exists()).toBe(false)
})

it('keeps the disclosure without a checkbox and sends new events regardless of the old preference', async () => {
  localStorage.setItem('foxhole.analytics', 'off')
  await start('/about')
  expect(app.find('main input[type="checkbox"]').exists()).toBe(false)
  expect(app.get('main').text()).toContain('The app sends page visits and valid stockpile CSVs')
  const userId = localStorage.getItem('foxhole.analytics.id')
  expect(userId).toBeTruthy()
  expect(sendEvent).toHaveBeenCalledWith({ type:'page', path:'/about', userId })
  window.dispatchEvent(new StorageEvent('storage', { key:'foxhole.analytics' }))
  await paste(stockpile)
  expect(sendEvent).toHaveBeenCalledWith({ type:'scan', raw:stockpile, userId })
})

it('recognizes a pasted export with blank lines before the first item', async () => {
  const csv = stockpile.replace('\n', '\r\n  \r\n\n')
  await start('/about')
  await paste(csv)
  expect(location.pathname).toBe('/stock')
  expect(readHistory(localStorage).entries[0].raw).toBe(csv)
})

it('leaves old planner JSON alone as clipboard text or a file', async () => {
  const text = JSON.stringify({ type:'foxhole-stockpile-state', version:1,
    submissions:[{ report:parseCSV(stockpile), time:new Date(0).toISOString() }], targetIndices:[0], sourceIndices:[] })
  await start('/about')
  sendEvent.mockClear()
  expect(await paste(text)).toBe(false)
  expect(await paste('', new File([text], 'plan.json', { type:'application/json' }))).toBe(false)
  expect(location.pathname).toBe('/about')
  expect(localStorage.getItem(HISTORY_KEY)).toBeNull()
  expect(sendEvent).not.toHaveBeenCalled()
})

it('map navigation resets a replay query even when the path stays the same', async () => {
  await start('/?replay=able-142')
  const changed = vi.fn()
  window.addEventListener('popstate', changed, { once:true })
  await app.get('.site-nav a[href="/"]').trigger('click')
  expect(location.search).toBe('')
  expect(changed).toHaveBeenCalledOnce()
})

it('keeps failed share loads distinct from paste errors and retries without leaving the link', async () => {
  const data = { targets:[{ items:{Bandages:10} }], sources:[{ items:{Bandages:13} }] }
  getShare.mockRejectedValueOnce(new Error('temporarily offline')).mockResolvedValueOnce({ mode:'frontline', data })
  await start('/base/b9Q2m')
  expect(app.get('main [role="alert"]').text()).toContain('temporarily offline')
  await paste('', {name:'other.csv', type:'text/csv', text:async () => 'ordinary data'})
  await app.get('[aria-label="dismiss notice"]').trigger('click')
  expect(app.text()).not.toContain('loading shared view')
  await app.get('main button').trigger('click')
  await flushPromises()
  expect(getShare).toHaveBeenCalledTimes(2)
  await vi.dynamicImportSettled()
  expect(app.get('.test-report').text()).toContain('frontline: 0 scans')
  expect(app.get('.test-report').attributes('data-shared')).toBe('1')
  expect(app.find('.export-picker').exists()).toBe(false)
  expect(location.pathname).toBe('/base/b9Q2m')
  expect(localStorage.getItem(HISTORY_KEY)).toBeNull()
})

it('copies a calculator link with the same icon and no extra confirmation or permanent notice', async () => {
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  const confirm = vi.spyOn(window, 'confirm')
  createShare.mockResolvedValueOnce({ id:'nEw45' })
  await start('/calc')
  await vi.dynamicImportSettled()
  await app.get('.search').setValue('Bandages')
  expect(app.get('.share-icon').element.disabled).toBe(true)
  await app.get('.result-link[data-item-code="Bandages"]').trigger('click')
  expect(app.get('.share-icon').element.disabled).toBe(false)
  await app.get('.share-icon').trigger('click')
  await vi.dynamicImportSettled()
  await flushPromises()
  expect(createShare).toHaveBeenCalledWith('calc', expect.objectContaining({ desired:[{ codeName:'Bandages', qty:expect.any(Number) }] }))
  expect(copy).toHaveBeenCalledWith(`${location.origin}/calc/nEw45`)
  expect(app.get('.share-feedback').text()).toBe('link copied to clipboard')
  expect(app.find('.site-notice').exists()).toBe(false)
  expect(confirm).not.toHaveBeenCalled()
  await app.get('.fac-pinned .rm').trigger('click')
  expect(app.get('.share-icon').element.disabled).toBe(true)
  expect(app.find('.share-feedback').exists()).toBe(false)
})

it('abandons pending share reads on back or forward navigation', async () => {
  const delayed = Promise.withResolvers()
  getShare.mockReturnValueOnce(delayed.promise)
  await start('/base/b9Q2m')
  const signal = getShare.mock.calls[0][2]
  history.replaceState(null, '', '/about')
  window.dispatchEvent(new PopStateEvent('popstate'))
  await flushPromises()
  expect(signal.aborted).toBe(true)
  delayed.reject(new Error('old network failure'))
  await flushPromises()
  expect(app.text()).not.toContain('old network failure')
  expect(app.findAll('main h1').map(el => el.text())).toEqual(['About', 'Privacy'])
})

it('renders a share without changing the recipient settings or scan history', async () => {
  const data = { targets:[{ stockpileType:'Seaport' }], sources:[], shoppingList:{ Bandages:7, SoldierSupplies:3 } }
  getShare.mockResolvedValue({ mode: 'midline', data })
  localStorage.setItem('settings', '{"targetShirts":678}')
  await start('/midline/b9Q2m?from=old#bookmark')
  expect(location.pathname + location.search + location.hash).toBe('/stock/b9Q2m?from=old#bookmark')
  expect(getShare).toHaveBeenCalledWith('midline', 'b9Q2m', expect.objectContaining({ aborted:false }))
  await vi.dynamicImportSettled()
  expect(app.get('.test-report').text()).toContain('midline: 0 scans')
  expect(app.find('.export-picker').exists()).toBe(false)
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  createShare.mockResolvedValueOnce({ id:'nEw45' })
  await app.get('.share-icon').trigger('click')
  await flushPromises()
  expect(createShare).toHaveBeenCalledWith('midline', data)
  expect(copy).toHaveBeenCalledWith(`${location.origin}/stock/nEw45`)
  expect(localStorage.getItem('settings')).toBe('{"targetShirts":678}')
  expect(localStorage.getItem(HISTORY_KEY)).toBeNull()
  expect(sendEvent).not.toHaveBeenCalled()
})
