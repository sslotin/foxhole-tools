import { readRoutingGraph } from './routing-graph.mjs'
import { readTerrainOverlay, readTerrainTransit, withTerrain } from './routing-terrain.mjs'
import { railPath, readRailTransit } from './routing-rail.mjs'
import { createWaterRouting } from './routing-water.mjs'
import { remember, retryDelay } from './routing-cache.mjs'

const travelKinds = ['land', 'water']
const travelName = /^[a-z][a-z0-9-]{0,40}\.json$/
const roadName = /^[a-zA-Z0-9]+$/
const maxCachedGraphs = 8
const worldPath = '/map/road-world/graph.json'
const terrainPath = '/map/terrain-routing/manifest.json'
const bridgesPath = '/map/bridges/manifest.json'

const undirectedKey = (a,b) => JSON.stringify(a < b ? [a,b] : [b,a])
function withoutBlockedEdges(raw, evidence, path) {
  const file = path.split('/').at(-1)
  const pilot = path.startsWith('/map/travel/') ? evidence?.pilotExclusions?.[file] : null
  const exact = evidence?.roadExclusions
  const keys = pairs => new Set(Array.isArray(pairs) && pairs.length <= 20_000 ? pairs.flatMap(row =>
    typeof row?.from === 'string' && typeof row.to === 'string' ? [undirectedKey(row.from,row.to)] : []) : [])
  const roads = keys(exact), local = keys(pilot)
  if (!roads.size && !local.size) return raw
  const region = path.startsWith('/map/roads/') ? file.slice(0,-5) : null
  const id = node => region ? `${region}:road:${node}` : node
  const edges = raw.edges.filter(e => (e.kind !== 'road' || !roads.has(undirectedKey(id(e.from),id(e.to)))) &&
    !local.has(undirectedKey(e.from,e.to)))
  if (edges.length === raw.edges.length) return raw
  const incident = new Set(edges.flatMap(e => [e.from,e.to]))
  return { ...raw, edges, access:raw.access.filter(a => incident.has(a.node)) }
}

function bridgeRoads(raw, manifest, local) {
  if (manifest?.schemaVersion !== 1 || manifest.atlasBuild !== raw.atlasBuild ||
      !Array.isArray(manifest.edges) || manifest.edges.length > 500) return null
  const ids = new Set(raw.nodes.map(n => n.id))
  const extra = []
  for (const { from, to, kind, metres, via } of manifest.edges) {
    if (local && (!ids.has(from) || !ids.has(to))) continue
    if (kind !== 'road' || !ids.has(from) || !ids.has(to) || !Number.isFinite(metres) || metres < 1 || metres > 300) return null
    extra.push({ from, to, kind, metres, via, bridge: true })
  }
  if (!extra.length) return null
  const road = raw.coverage.road
  return { ...raw, edges: [...raw.edges, ...extra], coverage: { ...raw.coverage, road: {
    ...road, note: `${road.note} Includes modeled intact/closed authored bridge decks.`,
  } } }
}

