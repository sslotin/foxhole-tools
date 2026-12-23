// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import App from '../App.vue'
import Search from './Search.vue'
import { metadata } from '../game-data.mjs'
import { isCalculatorTarget } from '../facility-calc/state.mjs'
import { calc, loadCalculatorPreview, serializeCalculatorState } from '../facility-calc/store.mjs'

vi.mock('../site/services.mjs', async original => ({ ...await original(), sendEvent: async () => {} }))

let view
const search = () => view.get('input.search')
const results = () => view.findAll('.result-link')
const selected = () => view.find('.result-link[aria-current="page"]').attributes('href')
function openCalculator(state) {
  Object.assign(calc, loadCalculatorPreview(state))
  view = mount(Search, { attachTo: document.body, props: { mode: 'calc', path: '/calc' } })
}
async function key(target, key, options) {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ...options })
  target.dispatchEvent(event)
  await nextTick()
  return event.defaultPrevented
}
async function click(wrapper) {
  wrapper.element.click()
  await nextTick()
}
afterEach(() => {
  view?.unmount()
  view = undefined
  calc.desired.splice(0)
  history.replaceState(null, '', '/')
})

it.each(['data', 'calc'])('hints at an item or vehicle in %s without filling the query', async mode => {
  view = mount(Search, { props: { mode, path: `/${mode}` } })
  const name = search().attributes('placeholder')
  expect(search().element.value).toBe('')
  expect(Object.entries(metadata).some(([code, entry]) => entry.displayName === name &&
    ['item', 'vehicle'].includes(entry.itemType) && (mode === 'data' || isCalculatorTarget(code)))).toBe(true)
  await search().setValue('bmats')
  await search().setValue('')
  expect(search().attributes('placeholder')).toBe(name)
})

it('opens the same catalog URL as a click and follows browser back/forward without losing the query', async () => {
  const category = '/data/category/ammunition?test=1#detail'
  history.replaceState(null, '', category)
  const initialHistoryLength = history.length
  view = mount(App, { attachTo: document.body })
  await flushPromises()
  expect(view.get('.detail h1').text()).toBe('Ammunition')
  expect(document.activeElement).toBe(document.body)
  await search().setValue('ammo')
  search().element.focus()
  const [first, second] = results()
  const firstPath = first.attributes('href'), secondPath = second.attributes('href')
  expect(await key(search().element, 'Enter')).toBe(true)
  expect(location.pathname).toBe(firstPath)
  expect(selected()).toBe(firstPath)
  expect(document.activeElement).toBe(search().element)
  await key(search().element, 'ArrowDown')
  await key(first.element, 'ArrowDown')
  expect(document.activeElement).toBe(second.element)
  expect(await key(second.element, 'Enter')).toBe(false)
  await click(second) // Happy DOM does not perform native Enter activation.
  expect(location.pathname).toBe(secondPath)
  expect(history.length).toBe(initialHistoryLength + 2)

  // Happy DOM performs a full navigation for history.back/forward, not SPA traversal.
  async function popTo(path) {
    history.replaceState(null, '', path)
    window.dispatchEvent(new PopStateEvent('popstate'))
    await nextTick()
  }
  await popTo(firstPath)
  expect(selected()).toBe(firstPath)
  await popTo(category)
  expect(view.get('.detail h1').text()).toBe('Ammunition')
  expect(location.search + location.hash).toBe('?test=1#detail')
  expect(search().element.value).toBe('ammo')
  await popTo(firstPath)
  expect(selected()).toBe(firstPath)
  await popTo(secondPath)
  expect(selected()).toBe(secondPath)
  search().element.focus()
  expect(await key(search().element, 'Escape')).toBe(true)
  expect(search().element.value).toBe('')
  expect(location.pathname).toBe(secondPath)
})

it('knows which primary result has focus without intercepting the calculator shortcut or modified keys', async () => {
  view = mount(Search, { attachTo: document.body })
  expect(view.get('.text-page a[href="/metadata.json"]').text()).toBe('metadata.json')
  expect(view.find('.text-page button').exists()).toBe(false)
  await search().setValue('RifleAmmo')
  const [first] = results()
  search().element.focus()
  expect(await key(search().element, 'ArrowDown', { shiftKey: true })).toBe(false)
  expect(await key(search().element, 'Enter', { isComposing: true })).toBe(false)
  expect(await key(search().element, 'ArrowLeft')).toBe(false)
  expect(document.activeElement).toBe(search().element)
  expect(await key(search().element, 'ArrowDown')).toBe(true)
  expect(document.activeElement).toBe(first.element)
  expect(await key(first.element, 'ArrowUp')).toBe(true)
  expect(document.activeElement).toBe(search().element)
  expect(await key(search().element, 'ArrowUp')).toBe(true)
  const last = results().at(-1)
  expect(document.activeElement).toBe(last.element)
  expect(await key(last.element, 'Escape')).toBe(true)
  expect(document.activeElement).toBe(search().element)
  expect(search().element.value).toBe('RifleAmmo')
  const launcher = view.get('.open-calculator').element
  launcher.focus()
  expect(await key(launcher, 'ArrowDown')).toBe(false)
  expect(await key(launcher, 'Enter')).toBe(false)
  expect(document.activeElement).toBe(launcher)
  expect(view.emitted('navigate')).toBeUndefined()
  await key(search().element, 'Enter')
  expect(view.emitted('navigate')).toEqual([[first.attributes('href')]])
})

