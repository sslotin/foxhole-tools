import { readRoutingGraph, sourceKey, storageTypes } from './routing-graph.mjs'
import { clearSegment } from './routing-refine.mjs'
import { validPoint } from './model.mjs'

const ground = { status:'partial', note:'Approximate native dry-ground grid; no live collision or obstacles.' }
const loadedGround = { mps:3.46, source:'100%-encumbered Dunne, Foxhole Wiki rev 138672', quality:'estimate' }
const maskWidth = 1093, maskHeight = 946, maskBytes = Math.ceil(maskWidth * maskHeight / 8)

export function readNativeMask(raw, region, atlas) {
  if (typeof raw !== 'string' || raw.length !== Math.ceil(maskBytes / 3) * 4) return null
  const bytes = atob(raw)
  if (bytes.length !== maskBytes) return null
  const { cx,cy } = region, { hexWidth,hexHeight } = atlas.geometry
  // Atlas graph coordinates are rounded to 5 decimals, so exact native half-pixel
  // ties can drift by up to 0.00003 raster pixels on conversion back to metres.
  const roundEven = n => {
    const lower = Math.floor(n)
    return Math.abs(n - lower - .5) <= .00005 ? lower + (lower % 2 !== 0 ? 1 : 0) : Math.round(n)
  }
  const project = ([x,y]) => [((x-cx)*2184/hexWidth + 1092)/2, ((y-cy)*1890/hexHeight + 945)/2]
  const open = (col,row) => {
    if (col < 0 || col >= maskWidth || row < 0 || row >= maskHeight) return false
    const i = row * maskWidth + col
    return !!(bytes.charCodeAt(i >> 3) & (1 << (i & 7)))
  }
  const test = point => {
    const [x,y] = project(point)
    return open(roundEven(x),roundEven(y))
  }
  return Object.assign(test,{ project,open })
}

function markSurface(graph) {
  for (const path of graph.edges) {
    const region = path.from.split(':')[0], prefix = `${region}:surface:`
    if (path.kind === 'terrain' && path.shape.length === 2 && !path.oneWay && !path.borderCrossings &&
        !path.vehicles && path.from.startsWith(prefix) && path.to.startsWith(prefix)) path.surface = region
  }
}

export function readTerrainOverlay(raw, region, atlas, world) {
  if (raw?.schemaVersion !== 1 || raw.atlasBuild !== atlas.source.buildId || raw.region !== region ||
      !Array.isArray(raw.nodes) || !Array.isArray(raw.edges) || raw.nodes.length > 3_000 || raw.edges.length > 14_000 || !raw.edges.length) return null
  const gridPrefix = `${region}:surface:`, roadPrefix = `${region}:road:`
  const added = new Set(), shared = new Map()
  for (const n of raw.nodes) {
    if (typeof n.id !== 'string' || !n.id.startsWith(gridPrefix) || added.has(n.id) || world.nodes.has(n.id)) return null
    added.add(n.id)
  }
  const seen = new Set()
  for (const edge of raw.edges) {
    if (edge.kind !== 'terrain' || edge.oneWay || edge.borderCrossings || edge.vehicles || edge.via?.length ||
        edge.metres < .01 || edge.metres > 100 || !(added.has(edge.from) || added.has(edge.to))) return null
    const pair = JSON.stringify([edge.from,edge.to].sort())
    if (seen.has(pair)) return null
    seen.add(pair)
    for (const id of [edge.from, edge.to]) if (!added.has(id) && !shared.has(id)) {
      const p = typeof id === 'string' && id.startsWith(roadPrefix) && world.nodes.get(id)
      if (!p) return null
      shared.set(id, { id,x:p[0],y:p[1] })
    }
  }
  const overlay = readRoutingGraph({ schemaVersion:1, atlasBuild:raw.atlasBuild, source:world.source,
    coverage:{ ...world.coverage, terrain:ground }, nodes:[...raw.nodes,...shared.values()],
    edges:raw.edges.map(({ from,to,metres }) => ({ from,to,metres,kind:'terrain' })), access:[],
  }, atlas)
  markSurface(overlay)
  const cell = atlas.regions.find(r => r.id === region)
  const isBlocked = cell ? readNativeMask(raw.blockedMask, cell, atlas) : null
  const isDry = cell ? readNativeMask(raw.dryMask, cell, atlas) : null
  if (isDry && (raw.blockedMask === undefined || isBlocked)) {
    const open = (x,y) => isDry.open(x,y) && !isBlocked?.open(x,y)
    isDry.clear = (a,b) => clearSegment(a,b,open)
  }
  return { ...overlay, newIds:added, region, isBlocked, isDry }
}

