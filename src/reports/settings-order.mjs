import { getCurrentScope, nextTick, onScopeDispose, shallowRef } from 'vue'
import { metadata } from '../game-data.mjs'

export const sorted = codes => [...codes].sort((a, b) => metadata[a].displayName.localeCompare(metadata[b].displayName))
export function visibleRows(order) {
  return order.map((code, index) => ({ code, index,
    before: index ? index - 1 : undefined, after: index + 1 < order.length ? index + 1 : undefined }))
}

export function focusControl(root, selector, fallback) {
  nextTick(() => {
    const control = root.value?.querySelector(selector) ?? (fallback && root.value?.querySelector(fallback))
    // Calling focus alone won't scroll a moved, already-focused row back into view.
    control?.focus()
    control?.scrollIntoView({ block: 'nearest' })
  })
}

// A drop is a boundary in the original list; keyboard moves use final positions.
export function move(list, from, to, boundary = false) {
  if (boundary && from < to) to--
  if (!Number.isInteger(to) || to < 0 || to >= list.length || from < 0 || from >= list.length || from === to) return false
  const [entry] = list.splice(from, 1)
  list.splice(to, 0, entry)
  return true
}

export function dropPosition(event, index) {
  const rect = event.currentTarget.getBoundingClientRect()
  return index + Number(event.clientY > rect.top + rect.height / 2)
}

function scrollSpeed(y, top, bottom) {
  const zone = Math.min(72, (bottom - top) / 2)
  if (zone <= 0) return 0
  const strength = y < top + zone ? -Math.min(1, (top + zone - y) / zone)
    : Math.max(0, 1 - (bottom - y) / zone)
  return strength * 0.9 // px/ms
}

