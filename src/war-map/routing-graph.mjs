import { metresPerUnit } from './geometry.mjs'
import { validPoint } from './model.mjs'
import { modes, routeProfiles } from './routing-profiles.mjs'

export const storageTypes = { 33: 'storage depot', 52: 'seaport', 88: 'aircraft depot' }
const kinds = Object.values(modes).flatMap(mode => mode.kinds)
const profileById = new Map(routeProfiles.map(profile => [profile.id, profile]))
const nonempty = s => typeof s === 'string' && s.length <= 800 && !!s.trim()
const id = s => nonempty(s) || Number.isSafeInteger(s)
const position = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)
const fail = why => { throw new Error(`Invalid routing graph: ${why}`) }
export const maxSnapMetres = 25
export const sourceKey = ({ region, iconType, x, y }) => JSON.stringify([region, iconType, x, y])

export function readRoutingGraph(raw, atlas, { assumedRail = false } = {}) {
  if (raw?.schemaVersion !== 1 || !nonempty(raw.atlasBuild) || raw.atlasBuild !== atlas?.source?.buildId ||
      !(atlas.geometry?.hexRadius > 0)) fail('atlas or schema mismatch')
  if (!['label', 'reference', 'terms'].every(key => nonempty(raw.source?.[key]))) fail('missing source or use terms')
  if (raw.warNumbers !== undefined && (!Array.isArray(raw.warNumbers) || !raw.warNumbers.length || raw.warNumbers.length > 128 ||
      !raw.warNumbers.every(n => Number.isSafeInteger(n) && n > 0))) fail('invalid Able war scope')
  if (!kinds.every(kind => ['complete', 'partial', 'missing'].includes(raw.coverage?.[kind]?.status) &&
      nonempty(raw.coverage[kind].note))) fail('missing coverage declaration')
  if (![raw.nodes, raw.edges, raw.access].every(Array.isArray) || !raw.edges.length ||
      raw.nodes.length > 30_000 || raw.edges.length > 40_000 || raw.access.length > 5_000) fail('invalid or oversized topology')
  const withinAtlas = p => position(p) && p[0] >= 0 && p[1] >= 0 && p[0] <= atlas.geometry.width && p[1] <= atlas.geometry.height
  let vertices = 0

  const nodes = new Map(), incoming = new Map(), incident = new Map(), edges = []
  for (const { id: key, x, y } of raw.nodes) {
    if (!id(key) || nodes.has(key) || !withinAtlas([x, y])) fail('bad node')
    nodes.set(key, [x, y]); incoming.set(key, []); incident.set(key, [])
  }
  const cellSize = maxSnapMetres / metresPerUnit(atlas.geometry.hexRadius)
  const cells = new Map(), wide = []
  let indexed = 0
  const cell = v => Math.floor(v / cellSize)
  for (const [i, edge] of raw.edges.entries()) {
    const { from, to, kind, metres, via = [], oneWay = false, borderCrossings = 0, vehicles, bridge = false } = edge
    if (!nodes.has(from) || !nodes.has(to) || from === to || !kinds.includes(kind) || raw.coverage[kind].status === 'missing' ||
        typeof bridge !== 'boolean' || (bridge && (borderCrossings ||
          !(kind === 'road' || kind === 'rail' && Array.isArray(vehicles) && vehicles.every(v => v === 'big-train-forward')))) ||
        !Number.isFinite(metres) || metres < 0 || (!metres && !borderCrossings) || metres > 100_000 || !Array.isArray(via) || (vertices += via.length) > 80_000 || !via.every(withinAtlas) || typeof oneWay !== 'boolean' ||
        !Number.isSafeInteger(borderCrossings) || borderCrossings < 0 || borderCrossings > 100 || (kind === 'rail' && !raw.warNumbers && !assumedRail) ||
        ((kind === 'rail' || kind === 'water' || vehicles !== undefined) && (!Array.isArray(vehicles) || !vehicles.length || vehicles.length > routeProfiles.length ||
          !vehicles.every(v => modes[profileById.get(v)?.mode]?.kinds.includes(kind))))) fail(`bad edge ${i}`)
    // Most edges have just two points. Avoid spare array capacity on every cached edge.
    const first = nodes.get(from), last = nodes.get(to)
    const shape = via.length ? [first, ...via, last] : [first, last]
    const lengths = new Array(shape.length)
    lengths[0] = 0
    for (let j = 1; j < shape.length; j++) lengths[j] = lengths[j - 1] + Math.hypot(shape[j][0] - shape[j - 1][0], shape[j][1] - shape[j - 1][1])
    const length = lengths.at(-1)
    if (!Number.isFinite(length) || (!borderCrossings && !length) || (!metres && length)) fail(`bad shape ${i}`)
    const path = { from, to, kind, metres, oneWay, borderCrossings, vehicles, bridge, shape, lengths, length }
    edges.push(path)
    incoming.get(to).push({ path, from, forward: true })
    if (!oneWay) incoming.get(from).push({ path, from: to, forward: false })
    incident.get(from).push(path); incident.get(to).push(path)
    // Crossing edges are atomic; only their endpoints are eligible for a waypoint.
    const pieces = borderCrossings ? [[shape[0], shape[0], 0], [shape.at(-1), shape.at(-1), shape.length - 1]]
      : shape.slice(1).map((b, j) => [shape[j], b, j])
    for (const [a, b, j] of pieces) {
      const minX = cell(Math.min(a[0], b[0])), maxX = cell(Math.max(a[0], b[0]))
      const minY = cell(Math.min(a[1], b[1])), maxY = cell(Math.max(a[1], b[1]))
      const segment = { path, a, b, j }
      const span = (maxX - minX + 1) * (maxY - minY + 1)
      if (span > 36) { wide.push(segment); continue }
      if ((indexed += span) > 350_000) fail('oversized spatial index')
      for (let x = minX; x <= maxX; x++) for (let y = minY; y <= maxY; y++) {
        const key = `${x},${y}`, bucket = cells.get(key)
        if (bucket) bucket.push(segment)
        else cells.set(key, [segment])
      }
    }
  }

  const access = new Map(), roadside = new Map(), regionIds = new Set(atlas.regions.map(r => r.id))
  for (const row of raw.access) {
    if (!regionIds.has(row?.region) || !Number.isInteger(row.iconType) || !Object.hasOwn(storageTypes, row.iconType) ||
        !validPoint(row) || !nodes.has(row.node) || !incident.get(row.node).length) fail('bad storage access')
    const key = sourceKey(row)
    if (!access.has(key)) access.set(key, new Set())
    access.get(key).add(row.node)
    if (row.approach === 'roadside') {
      if (!roadside.has(key)) roadside.set(key, new Set())
      roadside.get(key).add(row.node)
    }
  }
  const profiles = routeProfiles.map(profile => ({ ...profile, speed: { ...profile.speed } }))
  for (const [profileId, speeds] of Object.entries(raw.speeds ?? {})) {
    const profile = profiles.find(p => p.id === profileId)
    if (!profile || !speeds || typeof speeds !== 'object' || Array.isArray(speeds)) fail('bad speed profile')
    for (const [kind, entry] of Object.entries(speeds)) {
      if (!modes[profile.mode].kinds.includes(kind) || !Number.isFinite(entry?.mps) || entry.mps < 0.01 || entry.mps > 200 ||
          !nonempty(entry.source) || !['measured', 'cap', 'estimate'].includes(entry.quality)) fail('bad sourced speed')
      profile.speed[kind] = { ...entry, imported: true }
    }
  }
  return { source: raw.source, warNumbers: raw.warNumbers, coverage: raw.coverage, nodes, edges, incoming, incident, access, roadside, cells, wide, cellSize, profiles }
}

export function ownedDestinations(graph, regions, faction, iconTypes) {
  if (!['WARDENS', 'COLONIALS'].includes(faction)) return { count: 0, goals: [] }
  let count = 0
  const goals = []
  for (const region of regions) for (const site of region.sites) {
    if (site.teamId !== faction || (site.flags & 20) || !iconTypes.includes(site.iconType)) continue
    count++
    const key = sourceKey({ ...site, region: region.id })
    for (const node of graph.access.get(key) ?? []) {
      const gap = graph.stopGaps?.get(node)
      const where = graph.assumedRail ? 'assumed rail stop' : 'dry-ground stop'
      const stop = graph.groundside?.get(key)?.has(node) ? (gap >= 1 ? ` (${where}, ${Math.ceil(gap)} m from quay)` : ` (${where})`)
        : graph.roadside?.get(key)?.has(node) ? ' (roadside)' : ''
      goals.push({ node, label: `${site.name || site.type || storageTypes[site.iconType]}${stop} · ${region.name}` })
    }
  }
  return { count, goals }
}
