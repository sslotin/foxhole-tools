// The public map ruler calibrates the hex bounding-box height at ~1890 m.
export const metresPerUnit = radius => 1890 / (Math.sqrt(3) * radius)
export const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
export const insideHex = ([x, y], region, r) => {
  const dx = Math.abs(x - region.cx), dy = Math.abs(y - region.cy)
  return dy <= Math.sqrt(3) * r / 2 && dx + dy / Math.sqrt(3) <= r
}
export function svgPoint(svg, event) {
  const transform = svg?.getScreenCTM()?.inverse()
  if (!transform) return null
  const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform)
  return [x, y]
}

// Geometric nearest-site cells, clipped to one hex. yWeight accounts for a normalized coordinate metric.
export function siteCells(region, radius, sites, yWeight = 1, square = false) {
  const { cx, cy } = region, r = radius, h = Math.sqrt(3) * r / 2
  const points = sites.filter(s => square ? Math.abs(s.px - cx) <= r && Math.abs(s.py - cy) <= r : insideHex([s.px, s.py], region, r))
  const distinct = points.filter((s, i) => points.findIndex(p => p.px === s.px && p.py === s.py) === i)
  const shape = square ? [[-r,-r],[r,-r],[r,r],[-r,r]] : [[-r,0],[-r/2,-h],[r/2,-h],[r,0],[r/2,h],[-r/2,h]]
  const boundary = shape.map(([x,y]) => [x+cx,y+cy])
  return distinct.map(site => {
    let cell = boundary
    for (const other of distinct) {
      if (cell.length === 0 || other === site) continue
      const dx = other.px - site.px, dy = (other.py - site.py) * yWeight
      const midX = (other.px + site.px) / 2, midY = (other.py + site.py) / 2
      const side = ([x,y]) => dx * (x - midX) + dy * (y - midY)
      // Walk the ring once, carrying the previous side test across edges.
      const clipped = []
      let a = cell[cell.length - 1], f = side(a)
      for (const b of cell) {
        const g = side(b)
        if ((f <= 0) !== (g <= 0)) clipped.push([a[0] + (b[0]-a[0])*f/(f-g), a[1] + (b[1]-a[1])*f/(f-g)])
        if (g <= 0) clipped.push(b)
        a = b
        f = g
      }
      cell = clipped
    }
    return { id: site.i, px: site.px, py: site.py, points: cell.map(p => p.join(',')).join(' ') }
  })
}
