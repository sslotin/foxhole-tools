// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import atlas from '../../public/map/atlas.json' with { type: 'json' }
import { hdTiles } from './foxholestats-hd.mjs'
import MapArt from './MapArt.vue'
import RdzOverlay from './RdzOverlay.vue'
import { metresPerUnit } from './geometry.mjs'

it('uses the exact upstream HD tiles and leaves the native terrain visible on tile error', async () => {
  const art = mount(MapArt, { props: { improved: true, atlas, view: [990,600,20,20], pixelsPerUnit: 10 } })
  const image = art.get('.foxholestats-hd image')
  expect(image.attributes('href')).toMatch(/^https:\/\/foxholestats\.com\/tiles\/worldmap_imm\.jpg-tiles\/6_\d+_\d+\.jpg\?v=14$/)
  expect(art.find('.terrain-detail').exists()).toBe(false)
  await image.trigger('error')
  expect(art.find('.terrain-detail[href="/map/terrain/DeadLandsHex.webp"]').exists()).toBe(true)
  await art.setProps({ improved: false })
  expect(art.find('.foxholestats-hd').exists()).toBe(false)
})

it('clips both terrain layers to the atlas silhouette and skips tiles outside every hex', async () => {
  const { width, height } = atlas.geometry
  const props = { improved:true, atlas, view:[0,0,width,height], pixelsPerUnit:1 }
  const art = mount(MapArt, { props })
  const clip = art.get('clipPath')
  expect(art.get('.terrain-art').attributes('clip-path')).toBe(`url(#${clip.attributes('id')})`)
  expect(clip.get('path').attributes('d').match(/M/g)).toHaveLength(atlas.regions.length)
  const loaded = art.findAll('.foxholestats-hd image').map(el => el.attributes('href'))
  const all = hdTiles(atlas.geometry, props.view, props.pixelsPerUnit)
  expect(loaded.length).toBeLessThan(all.length)
  // Check centers, corners and edge midpoints against the original tile grid.
  for (const { cx, cy } of atlas.regions) {
    const r = atlas.geometry.hexRadius
    for (let i = 0; i < 12; i++) {
      const distance = .999 * r * (i % 2 ? Math.sqrt(3) / 2 : 1)
      const x = cx + distance * Math.cos(i * Math.PI / 6)
      const y = cy + distance * Math.sin(i * Math.PI / 6)
      for (const f of [0, 1]) {
        const [tile] = hdTiles(atlas.geometry, [cx + f * (x-cx), cy + f * (y-cy), .001, .001], props.pixelsPerUnit)
        expect(loaded).toContain(tile.href)
      }
    }
  }
  await art.setProps({ improved:false })
  expect(art.get('.native-terrain').exists()).toBe(true)
  expect(art.get('.terrain-art').attributes('clip-path')).toBe(`url(#${clip.attributes('id')})`)
  art.unmount()
})

it('clips to visible tiles and accounts for the padded tile origin at the Deadlands center', () => {
  const g = atlas.geometry, { cx, cy } = atlas.regions.find(r => r.id === 'DeadLandsHex')
  const tiles = hdTiles(g, [cx - 1,cy + 1,.5,.5], 10)
  expect(tiles).toHaveLength(1)
  const [tile] = tiles
  expect(tile.id).toBe('6_31_32') // Source center (6 × 768 + 512, 6 × 444 + 444 + 2013).
  expect(tile.x).toBeLessThan(cx)
  expect(tile.x + tile.width).toBeCloseTo(cx + .1953125)
  expect(tile.y).toBeCloseTo(cy, 6)
  expect(tile.y + tile.height).toBeGreaterThan(cy + 1)
  expect(hdTiles(g, [-100,-100,25,25], 10)).toEqual([])
})

it('uses a 150 m inset perpendicular to a hex edge, not its corner', () => {
  const radius = 100
  const overlay = mount(RdzOverlay, { props: { regions: [{ cx: 100, cy: 100 }], radius } })
  const [, outer, inner] = overlay.get('path').attributes('d').split('M')
  const top = ring => Number(ring.split(' L')[1].split(',')[1])
  expect((top(inner) - top(outer)) * metresPerUnit(radius)).toBeCloseTo(150)
  expect(overlay.get('path').attributes('fill-rule')).toBe('evenodd')
})
