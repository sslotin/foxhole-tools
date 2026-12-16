import { computed, inject, shallowReactive, shallowRef, watch } from 'vue'
import { frame } from './model.mjs'

export const mapCameraKey = Symbol('map-camera')
export function createMapCamera() {
  const poses = shallowReactive(new Map())
  return { poses, viewport: shallowRef(null), atOverview: atlas => !!atlas && poses.get(footprint(atlas))?.z === 1 }
}
const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi))
const overview = { z: 1, cx: null, cy: null }
const minZoom = .5
const detailZoom = 4
const origin = atlas => atlas.cameraOrigin ?? [0, 0]

function footprint(atlas) {
  const { shape, width, height, hexRadius } = atlas.geometry
  // Ignore export rounding; changing the footprint starts at its own overview.
  return [shape ?? 'hex', ...[...origin(atlas), width, height, hexRadius].map(n => Math.round(n * 1e5))].join(':')
}
function axis(origin, size, visible, centre) {
  const far = origin + size - visible
  if (centre == null) return (origin + far) / 2
  // On the padded axis of a wide or tall viewport, allow the atlas to move within the padding.
  return clamp(centre - visible / 2, Math.min(origin, far), Math.max(origin, far))
}

export function useMapCamera(atlas, svg) {
  const { poses, viewport } = inject(mapCameraKey, null) ?? createMapCamera()
  const key = computed(() => footprint(atlas()))
  const restored = poses.has(key.value)
  if (!restored) poses.set(key.value, overview)
  watch(svg, (el, _, onCleanup) => {
    if (!el) return
    function update(width, height) {
      // A retained surface hidden by v-show reports zero, not a new viewport.
      if (width > 0 && height > 0) viewport.value = [width, height]
    }
    if (!viewport.value || typeof ResizeObserver === 'undefined') update(el.clientWidth, el.clientHeight)
    if (typeof ResizeObserver === 'undefined') return
    const resize = new ResizeObserver(([entry]) => {
      if (entry?.target === svg.value) update(entry.contentRect.width, entry.contentRect.height)
    })
    resize.observe(el)
    onCleanup(() => resize.disconnect())
  }, { flush: 'post' })
  const pose = computed(() => poses.get(key.value) ?? overview)
  const z = computed(() => pose.value.z)
  const details = computed(() => z.value >= detailZoom)
  const view = computed(() => {
    const [x, y, w, h] = frame(atlas()), [ox, oy] = origin(atlas())
    const { z, cx, cy } = pose.value
    const aspect = viewport.value ? viewport.value[0] / viewport.value[1] : w / h
    const vw = Math.max(w, h * aspect) / z, vh = Math.max(h, w / aspect) / z
    return [axis(x, w, vw, cx == null ? null : cx - ox), axis(y, h, vh, cy == null ? null : cy - oy), vw, vh]
  })
  function center(cx, cy, next = z.value) {
    const [ox, oy] = origin(atlas())
    poses.set(key.value, { z: next, cx: cx + ox, cy: cy + oy })
  }
  function focus(x, y, keepZoom = false) {
    center(x, y, keepZoom ? Math.max(z.value, detailZoom) : detailZoom)
  }
  // Preserve the world point under the cursor or the moving midpoint of a pinch.
  function zoom(factor, from, to = from) {
    const next = clamp(z.value * factor, minZoom, 16)
    if (next === z.value && from === to) return false
    const [x, y, w, h] = view.value
    let cx = x + w / 2, cy = y + h / 2
    if (from) {
      const box = svg.value.getBoundingClientRect()
      const scale = Math.min(box.width / w, box.height / h)
      if (!scale) return false
      const mx = box.left + box.width / 2, my = box.top + box.height / 2
      cx += ((from.x - mx) - (to.x - mx) * z.value / next) / scale
      cy += ((from.y - my) - (to.y - my) * z.value / next) / scale
    }
    center(cx, cy, next)
    return true
  }
  function wheel(e) {
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? svg.value.getBoundingClientRect().height : 1)
    return zoom(Math.exp(-clamp(delta, -250, 250) * .0025), { x:e.clientX, y:e.clientY })
  }
  const fingers = new Map()
  let pinching = false
  function midpoint() {
    const [a, b = a] = fingers.values()
    return { x:(a.x + b.x)/2, y:(a.y + b.y)/2, span:Math.max(4, Math.hypot(a.x-b.x, a.y-b.y)) }
  }
  // One finger is still a normal tap/drag. Once a second finger joins, own the
  // gesture through the last release, including a one-finger pan at the end.
  function touch(e) {
    if (e.pointerType !== 'touch') return false
    const id = e.pointerId
    if (e.type === 'pointerdown') {
      if (e.isPrimary) { fingers.clear(); pinching = false }
      fingers.set(id, { x:e.clientX, y:e.clientY })
      if (fingers.size === 2) {
        pinching = true
        for (const finger of fingers.keys()) svg.value.setPointerCapture?.(finger)
      }
      return pinching
    }
    if (!fingers.has(id)) return false
    const consumed = pinching
    if (e.type === 'pointermove') {
      const before = pinching && midpoint()
      fingers.set(id, { x:e.clientX, y:e.clientY })
      if (before) {
        const after = midpoint()
        zoom(after.span / before.span, before, after)
      }
    } else {
      fingers.delete(id)
      if (!fingers.size) pinching = false
    }
    return consumed
  }
  function pan(dx, dy) {
    const [x, y, w, h] = view.value
    center(x + w / 2 + dx, y + h / 2 + dy)
  }
  function panKey(key) {
    if (z.value === 1 || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return false
    pan((({ ArrowLeft: -1, ArrowRight: 1 })[key] ?? 0) * view.value[2] / 5,
      (({ ArrowUp: -1, ArrowDown: 1 })[key] ?? 0) * view.value[3] / 5)
    return true
  }
  return { restored, viewport, z, details, view, focus, zoom, wheel, touch, pan, panKey, reset: () => poses.set(key.value, overview) }
}
