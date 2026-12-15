import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { historyOrigins } from './history-routing.mjs'
import { bundledRouting } from './bundled-routing.mjs'
import { distance, insideHex, metresPerUnit } from './geometry.mjs'
import { ownedDestinations, sourceKey, storageTypes } from './routing-graph.mjs'
import { roadDirections } from './route-info.mjs'
import { vehicleProfile } from './routing-profiles.mjs'
import { activeVehicle, routeChoices } from './route-choices.mjs'
import { batchCost, planWaterLogi, seaport, transferPorts } from './water-logi.mjs'
import { avoidOpposingCells } from './road-control.mjs'
import { borderDelay, formatRouteTime, routeGoals, routeSourceTree, routeThrough, routeTo, snapPoint } from './routing-solver.mjs'

export const maxWaypoints = 12
const storageIcons = Object.keys(storageTypes).map(Number)
const teamIsSet = team => team === 'WARDENS' || team === 'COLONIALS'
function profilesFor({ graph, mode }, settings) {
  const selected = mode === 'water' ? settings.water : settings.land
  if (selected?.mode !== mode) return []
  const profile = vehicleProfile(graph, selected.id)
  return profile ? [profile] : []
}
const timeLabel = (route, profile) => `${formatRouteTime(route.seconds)} · ${profile.label}`
const order = (a, b) => a.route.seconds - b.route.seconds
const groundGraph = networks => networks?.find(n => n.mode === 'land' && (n.graph.terrainMasks?.size || n.graph.blockedMasks?.size))?.graph
const dryAt = (graph, p) => graph?.terrainMasks?.get(p.region)?.(p.point)
// A marker's position is not the stop. Only exact linked access nodes may be used for it.
const blockedAt = (graph, p) => !p.storage && !!graph?.blockedMasks?.get(p.region)?.(p.point)
const isBridge = edge => edge.bridge
// The footprint has no vertical axis. Pick a surveyed deck over rock only at its
// line (with raster/screen precision tolerance), never nearby terrain or ordinary road.
const bridgePicker = { id:'walk',speed:{ road:{ mps:1 } } }
const railPicker = { id:'big-train-forward',speed:{ rail:{ mps:1 } } }
const deckAt = (graph,p,units,profile) => graph && !p.storage && snapPoint(graph,p.point,profile,1,
  Math.min(8 / units, Math.max(2 / units,p.pixelTolerance ?? 0)),{ permit:isBridge })
const hasDeck = (networks,p,units) => networks?.some(({graph,mode}) =>
  mode !== 'water' && deckAt(graph,p,units,mode === 'rail' ? railPicker : bridgePicker))
const mayUseWater = (graph,p) => !blockedAt(graph,p) && (p.storage ? p.storage.iconType === 52 : dryAt(graph,p) !== true)
const modelFor = (profile, { shortest, permit }) => shortest
  ? profile.speed.road?.mps && { ...profile, speed:{ road:{ mps:1 } }, borderDelay:0, permit }
  : { ...profile, permit: profile.mode === 'water' ? null : permit }
