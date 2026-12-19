// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import MapSubhexNames from './MapSubhexNames.vue'

const display = { view:[0,0,200,200], pixelsPerUnit:1, time:100 }

it('checks icons across screen rows but still permits touching edges', async () => {
  const icons = py => [{ px:100, py }]
  const names = mount(MapSubhexNames, { props:{ ...display, places:[{name:'Town', px:100, py:90}], icons:icons(52) } })
  // The preferred box spans y=60..78. A single overlapping pixel forces it below the site.
  expect(names.get('text').attributes('y')).toBe('115')
  await names.setProps({ icons:icons(51) })
  expect(names.get('text').attributes('y')).toBe('73')
  names.unmount()
})

it('reserves both lines of earlier names and keeps labels inside a small viewport', async () => {
  const places = [{ name:'A', px:100, py:103, takenAt:100 }, { name:'B', px:100, py:76 }]
  const names = mount(MapSubhexNames, { props:{ ...display, places, icons:[] } })
  const [a,b] = names.findAll('text')
  expect(a.get('.capture-age').text()).toBe('0m')
  expect(a.attributes('x')).toBe('100')
  expect(+b.attributes('x')).toBeGreaterThan(100)
  await names.setProps({ view:[90,70,20,35] })
  expect(names.find('text').exists()).toBe(false)
  names.unmount()
})
