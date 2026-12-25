// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import App from '../App.vue'
import { HISTORY_KEY, readHistory, saveScan, snapshot } from '../components/scan-history.mjs'
import { parseCSV } from '../../parser/csv-parser.js'
import base from '../../parser/examples/u68_base.csv?raw'
import { localStamp } from '../local-time.mjs'
import stock from '../../parser/examples/u68_stockpile.csv?raw'

vi.mock('../site/services.mjs', async original => ({ ...await original(), sendEvent: async () => {} }))

let app
async function start(text) {
  history.replaceState(null, '', '/base')
  app = mount(App, { attachTo:document.body })
  await vi.dynamicImportSettled()
  if (text) await paste(text)
}
async function paste(text, files = []) {
  const event = new Event('paste', { bubbles:true, cancelable:true })
  Object.defineProperty(event, 'clipboardData', { value:{ getData:() => text, files } })
  document.dispatchEvent(event)
  await vi.dynamicImportSettled()
  await flushPromises()
  return event.defaultPrevented
}
async function batch(...texts) {
  const files = texts.map((text, i) => new File([text], `scan-${i}.csv`))
  await paste('', files)
  return app.get('dialog.scan-batch[open]')
}
const raw = () => readHistory(localStorage).entries.map(row => row.raw)
afterEach(() => {
  app?.unmount()
  vi.unstubAllGlobals()
  localStorage.clear()
  history.replaceState(null, '', '/')
})

it('enables sharing only for selected scans, including a source without a transfer plan', async () => {
  await start()
  expect(app.get('.share-icon').element.disabled).toBe(true)
  await paste(stock)
  const disabled = () => app.get('.share-icon').element.disabled
  expect(disabled()).toBe(false)
  await app.get('[data-scan-id]').trigger('click')
  expect(disabled()).toBe(true)
  await app.get('[data-scan-id]').trigger('click', { shiftKey: true })
  expect(disabled()).toBe(false)
})

it('routes a pasted export by contents and allows pasting it again', async () => {
  await start(stock)
  expect(location.pathname).toBe('/stock')
  expect(raw()).toEqual([stock])
  expect(app.get('.stockpile-report').exists()).toBe(true)
  expect(app.get('.topbar .share-icon + #report-faction .faction').exists()).toBe(true)
  expect(app.find('.day-clock').exists()).toBe(false)
  expect(app.find('dialog[open]').exists()).toBe(false)
  await paste(stock)
  expect(raw()).toEqual([stock])
  expect(app.find('input[type=file]').exists()).toBe(false)
})

it('applies each stockpile paste in order even before the report mounts', async () => {
  history.replaceState(null, '', '/about')
  app = mount(App, { attachTo:document.body })
  const other = stock.replace('Baccae Ridge', 'Second')
  await Promise.all([paste(stock), paste(other), paste(stock.replace('09.44.27', '10.44.27'))])
  const [rescan, second] = readHistory(localStorage).entries
  expect(app.findAll('.time-box.target').map(el => el.attributes('data-scan-id')).sort()).toEqual([rescan.id, second.id].sort())
})

it('keeps the source role when a rescan evicts its previous temporary entry', async () => {
  vi.stubGlobal('localStorage', new Proxy(localStorage, { get:(store, key) => key === 'setItem' ? () => { throw Error('full') } : store[key] }))
  await start(stock)
  await app.get('.time-box.target').trigger('click', {shiftKey:true})
  const field = 'input[aria-label="Planned crates of Soldier Supplies"]'
  await app.get(field).setValue('31')
  await Promise.all(Array.from({ length:11 }, (_, i) => paste(stock.replace('Baccae Ridge', `Other ${i}`))))
  await paste(stock.replace('09.44.27', '10.44.27'))
  expect(app.findAll('.time-box.source')).toHaveLength(1)
  expect(app.findAll('.time-box.target')).toHaveLength(11)
  expect(app.get(field).element.value).toBe('31')
})