const retime = (route, profile, shortest) => {
  if (shortest && route.metres !== undefined) route.seconds = route.metres / profile.speed.road.mps + route.borders * borderDelay
  return route
}
const notTerrain = edge => edge.kind !== 'terrain'
const deckSpur = edge => edge.kind === 'terrain' && (String(edge.from).includes(':deck:') || String(edge.to).includes(':deck:'))
function mapSnap(graph, profile, position, dry) {
  // Use native dry-ground evidence for off-road picking, not the paint on a terrain tile.
  // Wet points may still snap to a surveyed bridge deck or a water route.
  const terrain = graph.coverage.terrain.status !== 'missing', water = graph.coverage.water.status !== 'missing'
  if (profile.mode === 'water') {
    if (dry === true) return null
    if (graph.waterRegions) return graph.waterRegions.get(position.region)?.snapWater(position.point,profile) ?? null
  }
  if (graph.assumedRail) {
    if (dry === true) return snapPoint(graph,position.point,profile,1,1.6*graph.cellSize,{ terrainTies:true })
    // Only the surveyed span and its ramps may bypass the ordinary dry mask.
    return snapPoint(graph,position.point,profile,1,.2*graph.cellSize,{ permit:e =>
      e.from.includes(':rail-deck:') || e.to.includes(':rail-deck:') })
  }
  const grid = water || terrain && dry !== false
  const max = terrain && dry === true ? graph.cellSize * 1.6 : grid ? undefined : position.roadLimit
  const snap = snapPoint(graph, position.point, profile, grid ? 1 : position.fraction, max,
    dry === false ? { permit:notTerrain } : dry === true ? { terrainTies:true } : null)
  // The original grid masks omit a 70 m circle around bridges. The surveyed
  // approaches supersede that blanket exclusion only on the approach itself.
  if (dry === false && graph.terrainMasks && profile.speed.terrain) {
    const near = snap ? distance(position.point,snap.point) : Infinity
    const spur = snapPoint(graph,position.point,profile,1,Math.min(near,graph.cellSize * .2),{ permit:deckSpur })
    if (spur) return spur
  }
  return snap
}
function draw(results, hovered = false) {
  const { route, profile, cost, snapMetres, quayGap } = results[0]
  const etas = route.seconds === undefined ? [] : [{ id:profile.id, vehicle:profile.label, time:formatRouteTime(route.seconds),
    depot:route.label, metres:route.metres, borders:route.borders, cost }]
  // Preserve disjoint polylines through the worker boundary. A route may
  // revisit the very same exit in the opposite direction on a later leg.
  const oceans = route.ocean ?? []
  const cuts = new Map(oceans.map(c => [c.depart, c.arrive]))
  return { shape: route.shape, landShapes:route.landShapes, waypoints: route.snaps ?? [], snapMetres, quayGap,
    ocean: oceans.length ? [...new Set(oceans.map(c => c.names.join(' → ')))].join(' · ') : undefined,
    breaks: cuts.size ? route.shape.flatMap((p,i,shape) => i+1 < shape.length && cuts.get(p) === shape[i+1] ? [i+1] : []) : undefined,
    timeLabel: route.seconds === undefined ? undefined : hovered ? `${route.label} · ${timeLabel(route, profile)}` : timeLabel(route, profile),
    etas, metres: route.metres, water:profile.mode === 'water', rail:profile.mode === 'rail',
    bridge:route.bridge, terrain:route.terrain }
}

function waypointSnap(graph, profile, position, dry) {
  if (!position.storage) return mapSnap(graph, profile, position, dry)
  // Icons mark assets, not entrances. Marker clicks use the checked graph links instead of snapping the icon itself.
  if (position.storage.flags & 20) return null
  const key = sourceKey({ ...position.storage, region: position.region })
  const nodes = graph.access.get(key) ?? [], roadside = graph.roadside?.get(key), groundside = graph.groundside?.get(key)
  const entrances = routeGoals(graph, profile, Array.from(nodes, node => ({ node })))
    .map(({ position: p }) => ({ ...p, approximate: Number(!!(roadside?.has(p.node) || groundside?.has(p.node))) }))
  return entrances.sort((a,b) => a.approximate - b.approximate || distance(a.point, position.point) - distance(b.point, position.point))[0] ?? null
}

function planJourney(networks,points,settings) {
  if (!settings.waterLogi) return planRoute(networks,points,settings)
  return planWaterLogi(points,
    leg => planRoute(networks,leg,settings,p => p.mode === 'land'),
    ports => planRoute(networks,ports,settings,p => p.mode === 'water'))
}

