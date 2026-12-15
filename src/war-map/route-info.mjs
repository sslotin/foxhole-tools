const length = ([ax, ay], [bx, by]) => Math.hypot(ax - bx, ay - by)
const junctions = new WeakMap()
const bearings = ['east', 'southeast', 'south', 'southwest', 'west', 'northwest', 'north', 'northeast']
const degrees = ([ax, ay], [bx, by]) => Math.atan2(by - ay, bx - ax) * 180 / Math.PI
export const formatDistance = metres => metres >= 1000 ? `${(metres / 1000).toFixed(2)} km` : `${Math.round(metres)} m`

// Curve vertices are not intersections. A turn is only reported at a shared road node
// with at least three distinct exits, and only for the all-road baseline route.
export function roadDirections(graph, route) {
  if (!route.roadOnly || !route.metres) return []
  if (!junctions.has(graph)) {
    junctions.set(graph, new Set([...graph.nodes].filter(([id]) => new Set(graph.incident.get(id)
      .filter(e => e.kind === 'road' && !e.borderCrossings).map(e => e.from === id ? e.to : e.from)).size >= 3).map(([, p]) => p)))
  }
  const nodes = junctions.get(graph)
  const steps = []
  for (const [leg, { shape, metres }] of (route.legs ?? [route]).entries()) {
    if (shape.length < 2) continue
    steps.push({ text: `Head ${bearings[(Math.round(degrees(shape[0], shape[1]) / 45) + 8) % 8]}` })
    const total = shape.slice(1).reduce((s, p, i) => s + length(shape[i], p), 0)
    let walked = 0, last = 0
    for (let i = 1; i < shape.length - 1; i++) {
      walked += length(shape[i - 1], shape[i])
      if (!nodes.has(shape[i])) continue
      const delta = ((degrees(shape[i], shape[i + 1]) - degrees(shape[i - 1], shape[i]) + 540) % 360) - 180
      if (Math.abs(delta) < 30) continue
      steps.push({ text: Math.abs(delta) >= 150 ? 'Make a U-turn' : delta > 0 ? 'Turn right' : 'Turn left', after: (walked - last) * metres / total })
      last = walked
    }
    steps.push({ text: `Reach waypoint ${leg + 2}`, after: (total - last) * metres / total })
  }
  return steps
}
