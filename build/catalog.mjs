import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

// Keep the order of every object's own keys without repeating the same field
// names on thousands of records. A null tag distinguishes arrays from objects,
// including empty arrays and arrays starting with a number.
export function packCatalog(catalog) {
  const shapes = new Map()
  function indexOf(dictionary, value) {
    if (!dictionary.has(value)) dictionary.set(value, dictionary.size)
    return dictionary.get(value)
  }
  function encode(value) {
    if (!value || typeof value !== 'object') return value
    if (Array.isArray(value)) return [null, ...value.map(encode)]
    const keys = Object.keys(value)
    return [indexOf(shapes, JSON.stringify(keys)), ...keys.map(key => encode(value[key]))]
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
    const indices = keys.map(key => indexOf(columns, JSON.stringify(rows.map(row => encode(row[key])))))
    tables.push([id, indexOf(shapes, shape), indices])
    stripped[id] = { ...item, destruction:{ ...item.destruction, ammo:null } }
  }
  const records = encode(stripped)
  // Leave columns serialized so opening the catalog doesn't parse every damage cell.
  return JSON.stringify([Array.from(shapes.keys(), key => JSON.parse(key)), records, [...columns.keys()], tables])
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
