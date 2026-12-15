// Production only; see build/catalog.mjs for the column dictionary.
export function unpackCatalog(packed) {
  const [catalog, columns, tables] = JSON.parse(packed)
  for (const [id, indices] of tables) {
    const rows = []
    for (const [key, index] of indices) {
      const values = JSON.parse(columns[index])
      for (let i = 0; i < values.length; i++) {
        rows[i] ??= {}
        rows[i][key] = values[i]
      }
    }
    catalog[id].destruction.ammo = rows
  }
  return catalog
}
