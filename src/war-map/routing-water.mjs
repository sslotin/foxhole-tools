import { point as atlasPoint, validPoint } from './model.mjs'
import { readRoutingGraph, sourceKey } from './routing-graph.mjs'
import { vehicleOptions, vehicleProfile } from './routing-profiles.mjs'
import { borderDelay, routeBetween, routeSourceTree, routeThrough, routeTo, snapPoint } from './routing-solver.mjs'
import { clearSegment } from './routing-refine.mjs'
import { readNativeMask } from './routing-terrain.mjs'
import { oceanOverlay } from './ocean.mjs'
import { remember, retryDelay } from './routing-cache.mjs'

const directory = '/map/water-routing/'
const path = `${directory}manifest.json`
const shardVessels = ['freighter', 'barge']
const vessels = vehicleOptions(undefined,'water').filter(o => !o.disabled).map(o => o.id)
const regionName = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
// All vessels can use every local edge. Keep one local tree in metres and price the borders per vessel.
const distanceModel = { id: vessels[0], speed: { water: { mps: 1 } } }
const belongs = (id, region) => typeof id === 'string' && id.length <= 800 && id.startsWith(`${region}:`) && id.length > region.length + 1
const pointPair = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)
const atNode = (graph, node) => ({ node, point: graph.nodes.get(node) })
const samePoint = (a, b) => a?.[0] === b[0] && a?.[1] === b[1]
const mps = (graph, vessel) => vehicleProfile(graph,vessel).speed.water.mps

function waterMask(encoded, cell, atlas) {
  const { hexWidth, hexHeight } = atlas.geometry
  const xScale = 2184 / hexWidth, yScale = 1890 / hexHeight
  if (![cell?.cx, cell?.cy, xScale, yScale].every(Number.isFinite) || !(xScale > 0 && yScale > 0)) return null
  const isWet = readNativeMask(encoded, cell, atlas)
  if (!isWet) return null
  isWet.clear = (a,b) => clearSegment(a,b,isWet.open)
  const wetGap = ([x,y], [a,b]) => {
    const dx = a - x, dy = b - y
    const steps = Math.ceil(Math.hypot(dx * xScale, dy * yScale))
    if (!(steps <= 64)) return false
    for (let i = 1; i < steps; i++) if (!isWet([x + dx * i/steps, y + dy * i/steps])) return false
    return isWet([a,b])
  }
  return { isWet, wetGap }
}

function indexManifest(raw, atlas, withinAtlas, active, ocean) {
  if (raw?.schemaVersion !== 1 || raw.atlasBuild !== atlas.source.buildId || !raw.regions ||
      typeof raw.regions !== 'object' || Array.isArray(raw.regions)) return null
  const atlasIds = new Set(atlas.regions.map(r => r.id)), regions = new Map()
  const files = Object.entries(raw.regions)
  if (files.length > atlasIds.size || files.length > 64) return null
  for (const [region, file] of files) {
    if ((!active || active.has(region)) && atlasIds.has(region) && regionName.test(region) && file === `${region}.json` && file !== 'manifest.json' && file !== 'approaches.json') {
      regions.set(region, { file, portals: [] })
    }
  }
  const outgoing = new Map(), borders = []
  const index = { regions, outgoing, borders }
  // Portal data is optional for local trips. Never let a bad overlay hide a valid shard.
  if (!Array.isArray(raw.portals) || raw.portals.length > 2_048 || !Array.isArray(raw.links) || raw.links.length > 65_536) return index
  const portals = new Map(), duplicates = new Set()
  for (const portal of raw.portals.concat(ocean?.portals ?? [])) {
    const { id, region, x, y } = portal ?? {}
    if (!regions.has(region) || !belongs(id, region) || !withinAtlas([x,y])) continue
    if (portals.has(id)) duplicates.add(id)
    portals.set(id, { id, region, point: [x,y] })
  }
  for (const id of duplicates) portals.delete(id)
  for (const portal of portals.values()) {
    regions.get(portal.region).portals.push(portal)
    outgoing.set(portal, [])
  }
  const seen = new Set()
  const crossings = new Set(ocean?.links)
  for (const row of raw.links.concat(ocean?.links ?? [])) {
    const { from: a, to: b, metres, borderCrossings = 0 } = row ?? {}
    const from = portals.get(a), to = portals.get(b)
    if (!from || !to || from === to || !Number.isFinite(metres) || metres < 0 || metres > 100_000 ||
        borderCrossings !== Number(from.region !== to.region) || (!metres && (!borderCrossings || !samePoint(from.point, to.point)))) continue
    const key = JSON.stringify(a < b ? [a,b] : [b,a])
    if (seen.has(key)) continue
    seen.add(key)
    const link = { from, to, metres, borderCrossings, ocean:crossings.has(row) && row.ocean }
    outgoing.get(from).push(link); outgoing.get(to).push(link)
    if (borderCrossings) borders.push(link)
  }
  return index
}