// These indexes describe independent networks, not parts that can be joined at matching coordinates.
export function bundledRouting(atlas, fetcher = globalThis.fetch, active) {
  const abort = new AbortController(), cache = new Map(), pending = new Map(), failed = new Map()
  const regions = new Set(atlas.regions.map(({ id }) => id))
  async function json(path) {
    abort.signal.throwIfAborted()
    const response = await fetcher(path, { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(6000)]) })
    abort.signal.throwIfAborted()
    if (!response.ok) throw new Error(`Routing data unavailable: ${response.status}`)
    return response.json()
  }
  const water = createWaterRouting(atlas, json, active)
  const assets = new Map(), terrainCache = new WeakMap(), combined = new WeakMap(), transit = new WeakMap()
  const matchesAtlas = raw => raw?.schemaVersion === 1 && raw.atlasBuild === atlas.source.buildId
  const asset = (path, read = raw => raw) => remember(assets, path, () => json(path).then(read))
  const terrainIndex = () => asset(terrainPath, raw => matchesAtlas(raw) ? raw : null)
  const worldIndex = () => asset('/map/road-world/manifest.json', raw => matchesAtlas(raw) &&
    Array.isArray(raw.regions) && raw.regions.length <= regions.size && raw.regions.every(id => regions.has(id)) ? new Set(raw.regions) : null)
  async function load(path) {
    if (abort.signal.aborted) return null
    if (pending.has(path)) return pending.get(path)
    const entry = cache.get(path), retry = entry?.retry
    const retryEvidence = retry?.evidence && terrainIndex()
    const retryBridges = retry?.bridges && asset(bridgesPath)
    if (entry) {
      cache.delete(path); cache.set(path, entry)
      if (!retry || (retryEvidence === retry.evidence && retryBridges === retry.bridges)) return entry.graph
    }
    if (failed.has(path) && Date.now() - failed.get(path) < retryDelay) return null
    const task = (retry ? Promise.resolve(retry.raw) : json(path)).then(async raw => {
      const local = path.startsWith('/map/travel/') && raw?.coverage?.road?.status === 'partial'
      const bridges = retryBridges ?? (path === worldPath || local ? asset(bridgesPath) : null)
      const evidence = retryEvidence ?? (raw?.coverage?.road?.status !== 'missing' ? terrainIndex() : null)
      const [overlay, blocked] = await Promise.all([bridges, evidence])
      if (abort.signal.aborted) return null
      let graph, used, merged = retry?.merged
      const parse = data => {
        used = withoutBlockedEdges(data, blocked, path)
        return used === retry?.used ? entry.graph : readRoutingGraph(used, atlas)
      }
      // Overlay endpoints carry the original native control-point identity, not proximity joins.
      try {
        if (overlay && !merged) merged = bridgeRoads(raw, overlay, local)
        if (merged) graph = parse(merged)
      } catch { /* Missing/stale optional evidence must not hide the rest of the road network. */ }
      graph ??= parse(raw)
      // Retain source data only while evidence is unavailable. A recovered manifest
      // that does not change this graph leaves its identity and base trees intact.
      const incomplete = blocked === undefined || overlay === undefined
      cache.set(path, { graph, retry:incomplete ? { raw, evidence, bridges, used, merged } : null })
      failed.delete(path)
      if (cache.size > maxCachedGraphs) cache.delete(cache.keys().next().value)
      return graph
    }).catch(() => {
      cache.delete(path)
      if (!abort.signal.aborted) failed.set(path, Date.now())
      return null
    }).finally(() => pending.delete(path))
    pending.set(path, task)
    return task
  }
  async function forRegion(id, warNumber) {
    if (!regions.has(id) || abort.signal.aborted) return []
    const [roads, travel] = await Promise.all([
      asset('/map/roads/manifest.json'),
      asset('/map/travel/manifest.json', raw => matchesAtlas(raw) ? raw.regions ?? null : null),
    ])
    const candidates = await Promise.all(travelKinds.map(async mode => {
      const get = async path => {
        const graph = await load(path)
        return graph && (!graph.warNumbers || graph.warNumbers.includes(warNumber)) ? { path, mode, graph } : null
      }
      const file = travel?.[id]?.[mode]
      if (typeof file === 'string' && travelName.test(file)) {
        const pilot = await get(`/map/travel/${file}`)
        if (pilot) return pilot
      }
      if (mode === 'land' && roadName.test(id) && Number.isSafeInteger(roads?.[id]) && roads[id] > 0) {
        return get(`/map/roads/${id}.json`)
      }
      return null
    }))
    return abort.signal.aborted ? [] : candidates.filter(Boolean)
  }
  async function roadWorld(warNumber) {
    const graph = await load(worldPath)
    return !abort.signal.aborted && graph && (!graph.warNumbers || graph.warNumbers.includes(warNumber))
      ? { path: worldPath, graph, mode: 'land' } : null
  }
  async function forRoadWorld(ids, warNumber) {
    if (abort.signal.aborted) return null
    const index = await worldIndex()
    return index && ids.every(id => index.has(id)) ? roadWorld(warNumber) : null
  }
  function terrainShard(id, world) {
    if (!terrainCache.has(world)) terrainCache.set(world, new Map())
    return remember(terrainCache.get(world), id, () =>
      json(`/map/terrain-routing/${id}.json`).then(raw => readTerrainOverlay(raw, id, atlas, world)), 16)
  }
  async function terrainBase(world) {
    if (!transit.has(world)) transit.set(world, { reads:new Map() })
    const entry = transit.get(world)
    const path = '/map/terrain-routing/transit.json'
    const [through, access] = await Promise.all([
      remember(entry.reads, path, () => json(path).then(raw => readTerrainTransit(raw, atlas, world))),
      asset('/map/terrain-routing/approaches.json', raw => matchesAtlas(raw) ? raw.access ?? null : null),
    ])
    if (!entry.base || entry.through !== through || entry.base.access !== access) {
      entry.through = through
      entry.base = { graph:through ? withTerrain(world,[through],access) : world, access }
    }
    return entry.base
  }
  async function mapNetworks(id, warNumber, routeRegions) {
    const terrainIds = terrainIndex().then(index => [...new Set(routeRegions)]
      .filter(r => regions.has(r) && roadName.test(r) && index?.regions?.[r] === `${r}.json`).sort())
    const index = await worldIndex()
    // An indexed road region can start loading without waiting for terrain.
    // Terrain-only hexes need a verified overlay entry instead.
    if (!index || (!index.has(id) && !(await terrainIds).length)) return []
    const [world, ids] = await Promise.all([roadWorld(warNumber), terrainIds])
    if (!world || abort.signal.aborted) return []
    if (!ids.length) return [world]
    if (!combined.has(world.graph)) combined.set(world.graph, new Map())
    const cache = combined.get(world.graph), key = ids.join(',')
    const previous = cache.get(key)
    const [overlays, base, rail] = await Promise.all([
      Promise.all(ids.map((r,i) => previous?.overlays[i] !== undefined ? previous.overlays[i] : terrainShard(r, world.graph))),
      terrainBase(world.graph),
      asset(railPath, raw => readRailTransit(raw,atlas)),
    ])
    if (abort.signal.aborted) return []
    let entry = cache.get(key)
    if (!entry || entry.base !== base || entry.rail !== rail || overlays.some((shard,i) => shard !== entry.overlays[i])) {
      const active = overlays.filter(Boolean)
      // A stale transit asset must not move existing grid vertices or bypass their masks.
      const compatible = active.length === ids.length && active.every(s => {
        for (const id of s.newIds) {
          const p = base.graph.nodes.get(id), q = s.nodes.get(id)
          if (p && (p[0] !== q[0] || p[1] !== q[1])) return false
        }
        return true
      })
      const networks = [{ ...world, graph:withTerrain(compatible ? base.graph : world.graph, active, base.access) }]
      if (rail && active.length === ids.length) {
        try { networks.unshift({ mode:'rail', path:railPath, graph:rail(active) }) }
        catch { /* A stale optional rail grid must not suppress the land graph. */ }
      }
      entry = { overlays, base, rail, networks }
    }
    cache.delete(key); cache.set(key,entry)
    if (cache.size > 6) cache.delete(cache.keys().next().value)
    return entry.networks
  }
  async function forMapRegion(id, warNumber, routeRegions = [id]) {
    if (abort.signal.aborted) return []
    const [local, world] = await Promise.all([forRegion(id, warNumber), mapNetworks(id, warNumber, routeRegions)])
    return abort.signal.aborted ? [] : [...local, ...world]
  }
  return { forRegion, forMapRegion, forRoadWorld, forWaterTrip:water.forTrip, hasWaterCoverage:water.coversRegion,
    fromSeaports:water.fromSeaports, waterStopKeys:water.stopKeys,
    dispose: () => { abort.abort(); cache.clear(); failed.clear(); assets.clear() } }
}
