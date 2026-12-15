// Keep the game export fields independent of browser storage and the catalog.
// Local history, legacy plans and share links encode item counts differently.
export const MAX_SCANS = 80
export const MAX_ITEMS = 1500
export const headerFields = ['hex', 'subhex', 'stockpileType', 'stockpileName']
export const stampPattern = /^\d{4}\.\d{2}\.\d{2}-\d{2}\.\d{2}\.\d{2}$/
export const itemCode = value => typeof value === 'string' && /^[\w-]{1,128}$/.test(value) && !Object.hasOwn(Object.prototype, value)

const bounded = (value, max) => typeof value === 'string' && value.length <= max
export function validHeader(report, text = bounded) {
  return headerFields.every(field => text(report[field], 512)) && (report.coords === null || text(report.coords, 96))
}
