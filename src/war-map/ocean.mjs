// BPMapList ranks exit faces independently on each shore. A missing water
// file isn't evidence that a region was disabled; only the war roster is.
export function oceanOverlay(data, atlas, active) {
  if (data?.schemaVersion !== 1 || data.atlasBuild !== atlas.source.buildId ||
      !Array.isArray(data.groups) || data.groups.length > 8 || !Array.isArray(data.portals) || data.portals.length > 512 ||
      !Array.isArray(data.links) || data.links.length > 8192) return null
  const cells = new Map(atlas.regions.map(r => [r.id, r]))
  const { hexWidth, hexHeight } = atlas.geometry
  const named = new Map(data.portals.map(p => [p?.id,p]))
  const lanes = [], used = new Set()
  function face(list) {
    return Array.isArray(list) && list.find(row => Array.isArray(row) && cells.has(row[0]) && (!active || active.has(row[0])))
  }
  function approach(id, [region,side], cut) {
    const node = named.get(id), r = cells.get(region)
    if (node?.region !== region || !Array.isArray(cut) || cut.length !== 2 || !cut.every(Number.isFinite)) return null
    const x = (cut[0]-r.cx)/hexWidth, y = (cut[1]-r.cy)/hexHeight
    const metres = Math.hypot((node.x-cut[0])*2184/hexWidth, (node.y-cut[1])*1890/hexHeight)
    if (Math.abs(2*Math.abs(x)+Math.abs(y)-1) > 1e-5 || Math.abs(y) >= .5 ||
        side !== (y < 0 ? 'North' : 'South') + (x < 0 ? 'West' : 'East') || !(metres > 0 && metres < 66)) return null
    return { offset:y < 0 ? y + .5 : y, metres, name:r.name }
  }
  for (const group of data.groups) {
    const west = face(group?.west), east = face(group?.east)
    if (!west || !east || !Array.isArray(group.lanes) || group.lanes.length > 128) continue
    for (const row of group.lanes) {
      if (!row || !Number.isFinite(row.metres)) continue
      const { fromNode:from, toNode:to, depart, arrive, metres } = row
      const a = approach(from, west, depart), b = approach(to, east, arrive)
      if (!a || !b || Math.abs(a.metres + b.metres - metres) > .01 || Math.abs(a.offset - b.offset) > 1e-5) continue
      used.add(from); used.add(to)
      lanes.push({ from, to, metres, borderCrossings:1, ocean:{ depart, arrive, names:[a.name,b.name] } })
    }
  }
  const portals = [...used].map(id => named.get(id))
  const local = data.links.filter(e => e && !e.borderCrossings && (used.has(e.from) || used.has(e.to)))
    .map(({ from,to,metres }) => ({ from,to,metres }))
  return { portals, links:[...lanes,...local] }
}
