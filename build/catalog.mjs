import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

// Keep the order of every object's own keys without repeating the same field
// names on thousands of records. A null tag distinguishes arrays from objects,
// including empty arrays and arrays starting with a number.
export function packCatalog(catalog) {
  const shapes = new Map()
  function encode(value) {
    if (!value || typeof value !== 'object') return value
    if (Array.isArray(value)) return [null, ...value.map(encode)]
    const keys = Object.keys(value), shape = JSON.stringify(keys)
    if (!shapes.has(shape)) shapes.set(shape, shapes.size)
    return [shapes.get(shape), ...keys.map(key => encode(value[key]))]
  }

  // Many otherwise different damage tables have identical ordered columns.
  const columns = new Map(), tables = [], stripped = { ...catalog }
  for (const [id, item] of Object.entries(catalog)) {
    const rows = item.destruction?.ammo
    if (!Array.isArray(rows) || !rows.length) continue
    // Leave irregular tables verbatim, including differences in key order.
    if (rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))) continue
    const keys = Object.keys(rows[0])
    const shape = JSON.stringify(keys)
    if (!keys.length || keys.includes('__proto__') || rows.some(row => JSON.stringify(Object.keys(row)) !== shape)) continue
    const indices = keys.map(key => {
      const column = JSON.stringify(rows.map(row => encode(row[key])))
      if (!columns.has(column)) columns.set(column, columns.size)
      return [key, columns.get(column)]
    })
    tables.push([id, indices])
    stripped[id] = { ...item, destruction:{ ...item.destruction, ammo:null } }
  }
  const records = encode(stripped)
  const dictionary = map => Array.from(map.keys(), key => JSON.parse(key))
  return JSON.stringify([dictionary(shapes), records, dictionary(columns), tables])
}

export function catalogMetadata() {
  return {
    name: 'catalog-metadata',
    apply: 'build',
    async load(id) {
      if (!id.endsWith('/src/catalog-metadata.mjs')) return
      const file = resolve(dirname(id), '../parser/data/metadata.json')
      this.addWatchFile(file)
      const packed = packCatalog(JSON.parse(await readFile(file, 'utf8')))
      return `
        import { unpackCatalog } from './catalog-unpack.mjs'
        export default /* @__PURE__ */ unpackCatalog(${JSON.stringify(packed)})
      `
    },
  }
}