// Crossing strips can override the ordinary wet mask up to 18 m inland.
// Leave 22 m on every face for the strip plus raster rounding on both sides.
function interior([col,row]) {
  const x = Math.abs(2*col-1092), y = Math.abs(2*row-945)
  return y < 945-22 && 1-x/1092-y/1890 > 22*Math.hypot(1/1092,1/1890)
}

function readShard(raw, region, atlas) {
  // Exact portal distances assume undirected topology with identical eligibility on every edge.
  if ((raw?.region !== undefined && raw.region !== region) || raw?.access?.length !== 0 || raw.warNumbers !== undefined ||
      !Array.isArray(raw.nodes) || raw.nodes.length > 12_000 || !Array.isArray(raw.edges) || raw.edges.length > 12_000 ||
      !['road', 'terrain', 'rail'].every(kind => raw.coverage?.[kind]?.status === 'missing') ||
      !raw.nodes.every(node => belongs(node?.id, region)) || !raw.edges.every(edge => edge?.kind === 'water' && !edge.oneWay && !edge.borderCrossings &&
        Array.isArray(edge.vehicles) && edge.vehicles.length === shardVessels.length && shardVessels.every(id => edge.vehicles.includes(id))) ||
      !shardVessels.every(id => raw.speeds?.[id]?.water) || Object.keys(raw.speeds).some(id => !shardVessels.includes(id))) return null
  const mask = waterMask(raw.wetMask, atlas.regions.find(r => r.id === region), atlas)
  if (!mask) return null
  const graph = readRoutingGraph(raw, atlas)
  graph.profiles = graph.profiles.filter(profile => vessels.includes(profile.id))
  // Only the validated native network extends eligibility, reusing the exact same edges and wet mask.
  const surface = new Set()
  for (const [id,point] of graph.nodes) {
    if (id.startsWith(`${region}:surface:`) && interior(mask.isWet.project(point))) surface.add(id)
  }
  for (const edge of graph.edges) {
    edge.vehicles = vessels
    if (edge.shape.length === 2 && surface.has(edge.from) && surface.has(edge.to)) edge.surface = region
  }
  graph.isWet = mask.isWet
  graph.snapWater = (point, profile) => {
    if (!pointPair(point) || !mask.isWet(point)) return null
    const snap = snapPoint(graph, point, profile, 1, undefined, { waterTies:true })
    return snap && mask.wetGap(point, snap.point) ? snap : null
  }
  return graph
}

function readApproaches(raw, atlas, index) {
  const byRegion = new Map()
  if (raw?.schemaVersion !== 1 || raw.atlasBuild !== atlas.source.buildId || !Array.isArray(raw.access) || raw.access.length > 5_000) return byRegion
  for (const row of raw.access) {
    if (!validPoint(row) || !index.regions.has(row.region) || row.iconType !== 52 || row.approach !== 'waterside' || !belongs(row.node, row.region)) continue
    if (!byRegion.has(row.region)) byRegion.set(row.region, new Map())
    const byKey = byRegion.get(row.region), key = sourceKey(row)
    if (!byKey.has(key)) byKey.set(key, new Set())
    byKey.get(key).add(row.node)
  }
  return byRegion
}

