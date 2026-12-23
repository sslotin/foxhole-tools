// Native samples are pixel centres. Intersect the segment with each closed
// column, widening BOTH axes for the atlas coordinate rounding error. Even
// touching a blocked corner or travelling along its boundary vetoes a cut.
export function clearSegment([x,y], [u,v], open) {
  if (![x,y,u,v].every(Number.isFinite)) return false
  if (x > u) { [x,u] = [u,x]; [y,v] = [v,y] }
  const half = .50005, dx = u-x, dy = v-y
  for (let i = Math.ceil(x-half); i <= u+half; i++) {
    const left = dx ? y + dy * Math.max(0,(i-half-x)/dx) : y
    const right = dx ? y + dy * Math.min(1,(i+half-x)/dx) : v
    for (let j = Math.ceil(Math.min(left,right)-half); j <= Math.max(left,right)+half; j++) {
      if (!open(i,j)) return false
    }
  }
  return true
}

const distance = ([x,y],[u,v]) => Math.hypot(u-x,v-y)

// Shortest subsequence of an already routed run, with a one-pixel penalty
// per segment. Bound lookback on long runs. Original edges need no new proof.
export function shortcuts(points, clear) {
  const last = points.length-1, lookback = 32
  if (last > 1 && last <= lookback && clear(points[0],points[last])) return [0,last]
  const score = [0], prev = [], keep = []
  for (let j = 1; j < points.length; j++) {
    score[j] = score[j-1] + distance(points[j-1],points[j]) + 1
    prev[j] = j-1
    for (let i = Math.max(0,j-lookback); i < j-1; i++) {
      const cost = score[i] + distance(points[i],points[j]) + 1
      if (cost < score[j] && clear(points[i],points[j])) { score[j] = cost; prev[j] = i }
    }
  }
  for (let i = last; i !== undefined; i = prev[i]) keep.push(i)
  return keep.reverse()
}

function turns(shape, before, after) {
  const angles = []
  let heading, last = before
  for (const point of [...shape,after]) {
    if (point && last) {
      const next = Math.atan2(point[1]-last[1],point[0]-last[0])
      if (heading !== undefined) angles.push(Math.acos(Math.cos(next-heading)))
      heading = next
    }
    last = point
  }
  return angles.sort((a,b) => b-a)
}

// Only after search. Keep both joins fixed and reject a run if its ranked
// bends (including the joins) get sharper at any rank.
export function refineLegs(legs, masks) {
  const result = []
  for (let i = 0; i < legs.length;) {
    const leg = legs[i], mask = leg.surface && masks.get(leg.surface)
    if (!mask?.clear || legs[i+1]?.surface !== leg.surface) { result.push(leg); i++; continue }
    const run = [], shape = [leg.shape[0]]
    while (legs[i]?.surface === leg.surface) {
      run.push(legs[i]); shape.push(legs[i++].shape[1])
    }
    const points = shape.map(mask.project), keep = shortcuts(points, mask.clear)
    if (keep.length === shape.length) { result.push(...run); continue }
    const pulled = keep.map(k => shape[k])
    const bends = path => turns(path, result.at(-1)?.shape.at(-2), legs[i]?.shape[1])
    const old = bends(shape)
    if (bends(pulled).some((angle,k) => angle > old[k]+1e-8)) { result.push(...run); continue }
    // Keep the original slope overhead: credit only planar savings (2 m
    // per pixel). Scale proportionally if rounded costs fall below planar.
    let metres = 0, seconds = 0, planar = 0, chord = 0
    for (let j = 0; j < run.length; j++) {
      metres += run[j].metres; seconds += run[j].seconds
      planar += distance(points[j],points[j+1]) * 2
    }
    for (let j = 1; j < keep.length; j++) chord += distance(points[keep[j-1]],points[keep[j]]) * 2
    if (planar - chord < .001) { result.push(...run); continue }
    const ratio = 1 - (planar - chord) / Math.max(planar,metres)
    result.push({ ...leg, shape:pulled, metres:metres*ratio, seconds:seconds*ratio })
  }
  return result
}
