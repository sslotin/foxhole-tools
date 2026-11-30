import { expect, it } from 'vitest'
import { stockpileDetailRows } from './stockpile-detail-rows.mjs'

function rows(data) {
  const result = []
  stockpileDetailRows(data, (...row) => result.push(row))
  return result
}

it('does not equate the vehicle reserve flag with private admission', () => {
  expect(rows({ vehicleStockpile: { publicDepots: ['Seaport'], reserveFlag: true } }))
    .toEqual([['Public depot types', 'Seaport', 'vehicleStockpile.publicDepots']])
  expect(rows({ vehicleStockpile: { reserveFlag: true } })).toEqual([])
  expect(rows({ vehicleStockpile: { publicDepots: [] } }))
    .toEqual([['Public depot types', 'None', 'vehicleStockpile.publicDepots']])
})

it('separates packing, a restricted inventory slot and a typed crate hold', () => {
  expect(rows({ cratePacking: { convertible: true, reservableWhenPacked: true } })[0][1]).toBe('Yes (reservable crate)')
  const vehicle = rows({ itemType: 'vehicle', cargoSlotFilters: [{ slot: 1, allowedItems: ['Foo'], stackLimit: 10 }],
    stockpileComponents: [{ configs: [{ type: 'ItemCrates', totalLimit: 16 }] }],
  })
  expect(vehicle[0]).toEqual(['Restricted inventory slot 1 (stack 10)', [{ code: 'Foo', name: 'Foo' }], 'cargoSlotFilters', [{ code: 'Foo', name: 'Foo' }]])
  expect(vehicle[1]).toEqual(['Vehicle hold', 'item crates (16 total)', 'stockpileComponents'])
})