it('highlights a repeated frontline scan without replacing it or resetting its timestamp', async () => {
  await start(base)
  const [scan] = readHistory(localStorage).entries
  expect(app.find('.repeat-flash').exists()).toBe(false)
  await paste(base)
  expect(readHistory(localStorage).entries).toEqual([scan])
  expect(app.get('.time-box.target .repeat-flash').element.parentElement.dataset.scanId).toBe(scan.id)
  expect(app.get('.scan-rail').find('.frontline-actions, .report-options, .scan-tools').exists()).toBe(false)
  expect(app.get('.topbar .share-icon + #report-faction .faction').exists()).toBe(true)
  expect(app.find('.topbar .day-clock').exists()).toBe(false)
  expect(app.get('.scan-rail .day-clock').exists()).toBe(true)
})

it('removes one scan or an entire base including collapsed scans, without removing its neighbor', async () => {
  const other = base.replace('0.4504978', '0.4505978')
  saveScan(localStorage, snapshot(parseCSV(other), other, 100))
  for (let n=1;n<=6;n++) {
    const csv = base.replace('09.43.59', `09.43.0${n}`)
    saveScan(localStorage, snapshot(parseCSV(csv), csv, 100+n))
  }
  history.replaceState(null, '', '/base')
  app = mount(App, {attachTo:document.body})
  await vi.dynamicImportSettled()
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  vi.stubGlobal('confirm', confirm)
  expect(app.findAll('.scan-group')).toHaveLength(2)
  expect(app.findAll('.remove-base')).toHaveLength(2)
  await app.get('.remove-base').trigger('click')
  expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('6 scans'))
  expect(raw()).toHaveLength(7)
  await app.get('.remove-base').trigger('click')
  expect(raw()).toEqual([other])
  await app.get('.remove-scan').trigger('click')
  expect(raw()).toHaveLength(0)
  expect(app.find('.time-box').exists()).toBe(false)
})

it('keeps the whole-base action available for a single frontline scan', async () => {
  await start(base)
  const confirm = vi.fn().mockReturnValue(true)
  vi.stubGlobal('confirm', confirm)
  await app.get('.base .remove-base').trigger('click')
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Town Base, Baccae Ridge, Kalokai'))
  expect(raw()).toHaveLength(0)
  expect(app.find('.scan-group').exists()).toBe(false)
})

it('counts and removes a depot across named reserves, spelling out hidden names before deletion', async () => {
  const reserve = stock.replace(' - Public - ', ' - First reserve - ')
  const other = stock.replace('0.4346653', '0.4347653')
  for (const [i, csv] of [stock, reserve, other].entries()) saveScan(localStorage, snapshot(parseCSV(csv), csv, 100+i))
  history.replaceState(null, '', '/stock')
  app = mount(App, {attachTo:document.body})
  await vi.dynamicImportSettled()
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  vi.stubGlobal('confirm', confirm)
  const search = app.get('.scan-filter input')
  expect(search.attributes('placeholder')).toBe('3 scans in 2 depots')
  await search.setValue('reserve')
  expect(app.findAll('.scan-group')).toHaveLength(1)
  await app.get('.remove-base').trigger('click')
  expect(confirm.mock.calls[0][0]).toMatch(/all 2 scans at Seaport, Baccae Ridge, Kalokai.*\nstockpiles: First reserve, Public/)
  expect(raw()).toHaveLength(3)
  await app.get('.remove-base').trigger('click')
  expect(raw()).toEqual([other])
  expect(search.attributes('placeholder')).toBe('1 scan in 1 depot')
})

