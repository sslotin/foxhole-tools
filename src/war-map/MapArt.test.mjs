// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import atlas from '../../public/map/atlas.json' with { type: 'json' }
import { existsSync } from 'node:fs'
import MapArt from './MapArt.vue'
import RdzOverlay from './RdzOverlay.vue'
import { metresPerUnit } from './geometry.mjs'

it('clips the local overview and all native details to the atlas silhouette', () => {
  const { width, height } = atlas.geometry
  const props = { atlas, view:[0,0,width,height], pixelsPerUnit:1 }
  const art = mount(MapArt, { props })
  const clip = art.get('clipPath')
  expect(art.get('.terrain-art').attributes('clip-path')).toBe(`url(#${clip.attributes('id')})`)
  expect(clip.get('path').attributes('d').match(/M/g)).toHaveLength(atlas.regions.length)
  const images = art.findAll('image').map(el => el.attributes('href'))
  expect(images).toEqual(['/map/terrain/overview.webp', ...atlas.regions.map(hex => `/map/terrain/${hex.id}.webp`)])
  expect(images.filter(path => !existsSync(`public${path}`))).toEqual([])
  art.unmount()
})

it('keeps the overview under zoomed details and culls them when panning away', async () => {
  const { cx, cy } = atlas.regions.find(r => r.id === 'DeadLandsHex')
  const art = mount(MapArt, { props: { atlas, view: [cx-10,cy-10,20,20], pixelsPerUnit: .2 } })
  const images = () => art.findAll('image').map(el => el.attributes('href'))
  const overview = '/map/terrain/overview.webp'
  expect(images()).toEqual([overview])
  await art.setProps({ pixelsPerUnit: 10 })
  expect(images()).toEqual([overview, '/map/terrain/DeadLandsHex.webp'])
  const detail = art.get('.terrain-detail')
  for (const [axis, dimension, center] of [['x','width',cx], ['y','height',cy]]) {
    expect(Number(detail.attributes(axis)) + Number(detail.attributes(dimension)) / 2).toBeCloseTo(center)
  }
  await art.setProps({ view: [-100,-100,25,25] })
  expect(images()).toEqual([overview])
  art.unmount()
})

it('uses a 150 m inset perpendicular to a hex edge, not its corner', () => {
  const radius = 100
  const overlay = mount(RdzOverlay, { props: { regions: [{ cx: 100, cy: 100 }], radius } })
  const [, outer, inner] = overlay.get('path').attributes('d').split('M')
  const top = ring => Number(ring.split(' L')[1].split(',')[1])
  expect((top(inner) - top(outer)) * metresPerUnit(radius)).toBeCloseTo(150)
  expect(overlay.get('path').attributes('fill-rule')).toBe('evenodd')
})
