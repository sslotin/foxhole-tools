import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { modes, routeProfiles } from './routing-profiles.mjs'
import { readRoutingGraph, ownedDestinations, storageTypes } from './routing-graph.mjs'
import { formatRouteTime, routeFrom, routeGoals, routeTree, routeWaypoints, snapPoint } from './routing-solver.mjs'

import { maxWaypoints } from './use-map-routing.mjs'
export { maxWaypoints, useMapRouting } from './use-map-routing.mjs'

const maxBytes = 5 * 1024 * 1024
const allTypes = Object.keys(storageTypes).map(Number)

export function useRouting({ atlas, rows, snapshot, faction }) {
  const graph = shallowRef(null), fileError = ref(''), reading = ref(false), origin = ref('')
  const tool = ref('inspect'), mode = ref('land'), selected = ref('truck-empty')
  const team = ref(''), iconTypes = ref(allTypes), pointer = shallowRef(null), waypoints = shallowRef([])
  let importId = 0, pending, frame = null
  function stopHover() {
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null; pointer.value = null
  }
  function updateHover(value) {
    if (!value) return stopHover()
    pending = value
    if (frame !== null) return
    frame = requestAnimationFrame(() => { frame = null; pointer.value = pending })
  }
  function clearGraph() {
    importId++; graph.value = null; origin.value = ''; reading.value = false; fileError.value = ''; tool.value = 'inspect'; waypoints.value = []
  }
  async function readGraph(read, source, afterLoad) {
    const task = ++importId
    fileError.value = ''
    reading.value = true
    try {
      const raw = await read()
      if (importId !== task) return
      graph.value = readRoutingGraph(raw, atlas.value)
      origin.value = source
      stopHover(); waypoints.value = []
      afterLoad?.()
    } catch (error) {
      if (importId === task) fileError.value = error.message.startsWith('Invalid routing graph:') ? error.message : error.message === 'routing file exceeds 5 MiB' ? error.message : 'could not read routing JSON'
    } finally { if (importId === task) reading.value = false }
  }
  function importGraph(file) {
    if (!file) return
    return readGraph(async () => {
      if (file.size > maxBytes) throw new Error('routing file exceeds 5 MiB')
      return JSON.parse(await file.text())
    }, 'local import')
  }
  function loadGameRoads(id) {
    if (!atlas.value.regions.some(region => region.id === id)) return
    return readGraph(async () => {
      const response = await fetch(`/map/roads/${id}.json`, { signal: AbortSignal.timeout(6000) })
      if (!response.ok) throw new Error('road data unavailable')
      return response.json()
    }, 'game roads', () => { mode.value = 'land'; tool.value = 'waypoints' })
  }
  function loadGameTravel(file, kind) {
    if (!/^[a-z][a-z0-9-]{0,40}\.json$/.test(file) || !['land', 'water'].includes(kind)) return
    return readGraph(async () => {
      const response = await fetch(`/map/travel/${file}`, { signal: AbortSignal.timeout(6000) })
      if (!response.ok) throw new Error('travel data unavailable')
      return response.json()
    }, 'game terrain model', () => { mode.value = kind; tool.value = kind === 'land' && ownTeam.value ? 'nearest' : 'waypoints' })
  }
  onBeforeUnmount(() => { importId++; stopHover() })
  watch(tool, stopHover)
  watch(mode, () => { selected.value = available.value.find(p => Object.keys(p.speed ?? {}).length)?.id ?? available.value[0].id })
  const ownTeam = computed(() => team.value || faction.value || '')
  const scopeMismatch = computed(() => !!graph.value?.warNumbers && !graph.value.warNumbers.includes(snapshot.value?.warNumber))
  const available = computed(() => (graph.value?.profiles ?? routeProfiles).filter(p => p.mode === mode.value && p.id !== 'truck-loaded'))
  const destinations = computed(() => graph.value ? ownedDestinations(graph.value, rows.value, ownTeam.value, iconTypes.value) : null)
  const preflight = computed(() => {
    if (!graph.value) return 'load game roads or import a compatible graph first.'
    if (scopeMismatch.value) return 'this graph does not cover the selected Able war.'
    if (tool.value === 'nearest') {
      if (!ownTeam.value) return 'choose a faction to find friendly storage.'
      if (!snapshot.value) return 'no snapshot to establish faction ownership.'
      if (!iconTypes.value.length) return 'select at least one storage type.'
      if (!destinations.value.count) return 'no matching friendly storage observed in this snapshot.'
      if (!destinations.value.goals.length) return 'observed friendly storage lacks verified graph access.'
    }
    return ''
  })
  const trees = computed(() => {
    if (tool.value !== 'nearest' || preflight.value) return null
    return new Map(available.value.map(p => {
      const goals = routeGoals(graph.value, p, destinations.value.goals)
      return [p.id, goals.length ? routeTree(graph.value, p, goals) : null]
    }))
  })
  const results = computed(() => {
    if (tool.value === 'inspect' || preflight.value) return []
    return available.value.map(profile => {
      const { id, speed = {} } = profile
      let route, issue
      const covered = modes[profile.mode].kinds.filter(kind => graph.value.coverage[kind].status !== 'missing')
      if (!covered.length) issue = 'no network coverage for this mode'
      else if (!covered.some(kind => speed[kind])) issue = profile.missing || 'no sourced speed for available edges'
      else if (tool.value === 'waypoints') {
        if (waypoints.value.length >= 2) ({ issue, ...route } = routeWaypoints(graph.value, profile, waypoints.value))
      } else if (pointer.value) {
        const snap = snapPoint(graph.value, pointer.value.point, profile, pointer.value.fraction)
        const tree = trees.value?.get(id)
        if (!snap) issue = 'pointer outside covered network'
        else if (!tree) issue = 'no compatible access to observed friendly storage'
        else route = routeFrom(snap, tree) ?? undefined, issue = route ? '' : 'no path in the supplied graph'
      }
      return { profile, route: !issue ? route : undefined, issue }
    })
  })
  const active = computed(() => !!graph.value && !scopeMismatch.value && tool.value !== 'inspect')
  const network = computed(() => origin.value === 'game roads' && graph.value ? graph.value.edges.map(({ shape }) => `M${shape.join('L')}`).join('') : '')
  const drawing = computed(() => {
    if (!active.value) return null
    const row = results.value.find(item => item.profile.id === selected.value)
    const route = row?.route
    return { shape: route?.shape ?? [], network: network.value,
      timeLabel: route && `${row.profile.label} · ${formatRouteTime(route.seconds)}`,
      waypoints: tool.value === 'waypoints' ? (route?.snaps ?? waypoints.value.map(p => p.point)) : [] }
  })
  function addWaypoint(value) {
    if (active.value && tool.value === 'waypoints' && value && waypoints.value.length < maxWaypoints) waypoints.value = [...waypoints.value, value]
  }
  function undoWaypoint() { waypoints.value = waypoints.value.slice(0, -1) }
  function clearWaypoints() { waypoints.value = [] }
  return { graph, fileError, reading, origin, tool, mode, selected, team, ownTeam, iconTypes, waypoints, preflight, results, active, drawing,
    importGraph, loadGameRoads, loadGameTravel, clearGraph, updateHover, addWaypoint, undoWaypoint, clearWaypoints }
}