it('steps directly between primary rows of a broad query and ignores arrows with no results', async () => {
  view = mount(Search, { attachTo: document.body })
  const field = search().element
  field.focus()
  expect(await key(field, 'ArrowDown')).toBe(false)
  await search().setValue('not-an-item-1234567')
  expect(await key(field, 'ArrowUp')).toBe(false)
  await search().setValue('a')
  const links = results()
  expect(links.length).toBeGreaterThan(100)
  const scan = vi.spyOn(view.get('.results').element, 'querySelectorAll')
  await key(field, 'ArrowUp')
  expect(document.activeElement).toBe(links.at(-1).element)
  expect(await key(document.activeElement, 'ArrowDown')).toBe(true)
  expect(document.activeElement).toBe(links.at(-1).element)
  await key(document.activeElement, 'ArrowUp')
  expect(document.activeElement).toBe(links.at(-2).element)
  expect(scan).not.toHaveBeenCalled()
})

it('reopens the same query after clearing, and updates selection and controls on reused results', async () => {
  view = mount(Search, { attachTo: document.body })
  await search().setValue('RifleAmmo')
  await click(view.get('.clear'))
  expect(view.find('.results').exists()).toBe(false)
  await search().setValue('RifleAmmo')
  await view.setProps({ path: '/data/RifleAmmo' })
  expect(selected()).toBe('/data/RifleAmmo')
  await view.setProps({ mode: 'calc', path: '/calc' })
  await search().setValue('RifleAmmo')
  expect(view.get('.result-link').element.tagName).toBe('BUTTON')
  expect(view.find('.open-calculator').exists()).toBe(false)
  await click(results()[0])
  expect(view.vm.serializeCalculatorState().desired).toEqual([{ codeName: 'RifleAmmo', qty: 1, inCrates: true }])
})

it('starts typing only from idle page focus and restores focus after clearing', async () => {
  openCalculator({ version: 1, desired: [{ codeName: 'FacilityMaterials1', qty: 6 }] })
  const quantity = view.get('.fac-pinned input').element
  for (const control of [quantity]) {
    control.focus()
    expect(await key(control, 'd')).toBe(false)
    expect(await key(control, 'ArrowDown')).toBe(false)
    expect(document.activeElement).toBe(control)
    control.blur()
  }
  expect(await key(document.body, 'v', { ctrlKey: true })).toBe(false)
  expect(await key(document.body, 'e', { isComposing: true })).toBe(false)
  expect(await key(document.body, '/')).toBe(false)
  expect(search().element.value).toBe('')
  expect(await key(document.body, 'C', { shiftKey: true })).toBe(true)
  expect(search().element.value).toBe('C')
  expect(document.activeElement).toBe(search().element)
  const clear = view.get('.clear')
  clear.element.focus()
  await click(clear)
  expect(search().element.value).toBe('')
  expect(document.activeElement).toBe(search().element)
  view.unmount()
  view = undefined
  expect(await key(document.body, 'd')).toBe(false)
})

it('keeps the original facility search empty until typing, even after clearing a pinned result', async () => {
  openCalculator()
  expect(results()).toHaveLength(0)
  expect(view.find('.no-results').exists()).toBe(false)
  await search().setValue('steel')
  await click(results()[0])
  await search().setValue('')
  expect(results()).toHaveLength(0)
  expect(view.find('.no-results').exists()).toBe(false)
  expect(view.find('.fac-pinned').exists()).toBe(true)
})

it('pins a focused facility result like a click and replaces its lost focus', async () => {
  openCalculator()
  await search().setValue('FacilityMaterials1')
  search().element.focus()
  await key(search().element, 'ArrowDown')
  const focused = document.activeElement
  expect(focused.dataset.itemCode).toBe('FacilityMaterials1')
  expect(await key(focused, 'Enter', { repeat: true })).toBe(true)
  expect(await key(focused, 'Enter')).toBe(false) // Native button activation, not a second click handler.
  focused.click()
  await nextTick()
  await nextTick()
  expect(view.vm.serializeCalculatorState().desired).toEqual([{ codeName: 'FacilityMaterials1', qty: 1, inCrates: true }])
  expect(view.find('.result-link[data-item-code="FacilityMaterials1"]').exists()).toBe(false)
  expect(document.activeElement).toBe(results()[0]?.element ?? search().element)
})