it('shows clipboard success below the unchanged share icon and only falls back to a link on failure', async () => {
  await start(base)
  const confirm = vi.fn(), writeText = vi.fn()
  vi.stubGlobal('confirm', confirm)
  vi.stubGlobal('fetch', async () => Response.json({ id:'7kX3r' }))
  vi.stubGlobal('navigator', { clipboard:{writeText} })
  const share = app.get('.share-icon')
  await share.trigger('click')
  await flushPromises()
  expect(confirm).not.toHaveBeenCalled()
  expect(writeText).toHaveBeenCalledWith(`${location.origin}/base/7kX3r`)
  expect(app.find('.site-notice, dialog[open]').exists()).toBe(false)
  expect(share.get('.share-feedback').text()).toBe('link copied to clipboard')
  expect(share.findAll('circle')).toHaveLength(3)
  writeText.mockRejectedValueOnce(new Error('denied'))
  await share.trigger('click')
  await flushPromises()
  expect(share.find('.share-feedback').exists()).toBe(false)
  expect(app.get('.site-notice a').attributes('href')).toBe(`${location.origin}/base/7kX3r`)
})

it('keeps a pending share and its manual link through unrelated history updates, but not a plan edit', async () => {
  await start(stock)
  const { promise, resolve } = Promise.withResolvers()
  vi.stubGlobal('fetch', () => promise)
  vi.stubGlobal('navigator', { clipboard:{writeText:async () => { throw Error('denied') }} })
  const refresh = async text => {
    saveScan(localStorage, snapshot(parseCSV(text), text))
    window.dispatchEvent(new StorageEvent('storage', { key:HISTORY_KEY }))
    await flushPromises()
  }
  await app.get('.share-icon').trigger('click')
  await refresh(base)
  expect(app.get('.share-icon').element.disabled).toBe(true)
  resolve(Response.json({ id:'7kX3r' }))
  await flushPromises()
  expect(app.get('.site-notice a').attributes('href')).toBe(`${location.origin}/stock/7kX3r`)
  await refresh(stock.replace('Baccae Ridge', 'Other'))
  expect(app.get('.site-notice a').attributes('href')).toBe(`${location.origin}/stock/7kX3r`)
  await app.get('input[aria-label="Planned crates of Soldier Supplies"]').setValue('17')
  expect(app.find('.site-notice a').exists()).toBe(false)
})

it('reviews several original exports without writing or merging, then opens the first selected scan', async () => {
  await start()
  const second = stock.replace('Baccae Ridge', 'Other Seaport').replaceAll('\n', '\r\n')
  const dialog = await batch(base, second, base, 'not a CSV', stock)
  const rows = dialog.findAll('.batch-row')
  expect(rows).toHaveLength(5)
  expect(rows[0].text()).toContain(localStamp('2026-12-07T09:43:59Z'))
  expect(rows[1].text()).toContain(localStamp('2026-12-07T09:44:27Z'))
  expect(rows[1].text()).toContain('Other Seaport')
  expect(rows[2].text()).toMatch(/duplicate/)
  expect(rows[3].text()).toMatch(/not a|unrecognized/i)
  expect(raw()).toEqual([])
  await rows[0].get('input').setValue(false)
  await dialog.get('form').trigger('submit')
  await vi.dynamicImportSettled()
  expect(raw()).toEqual([second, stock])
  expect(location.pathname).toBe('/stock')
  expect(app.findAll('.time-box.target')).toHaveLength(1)
  expect(app.get('.time-box.target').attributes('data-scan-id')).toBe(readHistory(localStorage).entries[0].id)
  expect(app.get('.site-notice').text()).toMatch(/2.*midline/)
})

it('defaults to saving without replacing a current stockpile plan', async () => {
  await start(stock)
  const field = '.line input[aria-label="Planned crates of Soldier Supplies"]'
  await app.get(field).setValue('19')
  const dialog = await batch(stock.replace('Baccae Ridge', 'Other'), base)
  expect(dialog.get('.open-first').element.checked).toBe(false)
  await dialog.get('form').trigger('submit')
  await flushPromises()
  expect(raw()).toHaveLength(3)
  expect(location.pathname).toBe('/stock')
  expect(app.get(field).element.value).toBe('19')
  expect(app.findAll('.time-box.target')).toHaveLength(1)
})

