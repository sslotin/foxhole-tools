import { DOMWrapper } from '@vue/test-utils'

const date = new Date(2026, 11, 6, 19, 30).getTime()
const able = { shard: 'able', war: '142' }
function scan(id, options = {}) {
  const { midline = false, offset = 0, counts, scope, coords = 'X: 0.222 Y: 0.333', subhex = 'Baccae Ridge', name = 'Public', type } = options
  return { id, savedAt: date + offset * 60_000, exportedAt: null, raw: 'private raw data', ...scope, report: {
    subhex, hex: 'Origin', stockpileType: type ?? (midline ? 'Seaport' : 'Bunker Base'), stockpileName: name, coords, isStockpile: midline,
    items: Object.fromEntries(Object.entries(counts ?? (midline ? { 'SoldierSupplies-crated': 9, 'BloodPlasma-crated': 4 } : { SoldierSupplies: 240, RifleW: 9 })).map(([code, count]) => [code, {count}])),
  } }
}
const select = (wrapper, id, shiftKey = false) => wrapper.get(`[data-scan-id="${id}"]`).trigger('click', {shiftKey})
const button = (wrapper, text) => wrapper.findAll('button').find(node => node.text() === text)
const item = name => `[data-item-code="${name}"]`
const shirtQuantity = wrapper => new DOMWrapper(wrapper.get(item('SoldierSupplies')).element.parentElement.querySelector('input[type="number"]'))

const shirtSlider = view => view.get('input[aria-label="Shirt target"]')

export { able, scan, select, button, item, shirtQuantity, shirtSlider }
