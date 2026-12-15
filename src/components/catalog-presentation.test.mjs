import { describe, expect, it } from 'vitest'
import { metadata, recipes } from '../game-data.mjs'
import { CATALOG_DESIGNS, catalogPresentation, normalizeCatalogDesign } from './catalog-presentation.mjs'

const live = (code, options) => catalogPresentation(code, metadata, recipes.facilities, options)

describe('catalog presentation', () => {
  it('accepts the three published design IDs and defaults safely', () => {
    expect(CATALOG_DESIGNS).toEqual(['compact', 'technical', 'editorial'])
    expect(CATALOG_DESIGNS.map(normalizeCatalogDesign)).toEqual(CATALOG_DESIGNS)
    expect(normalizeCatalogDesign()).toBe('compact')
    expect(normalizeCatalogDesign('unknown')).toBe('compact')
  })

  it('does not imply faction, range, weight or other stats from partial metadata', () => {
    const catalog = {
      gear: { itemType: 'item', weaponData: { maxAmmo: 0 }, itemCategory: 'SmallArms', description: '   ' },
    }
    expect(catalogPresentation('gear', catalog)).toEqual({
      name: 'gear', type: 'Weapon', subtype: null, faction: null, description: null, facts: [],
    })
    expect(catalogPresentation('missing', catalog)).toBeNull()
    expect(catalogPresentation('toString', catalog)).toBeNull()
  })

  it('uses the game magazine and range units and resolves linked ammunition', () => {
    const summary = live('RifleW')
    expect(summary).toMatchObject({ type: 'Weapon', subtype: 'Rifle', faction: 'Warden' })
    expect(summary.facts).toEqual([
      { label: 'Ammo', value: metadata[metadata.RifleW.itemAmmo[0]].displayName },
      { label: 'Magazine', value: String(metadata.RifleW.weaponData.maxAmmo) },
      { label: 'Range', value: expect.stringMatching(/m effective.+m max reachability/) },
      { label: 'Reload', value: expect.stringMatching(/ s$/) },
    ])
    expect(live('RifleW', { limit: 3 }).facts).toHaveLength(3)
  })

  it('uses the particular subject’s fields, not one generic list', () => {
    expect(live('FacilityPipe')).toMatchObject({ type: 'Facility', facts: [
      { label: 'Build cost', value: '1 × Pipe' }, { label: 'Health', value: '350 HP' },
    ] })
    expect(live('ArmoredCarW').facts).toContainEqual({ label: 'Documented seats', value: '2' })
    expect(live('Cloth').facts).toContainEqual({ label: 'Crate size', value: '100' })
    expect(live('HEGrenade').facts).toContainEqual({ label: 'Explosion radius', value: '1.75 m' })
    expect(live('AircraftBomberCFrame')).toMatchObject({ type: 'Aircraft frame', faction: 'Colonial', facts: [
      { label: 'Completed aircraft', value: metadata.AircraftBomberC.displayName },
    ] })
  })

  it('does not present a single tier’s stats as the whole upgrade family', () => {
    expect(live('WallSplineT').facts).toEqual([{ label: 'Upgrade tiers', value: '3' }])
    expect(live(metadata.WallSplineT.familyMembers[0]).facts.some(fact => fact.label === 'Health')).toBe(true)
  })
})
