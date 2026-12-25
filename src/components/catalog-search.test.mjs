import { expect, it } from 'vitest'
import { metadata, recipes } from '../game-data.mjs'
import { isCalculatorTarget } from '../facility-calc/state.mjs'
import { legacyModes, legacyOptions } from '../facility-calc/legacy.mjs'
import { catalogCategories, catalogEntries, deduplicateEntries } from './catalog-comparison.mjs'
import { createCatalogSearch } from './catalog-search.mjs'

const entries = catalogEntries(metadata, recipes.facilities)
const canonical = deduplicateEntries(entries, metadata)
const categories = catalogCategories(canonical)
const search = createCatalogSearch(entries, categories)
const codes = query => deduplicateEntries(search(query), metadata).map(row => row.codeName)

it('keeps exact IDs addressable even when a different same-name entry wins normal deduplication', () => {
  expect(entries.filter(e => codes(e.codeName)[0] !== e.codeName)).toEqual([])
  expect(canonical.filter(e => search(e.displayName)[0]?.displayName !== e.displayName)).toEqual([])
})

it('keeps the winning variant at its own rank and breaks preference ties by first match', () => {
  const rows = ['Long', 'Other', 'A', 'B'].map(codeName => ({ codeName, displayName: codeName === 'Other' ? 'Tool' : 'Truck' }))
  const data = Object.fromEntries(rows.map(row => [row.codeName, {}]))
  expect(deduplicateEntries(rows, data)).toEqual([rows[1], rows[2]])
})

it('checks joined words and identifiers even when a phrase repeats a term', () => {
  const find = createCatalogSearch([
    { codeName: 'First', displayName: 'MkmkII' },
    { codeName: 'Second', displayName: 'Tool Mkmk' },
    { codeName: 'ToolIvmk', displayName: 'Kit' },
  ], [])
  expect(find('mk mk').map(row => row.codeName)).toEqual(['Second', 'First'])
  expect(find('iv mk').map(row => row.codeName)).toEqual(['ToolIvmk'])
})

it('puts the corresponding comparison cohort first for each actual category label', () => {
  for (const { label, entries } of categories) {
    expect(codes(label).slice(0, entries.length).sort(), label).toEqual(entries.map(e => e.codeName).sort())
  }
})

it('keeps numbers, decimals and dimensions distinct without requiring the exact formatting', () => {
  for (const { displayName } of canonical) {
    const spaced = displayName.replace(/(\d)mm\b/gi, '$1 mm').replace(/(\d)x(\d)/g, '$1 × $2')
    if (spaced !== displayName) expect(search(spaced)[0]?.displayName, spaced).toBe(displayName)
  }
  expect(codes('20 mm')).toEqual(['AircraftAmmo'])
  expect(codes('8mm')).toEqual(['PistolAmmo'])
  expect(codes('120')[0]).toBe('LightArtilleryAmmo')
  expect(codes('7,62 mm')[0]).toBe('RifleAmmo')
  expect(codes('5mm')).toEqual([])
  expect(codes('1 20 mm')).toEqual([])
  expect(codes('1 × 2 foundation')[0]).toBe('Foundation011x2T1')
  expect(codes('x2')).toContain('Foundation012x2T1')
})

it('ranks names above incidental fragments and tolerates punctuation, marks and reordered terms', () => {
  for (const [query, code] of [
    ['  tummLER  ', 'LargeShipLiquidShip'], ['Tu\u0308mmler by VAC', 'LargeShipLiquidShip'],
    ['OBrien V110', 'ArmoredCarW'], ['85kb', 'MediumTankC'], ['falchion 85kb', 'MediumTankC'],
    ['silverhand mk iv', 'MediumTankW'], ['ironship bms', 'Freighter'], ['iron ship', 'Freighter'], ['R5 hauler', 'TruckResourceC'],
    ['materials III assembly', 'FacilityMaterials6'], ['assembly mat iv', 'FacilityMaterials7'],
    ['warden engine small', 'AircraftPartSmallEngineW'], ['truck dunne', 'TruckW'],
    ['AT', 'ATGunAIT'], ['AP', 'ATRPGAmmo'], ['20 mm ammo', 'AircraftAmmo'], ['viscous liquid', 'Oil'],
  ]) expect(codes(query)[0], query).toBe(code)
  expect(codes('AT')).not.toContain('Water')
  expect(codes('AA')).toContain('LightAAAmmo')
  expect(codes('T3')).toContain('Foundation01T3')
  expect(codes('… — “ ”')).toEqual([])
})

it('ranks folded word boundaries before partial words, arbitrary infixes and description hits', () => {
  const rows = [
    { codeName: 'D', displayName: 'Radio', description: 'A field café, open daily.' },
    { codeName: 'I', displayName: 'Decafed' },
    { codeName: 'P', displayName: 'Field Cafeteria' },
    { codeName: 'S', displayName: 'Cafeteria' },
    { codeName: 'W', displayName: 'Field Café.' },
    { codeName: 'F', displayName: 'Café, Press' },
  ]
  const search = createCatalogSearch(rows, [])
  expect(search('CafÉ…').map(row => row.codeName)).toEqual(['F', 'W', 'S', 'P', 'I', 'D'])
})

it('offers the standard truck pair before specialty vehicles and fire engines', () => {
  const expected = ['TruckC', 'TruckW']
  expect(codes('truck').slice(0, 2).sort()).toEqual(expected)
  for (const site of ['garage', 'mpf']) {
    const find = createCatalogSearch(legacyOptions(site), categories)
    expect(find('truck').slice(0, 2).map(row => row.codeName).sort()).toEqual(expected)
  }
  expect(codes('flame truck')[0]).toBe('AmbulanceFlameC')
})

it('keeps the existing material shortcuts in unified product search', () => {
  const targets = catalogEntries(metadata, recipes.facilities, { includeFamilyMembers: true }).filter(e => isCalculatorTarget(e.codeName))
  const facility = createCatalogSearch(targets, categories)
  expect(facility('  ')).toEqual(targets)
  expect(targets.filter(e => facility(e.codeName)[0] !== e || facility(e.displayName)[0]?.displayName !== e.displayName)).toEqual([])
  expect(facility('steel C-Mats')[0].codeName).toBe('FacilityMaterials3')
  expect(facility('85kb')[0].codeName).toBe('MediumTankC')
  const refinery = createCatalogSearch(legacyOptions('refinery'), categories)
  expect(refinery('BMATS')[0].id).toBe('Metal:Cloth')
  expect(refinery('b mats')).toEqual(refinery('bmats'))
  expect(refinery('cmats')).toEqual([])
})

it('makes every exact legacy product label and queue ID the first choice, not just the first alphabetical substring', () => {
  for (const mode of Object.keys(legacyModes)) {
    const rows = legacyOptions(mode)
    const find = createCatalogSearch(rows, categories)
    expect(rows.filter(row => find(row.label)[0] !== row || find(row.id)[0] !== row), mode).toEqual([])
  }
})
