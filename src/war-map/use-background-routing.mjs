import { effectScope, nextTick, onScopeDispose, shallowRef, toRaw, watch } from 'vue'
import { routeLayers, routeOptions, routeView, routingSession } from './routing-session.mjs'
import { maxWaypoints, useMapRouting } from './use-map-routing.mjs'

// Keep map panning, search and the timeline responsive while validating the
// native graphs and computing routes. Plain inputs and render data only.
export function useBackgroundRouting(context) {
  let worker
  try { worker = new Worker(new URL('./routing.worker.mjs', import.meta.url), { type:'module' }) }
  catch { return useMapRouting(context) }

  const controls = Object.fromEntries(routeOptions.map(key => [key, shallowRef(false)]))
  const inputs = { atlas:context.atlas, snapshot:context.snapshot, faction:context.faction, ...controls }
  const outputs = Object.fromEntries([...routeView, ...routeLayers, 'comparison'].map(key => [key, shallowRef()]))
  const current = keys => Object.fromEntries(keys.map(key => [key, toRaw(inputs[key].value)]))
  let version = 0, pointer = null, local, disposed = false, replay = []
  const fallback = effectScope()
  function display({ version:sent, view, layers, comparison }) {
    if (disposed || (!layers && version !== sent)) return
    if (comparison !== undefined) { outputs.comparison.value = comparison; return }
    if (view && !view.queued) replay = [...view.waypoints]
    for (const [key, value] of Object.entries(layers ?? view)) outputs[key].value = value
  }
  function send(message) {
    if (local) local({ ...message, version })
    else worker.postMessage({ ...message, version })
  }
  worker.onmessage = ({ data }) => display(data)
  worker.onerror = event => {
    // Module workers can be unavailable even when construction succeeded.
    event.preventDefault()
    if (disposed || local) return
    worker.terminate()
    worker.onmessage = null
    local = fallback.run(() => routingSession(display))
    send({ inputs:current(Object.keys(inputs)) })
    // Initializing a new atlas resets any prior plan. Apply unacknowledged
    // clicks only after that reset, and never after Escape or unmount.
    const clicks = replay, token = version
    nextTick(() => {
      if (disposed || token !== version) return
      for (const value of clicks) addWaypoint(value)
      if (pointer) updateHover(pointer)
    })
  }
  onScopeDispose(() => { disposed = true; worker.terminate() })
  // Re-sending an unchanged atlas would discard the graph caches at each poll.
  const keys = Object.keys(inputs)
  watch(Object.values(inputs), (values, before) => {
    const changed = keys.filter((_, i) => values[i] !== before[i])
    if (!changed.length) return
    // A previous origin may no longer be eligible after a seek. Keep the
    // committed route while the worker applies the new control snapshot.
    if (changed.includes('snapshot') && !outputs.editing.value) {
      outputs.hoverDrawing.value = null
      outputs.status.value = ''
    }
    outputs.comparison.value = null
    version++
    send({ inputs:current(changed) })
  }, { immediate:true })

  function updateHover(value) {
    pointer = value
    if (!value) {
      version++
      outputs.hoverDrawing.value = null
      if (!outputs.editing.value && !outputs.issue.value) outputs.status.value = ''
    }
    send({ action:'updateHover', value })
  }
  function edit(action, value) {
    version++
    outputs.editing.value = true
    outputs.queued.value = (outputs.queued.value ?? 0) + 1
    outputs.status.value = 'Checking waypoint…'
    send({ action, value })
  }
  function addWaypoint(value) {
    if (replay.length < maxWaypoints) replay.push(value)
    edit('addWaypoint', value)
  }
  function undoWaypoint() {
    if (outputs.queued.value) return
    replay.pop()
    edit('undoWaypoint')
  }
  function clearWaypoints() {
    // Escape must take effect even if the worker is in a synchronous search.
    version++
    pointer = null
    outputs.comparison.value = null
    display({ version, view:{ drawing:null, hoverDrawing:null, editing:false, issue:'', status:'', waypoints:[], queued:0 } })
    send({ action:'clearWaypoints' })
  }
  return { ...controls, ...outputs, updateHover, addWaypoint, undoWaypoint, clearWaypoints }
}
