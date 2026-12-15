import { expect, it } from 'vitest'
import atlas from '../../public/map/atlas.json' with { type: 'json' }
import capture from '../../public/map/snapshot.json' with { type: 'json' }
import { regionsIndex } from './model.mjs'
import { searchPlaces } from './place-search.mjs'

const rows = regionsIndex(atlas, capture)

it('matches atlas names, punctuation, accents and exact native IDs without inventing regional aliases', () => {
  for (const [q, name] of [
    ['Callahans Passage', "Callahan's Passage"], ['kIng’s   cage', "King's Cage"],
    ['lochmor', 'Loch Mór'], ['onyx', 'Ónyx'], ['Mooring County', 'The Moors'], ['MooringCountyHex', 'The Moors'],
  ]) expect(searchPlaces(rows, q)[0].name).toBe(name)
  expect(searchPlaces(rows, ' — ')).toEqual([])
  expect(searchPlaces(rows, 'irons end')[0].name).toBe("Iron's End Relic Base · Deadlands")
})

it('ranks the named place before the result cap and keeps each base and repeated marker separately selectable', () => {
  const deadlands = rows.find(r => r.id === 'DeadLandsHex')
  const label = { name: 'Abandoned Ward', x: .4065897, y: .4973474 }
  const [base] = searchPlaces(rows, 'abandoned ward')
  expect(base.name).toBe('Abandoned Ward Town Base T3 · Deadlands')
  const results = searchPlaces([{ ...deadlands, labels: [label] }], 'abandoned ward')
  expect(results).toHaveLength(12)
  expect(results[0].label).toBe(label)
  expect(results[1].site).toBe(base.site)
  const duplicates = results.filter(hit => hit.name.includes('Safehouse'))
  expect(new Set(duplicates.map(hit => hit.site)).size).toBe(4)
  expect(new Set(duplicates.map(hit => hit.note)).size).toBe(4)
})

it('restricts history to cursor observations in enabled regions and identifies unplaced records', () => {
  const regions = rows.filter(r => ['CallumsCapeHex', 'NevishLineHex'].includes(r.id))
  const observations = new Map(regions.map((r, id) => [r.id, { sites: [{ id, name: 'Princefal Burn' }] }]))
  expect(searchPlaces(regions, 'princefal', observations).map(hit => hit.region)).toEqual(regions.map(r => r.id))
  const footprint = [regions[0], { ...regions[1], status: 'disabled' }]
  expect(searchPlaces(footprint, 'princefal', observations)).toMatchObject([{ site: 0, note: 'Region only' }])
  expect(searchPlaces(footprint, 'nevish', observations)[0].note).toBe('Disabled')
  expect(searchPlaces(footprint, 'town base', observations)).toEqual([])
})
