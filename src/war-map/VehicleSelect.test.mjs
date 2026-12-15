// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import VehicleSelect from './VehicleSelect.vue'
import { routeChoices } from './route-choices.mjs'

const options = [
  { id: 'truck', label: 'Dunne Transport', mode: 'land' },
  { id: 'train', label: 'Emplaced Rail Vehicle', mode: 'rail', disabled: true },
  { id: 'halftrack', label: 'Elias Half-track', mode: 'land' },
  { id: 'tank', label: 'Silverhand', mode: 'land' },
]
const wrappers = []
function mountSelect(props = {}) {
  const wrapper = mount(VehicleSelect, { attachTo: document.body, props: { label: 'land', options, modelValue: 'truck', ...props } })
  wrappers.push(wrapper)
  return wrapper
}
const buttonOf = wrapper => wrapper.get('[role=combobox]')
const popupOf = button => document.getElementById(button.attributes('aria-controls'))
const rowsOf = button => [...popupOf(button).querySelectorAll('[role=option]')]
const activeOf = button => document.getElementById(button.attributes('aria-activedescendant'))
async function key(button, key, props = {}) {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ...props })
  button.element.dispatchEvent(event)
  await nextTick()
  return event
}
afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  vi.restoreAllMocks()
})

it('keeps focus and selection while ETA rows update, including a selectable no-route result', async () => {
  const wrapper = mountSelect({ comparing: true })
  const button = buttonOf(wrapper)
  expect(document.getElementById(button.attributes('aria-labelledby')).textContent).toBe('land')
  expect(button.attributes('aria-expanded')).toBe('false')
  await button.trigger('click')
  const popup = popupOf(button)
  const [truck, train, halftrack] = rowsOf(button)
  expect(popup.parentElement).toBe(document.body)
  expect(popup.getAttribute('aria-labelledby')).toBe(button.attributes('aria-labelledby'))
  expect(document.activeElement).toBe(button.element)
  expect(wrapper.emitted('open')).toEqual([[true]])
  expect(wrapper.get('[role=status]').text()).toMatch(/Calculating/)
  expect(truck.textContent).toContain('…')
  expect(truck.getAttribute('aria-selected')).toBe('true')
  expect(train.textContent).toBe('Emplaced Rail Vehicle')
  expect(train.getAttribute('aria-label')).toBe('Emplaced Rail Vehicle')
  expect(train.getAttribute('aria-disabled')).toBe('true')
  expect(document.getElementById(train.getAttribute('aria-describedby')).textContent).toBe('Speed unavailable')
  expect(train.title).toBe('Emplaced Rail Vehicle — Speed unavailable')
  train.click()
  expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  await wrapper.setProps({ times: { truck: '1m 22s', halftrack: '—' } })
  expect(rowsOf(button)[0]).toBe(truck)
  expect(truck.getAttribute('aria-label')).toBe('Dunne Transport, 1m 22s')
  expect(halftrack.textContent).toContain('—')
  expect(halftrack.getAttribute('aria-label')).toBe('Elias Half-track, no route')
  expect(activeOf(button)).toBe(truck)
  await wrapper.setProps({ comparing: false })
  expect(wrapper.get('[role=status]').text()).toBe('')
  // Touch selection is committed by click, not pointer down (which could begin a scroll).
  halftrack.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }))
  expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  halftrack.click()
  await nextTick()
  expect(wrapper.emitted('update:modelValue')).toEqual([['halftrack']])
  expect(wrapper.emitted('open')).toEqual([[true], [false]])
  expect(document.activeElement).toBe(button.element)
  expect(document.body.contains(popup)).toBe(false)
  await wrapper.setProps({ modelValue: 'halftrack' })
  expect(button.text()).toContain('Elias Half-track')
})

it('uses the supplied display name and decorative icon unchanged in the trigger and list', async () => {
  const infantry = team => routeChoices(team, 'land', false).filter(o => o.id === 'walk' || o.id === 'sprint')
  const options = infantry(undefined)
  const wrapper = mountSelect({ options, modelValue: 'walk', time: '10m 23s' })
  const button = buttonOf(wrapper)
  const checkOption = (element, { label, icon }) => {
    expect(element.querySelector('.vehicle-name').textContent).toBe(label)
    expect(element.title).toBe(label)
    expect(element.querySelector('img').getAttribute('src')).toBe(icon)
    expect(element.querySelector('img').getAttribute('alt')).toBe('')
  }
  checkOption(button.element, options[0])
  expect(button.text()).toBe('Walking')
  expect(button.find('.vehicle-time').exists()).toBe(false)
  await button.trigger('click')
  const rows = rowsOf(button)
  rows.forEach((row, i) => checkOption(row, options[i]))
  expect(rows[0].querySelector('.vehicle-time').textContent).toBe('10m 23s')
  const colonialOptions = infantry('COLONIALS')
  await wrapper.setProps({ options: colonialOptions })
  checkOption(button.element, colonialOptions[0])
  rowsOf(button).forEach((row, i) => checkOption(row, colonialOptions[i]))
  expect(button.find('.vehicle-time').exists()).toBe(false)
  expect(rowsOf(button)[0].querySelector('.vehicle-time').textContent).toBe('10m 23s')
  await key(button, 'Escape')
  expect(button.text()).toBe('Walking')
})