it('replaces rather than extends a plan when explicitly opening the first batch scan', async () => {
  await start(stock)
  const field = 'input[aria-label="Planned crates of Soldier Supplies"]'
  await app.get(field).setValue('19')
  const dialog = await batch(stock.replace('Baccae Ridge', 'Other'), stock.replace('Baccae Ridge', 'Third'))
  await dialog.get('.open-first').setValue(true)
  await dialog.get('form').trigger('submit')
  await flushPromises()
  expect(app.findAll('.time-box.target')).toHaveLength(1)
  expect(app.get('.time-box.target').attributes('data-scan-id')).toBe(readHistory(localStorage).entries[0].id)
  expect(app.get(field).element.value).toBe('0')
})

it('never saves a canceled batch and does not apply an obsolete review after navigation', async () => {
  await start()
  const dialog = await batch(base, stock)
  await dialog.get('.cancel-batch').trigger('click')
  expect(app.find('.scan-batch').exists()).toBe(false)
  expect(raw()).toEqual([])
  const next = await batch(base, stock)
  await app.get('a[href="/about"]').trigger('click')
  expect(app.find('.scan-batch').exists()).toBe(false)
  expect(next.element.isConnected).toBe(false)
  expect(raw()).toEqual([])
})

it('reviews changes from another tab, skips saved copies and keeps their labels', async () => {
  await start()
  const dialog = await batch(stock, base)
  const other = { ...snapshot(parseCSV(stock), stock), war:'143', shard:'able' }
  saveScan(localStorage, other)
  await dialog.get('form').trigger('submit')
  expect(dialog.text()).toMatch(/history changed/i)
  expect(dialog.findAll('.batch-row')[0].text()).toMatch(/already saved/i)
  expect(raw()).toEqual([stock])
  await dialog.get('form').trigger('submit')
  await flushPromises()
  expect(raw()).toEqual([base,stock])
  expect(readHistory(localStorage).entries[1]).toEqual(other)
})

it('does not silently add an already saved file to a batch if a second tab removes it during review', async () => {
  saveScan(localStorage, snapshot(parseCSV(stock), stock))
  await start()
  const dialog = await batch(stock, base)
  const row = dialog.findAll('.batch-row')[0].get('input')
  expect(row.element.disabled).toBe(true)
  localStorage.removeItem(HISTORY_KEY)
  window.dispatchEvent(new StorageEvent('storage', { key:HISTORY_KEY }))
  await flushPromises()
  expect(row.element.disabled).toBe(false)
  expect(row.element.checked).toBe(false)
  await dialog.get('form').trigger('submit')
  await vi.dynamicImportSettled()
  expect(raw()).toEqual([base])
})

it('warns about a suspended selection, and renews eviction consent after a change', async () => {
  await start(stock)
  await app.get('a[href="/base"]').trigger('click')
  const [saved] = readHistory(localStorage).entries
  saved.raw += ' '.repeat(570_000)
  localStorage.setItem(HISTORY_KEY, JSON.stringify({ version:1, entries:[saved] }))
  const dialog = await batch(stock.replace('Baccae Ridge', 'Other'), base)
  expect(dialog.text()).toMatch(/includes a selected scan/)
  expect(dialog.get('.open-first').element.checked).toBe(false)
  await dialog.get('.accept-removal').setValue(true)
  expect(dialog.get('[type=submit]').element.disabled).toBe(false)
  await dialog.findAll('.batch-row')[1].get('input').setValue(false)
  expect(dialog.get('.accept-removal').element.checked).toBe(false)
  await dialog.get('form').trigger('submit')
  expect(readHistory(localStorage).entries).toEqual([saved])
})

