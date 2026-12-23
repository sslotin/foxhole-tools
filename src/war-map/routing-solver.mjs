import { refineLegs } from './routing-refine.mjs'
import { maxSnapMetres } from './routing-graph.mjs'

export const borderDelay = 10
const speedFits = (path, profile) => profile.speed?.[path.kind]?.mps > 0 && (!path.vehicles || path.vehicles.includes(profile.id))
const canUse = (path, profile) => speedFits(path, profile) && (!profile.permit || profile.permit(path))
const cost = (path, fraction, profile) => path.metres * fraction / profile.speed[path.kind].mps + path.borderCrossings * (profile.borderDelay ?? borderDelay)
const whole = (path, forward, profile) => ({ shape: forward ? path.shape : [...path.shape].reverse(), seconds: cost(path, 1, profile),
  metres: path.metres, borders: path.borderCrossings, roadOnly: path.kind === 'road', bridge: path.bridge, terrain: path.kind === 'terrain', surface: path.surface,
  ocean: path.ocean && [{ names: forward ? path.ocean : [...path.ocean].reverse(), depart: path.shape[forward ? 1 : 2], arrive: path.shape[forward ? 2 : 1] }] })
const endpoint = (point, node) => ({ point, node })

// A click selects existing geometry; the untraversed cursor-to-network gap is never drawn or timed.
export function snapPoint(graph, point, profile, fractionOfLimit = 1, atlasLimit, picking) {
  const { cellSize } = graph, [px, py] = point
  if (![px, py].every(Number.isFinite)) return null
  const ix = Math.floor(px / cellSize), iy = Math.floor(py / cellSize)
  if (![ix, iy].every(Number.isSafeInteger)) return null
  // Map-only callers can widen the picking radius without adding a traversed shortcut.
  const limit = atlasLimit == null ? cellSize * Math.min(fractionOfLimit, 1) : Math.min(atlasLimit, 5 * cellSize)
  const seen = new Set(), reach = Math.ceil(limit / cellSize)
  let best = null, bestPath, ambiguous = false, nearest = limit * limit
  function tryPiece(piece) {
    if (seen.has(piece)) return
    seen.add(piece)
    const { path, a, b, j } = piece
    if (!canUse(path, profile) || (picking?.permit && !picking.permit(path))) return
    const dx = b[0] - a[0], dy = b[1] - a[1], length2 = dx * dx + dy * dy
    const t = length2 ? Math.min(1, Math.max(0, ((px-a[0])*dx + (py-a[1])*dy) / length2)) : 0
    const p = t === 0 ? a : t === 1 ? b : [a[0]+t*dx, a[1]+t*dy]
    const d = (px-p[0])**2 + (py-p[1])**2
    if (d > nearest) return
    // A surveyed span can have no checked approach at one end. Let users
    // select its deck within 5 m, but don't pull nearby bank clicks onto it.
    if (path.bridge && d > (cellSize / 5) ** 2 && /:(rail-)?deck:/.test(path.from) &&
        (graph.incident.get(path.from).length === 1 || graph.incident.get(path.to).length === 1)) return
    let candidate
    if (path.borderCrossings) candidate = endpoint(p, j === 0 ? path.from : path.to)
    else {
      // A vertex belongs to the same edge/node from either incident segment.
      // Reusing cumulative lengths avoids rounding a true endpoint into a disconnected tie.
      const start = path.lengths[j], end = path.lengths[j + 1]
      const at = t === 0 ? start : t === 1 ? end : start + (end - start) * t
      candidate = at === 0 ? endpoint(p, path.from) : at === path.length ? endpoint(p, path.to)
        : { point: p, path, at, segment: j }
    }
    if (best && d === nearest) {
      const sameSnap = candidate.node === best.node && candidate.path === best.path && candidate.at === best.at
      const wired = !path.borderCrossings && !bestPath.borderCrossings &&
        (path.from === bestPath.from || path.from === bestPath.to || path.to === bestPath.from || path.to === bestPath.to)
      // Ordinary cursors can land exactly between two diagonal cells. Taking one equal
      // projection on surveyed dry terrain is safe; it adds no edge between projections.
      const dryTie = picking?.terrainTies && path.kind === bestPath.kind &&
        (path.kind === 'terrain' || graph.assumedRail && path.kind === 'rail' && !path.bridge && !bestPath.bridge)
      // Fine water channels can cross or subdivide an older 40 m chord.
      // Prefer the actual junction, never connect the two edges by proximity.
      if (picking?.waterTies && path.kind === 'water' && bestPath.kind === 'water') {
        if (candidate.node != null && best.node == null) { best = candidate; bestPath = path }
      } else if (!sameSnap && !wired && !dryTie) ambiguous = true
    } else { best = candidate; bestPath = path; nearest = d; ambiguous = false }
  }
  for (let x = ix-reach; x <= ix+reach; x++) for (let y = iy-reach; y <= iy+reach; y++) {
    for (const piece of graph.cells.get(`${x},${y}`) ?? []) tryPiece(piece)
  }
  for (const piece of graph.wide) tryPiece(piece)
  return ambiguous ? null : best
}

