// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import TipsPage from './TipsPage.vue'
import RandomTip from './RandomTip.vue'
import { sections, tips } from './logi-tips.mjs'

it('shows a verbatim map tip, links to its category and never repeats on refresh', async () => {
  const card = mount(RandomTip)
  for (let i = 0; i < 4; i++) {
    const text = card.get('p').text()
    const section = sections.find(s => s.tips.includes(text))
    expect(card.get('header').text()).toContain(`random tip · ${section.title.toLowerCase()}`)
    expect(card.get('a').attributes('href')).toBe(`/tips#${section.id}`)
    await card.get('button[aria-label="reroll tip"]').trigger('click')
    expect(card.get('p').text()).not.toBe(text)
  }
  card.unmount()
})

it('numbers the original notes by category and links to the unchanged guide', () => {
  const page = mount(TipsPage)
  expect(sections).toHaveLength(8)
  expect(page.find('input').exists()).toBe(false)
  expect(page.findAll('section ol')).toHaveLength(8)
  expect(page.findAll('section li').map(el => el.element.textContent)).toEqual(tips)
  expect(page.get('a[href="/guide/index.html"]').text()).toContain('August 2025')
  for (const a of page.findAll('.topics a')) expect(page.find(a.attributes('href')).exists()).toBe(true)
  page.unmount()
})

it('keeps the compact category menu keyboard accessible and follows native deep links', async () => {
  history.replaceState(null, '', '/tips#facilities')
  const page = mount(TipsPage, { attachTo:document.body })
  try {
    const toggle = page.get('.topics button')
    const topics = page.get('.topics div')
    expect(toggle.attributes('aria-controls')).toBe(topics.attributes('id'))
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(page.get('.topics [aria-current="location"]').text()).toBe('Facilities')
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    await topics.get('a').trigger('keydown', { key:'Escape' })
    expect(document.activeElement).toBe(toggle.element)
    expect(toggle.attributes('aria-expanded')).toBe('false')
    await toggle.trigger('click')
    await topics.get('a[href="#production"]').trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(page.get('#production').attributes('tabindex')).toBe('-1')
  } finally {
    page.unmount()
    history.replaceState(null, '', '/')
  }
})
