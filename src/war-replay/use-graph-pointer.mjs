// The timeline owns the graph window. A drag only inspects reports; it must
// not turn into a seek on pointer-up, even if it ends back at its origin.
export function useGraphPointer(preview, emit) {
  let pressState
  function cancelPress() {
    pressState = undefined
    preview.value = null
  }
  function cursorChanged(cursor, previous) {
    // Playback advances between pointerdown and click. Keep that gesture's
    // original time scale, but still dismiss idle previews and cancel rewinds.
    if (cursor < previous) return cancelPress()
    if (!pressState || pressState.releaseX != null || preview.value?.keyboard) preview.value = null
  }
  function target(e, plot, clientX, end = plot.end) {
    const { left, width } = e.currentTarget.getBoundingClientRect()
    if (!width) return
    const fraction = Math.max(0, Math.min(1, (clientX - left) / width))
    return Math.round(plot.start + fraction * (end - plot.start))
  }
  function inspect(e, plot) {
    let end = plot.end
    if (pressState && pressState.releaseX == null) {
      if (pressState.node !== e.currentTarget || pressState.id !== e.pointerId) return
      pressState.dragged ||= Math.hypot(e.clientX - pressState.x, (e.clientY ?? 0) - pressState.y) >= 6
      if (!pressState.dragged) end = pressState.end
    }
    const time = target(e, plot, e.clientX, end)
    if (time == null) return
    preview.value = { title:plot.title, time, touch:e.pointerType === 'touch' }
  }
  function press(e, plot) {
    if (e.button > 0) return
    if (pressState && pressState.releaseX == null) return cancelPress()
    pressState = { node:e.currentTarget, id:e.pointerId, x:e.clientX, y:e.clientY ?? 0, end:plot.end }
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
    const time = target(e, plot, Math.abs(x - e.clientX) < 1 ? x : e.clientX, pressState?.end)
    cancelPress()
    if (time != null) emit('seek', time)
  }
  return { cancelPress, cursorChanged, inspect, press, release, seek }
}
