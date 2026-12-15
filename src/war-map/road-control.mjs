import { currentControlSites, territoryCells } from './territory.mjs'

const side = ([ax, ay], [bx, by], [x, y]) => (bx - ax) * (y - ay) - (by - ay) * (x - ax)

// Clip a route segment to a convex Voronoi cell; checking only vertices would miss short incursions.
function intersects(a, b, polygon) {
  const { points, minX, minY, maxX, maxY } = polygon
  if (Math.max(a[0], b[0]) < minX || Math.min(a[0], b[0]) > maxX || Math.max(a[1], b[1]) < minY || Math.min(a[1], b[1]) > maxY) return false
  let lo = 0, hi = 1
  for (let i = 0; i < points.length; i++) {
    const p = points[i], q = points[(i+1) % points.length]
    const sa = side(p,q,a), sb = side(p,q,b)
    if (sa < 0 && sb < 0) return false
    if (sa < 0) lo = Math.max(lo, sa / (sa - sb))
    if (sb < 0) hi = Math.min(hi, sa / (sa - sb))
    if (lo > hi) return false
  }
  return true
}

export function avoidOpposingCells(rows, radius, faction) {
  const opposing = { WARDENS:'colonial', COLONIALS:'warden' }[faction]
  if (!opposing) return null
  const polygons = rows.flatMap(region => territoryCells(region, radius, currentControlSites(region, radius)))
    .filter(cell => cell.tone === opposing && cell.points)
    .map(cell => {
      const points = cell.points.split(' ').map(p => p.split(',').map(Number))
      const xs = points.map(p => p[0]), ys = points.map(p => p[1])
      return { points, minX:Math.min(...xs), minY:Math.min(...ys), maxX:Math.max(...xs), maxY:Math.max(...ys) }
    }).filter(p => p.points.length >= 3)
  const known = new WeakMap()
  return edge => {
    if (!known.has(edge)) {
      const shape = edge.shape
      const blocked = shape.some((b,i) => i > 0 && polygons.some(poly => intersects(shape[i-1],b,poly)))
      known.set(edge, !blocked)
    }
    return known.get(edge)
  }
}