it('can tuck away the mobile result list after choosing a product and reopen it without changing the plan', async () => {
  openCalculator()
  const toggle = () => view.get('.results-toggle')
  const list = () => view.get('.results')
  expect(view.find('.results-toggle').exists()).toBe(false)
  await search().setValue('oil')
  await click(results()[0])
  const plan = view.vm.serializeCalculatorState()
  expect(toggle().attributes('aria-controls')).toBe(list().attributes('id'))
  expect(toggle().attributes('aria-expanded')).toBe('false')
  expect(list().classes()).toContain('compact-closed')
  await click(toggle())
  expect(list().classes()).not.toContain('compact-closed')
  expect(search().element.value).toBe('oil')
  await click(toggle())
  await search().setValue('coal')
  expect(toggle().attributes('aria-expanded')).toBe('true')
  expect(view.vm.serializeCalculatorState()).toEqual(plan)
  await click(view.get('.fac-pinned .rm'))
  expect(view.find('.results-toggle').exists()).toBe(false)
  expect(list().classes()).not.toContain('compact-closed')
})

it('pins products from all production sites in one ranked list', async () => {
  openCalculator()
  expect(view.find('select, .total-tools, .recipe-tools, .copy-plan').exists()).toBe(false)
  const list = view.get('.results').element
  list.scrollTop = 500
  search().element.focus()
  const products = [
    ['oil enriched', 'FacilityOil2'], ['8 mm', 'PistolAmmo'], ['85kb', 'MediumTankC'],
    ['bmats', 'Cloth'], ['container liquid', 'LiquidContainer'], ['r5 hauler', 'TruckResourceC'],
  ]
  for (const [query, code] of products) {
    await search().setValue(query)
    expect(list.scrollTop).toBe(0)
    expect(results()[0]?.attributes('data-item-code'), query).toBe(code)
    await key(search().element, 'Enter')
    expect(view.vm.serializeCalculatorState().desired.at(-1).codeName).toBe(code)
  }
  expect(view.findAll('.pin-row')).toHaveLength(products.length)
  expect(view.find('select, .total-tools, .recipe-tools, .copy-plan').exists()).toBe(false)
  await search().setValue('oil enriched')
  expect(results()).toHaveLength(0)
  expect(view.find('.no-results').exists()).toBe(false)
  expect(await key(search().element, 'Enter')).toBe(false)
  await search().setValue('nonexistent-product-123')
  expect(view.get('.no-results').text()).toBe('no matches')
})

it('renders only the chosen steps and quantities in a read-only share, isolated from the editor', async () => {
  openCalculator({ version: 1, desired: [{ codeName: 'RifleAmmo', qty: 360 }] })
  const mpf = view.findAll('.recipe-row').find(row => row.text().includes('Mass Production Factory'))
  await mpf.trigger('click')
  expect(mpf.text()).not.toContain('discounted estimate')
  expect(view.get('[data-res="Cloth"].input-row .qty').text()).toBe('440')
  await view.get('.input-row[data-res="Cloth"]').trigger('click')
  const snapshot = view.vm.serializeCalculatorState()
  expect(snapshot.selectedRecipes).toEqual({ RifleAmmo: 'MassProduction::0', Cloth: 'Refinery::0' })
  // Reusing the catalog index must not cache pin eligibility or recipe choices.
  await search().setValue('7.62 mm')
  expect(view.find('.no-results').exists()).toBe(false)
  await view.setProps({ mode: 'data', path: '/data/RifleAmmo' })
  await search().setValue('7.62 mm')
  expect(selected()).toBe('/data/RifleAmmo')
  await click(view.get('.open-calculator'))
  await view.setProps({ mode: 'calc', path: '/calc' })
  expect(view.vm.serializeCalculatorState()).toEqual(snapshot)
  expect(view.get('.input-row[data-res="Metal"] .qty').text()).toBe('880')
  view.unmount()
  calc.desired.splice(0)
  const baseline = serializeCalculatorState()
  view = mount(Search, { attachTo: document.body, props: { mode: 'calc', previewState: snapshot } })
  expect(view.find('aside, input, button, select').exists()).toBe(false)
  expect(view.get('.products .qty').text()).toBe('360')
  expect(view.findAll('.recipe-row .fac-label').map(row => row.text())).toEqual(['Mass Production Factory', 'Refinery'])
  expect(view.get('.input-row[data-res="Metal"] .qty').text()).toBe('880')
  await view.get('.recipe-row').trigger('click')
  expect(await key(document.body, 'd')).toBe(false)
  expect(view.vm.serializeCalculatorState()).toEqual(snapshot)
  expect(serializeCalculatorState()).toEqual(baseline)
})
