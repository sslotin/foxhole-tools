// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import Search from './Search.vue'
import { metadata } from '../game-data.mjs'
import { calc, serializeCalculatorState } from '../facility-calc/store.mjs'
let view
const open = (path, mode = 'data', props = {}) => (view = mount(Search, { props: { mode, path, ...props } }))
afterEach(() => {
  view?.unmount()
  view = undefined
  vi.unstubAllGlobals()
  calc.desired.splice(0)
})

it('emits category and detail paths, preserves modified clicks, and shows a plain sortable table', async () => {
  open('/data')
  const category = '/data/category/ammunition'
  await view.get(`nav a[href="${category}"]`).trigger('click')
  expect(view.emitted('navigate')).toEqual([[category]])
  await view.setProps({ path: category })
  expect(view.get('h1').text()).toBe('Ammunition')
  expect(view.get('thead').text()).toContain('Base damage')
  expect(view.find('.comparison-scroll > table').exists()).toBe(true)
  expect(view.find('input[type="search"]').exists()).toBe(false)
  const damage = () => view.findAll('thead th').find(h => h.text().includes('Base damage'))
  await damage().get('button').trigger('click')
  expect(damage().attributes('aria-sort')).toBe('ascending')
  const rifle = view.get('tbody a[href="/data/RifleAmmo"]')
  expect(rifle.text()).toBe(metadata.RifleAmmo.displayName)
  await rifle.trigger('click', { ctrlKey: true })
  expect(view.emitted('navigate')).toHaveLength(1)
  await rifle.trigger('click')
  expect(view.emitted('navigate').at(-1)).toEqual(['/data/RifleAmmo'])
})

it('restores a sorted comparison and keyboard row per history entry, not per URL', async () => {
  const path = '/data/category/ammunition'
  const first = {}, article = {}, second = {}
  const navigation = { currentEntry: first }
  vi.stubGlobal('navigation', navigation)
  view = mount(Search, { attachTo: document.body, props: { path } })
  const visit = async (entry, path) => {
    navigation.currentEntry = entry
    await view.setProps({ path })
  }
  const byType = () => view.get('thead th:nth-child(3) button')
  const order = () => view.findAll('tbody a').map(a => a.attributes('href'))
  const original = order()
  await byType().trigger('click')
  await byType().trigger('click')
  const sorted = order()
  expect(sorted).not.toEqual(original)
  const row = view.get('tbody a[href="/data/RifleAmmo"]')
  await row.trigger('click', { ctrlKey: true })
  expect(view.find('.returned').exists()).toBe(false)
  const scroller = () => view.get('.comparison-scroll').element
  scroller().scrollLeft = 175
  await row.trigger('click', { detail: 0 })
  await visit(article, '/data/RifleAmmo')
  await visit(second, path)
  expect(scroller().scrollLeft).toBe(0)
  expect(order()).toEqual(original)
  expect(view.find('.returned').exists()).toBe(false)
  await visit(article, '/data/RifleAmmo')
  await visit(first, path)
  expect(scroller().scrollLeft).toBe(175)
  expect(order()).toEqual(sorted)
  expect(view.get('thead [aria-sort]').attributes('aria-sort')).toBe('descending')
  expect(view.get('.returned a').attributes('href')).toBe('/data/RifleAmmo')
  expect(document.activeElement).toBe(view.get('.returned a').element)
  // history.go(±2) can change the entry without a route prop change.
  const previous = location.href
  try {
    history.replaceState(null, '', path)
    for (const [entry, expected] of [[second, original], [first, sorted]]) {
      navigation.currentEntry = entry
      window.dispatchEvent(new PopStateEvent('popstate'))
      await nextTick()
      expect(order()).toEqual(expected)
    }
  } finally { history.replaceState(null, '', previous) }
  await byType().trigger('click')
  expect(view.find('.returned').exists()).toBe(false)
})

it('remembers a pending return from a row without the Navigation API, but not a fresh visit', async () => {
  vi.stubGlobal('navigation', undefined)
  const path = '/data/category/ammunition'
  open(path)
  const heading = () => view.get('thead [aria-sort]').text()
  await view.get('thead th:nth-child(3) button').trigger('click')
  const sorted = heading()
  await view.get('tbody a[href="/data/RifleAmmo"]').trigger('click', { detail:1 })
  await view.setProps({ path:'/data/RifleAmmo' })
  await view.setProps({ path })
  expect(heading()).toBe(sorted)
  expect(view.get('.returned a').attributes('href')).toBe('/data/RifleAmmo')
  await view.setProps({ path:'/data' })
  await view.setProps({ path })
  expect(heading()).toMatch(/^Name/)
  expect(view.find('.returned').exists()).toBe(false)
})