// Transit is an exact subset of the full grids plus the surveyed inter-region,
// fine-grid and quay connectors. It keeps remote stops and through routes usable
// without parsing all 53 full overlays. Never merge by coordinate proximity.
export function readTerrainTransit(raw, atlas, world) {
  if (raw?.schemaVersion !== 1 || raw.atlasBuild !== atlas.source.buildId ||
      !Array.isArray(raw.nodes) || !Array.isArray(raw.edges) || raw.nodes.length > 30000 || raw.edges.length > 40000) return null
  const regions = new Set(atlas.regions.map(r => r.id)), added = new Set(), shared = new Map()
  for (const node of raw.nodes) {
    const id = node?.id
    if (typeof id !== 'string' || added.has(id) || !regions.has(id.split(':')[0]) || !/^[^:]+:(?:(?:surface|frontage):-?\d+,-?\d+|deck:\w+:[01])$/.test(id) || world.nodes.has(id)) return null
    added.add(id)
  }
  for (const edge of raw.edges) {
    if (!edge || edge.oneWay || edge.vehicles || !Number.isFinite(edge.metres) || edge.metres <= 0 || edge.metres > 300 ||
        typeof edge.from !== 'string' || typeof edge.to !== 'string' || edge.from === edge.to) return null
    const crossing = edge.from.split(':')[0] !== edge.to.split(':')[0]
    if ((edge.borderCrossings ?? 0) !== Number(crossing) ||
        crossing && !(edge.from.includes(':surface:') && edge.to.includes(':surface:'))) return null
    if (edge.bridge) {
      if (edge.kind !== 'road' || crossing) return null
      // Only a surveyed structure can join two existing roads without a grid vertex.
      if (edge.structure === 'platform' || edge.structure === 'ramp') {
        if (!edge.from.includes(':road:') || !edge.to.includes(':road:') || edge.metres > 80) return null
      } else if (edge.structure === 'dam') {
        if (!edge.from.includes(':deck:') || !edge.to.includes(':road:') || edge.metres > 120) return null
      } else if (edge.structure !== undefined || !edge.from.includes(':deck:') || edge.from.slice(0,-1) !== edge.to.slice(0,-1)) return null
    } else if (edge.kind !== 'terrain' || edge.structure !== undefined || !(added.has(edge.from) || added.has(edge.to))) return null
    for (const id of [edge.from,edge.to]) if (!added.has(id) && !shared.has(id)) {
      const p = world.nodes.get(id)
      if (!p || !id.includes(':road:')) return null
      shared.set(id, { id,x:p[0],y:p[1] })
    }
  }
  const graph = readRoutingGraph({ schemaVersion:1, atlasBuild:raw.atlasBuild, source:world.source,
    coverage:{ ...world.coverage, terrain:ground }, nodes:[...raw.nodes,...shared.values()], edges:raw.edges, access:[] }, atlas)
  markSurface(graph)
  return { ...graph, newIds:added }
}

// Keep per-region spatial indexes instead of rebuilding the whole world on each pointer move.
function layeredArrays(getBase, delta) {
  return { get(key) {
    const base = getBase.get(key), extra = delta.get(key)
    return base?.length && extra?.length ? base.concat(extra) : extra ?? base
  } }
}
function mergeItems(shards, key) {
  const map = new Map()
  for (const shard of shards) for (const [k,v] of shard[key]) if (v.length) {
    if (map.has(k)) map.get(k).push(...v)
    else map.set(k,[...v])
  }
  return map
}

export function withTerrain(world, shards, approaches) {
  if (!shards.length) return world
  const added = new Map()
  for (const shard of shards) for (const id of shard.newIds) added.set(id, shard.nodes.get(id))
  const access = new Map(world.access), groundside = new Map(world.groundside), stopGaps = new Map(world.stopGaps)
  if (Array.isArray(approaches) && approaches.length <= 1_000) for (const row of approaches) {
    if (row.approach !== 'groundside' || !Object.hasOwn(storageTypes,row.iconType) || !validPoint(row) ||
        typeof row.node !== 'string' || !added.has(row.node) ||
        !(row.node.startsWith(`${row.region}:surface:`) || row.node.startsWith(`${row.region}:frontage:`))) continue
    const key = sourceKey(row)
    access.set(key,new Set([...(access.get(key) ?? []),row.node]))
    groundside.set(key,new Set([...(groundside.get(key) ?? []),row.node]))
    if (Number.isFinite(row.gapMetres) && row.gapMetres > 0) stopGaps.set(row.node,row.gapMetres)
  }
  const incident = mergeItems(shards,'incident')
  // Endpoint shards only add edges. A path from the shared transit graph can
  // first use one of those edges only at a vertex present in both graphs.
  const overlay = shards.some(s => s.region)
    ? { base:world, joints:[...incident.keys()].filter(id => world.nodes.get(id)) } : null
  return { ...world, access, groundside, stopGaps, overlay,
    coverage:world.assumedRail ? world.coverage : { ...world.coverage, terrain:ground },
    terrainMasks:new Map(shards.filter(s => s.isDry).map(s => [s.region,s.isDry])),
    blockedMasks:new Map(shards.filter(s => s.isBlocked).map(s => [s.region,s.isBlocked])),
    nodes:{ get: id => world.nodes.get(id) ?? added.get(id), *[Symbol.iterator]() { yield* world.nodes; for (const pair of added) if (!world.nodes.get(pair[0])) yield pair } },
    edges:[...world.edges,...shards.flatMap(s => s.edges)], wide:[...world.wide,...shards.flatMap(s => s.wide)],
    incident:layeredArrays(world.incident, incident),
    incoming:layeredArrays(world.incoming, mergeItems(shards,'incoming')),
    cells:layeredArrays(world.cells, mergeItems(shards,'cells')),
    profiles:world.assumedRail ? world.profiles : world.profiles.map(p => p.id === 'truck-loaded' ? { ...p, speed:{ ...p.speed, terrain:loadedGround } } : p),
  }
}