it('handles arrows, type-ahead, Home/End and Escape without bubbling to global shortcuts', async () => {
  const wrapper = mountSelect()
  const button = buttonOf(wrapper)
  const globalKey = vi.fn()
  window.addEventListener('keydown', globalKey)
  try {
    await key(button, 'ArrowDown')
    const [truck, , halftrack, tank] = rowsOf(button)
    expect(activeOf(button)).toBe(truck)
    await key(button, 'ArrowDown')
    expect(activeOf(button)).toBe(halftrack)
    await key(button, 'End')
    expect(activeOf(button)).toBe(tank)
    await key(button, 'Home')
    expect(activeOf(button)).toBe(truck)
    await key(button, 'e')
    expect(activeOf(button)).toBe(halftrack)
    await key(button, 'l')
    expect(activeOf(button)).toBe(halftrack)
    expect(await key(button, 'Escape')).toHaveProperty('defaultPrevented', true)
    expect(button.attributes('aria-expanded')).toBe('false')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    await key(button, 's')
    expect(activeOf(button).textContent).toContain('Silverhand')
    await key(button, 'Enter')
    expect(wrapper.emitted('update:modelValue')).toEqual([['tank']])
    await key(button, ' ')
    expect(await key(button, 'Tab')).toHaveProperty('defaultPrevented', false)
    expect(button.attributes('aria-expanded')).toBe('false')
    expect(globalKey).not.toHaveBeenCalled()
  } finally { window.removeEventListener('keydown', globalKey) }
})

it('closes the old dropdown before starting the next, and dismisses on outside click or focus', async () => {
  const changes = []
  const land = mountSelect({ onOpen: open => changes.push(['land', open]) })
  const naval = mountSelect({ label: 'naval', onOpen: open => changes.push(['naval', open]) })
  const landButton = buttonOf(land), navalButton = buttonOf(naval)
  await landButton.trigger('click')
  // Click alone also supports AT/programmatic activation without pointerdown.
  await navalButton.trigger('click')
  expect(changes).toEqual([['land', true], ['land', false], ['naval', true]])
  expect(landButton.attributes('aria-expanded')).toBe('false')
  expect(navalButton.attributes('aria-expanded')).toBe('true')
  document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  await nextTick()
  expect(changes.at(-1)).toEqual(['naval', false])
  await navalButton.trigger('click')
  landButton.element.focus()
  await nextTick()
  expect(navalButton.attributes('aria-expanded')).toBe('false')
})

it('fits outside a clipped sidebar, repositions on scroll, and scrolls the list for keyboard movement', async () => {
  const button = buttonOf(mountSelect())
  const width = document.documentElement.clientWidth || window.innerWidth
  const height = document.documentElement.clientHeight || window.innerHeight
  const rect = vi.spyOn(button.element, 'getBoundingClientRect').mockReturnValue({ left: width - 58, right: width - 6, width: 52, top: height - 46, bottom: height - 10 })
  await button.trigger('click')
  await nextTick()
  const popup = popupOf(button)
  expect(popup.style.width).toBe('310px')
  expect(popup.style.left).toBe(`${width - 316}px`)
  expect(popup.style.transform).toBe('translateY(-100%)')
  rect.mockReturnValue({ left: 30, right: 82, width: 52, top: 50, bottom: 86 })
  window.dispatchEvent(new Event('scroll'))
  await nextTick()
  expect(popup.style.left).toBe('6px')
  expect(popup.style.top).toBe('90px')
  expect(popup.style.transform).toBe('')
  Object.defineProperty(popup, 'clientHeight', { value: 60 })
  Object.defineProperties(rowsOf(button)[3], { offsetTop: { value: 115 }, offsetHeight: { value: 27 } })
  await key(button, 'End')
  expect(popup.scrollTop).toBe(82)
})