function planRoute(networks, points, settings, include = () => true) {
  const { shortest, avoid, metresPerAtlasUnit } = settings
  const best = new Map(), ground = groundGraph(networks)
  const blocked = points.map(p => blockedAt(ground,p))
  if (blocked.some((hit,i) => hit && !hasDeck(networks,points[i],metresPerAtlasUnit))) return { issue: 'Impassable mountain terrain.' }
  let pickedStorage = false, snapped = false
  const dry = points.map(p => dryAt(ground,p))
  for (const candidate of networks) for (const profile of profilesFor(candidate,settings)) {
    if (!include(profile)) continue
    const { graph } = candidate
    // Road distance mode searches in metres, then reports real modeled time separately.
    const model = modelFor(profile,settings)
    if (!model) continue
    const snaps = points.map((p,i) => blocked[i] ? deckAt(graph,p,metresPerAtlasUnit,model) : waypointSnap(graph,model,p,dry[i]))
    if (snaps.at(-1)) pickedStorage = true
    if (snaps.some(snap => !snap)) continue
    snapped = true
    const route = points.length > 1 ? routeThrough(graph, model, snaps) : { shape: [], snaps: [snaps[0].point] }
    if (route.issue) continue
    retime(route,profile,shortest)
    const gaps = snaps.map((snap,i) => points[i].storage ? 0 : distance(snap.point, points[i].point))
    const quayGap = Math.max(...snaps.map((snap,i) => points[i].storage ? graph.stopGaps?.get(snap.node) ?? 0 : 0))
    const gap = gaps.reduce((sum, g) => sum + g, 0), snapMetres = Math.max(...gaps) * metresPerAtlasUnit
    const approximate = snaps.reduce((sum, s) => sum + (s.approximate ?? 0), 0)
    const prior = best.get(profile.id)
    const metric = shortest ? 'metres' : 'seconds'
    const rank = prior ? approximate - prior.approximate || (Math.abs(gap - prior.gap) > .001 ? gap - prior.gap : route[metric] - prior.route[metric]) : -1
    if (rank < 0) best.set(profile.id, { graph, path:candidate.path, route, profile, end:snaps.at(-1), gap, snapMetres, quayGap, approximate })
  }
  if (best.size) return { results: [...best.values()].sort(order) }
  if (points.at(-1).storage && !pickedStorage) return { issue: 'This storage marker has no usable linked entrance.' }
  if (avoid) return { issue: 'No route on the network avoiding estimated opposing territory.' }
  if (shortest) return { issue: 'Shortest road distance needs connected roads at every waypoint.' }
  return { issue: snapped ? 'No connected route to that point.' : 'That point is outside the covered paths.' }
}

