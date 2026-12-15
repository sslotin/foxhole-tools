import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

// Many different destruction tables have identical columns. Store each ordered
// column once as JSON, then parse it separately per table so even nested cells
// remain independently mutable. No identities or damage rules are assumed.
function pack(catalog) {
  const columns = new Map()
  const tables = []
  for (const [id, item] of Object.entries(catalog)) {
    const rows = item.destruction?.ammo
    if (!Array.isArray(rows) || !rows.length) continue
    // Leave irregular tables verbatim, including differences in key order.
    if (rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))) continue
    const keys = Object.keys(rows[0])
    const shape = JSON.stringify(keys)
    if (!keys.length || keys.includes('__proto__') || rows.some(row => JSON.stringify(Object.keys(row)) !== shape)) continue
    const indices = keys.map(key => {
      const column = JSON.stringify(rows.map(row => row[key]))
      if (!columns.has(column)) columns.set(column, columns.size)
      return [key, columns.get(column)]
    })
    tables.push([id, indices])
    item.destruction.ammo = null // reserve the original property position
  }
  return JSON.stringify([catalog, [...columns.keys()], tables])
}

export function catalogMetadata() {
  return {
    name: 'catalog-metadata',
    apply: 'build',
    async load(id) {
      if (!id.endsWith('/src/catalog-metadata.mjs')) return
      const file = resolve(dirname(id), '../parser/data/metadata.json')
      this.addWatchFile(file)
      const packed = pack(JSON.parse(await readFile(file, 'utf8')))
      return `
        import { unpackCatalog } from './catalog-unpack.mjs'
        export default /* @__PURE__ */ unpackCatalog(${JSON.stringify(packed)})
      `
    },
  }
}
