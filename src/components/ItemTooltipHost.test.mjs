// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import ItemTooltipHost from './ItemTooltipHost.vue'
let wrapper
afterEach(() => { wrapper?.unmount(); document.body.replaceChildren(); vi.useRealTimers() })
it('shows a real item on focus, preserves existing aria descriptions, and dismisses on Escape', async () => {
  document.body.innerHTML = '<a href="/data/Cloth" aria-describedby="prior">bmats</a><a href="/data/category/weapon">Not an item</a>'
  wrapper = mount(ItemTooltipHost, { attachTo: document.body })
  const [a, category] = document.querySelectorAll('a'); a.focus(); await nextTick()
  const tooltip = document.querySelector('[role="tooltip"]'); expect(tooltip.textContent).toContain('Basic Materials')
  expect(a.getAttribute('aria-describedby')).toBe(`prior ${tooltip.id}`)
  a.dispatchEvent(new KeyboardEvent('keydown', { bubbles:true, key:'Escape' })); await nextTick()
  expect(document.querySelector('[role="tooltip"]')).toBeNull(); expect(a.getAttribute('aria-describedby')).toBe('prior')
  category.focus(); await nextTick(); expect(document.querySelector('[role="tooltip"]')).toBeNull()
})
it('lets the pointer and keyboard reach the data link and restores focus on Escape', async () => {
  vi.useFakeTimers()
  document.body.innerHTML = '<button data-item-code="Cloth"></button>'
  wrapper = mount(ItemTooltipHost, { attachTo:document.body })
  const button = document.querySelector('button')
  button.focus(); await nextTick()
  const link = document.querySelector('.card-link')
  button.dispatchEvent(new Event('pointerout', {bubbles:true}))
  link.dispatchEvent(new Event('pointerover', {bubbles:true}))
  await vi.advanceTimersByTimeAsync(250)
  expect(link.isConnected).toBe(true)
  expect(link.getAttribute('href')).toBe('/data/Cloth')
  button.dispatchEvent(new KeyboardEvent('keydown', { bubbles:true, key:'Tab' }))
  expect(document.activeElement).toBe(link)
  link.dispatchEvent(new KeyboardEvent('keydown', { bubbles:true, key:'Escape' }))
  await nextTick()
  expect(document.activeElement).toBe(button)
  expect(link.isConnected).toBe(false)
})
it('refreshes a reused anchor when its item changes during the dismissal delay', async () => {
  document.body.innerHTML = '<button data-item-code="Cloth"></button>'
  wrapper = mount(ItemTooltipHost, { attachTo:document.body })
  const button = document.querySelector('button')
  button.focus(); await nextTick()
  button.blur(); button.dataset.itemCode = 'TruckW'; button.focus(); await nextTick()
  expect(document.querySelector('.card-title').textContent).toBe('Dunne Transport')
  expect(document.querySelector('.card-recipes').textContent).toContain('MPF ×5')
})
it('lets Escape cancel a pending hover and reads the current item when the delay expires', async () => {
  vi.useFakeTimers()
  document.body.innerHTML = '<button data-item-code="Cloth"></button>'
  wrapper = mount(ItemTooltipHost, { attachTo:document.body })
  const row = document.querySelector('button')
  const hover = () => row.dispatchEvent(new Event('pointerover', { bubbles:true }))
  hover()
  document.dispatchEvent(new KeyboardEvent('keydown', { key:'Escape' }))
  await vi.advanceTimersByTimeAsync(220)
  expect(document.querySelector('[role="tooltip"]')).toBeNull()
  hover()
  row.dataset.itemCode = 'TruckW'
  await vi.advanceTimersByTimeAsync(220)
  expect(document.querySelector('.card-link').getAttribute('href')).toBe('/data/TruckW')
})

it('cancels a passing hover, then shows the correct row and dismisses when leaving it', async () => {
  vi.useFakeTimers(); document.body.innerHTML = '<span data-item-code="RifleAmmo">Ammo</span>'
  wrapper = mount(ItemTooltipHost, { attachTo:document.body }); const row = document.querySelector('[data-item-code]')
  const move = name => row.dispatchEvent(new Event(name, {bubbles:true}))
  move('pointerover'); move('pointerout'); await vi.advanceTimersByTimeAsync(250); expect(document.querySelector('[role="tooltip"]')).toBeNull()
  move('pointerover'); await vi.advanceTimersByTimeAsync(250); expect(document.querySelector('[role="tooltip"]').textContent).toContain('7.62mm')
  move('pointerout'); await vi.advanceTimersByTimeAsync(250); expect(document.querySelector('[role="tooltip"]')).toBeNull()
})
