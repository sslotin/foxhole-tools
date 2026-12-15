// @vitest-environment happy-dom
import { readFileSync, readdirSync } from 'node:fs'
import { createCanvas, loadImage } from 'canvas'
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import atlas from '../../public/map/atlas.json' with { type: 'json' }
import { mapSiteIcon } from './map-site-icon.mjs'
import MapSiteIcon from './MapSiteIcon.vue'

it('ships the native 48px textures for every atlas type and rendered variant', () => {
  const files = new Set()
  for (const id of Object.keys(atlas.iconTypes)) {
    for (const team of ['WARDENS', 'COLONIALS', 'NONE']) {
      for (const flags of [0, 16]) {
        const path = mapSiteIcon(Number(id), team, flags)
        expect(path).toMatch(/^\/map\/site-icons\/[A-Za-z0-9-]+\.png$/)
        files.add(path.split('/').pop())
      }
    }
  }
  expect(files).toEqual(new Set(readdirSync('public/map/site-icons')))
  for (const file of files) {
    const png = readFileSync(`public/map/site-icons/${file}`)
    expect(png.toString('ascii', 1, 4)).toBe('PNG')
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([48, 48])
  }
})

it('distinguishes ownership, resource fields, tiers and scorched towns', () => {
  expect(mapSiteIcon(17, 'COLONIALS')).toBe('/map/site-icons/MapIconManufacturing-colonial.png')
  expect(mapSiteIcon(52, 'WARDENS')).toBe('/map/site-icons/MapIconSeaport-warden.png')
  expect(mapSiteIcon(62, 'WARDENS')).toBe('/map/site-icons/MapIconFuel.png')
  expect(mapSiteIcon(75, 'NONE')).toBe('/map/site-icons/MapIconFacilityMineOilRig.png')
  expect(mapSiteIcon(45, 'NONE')).toEqual(mapSiteIcon(47, 'NONE'))
  expect(mapSiteIcon(58, 'WARDENS', 41)).toBe('/map/site-icons/MapIconTownBaseTier3-warden.png')
  expect(mapSiteIcon(58, 'WARDENS', 17)).toBe('/map/site-icons/MapIconScorchedTown.png')
  expect(mapSiteIcon(52, 'COLONIALS', 16)).toBe(mapSiteIcon(52, 'NONE'))
  expect(mapSiteIcon(999, 'NONE')).toBeNull()
})

it('centers the image, falls back on load failure and updates when a site changes', async () => {
  const site = mount(MapSiteIcon, { props: { iconType: 33, teamId: 'WARDENS', r: 5 } })
  const image = site.get('image')
  expect(image.attributes()).toMatchObject({ x: '-5', y: '-5', width: '10', height: '10', href: mapSiteIcon(33, 'WARDENS') })
  await image.trigger('error')
  expect(site.get('circle').attributes('r')).toBe('3.5')
  await site.setProps({ teamId: 'COLONIALS' })
  expect(site.get('image').attributes('href')).toBe(mapSiteIcon(33, 'COLONIALS'))
  await site.setProps({ iconType: 999 })
  expect(site.find('circle').exists()).toBe(true)
})

it('bakes the FoxholeStats resource palette into fields and mines, not faction oil rigs', async () => {
  const ctx = createCanvas(48, 48).getContext('2d')
  for (const [ids, rgb] of [
    [[20, 38], [154, 122, 85]], [[21, 40], [200, 200, 200]], [[23, 32], [199, 199, 87]],
    [[61], [75, 75, 75]], [[62], [205, 107, 35]],
  ]) {
    for (const id of ids) {
      const href = mapSiteIcon(id, 'NONE')
      expect(mapSiteIcon(id, 'WARDENS')).toBe(href)
      ctx.clearRect(0, 0, 48, 48)
      ctx.drawImage(await loadImage(`public${href}`), 0, 0)
      const pixels = ctx.getImageData(0, 0, 48, 48).data
      let highlights = 0, edges = 0
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] === 255 && rgb.every((value, j) => pixels[i + j] === value)) highlights++
        if (pixels[i + 3] > 0 && pixels[i + 3] < 255 && pixels[i + 1] >= 80) edges++
      }
      expect(highlights, href).toBeGreaterThan(10)
      expect(edges, href).toBeGreaterThan(10)
    }
  }
  expect(mapSiteIcon(75, 'WARDENS')).not.toBe(mapSiteIcon(75, 'COLONIALS'))
  const icon = mount(MapSiteIcon, { props: { iconType: 20, r: 5 } })
  expect(icon.get('image').attributes('opacity')).toBe('1')
  await icon.setProps({ iconType: 75 })
  expect(icon.get('image').attributes('opacity')).toBe('0.55')
})