const empty = point => ({ shape: [point], seconds: 0, metres: 0, borders: 0, roadOnly: true })
const start = path => ({ at: 0, segment: 0, point: path.shape[0] })
const end = path => ({ at: path.length, segment: path.shape.length - 2, point: path.shape.at(-1) })
function section(path, a, b, profile) {
  if (a.at > b.at) {
    const leg = section(path, b, a, profile)
    return { ...leg, shape: leg.shape.reverse() }
  }
  if (a.at === b.at) return empty(a.point)
  const fraction = (b.at - a.at) / path.length
  return {
    shape: [a.point, ...path.shape.slice(a.segment + 1, b.segment + 1), b.point],
    seconds: cost(path, fraction, profile), metres: path.metres * fraction, borders: 0, roadOnly: path.kind === 'road', bridge: path.bridge, terrain: path.kind === 'terrain', surface: path.surface,
  }
}
function exits(position, profile, toGoal = false) {
  if (!position.path) return [{ node: position.node, leg: empty(position.point) }]
  const { path } = position
  const along = toGoal ? { node: path.from, leg: section(path, start(path), position, profile) }
    : { node: path.to, leg: section(path, position, end(path), profile) }
  if (path.oneWay) return [along]
  return [along, toGoal ? { node: path.to, leg: section(path, end(path), position, profile) }
    : { node: path.from, leg: section(path, position, start(path), profile) }]
}

function sameEdge(from, to, profile) {
  const { path } = from
  return path && path === to.path && (!path.oneWay || from.at <= to.at) ? section(path, from, to, profile) : null
}

class MinHeap {
  data = []
  push(item) {
    const q = this.data
    let i = q.length
    q.push(item)
    for (let p; i > 0 && (p = (i - 1) >> 1, q[p].priority > item.priority); i = p) q[i] = q[p]
    q[i] = item
  }
  pop() {
    const q = this.data, result = q[0], tail = q.pop()
    if (!q.length) return result
    let i = 0
    for (let c; (c = i * 2 + 1) < q.length; i = c) {
      if (c + 1 < q.length && q[c + 1].priority < q[c].priority) c++
      if (q[c].priority >= tail.priority) break
      q[i] = q[c]
    }
    q[i] = tail
    return result
  }
}

// Reverse multi-source Dijkstra; one tree per profile, reused for all hover positions.
export function routeTree(graph, profile, goals) {
  const states = new Map(), queue = new MinHeap()
  function offer(node, state) {
    if (states.has(node) && states.get(node).seconds <= state.seconds) return
    const item = { ...state, node, priority: state.seconds }
    states.set(node, item)
    queue.push(item)
  }
  for (const { position, label } of goals) for (const { node, leg } of exits(position, profile, true)) {
    offer(node, { seconds: leg.seconds, leg, label })
  }
  let state
  while ((state = queue.pop())) {
    if (states.get(state.node) !== state) continue
    for (const { path, from, forward } of graph.incoming.get(state.node) ?? []) {
      if (!canUse(path, profile)) continue
      const seconds = state.seconds + cost(path, 1, profile)
      if (!states.has(from) || seconds < states.get(from).seconds) offer(from, { seconds, path, forward, next: state })
    }
  }
  return { states, goals, profile }
}