export function useMapRouting({ atlas, rows, snapshot, faction, fetcher }) {
  const pointer = shallowRef(null)
  const hoverState = shallowRef(null), waypointState = shallowRef(null), waterPreview = shallowRef(null), issue = shallowRef(''), queued = shallowRef(0)
  const shortest = shallowRef(false), waterLogi = shallowRef(false), avoidOpposing = shallowRef(false), showRoads = shallowRef(false)
  const landVehicle = shallowRef(''), waterVehicle = shallowRef(''), compareMode = shallowRef(false), comparison = shallowRef(null)
  const choices = mode => computed(() => routeChoices(faction.value, mode, waterLogi.value))
  const land = choices('land'), water = choices('water')
  const selectedLand = computed(() => activeVehicle(land.value, landVehicle.value))
  const selectedWater = computed(() => activeVehicle(water.value, waterVehicle.value))
  const mappedRoads = shallowRef(null), roadLayerStatus = shallowRef(''), waterStops = shallowRef(null)
  // Rebuild only on a roster change, not each new capture of the same regions.
  const roster = computed(() => Object.keys(snapshot.value?.regions ?? {}).sort().join(','))
  const loader = computed(() => atlas.value ? bundledRouting(atlas.value, fetcher,
    roster.value ? new Set(roster.value.split(',')) : undefined) : null)
  const war = computed(() => snapshot.value?.warNumber)
  watch([waterLogi,loader], async ([show,data], _, cleanup) => {
    waterStops.value = null
    if (!show || !data) return
    let stale = false
    cleanup(() => { stale = true })
    const keys = await data.waterStopKeys()
    if (!stale) waterStops.value = keys
  })
  watch([showRoads, loader, war], async ([show, data, warNumber], _, onCleanup) => {
    mappedRoads.value = null
    roadLayerStatus.value = ''
    if (!show || !data) return
    let cancelled = false
    onCleanup(() => { cancelled = true })
    roadLayerStatus.value = 'Loading mapped roads…'
    const world = await data.forRoadWorld([], warNumber)
    if (cancelled) return
    mappedRoads.value = world?.graph ?? null
    roadLayerStatus.value = world ? '' : 'Mapped roads unavailable.'
  })
  const roadLines = new WeakMap()
  const roadLayer = computed(() => {
    const graph = mappedRoads.value
    if (!graph) return ''
    if (!roadLines.has(graph)) roadLines.set(graph, graph.edges.map(e => `M${e.shape.join(' ')}`).join(''))
    return roadLines.get(graph)
  })
  const permit = computed(() => avoidOpposing.value && teamIsSet(faction.value) && atlas.value
    ? avoidOpposingCells(rows.value, atlas.value.geometry.hexRadius, faction.value) : null)
  const metresPerAtlasUnit = computed(() => metresPerUnit(atlas.value?.geometry.hexRadius))
  const preferences = computed(() => ({ shortest: shortest.value && !waterLogi.value, waterLogi:waterLogi.value,
    land:selectedLand.value, water:selectedWater.value,
    permit: permit.value, avoid: !!permit.value, metresPerAtlasUnit: metresPerAtlasUnit.value }))
  const waypoints = computed(() => waypointState.value?.points ?? [])
  const editing = computed(() => !!(queued.value || waypoints.value.length))
  const hoverRegion = computed(() => snapshot.value ? pointer.value?.region : undefined)
  const originTeams = computed(() => teamIsSet(faction.value) ? [faction.value] : ['WARDENS', 'COLONIALS'])
  const seaHover = computed(() => waterPreview.value?.target === pointer.value ? waterPreview.value?.results : null)
  const current = (state, key) => state && state.key === key && state.loader === loader.value && state.war === war.value ? state : null
  const lastWaypoint = computed(() => waypoints.value.at(-1))
  // Don't fill the waypoint budget with a truck leg that can no longer sail.
  const portsRequired = computed(() => waterLogi.value && waypoints.value.length >= maxWaypoints - 2 && !waypoints.value.some(seaport))
  const instruction = computed(() => {
    if (waypoints.value.length >= maxWaypoints) return `${maxWaypoints} waypoint limit reached. Clear waypoints to start another route.`
    if (!waterLogi.value || waypointState.value?.results?.[0]?.cost) return ''
    if (portsRequired.value) return 'The last two waypoints are reserved for the two seaports.'
    return seaport(lastWaypoint.value) ? 'Select the arrival seaport marker.' : 'Add truck waypoints or select the departure seaport marker.'
  })
  const hoverNetworks = computed(() => {
    const state = current(hoverState.value, hoverRegion.value)
    return state?.last === lastWaypoint.value ? state?.networks ?? null : null
  })
  let frame = null, pending, sequence = Promise.resolve(), revision = 0

  function position(value) {
    if (!Array.isArray(value?.point) || value.point.length !== 2 || !value.point.every(Number.isFinite) || !atlas.value) return null
    const region = value.region ?? atlas.value.regions.find(r => insideHex(value.point, r, atlas.value.geometry.hexRadius))?.id
    return region ? { point: value.point, fraction: value.fraction, roadLimit: value.roadLimit,
      pixelTolerance:value.pixelTolerance, region, storage: value.storage } : null
  }
  function updateHover(value) {
    pending = position(value)
    if (!pending) {
      if (frame !== null) cancelAnimationFrame(frame)
      frame = null
      pointer.value = null
    } else if (frame === null) {
      frame = requestAnimationFrame(() => { frame = null; pointer.value = pending })
    }
  }
  function addWaypoint(value) {
    const point = position(value)
    if (point && waypoints.value.length + queued.value < maxWaypoints) return editWaypoints(point)
  }
  function undoWaypoint() {
    if (queued.value) return
    return waypoints.value.length > 1 ? editWaypoints(null) : clearWaypoints()
  }
  function editWaypoints(added) {
    const data = loader.value, warNumber = war.value, token = revision
    if (!data) return
    queued.value++
    const current = () => token === revision && data === loader.value && warNumber === war.value
    // Validate each click in order. A bad click must not erase the existing route or poison future clicks.
    sequence = sequence.then(async () => {
      if (!current()) return
      issue.value = ''
      const previous = waypointState.value
      const points = added ? [...waypoints.value, added] : waypoints.value.slice(0,-1)
      const point = points.at(-1)
      if (added && portsRequired.value && !seaport(point)) { issue.value = instruction.value; return }
      let available = await data.forMapRegion(point.region, warNumber, points.map(p => p.region))
      if (!current()) return
      if (waterLogi.value) {
        const trip = transferPorts(points)
        if (trip.issue) { issue.value = trip.issue; return }
        available = available.filter(n => n.mode === 'land' && n.graph.terrainMasks?.size)
        if (trip.ports.length) {
          const water = await data.forWaterTrip(trip.ports).catch(() => null)
          if (!current()) return
          if (!water) { issue.value = 'This seaport has no verified water-side stop.'; return }
          available.push(water)
        }
      } else if ((!shortest.value || !added) && points.every(p => mayUseWater(groundGraph(available),p))) {
        const water = await data.forWaterTrip(points).catch(() => null)
        // Do not let the older unmasked pilot accept cursors rejected by the published wet mask.
        if (available.some(n => n.mode === 'water') && (water || await data.hasWaterCoverage(point.region)))
          available = available.filter(n => n.mode !== 'water')
        if (!current()) return
        if (water) available.push(water)
      }
      const portMissing = added?.storage?.iconType === 52 && previous?.results?.every(r => r.profile.mode === 'water')
        && !available.some(n => n.mode === 'water' && n.graph.access.has(sourceKey({ ...point.storage,region:point.region })))
      if (portMissing) { issue.value = 'This seaport has no verified water-side stop.'; return }
      if (!available.length) { issue.value = 'No verified route coverage in this region.'; return }
      // Keep just the network IDs for each accepted prefix. Undo must restore
      // earlier choices (e.g. a local graph) without retaining 12 whole worlds.
      const paths = previous?.paths.slice(0,points.length - 1) ?? []
      const allowed = paths.at(-1)
      const networks = allowed && !waterLogi.value ? available.filter(entry => allowed.includes(entry.path)) : available
      if (!networks.length) { issue.value = 'No verified connection between waypoint regions.'; return }
      const plan = planJourney(networks, points, preferences.value)
      if (plan.issue) issue.value = plan.issue
      // A policy change can make even an earlier leg unavailable. Allow further
      // undo in that case, but never commit an invalid new click.
      if (!plan.issue || !added) {
        paths.push(networks.map(n => n.path))
        waypointState.value = { points, networks, paths, results: plan.results }
      }
    }).catch(() => {
      if (current()) issue.value = 'Could not load a route for that point.'
    }).finally(() => { if (current()) queued.value-- })
    return sequence
  }
  function clearWaypoints() {
    revision++
    sequence = Promise.resolve()
    waypointState.value = null
    waterPreview.value = null
    issue.value = ''
    queued.value = 0
    updateHover(null)
  }

  watch(loader, (current, _, cleanup) => { if (current) cleanup(current.dispose) }, { immediate: true })
  onScopeDispose(clearWaypoints)
  watch([war, loader, waterLogi], clearWaypoints)
  watch(preferences, settings => {
    const state = waypointState.value
    if (!state) return
    const plan = planJourney(state.networks, state.points, settings)
    waypointState.value = { ...state, results: plan.results }
    issue.value = plan.issue ?? ''
  })
  // Only an open menu pays for other vehicles. Yield between solves so a
  // selection, edit or dismissal can cancel even on the worker fallback.
  watch([compareMode, waypointState, preferences, queued], ([mode,state,settings,busy], _, cleanup) => {
    comparison.value = null
    if (!mode || busy || !state || state.points.length < 2) return
    if (settings.waterLogi && (mode === 'land' || !state.results?.[0]?.cost)) return
    const options = (mode === 'water' ? water : land).value.filter(o => !o.disabled)
    const times = {}
    let timer
    const publish = () => { comparison.value = { mode, times:{ ...times }, pending:!!options.length } }
    function step() {
      const option = options.shift()
      const active = state.results?.find(r => r.profile.id === option.id)
      // A seaport can have both land and sea access. Never quote the other
      // mode's time when this vehicle cannot follow the selected waypoints.
      const only = settings.waterLogi ? settings : { ...settings, land:null, water:null }
      const plan = active ? state : planJourney(state.networks,state.points,{ ...only, [mode]:option })
      const result = plan.results?.find(r => r.profile.id === option.id)
      times[option.id] = formatRouteTime(result?.route.seconds)
      publish()
      if (options.length) timer = setTimeout(step,0)
    }
    publish()
    if (options.length) timer = setTimeout(step,0)
    cleanup(() => clearTimeout(timer))
  })
  watch([loader, hoverRegion, war, lastWaypoint], async ([data, region, warNumber, last], _, cleanup) => {
    if (!data || !region) { hoverState.value = null; return }
    let stale = false
    cleanup(() => { stale = true })
    const networks = await data.forMapRegion(region, warNumber, last ? [last.region,region] : [region])
    if (!stale) hoverState.value = { loader: data, key: region, war: warNumber, last, networks }
  })
  watch([loader, pointer, lastWaypoint, hoverNetworks, waypointState, queued, shortest, rows, originTeams, selectedWater],
    ([data, target, last, networks, state, pending, roadOnly, records, teams], _, cleanup) => {
      waterPreview.value = null
      if (!data || !target || !networks || pending) return
      const ground = groundGraph(networks)
      if (last && waterLogi.value) {
        if (!seaport(last) || !seaport(target) || state.results?.[0]?.cost) return
      } else if (!mayUseWater(ground,target) || (last && (roadOnly || !mayUseWater(ground,last) ||
          !state?.results?.some(result => result.profile.mode === 'water')))) return
      let stale = false
      const timer = setTimeout(async () => {
        if (last) {
          const water = await data.forWaterTrip([last,target],selectedWater.value.id).catch(() => null)
          if (!stale && water) waterPreview.value = { target, network:water }
        } else {
          const origins = snapshot.value?.history ? historyOrigins(records, await data.waterStopKeys()) : records
          if (stale) return
          const results = await data.fromSeaports(target,origins,teams,() => stale,selectedWater.value.id).catch(() => null)
          if (!stale && results) waterPreview.value = { target, results }
        }
      }, 75)
      cleanup(() => { stale = true; clearTimeout(timer) })
    })

  const treesFor = computed(() => {
    const records = rows.value, filter = permit.value, cache = new WeakMap()
    const selected = { land:selectedLand.value, water:selectedWater.value }
    const teams = originTeams.value, historical = snapshot.value?.history
    // Scope shared trees to this exact ownership snapshot and control policy.
    return function forGraph(candidate) {
      const { graph } = candidate
      if (!cache.has(graph)) {
        const baseTrees = graph.overlay ? forGraph({graph:graph.overlay.base, mode:candidate.mode}) : []
        const origins = historical ? historyOrigins(records, graph.access.keys()) : records
        const entrances = teams.flatMap(team => ownedDestinations(graph, origins, team, storageIcons).goals)
        cache.set(graph, entrances.length ? profilesFor(candidate,selected).flatMap(original => {
          const profile = { ...original, permit: filter }
          const sources = routeGoals(graph, profile, entrances)
          const base = baseTrees.find(entry => entry.profile.id === profile.id)?.tree
          return sources.length ? [{ graph, profile, tree: routeSourceTree(graph, profile, sources, { base }) }] : []
        }) : [])
      }
      return cache.get(graph)
    }
  })
  const depotTrees = computed(() => (hoverNetworks.value ?? []).flatMap(treesFor.value))
  const extensionDrawing = computed(() => {
    const target = pointer.value, networks = hoverNetworks.value, state = waypointState.value
    if (!target || !networks || queued.value || !state?.results || state.points.length >= maxWaypoints) return null
    if (portsRequired.value && !seaport(target)) return null
    const ground = groundGraph(networks), dry = dryAt(ground,target)
    const blocked = blockedAt(ground,target)
    const extra = waterPreview.value?.target === target ? waterPreview.value.network : null
    const candidates = extra ? [...networks,extra] : networks
    const settings = preferences.value
    const truck = state.results[0]?.truckEnd
    if (settings.waterLogi && seaport(lastWaypoint.value) && !truck) {
      if (!extra || transferPorts([lastWaypoint.value,target]).issue) return null
      const plan = planRoute([extra],[lastWaypoint.value,target],settings,p => p.id !== 'motorboat')
      if (!plan.results) return null
      const drive = state.results[0].route.seconds ?? 0
      for (const { route, profile } of plan.results) route.seconds = batchCost(profile.id, drive, route.seconds).seconds
      return { ...draw(plan.results), extension:true }
    }
    if (truck && seaport(target)) return null
    const results = (truck ? [truck] : state.results).flatMap(({ path, profile, end, route:prefix }) => {
      const graph = candidates.find(n => n.path === path)?.graph
      if (!graph) return []
      const model = modelFor(profile, settings)
      const to = model && (blocked ? deckAt(graph,target,metresPerAtlasUnit.value,model) : waypointSnap(graph,model,target,dry))
      if (!to) return []
      // Draw only the new leg, from the exact committed snap. Do not redraw or re-snap earlier legs.
      const route = routeThrough(graph,model,[end,to])
      if (route.issue || route.metres <= .01) return []
      const gap = target.storage ? 0 : distance(to.point,target.point) * metresPerAtlasUnit.value
      const quayGap = Math.max(lastWaypoint.value.storage ? graph.stopGaps?.get(end.node) ?? 0 : 0,
        target.storage ? graph.stopGaps?.get(to.node) ?? 0 : 0)
      // Only the geometry is leg-local. Sum unrounded times for the same
      // vehicle so the cursor shows the whole trip before and after a click.
      retime(route,profile,settings.shortest)
      const batch = state.results[0].cost
      route.seconds = batch ? batch.seconds + batch.runs * route.seconds : (prefix.seconds ?? 0) + route.seconds
      return [{ route, profile, snapMetres:gap, quayGap }]
    })
    return results.length ? { ...draw(results.sort(order)), extension:true } : null
  })
  const hoverDrawing = computed(() => {
    if (!hoverRegion.value || queued.value) return null
    if (lastWaypoint.value) return extensionDrawing.value
    if (seaHover.value) {
      const results = seaHover.value.map(result => ({ ...result,
        snapMetres:distance(result.point,pointer.value.point) * metresPerAtlasUnit.value }))
      return results.length ? draw(results.sort(order),true) : null
    }
    const ground = groundGraph(hoverNetworks.value)
    const blocked = blockedAt(ground,pointer.value)
    const best = new Map(), dry = dryAt(ground,pointer.value)
    for (const { graph, profile, tree } of depotTrees.value) {
      const snap = blocked ? deckAt(graph,pointer.value,metresPerAtlasUnit.value,profile) : mapSnap(graph,profile,pointer.value,dry)
      const route = snap && routeTo(snap, tree)
      if (!route) continue
      const gap = distance(snap.point, pointer.value.point), prior = best.get(profile.id)
      if (!prior || gap < prior.gap - .001 || Math.abs(gap - prior.gap) <= .001 && route.seconds < prior.route.seconds)
        best.set(profile.id, { route, profile, gap, snapMetres: gap * metresPerAtlasUnit.value })
    }
    return best.size ? draw([...best.values()].sort(order), true) : null
  })

  const drawing = computed(() => {
    const results = waypointState.value?.results
    if (!results) return null
    const { graph, route, profile } = results[0]
    return { ...draw(results), instruction:instruction.value, directions: roadDirections(graph, route), vehicle: profile.label,
      shortest: preferences.value.shortest, filtered: (profile.mode !== 'water' || !!route.landShapes) && !!permit.value }
  })
  const status = computed(() => {
    if (queued.value) return 'Checking waypoint…'
    if (issue.value) return issue.value
    if (waypoints.value.length) {
      if (instruction.value) return instruction.value
      if (waypoints.value.length === 1 || !waypointState.value.results?.length) return 'Hover (touch: hold and slide) to preview the next leg · click or tap to add it.'
      const { route, profile } = waypointState.value.results[0]
      const border = route.borders ? ` · ${route.borders} border ${route.borders === 1 ? 'crossing' : 'crossings'} included` : ''
      return `${timeLabel(route, profile)}${border}`
    }
    if (!hoverRegion.value) return ''
    if (!hoverNetworks.value) return 'Loading route coverage…'
    if (!hoverNetworks.value.length) return 'No verified route coverage available here.'
    const ground = groundGraph(hoverNetworks.value)
    if (blockedAt(ground,pointer.value) && !hasDeck(hoverNetworks.value,pointer.value,metresPerAtlasUnit.value)) return 'Impassable mountain terrain.'
    if (hoverDrawing.value) return hoverDrawing.value.timeLabel
    if (seaHover.value) return teamIsSet(faction.value)
      ? 'No connected water route from a linked friendly seaport.' : 'No connected water route from a linked seaport.'
    if (!depotTrees.value.length) return teamIsSet(faction.value) ? 'No linked friendly depot in the mapped network.' : 'No linked depot in the mapped network.'
    return 'No connected road or dry-ground path from linked storage here.'
  })
  return { drawing, hoverDrawing, waypoints, queued, editing, issue, status, shortest, waterLogi, waterStops, avoidOpposing, showRoads,
    landVehicle, waterVehicle, compareMode, comparison, roadLayer, roadLayerStatus, clearWaypoints, updateHover, addWaypoint, undoWaypoint }
}
