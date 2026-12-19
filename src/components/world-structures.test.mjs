// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import { metadata, recipes } from '../game-data.mjs'
import { catalogCategories, catalogEntries, comparisonTable, deduplicateEntries } from './catalog-comparison.mjs'
import { createCatalogSearch } from './catalog-search.mjs'
import { buildingRecipes, productionRecipes } from './production-recipes.js'
import ItemDetail from './ItemDetail.vue'

const entries = catalogEntries(metadata, recipes.facilities)
const categories = catalogCategories(deduplicateEntries(entries, metadata))
const search = createCatalogSearch(entries, categories)
const codes = query => deduplicateEntries(search(query), metadata).map(row => row.codeName)
const table = id => comparisonTable(categories.find(c => c.id === id), metadata, productionRecipes).rows

it('makes all seven bridge records searchable and comparable without hiding player-built bridges', () => {
  const bridges = ['ConcreteBridge', 'ConcreteBridgeNoBlocker', 'DrawbridgeA', 'DrawbridgeB', 'DrawbridgeC', 'TrainBridgeA', 'TrainBridgeC']
  expect(table('bridge').map(row => row.codeName).sort()).toEqual(bridges)
  expect(codes('bridge')).toEqual(expect.arrayContaining([...bridges, 'FieldBridge', 'FacilityCatwalkBridge']))
  expect(codes('train bridge').slice(0, 2)).toEqual(['TrainBridgeA', 'TrainBridgeC'])
  expect(codes('preplaced railway track').sort()).toEqual(['PreplacedRailTrackSplineBiarc', 'PreplacedRailTrackSplineFoundation'])
  expect(productionRecipes('PreplacedRailTrackSplineBiarc', metadata.PreplacedRailTrackSplineBiarc)).toEqual([])
  const train = table('bridge').find(row => row.codeName === 'TrainBridgeA')
  expect(train.cells['build-cost'].text).toBe('200 × Basic Materials')
  expect(train.cells.repair.value).toBe(250)
})

it('distinguishes a missing node cap from zero and links a field to its material', async () => {
  const fields = table('resource-field')
  expect(fields).toHaveLength(5)
  expect(fields.find(r => r.codeName === 'OilField').cells.nodes.value).toBe(0)
  expect(fields.find(r => r.codeName === 'ComponentsField').cells.nodes).toBeUndefined()
  const w = mount(ItemDetail, { props: { codeName: 'OilField' } })
  expect(w.get('.gathering').text()).toContain('zero configured concurrent nodes')
  expect(w.get('a[href="/data/Oil"]').text()).toBe('Oil')
  await w.setProps({ codeName: 'FacilityMineOil' })
  expect(w.find('a[href="/data/OilField"]').exists()).toBe(true)
  w.unmount()
})

it('shows native turret settings and changes runway stats and materials with the tier', async () => {
  const w = mount(ItemDetail, { props: { codeName: 'AAGunAI' } })
  expect(w.get('[data-section=operation]').text()).toContain('225 m')
  expect(w.get('[data-section=operation]').text()).toContain('Shrapnel')
  await w.setProps({ codeName: 'CoastalGun' })
  expect(w.get('[data-section=operation]').text()).toContain('200 m')
  await w.setProps({ codeName: 'AircraftRunwayT' })
  expect(w.get('.overview').text()).toContain('400 × Basic Materials')
  await w.get('.tier-choice select').setValue('AircraftRunwayT2')
  expect(w.get('.overview').text()).toContain('125 × Concrete Materials')
  expect(w.get('[data-section=protection]').text()).toContain('20000 HP')
  w.unmount()
})

it('lists only actual direct vehicle builds at the Garage and Shipyard', () => {
  for (const [site, example] of [['VehicleFactory', 'TruckW'], ['Shipyard', 'Barge']]) {
    const rows = buildingRecipes(site)
    expect(rows.some(r => r.outputs[0].codeName === example)).toBe(true)
    for (const row of rows) {
      const code = row.outputs[0].codeName
      expect(metadata[code].vehicleBuildType).toBe(site)
      expect(productionRecipes(code, metadata[code])).toContainEqual(row)
    }
  }
})