function combine(legs, label) {
  const shape = [], ocean = []
  let seconds = 0, metres = 0, borders = 0, roadOnly = true, bridge = false, terrain = false
  for (const leg of legs) {
    seconds += leg.seconds; metres += leg.metres; borders += leg.borders
    roadOnly &&= leg.roadOnly; bridge ||= !!leg.bridge; terrain ||= !!leg.terrain
    if (leg.ocean) ocean.push(...leg.ocean)
    for (const p of leg.shape) if (shape.at(-1)?.[0] !== p[0] || shape.at(-1)?.[1] !== p[1]) shape.push(p)
  }
  const route = { shape, seconds, metres, borders, label, roadOnly, bridge, terrain }
  if (ocean.length) route.ocean = ocean
  return route
}
export function routeFrom(position, { states, goals, profile }) {
  let best
  for (const { node, leg } of exits(position, profile)) {
    const tail = states.get(node)
    if (tail && (!best || tail.seconds + leg.seconds < best.seconds)) best = { tail, leg, seconds: tail.seconds + leg.seconds }
  }
  if (position.path) for (const goal of goals) {
    const leg = sameEdge(position, goal.position, profile)
    if (leg && (!best || leg.seconds < best.seconds)) best = { leg, seconds: leg.seconds, label: goal.label }
  }
  if (!best) return null
  const legs = [best.leg]
  let tail = best.tail
  while (tail?.next) { legs.push(whole(tail.path, tail.forward, profile)); tail = tail.next }
  if (tail) legs.push(tail.leg)
  return combine(legs, tail?.label ?? best.label)
}

function growFrom(graph, profile, sources, { estimate = () => 0, visit = () => true, inherited }) {
  const states = new Map(), queue = new MinHeap()
  const lookup = node => states.get(node) ?? inherited?.get(node)
  // Reuse complete shortest paths on the unchanged network. Seed just the
  // joins, then allow improvements to propagate back out onto the base graph.
  if (inherited) for (const node of graph.overlay.joints) {
    const state = inherited.get(node)
    if (state) queue.push(state)
  }
  function offer(node, seconds, state) {
    const item = { ...state, node, seconds, priority: seconds + estimate(node) }
    states.set(node, item)
    queue.push(item)
  }
  for (const { position, label } of sources) for (const { node, leg } of exits(position, profile)) {
    if (leg.seconds < (lookup(node)?.seconds ?? Infinity)) offer(node, leg.seconds, { leg, label })
  }
  let state
  while ((state = queue.pop())) {
    if (lookup(state.node) !== state) continue
    if (!visit(state)) break
    for (const path of graph.incident.get(state.node) ?? []) {
      const forward = path.from === state.node
      if ((!forward && path.oneWay) || !canUse(path, profile)) continue
      const node = forward ? path.to : path.from, seconds = state.seconds + cost(path, 1, profile)
      // Strict improvement also keeps equal-cost cycles from changing predecessors.
      if (seconds < (lookup(node)?.seconds ?? Infinity)) offer(node, seconds, { path, forward, prev: state })
    }
  }
  return inherited ? { get:lookup } : states
}

function finishForward(best, profile, graph, waterMasks) {
  if (!best) return null
  const legs = [best.leg]
  let state = best.state
  while (state?.prev) { legs.push(whole(state.path, state.forward, profile)); state = state.prev }
  if (state) legs.push(state.leg)
  legs.reverse()
  const masks = graph?.assumedRail ? null : waterMasks ?? graph?.terrainMasks
  return combine(masks?.size && !profile.permit ? refineLegs(legs,masks) : legs, state?.label ?? best.label)
}

// A base tree is reusable only for an additive overlay under the same costs,
// control policy and storage ownership. The caller scopes its cache to the latter.
export function routeSourceTree(graph, profile, sources, { base } = {}) {
  const byPath = new Map()
  for (const source of sources) if (source.position.path) {
    const { path } = source.position
    if (!byPath.has(path)) byPath.set(path, [])
    byPath.get(path).push(source)
  }
  const reuse = base && base.graph === graph.overlay?.base && base.profile.permit === profile.permit && rateKey(base.profile) === rateKey(profile)
  const states = growFrom(graph, profile, sources, { inherited:reuse ? base.states : null })
  return { graph, states, byPath, profile }
}

