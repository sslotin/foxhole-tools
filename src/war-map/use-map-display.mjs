import { computed } from 'vue'

// A pan changes the viewBox, not necessarily which regions or markers are
// mounted. Keep the list stable until a member changes (including its order).
function stable(previous, next) {
  return previous?.length === next.length && next.every((item, i) => previous[i] === item) ? previous : next
}

export function useMapDisplay({ view, viewport, details }, radius, regions, positions, square) {
  const pixelsPerUnit = computed(() => (viewport.value?.[0] ?? 800) / view.value[2])
  const symbolScale = computed(() => 1.65 / pixelsPerUnit.value)
  const iconRadius = computed(() => Math.min(7, 4 + pixelsPerUnit.value * .65))
  function onScreen(x, y, dx, dy = dx) {
    const [left, top, width, height] = view.value
    return x + dx >= left && x - dx <= left + width && y + dy >= top && y - dy <= top + height
  }
  const visible = computed(previous => {
    const r = radius.value, halfHeight = square?.value ? r : Math.sqrt(3) * r / 2
    return stable(previous, regions().filter(hex => onScreen(hex.cx, hex.cy, r, halfHeight)))
  })
  // Gather in paint order only when the region list or source data changes.
  // On each pan, just test those candidates against the padded viewport.
  function visibleMarkers(gather, position = item => item) {
    const candidates = computed(gather)
    return computed(previous => {
      const padding = symbolScale.value * (iconRadius.value + 2)
      return stable(previous, candidates.value.filter(item => {
        const { px, py } = position(item)
        return onScreen(px, py, padding)
      }))
    })
  }
  const historical = visibleMarkers(() => {
    const byRegion = details.value && positions()
    return byRegion ? visible.value.flatMap(hex => byRegion.get(hex.id) ?? []) : []
  })
  return { pixelsPerUnit, symbolScale, iconRadius, onScreen, visible, visibleMarkers, historical }
}
