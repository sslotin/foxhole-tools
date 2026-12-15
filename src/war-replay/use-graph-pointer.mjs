// The timeline owns the graph window. A drag only inspects reports; it must
// not turn into a seek on pointer-up, even if it ends back at its origin.
export function useGraphPointer(preview, emit) {
  let pressState
  function cancelPress() {
    pressState = undefined
    preview.value = null
  }
  function target(e, plot, clientX) {
    const { left, width } = e.currentTarget.getBoundingClientRect()
    if (!width) return
    const fraction = Math.max(0, Math.min(1, (clientX - left) / width))
    return Math.round(plot.start + fraction * (plot.end - plot.start))
  }
  function inspect(e, plot) {
    const time = target(e, plot, e.clientX)
    if (time == null) return
    if (pressState && pressState.releaseX == null) {
      if (pressState.node !== e.currentTarget || pressState.id !== e.pointerId) return
      pressState.dragged ||= Math.abs(e.clientX - pressState.x) >= 6
    }
    preview.value = { title:plot.title, time, touch:e.pointerType === 'touch' }
  }
  function press(e, plot) {
    if (e.button > 0) return
    if (pressState && pressState.releaseX == null) return cancelPress()
    pressState = { node:e.currentTarget, id:e.pointerId, x:e.clientX }
    e.currentTarget.setPointerCapture?.(e.pointerId)
    inspect(e, plot)
  }
  function release(e, plot) {
    if (pressState?.node !== e.currentTarget || pressState.id !== e.pointerId) return
    inspect(e, plot)
    pressState.releaseX = e.clientX
  }
  function seek(e, plot) {
    if (pressState?.dragged || ((e.detail || e.pointerType) && pressState?.node !== e.currentTarget)) return cancelPress()
    // Chrome rounds click coordinates to whole pixels, losing hours on long wars.
    const x = pressState?.releaseX
    const time = target(e, plot, Math.abs(x - e.clientX) < 1 ? x : e.clientX)
    cancelPress()
    if (time != null) emit('seek', time)
  }
  return { cancelPress, inspect, press, release, seek }
}