export function routeTo(position, { states, byPath, profile, graph }) {
  let best
  for (const { node, leg } of exits(position, profile, true)) {
    const state = states.get(node)
    if (state && (!best || state.seconds + leg.seconds < best.seconds)) best = { state, leg, seconds: state.seconds + leg.seconds }
  }
  for (const source of byPath.get(position.path) ?? []) {
    const leg = sameEdge(source.position, position, profile)
    if (leg && (!best || leg.seconds < best.seconds)) best = { leg, seconds: leg.seconds, label: source.label }
  }
  return finishForward(best, profile, graph)
}

const distance = ([ax, ay], [bx, by]) => Math.hypot(ax - bx, ay - by)
const rates = new WeakMap()
const rateKey = profile => JSON.stringify([profile.id, profile.borderDelay, ...['road', 'terrain', 'rail', 'water'].map(kind => profile.speed?.[kind]?.mps)])
function secondsPerUnit(graph, profile) {
  // Memoize against the parsed network and effective speeds, not just the profile's ID.
  if (!rates.has(graph)) rates.set(graph, new Map())
  const cache = rates.get(graph)
  const key = rateKey(profile)
  if (cache.has(key)) return cache.get(key)
  let rate = Infinity
  // Ignore optional territory restrictions in the bound; unrestricted travel is always optimistic.
  for (const path of graph.edges) if (speedFits(path, profile)) {
    const chord = distance(path.shape[0], path.shape.at(-1))
    if (chord > 0) rate = Math.min(rate, cost(path, 1, profile) / chord)
  }
  // Coincident edges have no displacement to bound; a displaced free edge makes the rate zero.
  const bound = Number.isFinite(rate) ? rate * (1 - 16 * Number.EPSILON) : 0
  cache.set(key, bound)
  return bound
}

export function routeBetween(graph, profile, from, to, waterMasks) {
  const direct = sameEdge(from, to, profile)
  let best = direct && { leg: direct, seconds: direct.seconds }
  if (best?.seconds === 0) return finishForward(best, profile, graph, waterMasks)

  const entries = exits(to, profile, true).map(entry => ({ ...entry, point: graph.nodes.get(entry.node) }))
  const targets = new Map(entries.map(({ node, leg }) => [node, leg]))
  const rate = secondsPerUnit(graph, profile)
  // Each whole edge costs at least rate × its chord. By the triangle inequality the
  // distance to a goal entry gives a lower bound; add the exact last partial-edge cost.
  // This doesn't assume edge metres are proportional to atlas geometry (or to its bends).
  const estimate = node => {
    const point = graph.nodes.get(node)
    let bound = Infinity
    for (const entry of entries) {
      const units = rate ? distance(point, entry.point) : 0
      bound = Math.min(bound, (Number.isFinite(units) ? rate * units : 0) + entry.leg.seconds)
    }
    return bound
  }
  const visit = state => {
    if (best && state.priority >= best.seconds) return false
    const leg = targets.get(state.node)
    if (leg && (!best || state.seconds + leg.seconds < best.seconds)) best = { state, leg, seconds: state.seconds + leg.seconds }
    return !best || state.priority < best.seconds
  }
  growFrom(graph, profile, [{ position: from }], { estimate, visit })
  return finishForward(best, profile, graph, waterMasks)
}

export function routeWaypoints(graph, profile, points) {
  const snaps = points.map(({ point, fraction }) => snapPoint(graph, point, profile, fraction))
  if (snaps.some(s => s === null)) return { issue: 'waypoint outside covered network' }
  return routeThrough(graph, profile, snaps)
}

export function routeThrough(graph, profile, snaps) {
  const legs = []
  for (let i = 1; i < snaps.length; i++) {
    // Water corridor and seaport comparisons still need the raw graph cost.
    const leg = routeBetween(graph, profile, snaps[i - 1], snaps[i], graph.waterMasks)
    if (!leg) return { issue: `no path in the supplied graph for leg ${i}` }
    legs.push(leg)
  }
  return { ...combine(legs), snaps: snaps.map(p => p.point), legs }
}

export function routeGoals(graph, profile, destinations) {
  return destinations.filter(({ node }) => graph.incident.get(node)?.some(edge => canUse(edge, profile)))
    .map(({ node, label }) => ({ position: endpoint(graph.nodes.get(node), node), label }))
}

export const formatRouteTime = seconds => {
  if (!Number.isFinite(seconds)) return '—'
  const rounded = Math.round(seconds)
  return `${Math.floor(rounded / 60)}m ${rounded % 60}s`
}
export { maxSnapMetres }