it('does not share a pending return with a new workspace without Navigation API', async () => {
  vi.stubGlobal('navigation', undefined)
  const path = '/data/category/ammunition'
  open(path)
  await view.get('thead th:nth-child(3) button').trigger('click')
  await view.get('tbody a[href="/data/RifleAmmo"]').trigger('click')
  await view.setProps({ path: '/data/RifleAmmo' })
  view.unmount()
  open(path)
  expect(view.get('thead [aria-sort]').text()).toMatch(/^Name/)
  expect(view.find('.returned').exists()).toBe(false)
})

it('matches common material names and pasted straight quotes without changing display names', async () => {
  open('/data')
  const search = view.get('input.search')
  await search.setValue('85K-b "Falchion"')
  expect(view.get('.result-link').text()).toBe('85K-b “Falchion”')
  await search.setValue('Bmats')
  expect(view.get('.result-link').text()).toBe('Basic Materials')
  await view.setProps({ mode:'calc', path:'/calc' })
  await search.setValue('cmats')
  expect(view.get('.result-link').text()).toBe('Construction Materials')
})

it('adds a target via the Data shortcut and Facility uses direct click with no plus buttons', async () => {
  open('/data/Factory')
  await view.get('input.search').setValue('FacilityMaterials1')
  await view.get('.row a.open-calculator').trigger('click')
  expect(view.emitted('navigate').at(-1)).toEqual(['/calc'])
  await view.setProps({ mode: 'calc', path: '/calc' })
  expect(view.get('.fac-pinned').text()).toContain('Construction Materials')
  expect(view.find('.open-calculator').exists()).toBe(false)
  await view.get('input.search').setValue('AbandonedWard')
  expect(view.find('button[data-item-code="AbandonedWard"]').exists()).toBe(false)
  await view.get('input.search').setValue('FacilityMaterials2')
  const target = view.get('button[data-item-code="FacilityMaterials2"]')
  await target.trigger('click')
  expect(calc.desired.map(d => d.codeName)).toEqual(['FacilityMaterials1', 'FacilityMaterials2'])
  expect(view.find('button[data-item-code="FacilityMaterials2"]').exists()).toBe(false)
})

it('shows exact wiki links and facility recipes without collapsible sections in Data', async () => {
  open('/data/FacilityRefineryCoal')
  expect(view.get('.wiki-link').attributes('href')).toBe('https://foxhole.wiki.gg/wiki/Coal_Refinery')
  expect(view.text()).toContain('Production at this building')
  expect(view.find('.recipe-row').exists()).toBe(true)
  expect(view.find('article details, article nav').exists()).toBe(false)
  await view.setProps({ path: '/data/BarbedWireMaterials' })
  expect(view.get('.wiki-link').attributes('href')).toBe('https://foxhole.wiki.gg/wiki/Barbed_Wire_(Material)')
  await view.setProps({ path: '/data/toString' })
  expect(view.text()).toContain('toString is not in the current game catalog')
})

it('opens a genuine Factory recipe from Data and scales the request', async () => {
  open('/data')
  await view.get('input.search').setValue('RifleAmmo')
  expect(view.get('.row .result-link').attributes('data-item-code')).toBe('RifleAmmo')
  await view.get('.row a.open-calculator').trigger('click')
  expect(view.emitted('navigate').at(-1)).toEqual(['/calc'])
  await view.setProps({ mode: 'calc', path: '/calc' })
  expect(view.get('.recipe-row.active .fac-label').text()).toBe('Factory')
  const input = view.get('.fac-pinned input')
  expect(input.element.value).toBe('1')
  await input.setValue(3)
  expect(view.get('.input-row[data-res="Cloth"] .qty').text()).toBe('240')
  expect(serializeCalculatorState().desired).toEqual([{ codeName: 'RifleAmmo', qty: 3, inCrates: true }])
  await view.get('.crate-toggle').trigger('click')
  expect(input.element.value).toBe('3')
  expect(view.get('.input-row[data-res="Cloth"] .qty').text()).toBe('6')
  expect(serializeCalculatorState().desired).toEqual([{ codeName: 'RifleAmmo', qty: 3, inCrates: false }])
})

it('makes unverified aircraft depot timing explicit in both catalog and facility plans', async () => {
  open('/data/AircraftFighterC')
  const depotRecipe = () => view.findAll('.recipe-row').find(r => r.text().includes('Aircraft Depot'))
  expect(depotRecipe()?.text()).toContain('timing unavailable')
  await view.get('input.search').setValue('AircraftFighterC')
  await view.get('.row a.open-calculator').trigger('click')
  await view.setProps({ mode: 'calc', path: '/calc' })
  expect(depotRecipe()?.text()).toContain('timing unavailable')
  expect(view.findAll('.power-row').find(r => r.text().includes('Aircraft Depot'))?.text()).toContain('timing unavailable')
})
