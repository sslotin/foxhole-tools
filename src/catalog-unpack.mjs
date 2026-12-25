// Production only; see build/catalog.mjs. Never cache decoded cells: tables
// can share the same packed column but must own independent nested objects.
export function unpackCatalog(packed) {
  const [shapes, records, columns, tables] = JSON.parse(packed)
  function decode(value) {
    if (!Array.isArray(value)) return value
    if (value[0] === null) {
      const array = []
      for (let i = 1; i < value.length; i++) array.push(decode(value[i]))
      return array
    }
    const keys = shapes[value[0]], record = {}
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i], cell = decode(value[i + 1])
      if (key === '__proto__') Object.defineProperty(record, key, { value:cell, enumerable:true, writable:true, configurable:true })
      else record[key] = cell
    }
    return record
  }

  const catalog = decode(records)
  for (const [id, shape, indices] of tables) {
    // Only a detail page uses the damage rows. Replace the placeholder in
    // place on first read or assignment, preserving normal JSON key order.
    const target = catalog[id].destruction
    const set = value => Object.defineProperty(target, 'ammo', { value, writable:true })
    Object.defineProperty(target, 'ammo', {
      set,
      get() {
        const keys = shapes[shape], rows = []
        for (let j = 0; j < indices.length; j++) {
          const key = keys[j], index = indices[j]
          // Share parsed column data, not the mutable cells returned below.
          if (typeof columns[index] === 'string') columns[index] = JSON.parse(columns[index])
          const column = columns[index]
          for (let i = 0; i < column.length; i++) {
            rows[i] ??= {}
            rows[i][key] = decode(column[i])
          }
        }
        set(rows)
        return rows
      },
    })
  }
  return catalog
}
