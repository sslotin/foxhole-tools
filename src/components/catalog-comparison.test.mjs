import { describe, expect, it } from 'vitest'
import { metadata, recipes } from '../game-data.mjs'
import { productionRecipes } from './production-recipes.js'
import { catalogCategories, catalogEntries, catalogLocation, categoryPath, comparisonRows, comparisonTable, deduplicateEntries, itemPath } from './catalog-comparison.mjs'

const entries = catalogEntries(metadata, recipes.facilities)
const categories = catalogCategories(deduplicateEntries(entries, metadata))
const tableFor = id => comparisonTable(categories.find(c => c.id === id), metadata, productionRecipes)

describe('catalog comparisons', () => {
  it('covers every public article type with meaningful columns and canonical item links', () => {
    const listed = new Set(categories.flatMap(c => c.entries.map(e => e.pageType)))
    expect(listed).toEqual(new Set(entries.map(e => e.pageType)))
    const ids = categories.map(c => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) {
      const { columns, rows } = tableFor(id)
      expect(columns.filter(c => !['name', 'faction'].includes(c.id)).length, id).toBeGreaterThan(0)
      for (const row of rows) {
        expect(metadata[row.codeName].inFamily).toBeFalsy()
        expect(catalogLocation(itemPath(row.codeName))).toEqual({ kind: 'item', id: row.codeName })
      }
    }
  })

  it('uses the first family tier and keeps cooked quantities, missing data and units distinct', () => {
    const facility = tableFor('facility').rows.find(r => r.codeName === 'FacilityFactoryAmmo')
    expect(facility.cells.power.value).toBe(metadata.FacilityFactoryAmmo.powerGrid.powerDeltaKw / 1000)
    const bunker = tableFor('bunker-or-trench').rows.find(r => r.family && r.cells.health)
    expect(bunker.baseCode).toBe(metadata[bunker.codeName].familyMembers[0])
    expect(bunker.cells.health.value).toBe(metadata[bunker.baseCode].structureData.maxHealth)
    const rifle = tableFor('weapon').rows.find(r => r.codeName === 'RifleW')
    expect(rifle.cells.Ammo.text).toBe(metadata.RifleAmmo.displayName)
    expect(rifle.cells.weight).toBeUndefined()
    const ammo = tableFor('ammunition').rows.find(r => r.codeName === 'RifleAmmo')
    expect(ammo.cells['base-damage'].value).toBe(metadata.RifleAmmo.ammoData.damage)
    expect(ammo.cells.crate.value).toBe(metadata.RifleAmmo.quantityPerCrate)
    const bomber = tableFor('aircraft').rows.find(r => r.codeName === 'AircraftBomberC')
    expect(bomber.cells['speed-air'].value).toBe(metadata.AircraftBomberC.vehicleSpeed.air)
    expect(bomber.cells['speed-road']).toBeUndefined()
  })

  it('sorts numerically in both directions, keeps nulls last, and filters without mutating input', () => {
    const rows = [
      { displayName: 'Item 1', codeName: 'one', cells: { hp: { value: 1100 } } },
      { displayName: 'Missing item', codeName: 'missing', cells: {} },
      { displayName: 'Item 2', codeName: 'two', cells: { hp: { value: 20 } } },
      { displayName: 'Item 3', codeName: 'three', cells: { hp: { value: 0 } } },
    ]
    const names = (filter, descending) => comparisonRows(rows, filter, 'hp', descending).map(r => r.codeName)
    expect(names('', false)).toEqual(['three', 'two', 'one', 'missing'])
    expect(names(' ITEM ', true)).toEqual(['one', 'two', 'three', 'missing'])
    expect(names('two', true)).toEqual(['two'])
    expect(rows.map(r => r.codeName)).toEqual(['one', 'missing', 'two', 'three'])
  })

  it('recognizes category and item locations separately including malformed links', () => {
    expect(catalogLocation(categoryPath('land-vehicle'))).toEqual({ kind: 'category', id: 'land-vehicle' })
    expect(catalogLocation(itemPath('category'))).toEqual({ kind: 'item', id: 'category' })
    expect(catalogLocation('/data/%')).toEqual({ kind: 'item', id: '%' })
    expect(catalogLocation('/')).toBeNull()
  })
})
