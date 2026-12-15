import { readRoutingGraph } from './routing-graph.mjs'
import { withTerrain } from './routing-terrain.mjs'

export const railPath = '/map/terrain-routing/rail-transit.json'
const gauges = ['big-train-forward','small-train-forward','small-train-reverse']
const missing = { status:'missing', note:'Independent assumed-rail graph' }
const coverage = { road:missing, terrain:missing, water:missing,
  rail:{ status:'partial', note:'Assumed-built rail on sampled dry ground and surveyed railway bridges' } }
const source = { label:'Assumed rail', reference:'U68 native track limits, heightfields and train bridges', terms:'Approximate planning only' }
const compile = (data,atlas) => readRoutingGraph({ schemaVersion:1, atlasBuild:atlas.source.buildId, source, coverage,
  access:[], ...data }, atlas, { assumedRail:true })
const pair = (a,b) => a < b ? `${a}/${b}` : `${b}/${a}`

// map-rail-ground.py: four outgoing undirected 40 m grid directions per
// lattice point, low bit first. Only test actual edges of the loaded shard.
function allowed(mask, a, b) {
  if (!a || !b) return false
  let [x,y] = a, [u,v] = b
  if (x > u || x === u && y > v) { [x,u] = [u,x]; [y,v] = [v,y] }
  const dx = u-x, dy = v-y
  if (!(dx === 0 && dy === 1 || dx === 1 && Math.abs(dy) <= 1)) return false
  const bit = ((x+27)*47+y+23)*4 + (dx ? 2+dy : 0)
  return !!(mask.charCodeAt(bit >> 3) & (1 << (bit & 7)))
}

function railShard(shard, mask, base, atlas) {
  const positions = new Map(), nodes = []
  for (const id of shard.newIds) {
    const [x,y] = shard.nodes.get(id), other = base.nodes.get(id)
    if (other && (other[0] !== x || other[1] !== y)) throw Error('rail grid position mismatch')
    const [u,v] = id.split(':')[2].split(',').map(Number)
    if (u % 40 || v % 40 || Math.abs(u) > 1080 || Math.abs(v) > 920) throw Error('bad rail grid coordinate')
    positions.set(id,[u/40,v/40]); nodes.push({ id,x,y })
  }
  const edges = []
  for (const { from,to,metres } of shard.edges) {
    if (!allowed(mask,positions.get(from),positions.get(to)) || base.pairs.has(pair(from,to))) continue
    edges.push({ from,to,kind:'rail',vehicles:gauges,metres })
  }
  return { ...shard, ...(edges.length ? compile({nodes,edges},atlas) :
    { edges:[], wide:[], cells:new Map(), incoming:new Map(), incident:new Map() }) }
}

// Only the internal estimator can be war-independent. An imported rail graph
// still has to declare a specific war and explicit vehicle permissions.
export function readRailTransit(raw, atlas) {
  if (raw?.schemaVersion !== 1 || raw.atlasBuild !== atlas.source.buildId ||
      !Array.isArray(raw.nodes) || raw.nodes.length > 30000 || !Array.isArray(raw.edges) || raw.edges.length > 40000 ||
      !Array.isArray(raw.access) || raw.access.length > 1000) return null
  const masks = new Map(), pairs = new Set()
  for (const { id } of atlas.regions) {
    const encoded = raw.regions?.[id]
    if (typeof encoded !== 'string' || encoded.length !== 1724) return null
    const bytes = atob(encoded)
    if (bytes.length !== 1293 || bytes.charCodeAt(1292) > 15) return null
    masks.set(id,bytes)
  }
  for (const { id } of raw.nodes) {
    if (typeof id !== 'string' || !masks.has(id.split(':')[0]) ||
        !/^[^:]+:(?:(?:surface|frontage):-?\d+,-?\d+|rail-deck:[\w:-]+)$/.test(id)) return null
  }
  const edges = []
  for (const e of raw.edges) {
    const { from,to,kind,vehicles } = e
    const crossing = from.split(':')[0] !== to.split(':')[0]
    if (e.oneWay || !(e.metres > 0) || (e.borderCrossings ?? 0) !== Number(crossing)) return null
    if (from.includes(':rail-deck:') || to.includes(':rail-deck:')) {
      if (crossing || kind !== 'rail' || vehicles?.length !== 1 || vehicles[0] !== gauges[0]) return null
      edges.push(e)
    } else {
      if (kind !== 'terrain' || e.bridge || vehicles) return null
      edges.push({ ...e, kind:'rail', vehicles:gauges })
    }
    pairs.add(pair(from,to))
  }
  const stops = raw.access
  if (!stops.every(a => a.approach === 'groundside' && a.node.startsWith(`${a.region}:`) && !a.node.includes(':rail-deck:'))) return null
  const base = compile({nodes:raw.nodes,edges,access:stops},atlas)
  base.assumedRail = true
  base.pairs = pairs
  base.groundside = base.access
  base.stopGaps = new Map(stops.filter(s => s.gapMetres > 0).map(s => [s.node,s.gapMetres]))
  const cache = new WeakMap()
  return shards => withTerrain(base, shards.map(shard => {
    if (!cache.has(shard)) cache.set(shard,railShard(shard,masks.get(shard.region),base,atlas))
    return cache.get(shard)
  }))
}