class MinHeap {
  data = []
  push(state) {
    const q = this.data
    let i = q.length
    q.push(state)
    for (let p; i > 0 && (p = (i - 1) >> 1, q[p].seconds > state.seconds); i = p) q[i] = q[p]
    q[i] = state
  }
  pop() {
    const q = this.data, state = q[0], last = q.pop()
    if (!q.length) return state
    let i = 0
    for (let c; (c = i * 2 + 1) < q.length; i = c) {
      if (c + 1 < q.length && q[c + 1].seconds < q[c].seconds) c++
      if (q[c].seconds >= last.seconds) break
      q[i] = q[c]
    }
    q[i] = last
    return state
  }
}

function* portalWalk(index, starts, speed, blockedRegions, blockedLinks) {
  const best = new Map(), queue = new MinHeap()
  function offer(portal, seconds, via, previous) {
    if (seconds >= (best.get(portal)?.seconds ?? Infinity)) return
    const state = { portal, seconds, via, previous }
    best.set(portal, state); queue.push(state)
  }
  for (const [portal, metres] of starts) offer(portal, metres / speed)
  let state
  while ((state = queue.pop())) {
    if (best.get(state.portal) !== state) continue
    yield state
    for (const link of index.outgoing.get(state.portal)) {
      const next = link.from === state.portal ? link.to : link.from
      if (!blockedLinks?.has(link) && !blockedRegions?.has(next.region)) {
        offer(next, state.seconds + link.metres / speed + link.borderCrossings * borderDelay, link, state)
      }
    }
  }
}

function corridor(index, starts, ends, directMetres, speed, blockedRegions, blockedLinks) {
  let cheapest = directMetres / speed, finish
  for (const state of portalWalk(index, starts, speed, blockedRegions, blockedLinks)) {
    if (state.seconds >= cheapest) break
    const total = state.seconds + (ends.get(state.portal) ?? Infinity) / speed
    if (total < cheapest) { cheapest = total; finish = state }
  }
  const links = []
  for (; finish?.via; finish = finish.previous) links.push(finish.via)
  return links.reverse()
}

const isWetNode = (graph, id) => graph.incident.get(id)?.length > 0 && graph.isWet(graph.nodes.get(id))
function watersideSnap(graph, nodes, point) {
  let best, nearest = Infinity
  for (const id of nodes) if (isWetNode(graph, id)) {
    const snap = atNode(graph, id), gap = Math.hypot(snap.point[0] - point[0], snap.point[1] - point[1])
    if (gap < nearest) { best = snap; nearest = gap }
  }
  return best
}
function hasAnchor(graph, { id, point }) {
  return samePoint(graph?.nodes.get(id), point) && isWetNode(graph, id)
}

