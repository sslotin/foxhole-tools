// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import SiteHeader from './SiteHeader.vue'
import LogoReview from './LogoReview.vue'
import { looksLikeScan, pageAt, telemetryPath } from './navigation.mjs'

it('routes deep links but never includes item or share ids in analytics', () => {
  expect(pageAt('/data/category/vehicles/')).toEqual({ page: 'data', path: '/data/category/vehicles' })
  expect(pageAt('/map').path).toBe('/')
  expect(pageAt('/calc').page).toBe('calc')
  expect(telemetryPath(pageAt('/data/Refinery').page)).toBe('/data')
  for (const [mode, root] of [['frontline', '/base'], ['midline', '/stock'], ['calc', '/calc']]) {
    const path = `${root}/7kX3r`
    const share = pageAt(`${path}/`)
    expect(pageAt(root)).toEqual({ page: mode, path: root })
    expect(pageAt(`/${mode}`)).toEqual({ page: mode, path: root })
    expect(share).toEqual({ page: 'share', path, mode, id: '7kX3r' })
    expect(pageAt(`/${mode}/7kX3r`)).toEqual(share)
    expect(telemetryPath(share.page)).toBe(null)
    expect(telemetryPath(mode)).toBe(root)
  }
  expect(pageAt('/calc/7kX0r').page).toBe('missing')
  expect(pageAt('/share/7kX3r').page).toBe('missing')
  expect(pageAt('/logo-review').page).toBe('logo-review')
  expect(telemetryPath('logo-review')).toBe(null)
  expect(looksLikeScan('foo,bar')).toBe(false)
})

it('shows the dated brand and permanent navigation', async () => {
  const w = mount(SiteHeader, { props: { page: 'calc' } })
  try {
    const brand = w.get('.site-brand')
    expect(brand.element.tagName).toBe('SPAN')
    expect(brand.get('.build-tag').text()).toMatch(/^u68-[a-z]{3}\d{1,2}$/)
    const built = new Date(brand.get('time').attributes('datetime'))
    expect(built.getTime()).toBe(__BUILD_TIME__)
    expect(brand.get('time').text()).toBe(built.toLocaleString('en-US', { month:'short' }).toLowerCase() + built.getDate())
    expect(w.get('[aria-current=page]').text()).toBe('calculator')
    await w.setProps({ page: 'frontline' })
    expect(w.get('[aria-current=page]').text()).toBe('frontline')
    expect(w.get('[aria-current=page]').attributes('href')).toBe('/base')
    await w.setProps({ page: 'midline' })
    expect(w.get('[aria-current=page]').text()).toBe('midline')
    expect(w.get('[aria-current=page]').attributes('href')).toBe('/stock')
    expect(w.get('a[href="/tips"]').text()).toBe('tips')
    await w.get('a[href="/data"]').trigger('click')
    expect(w.emitted('navigate')).toEqual([['/data']])
  } finally { w.unmount() }
})

it('keeps one set of links and dismisses the compact menu without taking focus from another control', async () => {
  const w = mount(SiteHeader, { props: { page: 'map' }, attachTo:document.body })
  const outside = document.createElement('button')
  document.body.append(outside)
  try {
    const toggle = w.get('.nav-toggle')
    const links = w.get(`#${toggle.attributes('aria-controls')}`)
    expect(links.findAll('a')).toHaveLength(7)
    expect(toggle.attributes('aria-expanded')).toBe('false')
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    const tips = links.get('a[href="/tips"]')
    tips.element.focus()
    await tips.trigger('keydown', { key:'Escape' })
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(toggle.element)
    await toggle.trigger('click')
    await tips.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(w.emitted('navigate')).toEqual([['/tips']])
    await toggle.trigger('click')
    outside.focus()
    await w.vm.$nextTick()
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(outside)
    await toggle.trigger('click')
    document.body.dispatchEvent(new Event('pointerdown', { bubbles:true }))
    await w.vm.$nextTick()
    expect(toggle.attributes('aria-expanded')).toBe('false')
    await toggle.trigger('click')
    await w.setProps({ page:'frontline' })
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(toggle.text()).toContain('frontline')
  } finally { outside.remove(); w.unmount() }
})

it('updates sticky offsets when navigation or report controls wrap', () => {
  const disconnect = vi.fn()
  let resize
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback) { resize = callback }
    observe() {}
    disconnect = disconnect
  })
  const w = mount(SiteHeader, { props:{ page:'midline' } })
  const style = document.documentElement.style
  try {
    const bounds = vi.spyOn(w.element, 'getBoundingClientRect')
    for (const height of [137.375, 94.40625, 51.39]) {
      bounds.mockReturnValue({ height })
      resize()
      expect(style.getPropertyValue('--bar-height')).toBe(`${height}px`)
    }
  } finally { w.unmount(); vi.unstubAllGlobals() }
  expect(style.getPropertyValue('--bar-height')).toBe('')
  expect(disconnect).toHaveBeenCalledOnce()
})

it('previews five palettes at header size and retains the original size comparison', () => {
  const w = mount(LogoReview)
  try {
    expect(w.findAll('.component-comparison img').map(img => img.attributes('src')))
      .toEqual(['/component.png', '/component-flat.svg'])
    expect(w.findAll('.style-table .header-mark')).toHaveLength(0)
    const rows = w.findAll('.style-table tbody tr')
    expect(rows).toHaveLength(6)
    for (const [i, row] of rows.entries()) {
      const icons = row.findAll('img')
      expect(icons.map(img => img.attributes('src'))).toEqual(['/warden.webp', '/collie.webp', '/component.png'])
      for (const icon of icons) {
        expect(icon.attributes('width')).toBe('40')
        const filter = icon.attributes('style')?.match(/url\(["']?#([^"')]+)/)?.[1]
        if (i) expect(w.get(`[id="${filter}"]`).element.tagName.toLowerCase()).toBe('filter')
        else expect(filter).toBeUndefined()
      }
    }
    for (const row of w.findAll('.size-table tbody tr')) {
      expect(row.findAll('img').map(img => img.attributes('width'))).toEqual(['32', '40', '48'])
    }
  } finally { w.unmount() }
})