// Only a drag that began in this editor is ours. Leave file drops to the importer.
export function settingsDrag(editor) {
  let item, edge, root, totals, point, frame, lastFrame, scrolled
  const preview = shallowRef(null)
  function previewAt(zone, boundary) {
    if (preview.value?.zone === zone && preview.value?.boundary === boundary) return
    preview.value = zone ? { zone, boundary, code: item.code, from: item.from } : null
  }
  function checkPreview(target) {
    if (preview.value && !preview.value.zone.contains(target)) previewAt(null)
  }
  function stopScroll() {
    if (frame !== undefined) cancelAnimationFrame(frame)
    point = frame = lastFrame = undefined
  }
  function scrollTarget(x, y) {
    const page = document.scrollingElement
    const { clientWidth: width, clientHeight: height } = document.documentElement
    if (!page || x < 0 || x >= width || y < 0 || y >= height) return
    const hit = document.elementFromPoint(x, y)
    function candidate(node, top, bottom) {
      const speed = scrollSpeed(y, top, bottom)
      if (speed < 0 ? node.scrollTop > 0 : speed > 0 && node.scrollTop < node.scrollHeight - node.clientHeight) {
        return { node, speed, hit }
      }
    }
    // Prefer a scrollable filter list or planner panel under the pointer.
    for (let node = hit; root.contains(node); node = node.parentElement) {
      if (node.scrollHeight <= node.clientHeight) continue
      const style = getComputedStyle(node)
      if (!/^(auto|scroll)$/.test(style.overflowY)) continue
      const rect = node.getBoundingClientRect()
      const top = rect.top + node.clientTop
      const target = candidate(node, Math.max(0, top), Math.min(height, top + node.clientHeight))
      if (target) return target
    }
    const { scrollPaddingTop, scrollPaddingBottom } = getComputedStyle(page)
    let top = parseFloat(scrollPaddingTop) || 0
    const bottom = height - (parseFloat(scrollPaddingBottom) || 0)
    // The compact planner has an extra sticky totals row above the drop targets.
    if (totals) {
      const rect = totals.getBoundingClientRect()
      if (x >= rect.left && x < rect.right && rect.top <= parseFloat(getComputedStyle(totals).top) + 1) {
        top = Math.max(top, rect.bottom)
      }
    }
    return candidate(page, top, bottom)
  }
  function tick(time) {
    frame = undefined
    if (!root.isConnected) return end()
    const elapsed = lastFrame === undefined ? 16 : Math.min(time - lastFrame, 32)
    const target = scrollTarget(...point)
    if (target) {
      const { node, speed, hit } = target
      if (edge && !edge.contains(hit)) clearEdge()
      checkPreview(hit)
      const before = node.scrollTop
      node.scrollBy({ top: Math.sign(speed) * Math.max(1, Math.abs(speed * elapsed)), behavior: 'instant' })
      if (node.scrollTop !== before) {
        scrolled = true
        lastFrame = time
        frame = requestAnimationFrame(tick)
        return
      }
    }
    lastFrame = undefined
  }
  function track(event) {
    checkPreview(event.target)
    if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return
    point = [event.clientX, event.clientY]
    frame ??= requestAnimationFrame(tick)
    // While scrolling, a gap or sticky bar can move out from under the pointer.
    // Keep the native drop eligible until we can hit-test its final position.
    if (scrollTarget(...point)) {
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = item.from === 'separator' ? 'copy' : 'move'
    }
  }
  function retargetDrop(event) {
    stopScroll()
    if (!scrolled) return
    scrolled = false
    const { clientX, clientY, dataTransfer } = event
    const hit = document.elementFromPoint(clientX, clientY)
    if (hit === event.target) return
    // Chromium can deliver a stationary drop to the last dragover target, even
    // after that row has scrolled out of view. Keep the existing target handlers.
    event.preventDefault()
    event.stopPropagation()
    if (root.contains(hit)) hit.dispatchEvent(new DragEvent('drop', {
      bubbles: true, cancelable: true, clientX, clientY, dataTransfer,
    }))
    end()
  }
  function exit(event) {
    // A native drag may leave the tab and come back; pause scrolling, not the drag.
    const { clientX: x, clientY: y, relatedTarget } = event
    if (!relatedTarget && ((!x && !y) || !document.elementFromPoint(x, y))) {
      stopScroll()
      clearEdge()
      previewAt(null)
    }
  }
  function clearEdge() {
    if (edge) delete edge.dataset.dropEdge
    edge = null
  }
  function leave(event) {
    if (edge === event.currentTarget && !edge.contains(event.relatedTarget)) clearEdge()
  }
  const listeners = { dragenter: track, dragover: track, dragleave: exit, dragend: end, drop: retargetDrop }
  function end() {
    if (!root) return
    stopScroll()
    for (const [type, handle] of Object.entries(listeners)) document.removeEventListener(type, handle, true)
    document.removeEventListener('drop', end)
    root.classList.remove('dragging')
    root.querySelectorAll('.stockpile-filter.receiving').forEach(filter => filter.classList.remove('receiving'))
    item = root = totals = null
    scrolled = false
    clearEdge()
    previewAt(null)
  }
  if (getCurrentScope()) onScopeDispose(end)
  function start(event, value) {
    end()
    root = editor.value
    item = value
    root.classList.add('dragging')
    totals = root.querySelector('.stockpile-report.compact .totals')
    // Capture even over non-targets and before row handlers stop propagation.
    for (const [type, handle] of Object.entries(listeners)) document.addEventListener(type, handle, true)
    document.addEventListener('drop', end)
    if (event.dataTransfer) {
      event.dataTransfer.setData('text/plain', value.code ?? value.from)
      event.dataTransfer.effectAllowed = 'copyMove'
    }
  }
  function over(event, effect, index, boundary) {
    event.preventDefault()
    event.stopPropagation()
    if (event.dataTransfer) event.dataTransfer.dropEffect = effect
    if (edge !== event.currentTarget) clearEdge()
    if (index === undefined) return
    edge = event.currentTarget
    edge.dataset.dropEdge = (boundary ?? dropPosition(event, index)) === index ? 'y-before' : 'y-after'
  }
  function finish(event) {
    if (!item) return
    event.preventDefault()
    event.stopPropagation()
    const dropped = item
    end()
    return dropped
  }
  return { get item() { return item }, get preview() { return preview.value }, previewAt, start, over, leave, finish, end, clearEdge }
}

// The insertion preview already moved the destination. Animate only the remaining
// shifts (notably the gap at the source), accounting for the grid's CSS zoom.
export function settleRows(editor, code) {
  if (!editor.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const rows = [...editor.querySelectorAll('.frontline-tile .item, .crate-editor .line')]
    .filter(row => row.parentElement.dataset.code !== code)
    .map(row => [row, row.getBoundingClientRect()])
  requestAnimationFrame(() => {
    for (const [row, before] of rows) {
      if (!row.isConnected || !before.width) continue
      const { x, y } = row.getBoundingClientRect()
      if (x === before.x && y === before.y) continue
      const scale = row.offsetWidth / before.width
      const transform = `translate(${(before.x - x) * scale}px, ${(before.y - y) * scale}px)`
      row.animate([{ transform }, { transform:'none' }], { duration:160, easing:'ease-out' })
    }
  })
}
