// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, expect, it } from 'vitest'
import Search from './Search.vue'

let view
const pathFor = category => `/data/category/${category}`
const open = category => (view = mount(Search, { attachTo: document.body, props: { path: pathFor(category) } }))
const table = () => view.get('table')
const buttonLabel = button => button.text().replace(/[↑↓]$/, '').trim()
const sortButton = label => table().findAll('thead button').find(button => buttonLabel(button) === label)
const activeSort = () => table().findAll('thead th[aria-sort]').map(th => [buttonLabel(th.get('button')), th.attributes('aria-sort')])
const column = label => {
  const index = sortButton(label).element.parentElement.cellIndex
  return table().findAll('tbody tr').map(row => row.element.cells[index].lastElementChild.textContent.trim())
}

async function selectSort(label) {
  const button = sortButton(label).element
  button.focus()
  // Native keyboard activation clicks the focused button; happy-dom doesn't implement that default action.
  button.click()
  await nextTick()
  expect(document.activeElement).toBe(button)
}

afterEach(() => {
  view?.unmount()
  view = undefined
})

it('sorts real ammunition by raw damage in both directions, separating visible zero from unlisted damage', async () => {
  open('ammunition')
  expect(activeSort()).toEqual([['Name', 'ascending']])
  const layoutLabel = table().get('tbody td .cell-label')
  expect(layoutLabel.text()).toBe('Faction')
  expect(layoutLabel.attributes('aria-hidden')).toBe('true')
  expect(table().attributes('role')).toBe('table')
  expect(table().get('tbody th[role="rowheader"]').attributes('scope')).toBe('row')
  await selectSort('Base damage')
  expect(activeSort()).toEqual([['Base damage', 'ascending']])
  const ascending = column('Base damage')
  expect(ascending[0]).toBe('0')
  expect(ascending.at(-1)).toBe('—')

  await selectSort('Base damage')
  expect(activeSort()).toEqual([['Base damage', 'descending']])
  const descending = column('Base damage')
  const numeric = values => values.filter(text => text !== '—').map(text => Number(text.replaceAll(',', '')))
  const damage = numeric(ascending)
  expect(damage).toEqual(damage.toSorted((a, b) => a - b))
  expect(damage.at(-1)).toBeGreaterThan(1000)
  expect(numeric(descending)).toEqual(damage.toReversed())
  const unlisted = ascending.length - damage.length
  expect(ascending.slice(-unlisted)).toEqual(Array(unlisted).fill('—'))
  expect(descending.slice(-unlisted)).toEqual(Array(unlisted).fill('—'))
})

it('sorts real land-vehicle speed estimates by number rather than their printed decimal digits', async () => {
  open('land-vehicle')
  await selectSort('Off-road speed (m/s)')
  await selectSort('Off-road speed (m/s)')
  const speeds = column('Off-road speed (m/s)')
  const numbers = speeds.filter(text => text !== '—').map(text => Number(text.replace(/^≈/, '')))
  expect(speeds[0]).toMatch(/^≈10\./)
  expect(speeds.at(-1)).toBe('—')
  expect(numbers).toEqual(numbers.toSorted((a, b) => b - a))
})

it('starts with Name when changing categories in place, even when both tables offer the previous sort column', async () => {
  open('land-vehicle')
  await selectSort('Health (HP)')
  await selectSort('Health (HP)')
  expect(activeSort()).toEqual([['Health (HP)', 'descending']])

  const aircraft = pathFor('aircraft')
  const nav = view.get('nav[aria-label="Catalog categories"]')
  await nav.get(`a[href="${aircraft}"]`).trigger('click')
  expect(view.emitted('navigate').at(-1)).toEqual([aircraft])
  await view.setProps({ path: aircraft })
  expect(table().attributes('aria-label')).toBe('Aircraft comparison')
  expect(sortButton('Health (HP)')).toBeDefined()
  expect(activeSort()).toEqual([['Name', 'ascending']])
  expect(nav.get(`a[href="${aircraft}"]`).attributes('aria-current')).toBe('page')

  await nav.get('select').setValue('land-vehicle')
  expect(view.emitted('navigate').at(-1)).toEqual([pathFor('land-vehicle')])
  await view.setProps({ path: pathFor('land-vehicle') })
  expect(table().attributes('aria-label')).toBe('Land vehicles comparison')
  expect(activeSort()).toEqual([['Name', 'ascending']])
})