function assemble(shards, index, approaches) {
  const first = shards.values().next().value
  const access = new Map()
  for (const [region, graph] of shards) for (const [key, ids] of approaches?.get(region) ?? []) {
    const usable = [...ids].filter(id => isWetNode(graph, id))
    if (usable.length) access.set(key, new Set(usable))
  }
  // A recovered overlay can introduce portal approaches on already cached shards.
  for (const [region, graph] of shards) for (const portal of index.regions.get(region).portals) {
    for (const edge of graph.incident.get(portal.id) ?? []) if (edge.surface) delete edge.surface
  }
  // Only final waypoint routes may use these masks, never local portal trees.
  const waterMasks = new Map(Array.from(shards, ([region,graph]) => [region,graph.isWet]))
  if (shards.size === 1) return { ...first, access, waterRegions: shards, waterMasks }
  const nodes = new Map(), incident = new Map(), incoming = new Map(), cells = new Map(), edges = [], wide = []
  for (const graph of shards.values()) {
    for (const [id, point] of graph.nodes) nodes.set(id, point)
    for (const [id, paths] of graph.incident) incident.set(id, paths)
    for (const [id, arcs] of graph.incoming) incoming.set(id, arcs)
    for (const [cell, pieces] of graph.cells) {
      if (cells.has(cell)) cells.set(cell, [...cells.get(cell), ...pieces])
      else cells.set(cell, pieces)
    }
    for (const edge of graph.edges) edges.push(edge)
    for (const piece of graph.wide) wide.push(piece)
  }
  for (const link of index.borders) {
    if (!hasAnchor(shards.get(link.from.region), link.from) || !hasAnchor(shards.get(link.to.region), link.to)) continue
    const { from: { id: from }, to: { id: to }, metres } = link
    const a = nodes.get(from), b = nodes.get(to), length = Math.hypot(a[0] - b[0], a[1] - b[1])
    const edge = { from, to, kind: 'water', metres, borderCrossings: 1, oneWay: false, vehicles: vessels,
      shape: link.ocean ? [a,link.ocean.depart,link.ocean.arrive,b] : [a,b], length, lengths: [0,length], ocean:link.ocean?.names }
    edges.push(edge)
    incident.set(from, [...incident.get(from), edge]); incident.set(to, [...incident.get(to), edge])
    incoming.set(to, [...incoming.get(to), { path: edge, from, forward: true }])
    incoming.set(from, [...incoming.get(from), { path: edge, from: to, forward: false }])
    // The local geometry already indexes both endpoints. Adding these atomic edges to
    // picking could make an ordinary seam click ambiguous, or snap across the border.
  }
  const { isWet: _isWet, snapWater: _snapWater, ...metadata } = first
  return { ...metadata, nodes, incident, incoming, cells, edges, wide, access, waterRegions: shards, waterMasks }
}