it.each([false, true])('preserves the role and plan when a rescan evicts its predecessor (suspended: %s)', async suspended => {
  const old = snapshot(parseCSV(stock), stock, 1000)
  old.raw += ' '.repeat(570_000)
  saveScan(localStorage, old)
  await start(stock)
  await app.get('.time-box.target').trigger('click', {shiftKey:true})
  const field = 'input[aria-label="Planned crates of Soldier Supplies"]'
  await app.get(field).setValue('31')
  if (suspended) await app.get('a[href="/base"]').trigger('click')
  const next = stock.replace('09.44.27', '10.44.27')
  await paste(next)
  expect(raw()).toEqual([next])
  expect(app.find('.time-box.source').exists()).toBe(true)
  expect(app.get(field).element.value).toBe('31')
})

it('requires explicit review of evictions and never preselects a matching temporary scan', async () => {
  const store = localStorage
  let blocked = true
  vi.stubGlobal('localStorage', new Proxy(store, { get:(target, key) => key === 'setItem' && blocked ? () => { throw Error('full') } : target[key] }))
  await start(base)
  blocked = false
  const old = snapshot(parseCSV(stock), stock, 1000)
  old.raw += ' '.repeat(570_000)
  saveScan(store, old)
  const incoming = stock.replace('Baccae Ridge', 'New Seaport')
  const dialog = await batch(base, incoming)
  expect(dialog.findAll('.batch-row')[0].text()).toMatch(/temporary/i)
  expect(dialog.get('button[type=submit]').element.disabled).toBe(true)
  await dialog.get('form').trigger('submit')
  expect(readHistory(store).entries).toEqual([old])
  await dialog.get('.accept-removal').setValue(true)
  await dialog.get('form').trigger('submit')
  await vi.dynamicImportSettled()
  expect(raw()).toEqual([incoming])
})

it.each(['unlabeled', 'labeled', 'labeled after navigation'])(
  'keeps the plan if another tab saves the same temporary CSV: %s', async mode => {
    const storage = localStorage
    const write = storage.setItem.bind(storage)
    let blocked = true
    vi.stubGlobal('localStorage', new Proxy(storage, { get:(store, key) => key !== 'setItem' ? store[key] : (k,v) => {
      if (blocked && k === HISTORY_KEY) throw new Error('full')
      write(k,v)
    } }))
    await start(stock)
    const target = () => app.get('.time-box.target').attributes('data-scan-id')
    const temporaryId = target()
    const field = '.line input[aria-label="Planned crates of Soldier Supplies"]'
    await app.get(field).setValue('31')
    expect(raw()).toEqual([])
    if (mode.endsWith('navigation')) await app.get('a[href="/base"]').trigger('click')
    const other = snapshot(parseCSV(stock), stock)
    if (mode !== 'unlabeled') Object.assign(other, { shard:'able', war:'143' })
    blocked = false
    saveScan(storage, other)
    await paste(stock)
    expect(target()).not.toBe(temporaryId)
    expect(target()).toBe(other.id)
    expect(app.get(field).element.value).toBe('31')
    expect(app.findAll('.time-box')).toHaveLength(1)
    expect(readHistory(storage).entries).toEqual([other])
  })

it.each(['/base', '/stock'])('offers paste only and ignores dropped files on %s', async path => {
  await start()
  if (path !== '/base') await app.get(`a[href="${path}"]`).trigger('click')
  await vi.dynamicImportSettled()
  expect(app.get('.report-tutorial').text()).toContain('ctrl+v anywhere on any page.')
  expect(app.find('input[type=file], .report-tutorial button, .export-picker').exists()).toBe(false)
  const drop = new Event('drop', { cancelable:true })
  const file = new File([base], 'scan.csv', { type:'text/csv' })
  Object.defineProperty(drop, 'dataTransfer', { value:{ types:['Files'], files:[file] } })
  document.dispatchEvent(drop)
  await flushPromises()
  expect(drop.defaultPrevented).toBe(true)
  expect(location.pathname).toBe(path)
  expect(raw()).toEqual([])
  expect(await paste('not an export')).toBe(false)
  const original = base.replace(/\r?\n/g, '\r\n')
  expect(await paste(original)).toBe(true)
  expect(raw()).toEqual([original])
})
