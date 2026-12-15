import { computed, shallowRef, watchPostEffect } from 'vue'
import { regionsIndex } from './model.mjs'
import { useMapRouting } from './use-map-routing.mjs'

export const routeOptions = ['shortest', 'waterLogi', 'avoidOpposing', 'showRoads', 'landVehicle', 'waterVehicle', 'compareMode']
export const routeView = ['drawing', 'hoverDrawing', 'editing', 'issue', 'status', 'waypoints', 'queued']
export const routeLayers = ['roadLayer', 'roadLayerStatus', 'waterStops']
const read = (model, fields) => Object.fromEntries(fields.map(key => [key, model[key].value]))

// The graph, spatial indexes, and search trees never cross the worker boundary.
// A separate subscription keeps the large road overlay out of pointer updates.
export function routingSession(publish) {
  const atlas = shallowRef(null), snapshot = shallowRef(null), faction = shallowRef()
  const rows = computed(() => atlas.value ? regionsIndex(atlas.value, snapshot.value) : [])
  const routes = useMapRouting({ atlas, snapshot, faction, rows })
  const version = shallowRef(0)
  const inputs = { atlas, snapshot, faction, ...Object.fromEntries(routeOptions.map(key => [key, routes[key]])) }
  watchPostEffect(() => publish({ version:version.value, view:read(routes, routeView) }))
  watchPostEffect(() => publish({ layers:read(routes, routeLayers) }))
  // Menu results must not clone the full drawing for every vehicle.
  watchPostEffect(() => publish({ version:version.value, comparison:routes.comparison.value }))
  return message => {
    version.value = message.version
    for (const [key, value] of Object.entries(message.inputs ?? {})) inputs[key].value = value
    if (message.action) routes[message.action](message.value)
  }
}