export function createWaterRouting(atlas, json, active) {
  const withinAtlas = p => pointPair(p) && p[0] >= 0 && p[1] >= 0 && p[0] <= atlas.geometry.width && p[1] <= atlas.geometry.height
  const get = path => Promise.resolve().then(() => json(path))
  const indexes = new Map()
  const cachedShards = new Map(), loading = new Map(), failed = new Map(), networks = new Map(), trees = []
  const checkedTransit = new WeakMap()
  function load(region, index) {
    if (cachedShards.has(region)) {
      const graph = cachedShards.get(region)
      cachedShards.delete(region); cachedShards.set(region, graph)
      return graph
    }
    for (const { graph } of networks.values()) {
      const existing = graph.waterRegions.get(region)
      if (existing) return existing
    }
    if (loading.has(region)) return loading.get(region)
    if (failed.has(region) && Date.now() - failed.get(region) < retryDelay) return null
    const { file } = index.regions.get(region)
    const task = get(directory + file).then(raw => readShard(raw, region, atlas)).catch(() => null).then(graph => {
      loading.delete(region)
      if (graph) {
        failed.delete(region)
        cachedShards.set(region, graph)
        if (cachedShards.size > 8) cachedShards.delete(cachedShards.keys().next().value)
      } else failed.set(region, Date.now())
      return graph
    })
    loading.set(region, task)
    return task
  }
  function forward(graph, snap) {
    const i = trees.findIndex(t => t.graph === graph && t.snap.node === snap.node && t.snap.path === snap.path && t.snap.at === snap.at)
    const entry = i < 0 ? { graph, snap, tree: routeSourceTree(graph, distanceModel, [{ position: snap }]) } : trees.splice(i, 1)[0]
    trees.push(entry)
    if (trees.length > 4) trees.shift()
    return entry.tree
  }
  function exactTransit(graph, link) {
    if (!checkedTransit.has(graph)) checkedTransit.set(graph, new Map())
    const cache = checkedTransit.get(graph)
    if (!cache.has(link)) {
      const actual = forward(graph, atNode(graph, link.from.id)).states.get(link.to.id)?.seconds ?? Infinity
      cache.set(link, Math.abs(actual - link.metres) < 1e-6)
    }
    return cache.get(link)
  }
  const ocean = atlas.regions.some(r => r.id === 'OarbreakerHex')
  let fallback, complete
  async function getIndex() {
    if (complete !== undefined) return complete
    const [raw, overlay] = await Promise.all([
      remember(indexes, path, () => get(path)),
      ocean && remember(indexes, 'ocean', () => get('/map/ocean.json').then(data => oceanOverlay(data, atlas, active))),
    ])
    if (complete !== undefined) return complete
    if (raw === undefined) return null
    // Only a failed read (not a validated absence) leaves the overlay retryable.
    if (overlay === undefined) return fallback ??= indexManifest(raw, atlas, withinAtlas, active)
    complete = indexManifest(raw, atlas, withinAtlas, active, overlay)
    indexes.delete(path); indexes.delete('ocean')
    fallback = undefined
    return complete
  }
  const coversRegion = async region => (await getIndex())?.regions.has(region) ?? false
  const approachesFor = async index => await remember(indexes, 'approaches', () => get(`${directory}approaches.json`)
    .then(raw => readApproaches(raw, atlas, index))) ?? new Map()
  function localSeeds(index, region, graph, tree) {
    const seeds = new Map()
    for (const portal of index.regions.get(region).portals) {
      const metres = tree.states.get(portal.id)?.seconds
      if (metres !== undefined && hasAnchor(graph, portal)) seeds.set(portal, metres)
    }
    return seeds
  }
  async function forTrip(points, vesselId) {
    if (!Array.isArray(points) || !points.length || points.length > 12 || points.some(p => !p || typeof p.region !== 'string' ||
      !withinAtlas(p.point) || (p.storage && (p.storage.iconType !== 52 || p.storage.flags & 20 || !validPoint(p.storage))))) return null
    const index = await getIndex()
    if (!index || points.some(p => !index.regions.has(p.region))) return null
    const ids = [...new Set(points.map(p => p.region))].sort()
    const shards = new Map(await Promise.all(ids.map(async id => [id, await load(id, index)])))
    const first = shards.get(ids[0])
    const compatible = graph => graph && vessels.every(id => mps(graph, id) === mps(first, id))
    if (!first || ![...shards.values()].every(compatible)) return null
    const approaches = points.some(p => p.storage) ? await approachesFor(index) : null
    const positions = points.map(({ point, region, storage }) => {
      const graph = shards.get(region)
      if (!storage) return graph.snapWater(point, distanceModel)
      return watersideSnap(graph, approaches.get(region)?.get(sourceKey({ ...storage, region })) ?? [], point)
    })
    if (positions.some(p => !p)) return null
    const blockedRegions = new Set(), blockedLinks = new Set(), loaded = new Map(shards), data = new Map()
    const getGraph = async id => {
      if (!loaded.has(id)) loaded.set(id, await load(id, index))
      return loaded.get(id)
    }
    function local(i) {
      if (data.has(i)) return data.get(i)
      const { region } = points[i], graph = shards.get(region), tree = forward(graph, positions[i])
      const result = { tree, seeds:localSeeds(index, region, graph, tree) }
      data.set(i, result)
      return result
    }
    for (let i = 1; i < points.length; i++) {
      const a = points[i-1].region, b = points[i].region
      if (!index.regions.get(a).portals.length || !index.regions.get(b).portals.length) continue
      const from = local(i-1), to = local(i)
      if (!from.seeds.size || !to.seeds.size) continue
      const direct = a === b ? (routeTo(positions[i], from.tree)?.metres ?? Infinity) : Infinity
      // Committed routes retain the union of relevant shards for later vehicle
      // switches. Previews only need the selected vessel's corridor.
      const speeds = new Set((vesselId ? [vesselId] : vessels).map(id => mps(first,id)))
      for (const speed of speeds) {
        // Retry only when an actually selected corridor proves stale or is unavailable.
        for (let attempt = 0; attempt < 8; attempt++) {
          const links = corridor(index, from.seeds, to.seeds, direct, speed, blockedRegions, blockedLinks)
          if (!links.length) break
          const needed = [...new Set(links.flatMap(link => [link.from.region, link.to.region]))]
          await Promise.all(needed.map(getGraph))
          for (const id of needed) if (!compatible(loaded.get(id))) blockedRegions.add(id)
          if (needed.some(id => blockedRegions.has(id))) continue
          let valid = true
          for (const link of links) {
            const ga = loaded.get(link.from.region), gb = loaded.get(link.to.region)
            if (hasAnchor(ga, link.from) && hasAnchor(gb, link.to) && (link.borderCrossings || exactTransit(ga, link))) continue
            blockedLinks.add(link); valid = false
          }
          if (!valid) continue
          for (const id of needed) shards.set(id, loaded.get(id))
          break
        }
      }
    }
    // Cache by selected shard set, not unbounded cursor coordinates. Local graphs retain
    // their own indexes so the final A* uses exactly the same regional snaps as the overlay.
    const ordered = [...shards].sort(([a],[b]) => a.localeCompare(b))
    const key = JSON.stringify([index === complete, !!approaches, ...ordered.map(([id]) => id)])
    let candidate = networks.get(key)
    if (!candidate || !ordered.every(([id, graph]) => candidate.graph.waterRegions.get(id) === graph)) {
      candidate = { path, mode: 'water', graph: assemble(new Map(ordered), index, approaches) }
    }
    networks.delete(key); networks.set(key, candidate)
    if (networks.size > 4) networks.delete(networks.keys().next().value)
    return candidate
  }
  async function fromSeaports(target, rows, teams, stale = () => false, vesselId = 'freighter') {
    if (!withinAtlas(target.point)) return null
    const index = await getIndex()
    if (!index?.regions.has(target.region) || stale()) return null
    const localGraph = await load(target.region, index)
    const end = localGraph?.snapWater(target.point, distanceModel)
    if (!end || stale()) return null
    const access = await approachesFor(index)
    if (stale()) return null
    const seeds = localSeeds(index, target.region, localGraph, forward(localGraph, end))
    const reachable = new Map([[target.region, 0]])
    // The undirected time to the first portal bounds every port in its region.
    for (const { portal, seconds } of portalWalk(index, seeds, mps(localGraph,vesselId))) {
      if (!reachable.has(portal.region)) reachable.set(portal.region, seconds)
    }
    let best
    const groups = rows.filter(r => reachable.has(r.id) && access.has(r.id))
      .sort((a,b) => reachable.get(a.id) - reachable.get(b.id))
    for (const region of groups) for (const storage of region.sites) {
      if (stale()) return null
      if (storage.iconType !== 52 || storage.flags & 20 || !teams.includes(storage.teamId) ||
          reachable.get(region.id) >= (best?.seconds ?? Infinity)) continue
      const key = sourceKey({ ...storage, region:region.id })
      if (!access.get(region.id).has(key)) continue
      const cell = atlas.regions.find(r => r.id === region.id)
      const start = { region:region.id, point:atlasPoint(cell,storage,atlas.geometry.hexRadius), storage }
      const candidate = await forTrip([start,target], vesselId)
      if (!candidate || stale()) continue
      const { graph } = candidate
      const from = watersideSnap(graph.waterRegions.get(region.id), graph.access.get(key) ?? [], start.point)
      if (!from) continue
      const profile = vehicleProfile(graph, vesselId)
      const to = graph.waterRegions.get(target.region).snapWater(target.point,profile)
      if (!to) continue
      // Compare only graph times against portal bounds. Refine the winner once.
      const route = routeBetween(graph,profile,from,to)
      if (!route || route.seconds >= (best?.seconds ?? Infinity)) continue
      best = { graph, profile, from, to, seconds:route.seconds, label:`${storage.name || 'seaport'} (waterside stop) · ${region.name}` }
    }
    if (stale()) return null
    if (!best) return []
    const { graph, profile, from, to, label } = best
    const route = routeThrough(graph,profile,[from,to])
    route.label = label
    return [{ route, profile, point:to.point }]
  }
  async function stopKeys() {
    const index = await getIndex()
    if (!index) return new Set()
    const access = await approachesFor(index)
    return new Set([...access.values()].flatMap(stops => [...stops.keys()]))
  }
  return { forTrip, coversRegion, fromSeaports, stopKeys }
}
