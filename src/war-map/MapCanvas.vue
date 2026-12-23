<script setup>
import { computed, onScopeDispose, ref, watch } from 'vue'
import { casualtyLabel, hexPoints, isScorched, matchesLayer, point, teamClass, teams } from './model.mjs'
import { useMapCamera } from './use-map-camera.mjs'
import { insideHex, metresPerUnit, svgPoint } from './geometry.mjs'
import MapOverviewLabel from './MapOverviewLabel.vue'
import MapSubhexNames from './MapSubhexNames.vue'
import MapSiteIcon from './MapSiteIcon.vue'
import { historyCells } from './history-rows.mjs'
import { nativeSites } from './subregions.mjs'
import MapRuler from './MapRuler.vue'
import { captureTint, currentControlSites, territoryCells } from './territory.mjs'
import { maxSnapMetres, sourceKey } from './routing-graph.mjs'

import MapArt from './MapArt.vue'
import HistoricalPositions from './HistoricalPositions.vue'
import MapLayer from './MapLayer.vue'
import { useMapDisplay } from './use-map-display.mjs'
import RdzOverlay from './RdzOverlay.vue'

const props = defineProps(['atlas','regions','region','layer','selected','label','matches','routeTool','routeDrawing','routeHoverDrawing','hasRouteWaypoints','routeBusy','routeIssue','roadLayer','waterStops','rdz','inspectorTarget','visible','rateStatus','history','minimal','ages','starting'])
const emit = defineEmits(['region','site','hover','route-hover','route-waypoint','route-undo','route-exit'])
const svg = ref(null)
const camera = useMapCamera(() => props.atlas, svg)
const { z, view, pan, details:modeDetails } = camera
const cursor = ref(null)
const rulerStart = computed(() => props.routeDrawing?.waypoints?.length === 1 ? props.routeDrawing.waypoints[0] : null)
const radius = computed(() => props.atlas.geometry.hexRadius)
const { pixelsPerUnit, symbolScale, iconRadius, onScreen, visible, visibleMarkers, historical:positions } =
  useMapDisplay(camera, radius, () => props.regions, () => props.history?.positions)
const sites = visibleMarkers(() => {
  const shown = [], details = modeDetails.value, stops = props.waterStops
  if (!details && !stops) return shown
  for (const hex of visible.value) {
    // Transfer ports ignore the layer filter and paint last within their hex.
    const transfers = []
    for (const site of hex.sites) {
      if (stops && site.iconType === 52 && !(site.flags & 20) && stops.has(sourceKey({ ...site, region:hex.id }))) {
        transfers.push({ hex, site, transfer:true })
      } else if (details && matchesLayer(site, props.layer)) shown.push({ hex, site, transfer:false })
    }
    shown.push(...transfers)
  }
  return shown
}, item => item.site)
const visibleIcons = computed(() => sites.value.map(s => s.site).concat(positions.value))
const names = computed(() => visible.value.flatMap(hex => {
  function place(name, coordinates, takenAt, lastOwner, lostAt) {
    const [px,py] = point(hex,coordinates,radius.value)
    return { name, px, py, takenAt, lastOwner, lostAt }
  }
  return props.history ? [...hex.sites, ...hex.labels.map(label => place(label.name, label))]
    : nativeSites(hex.id).map(site => place(site.name, site.coordinates,
      props.ages?.times.get(site.id), props.ages?.lastOwners?.get(site.id), props.ages?.losses?.get(site.id)))
}))
const unavailable = hex => props.history && (hex.status === 'disabled' || hex.status === 'unknown')
const rdzRegions = computed(() => visible.value.filter(hex => !unavailable(hex)))
function summary(hex) {
  if (unavailable(hex)) return hex.status === 'disabled' ? 'Disabled' : 'Availability unverified'
  if (props.history && !props.history.hasRegional) return hex.observed ? 'Recorded observations' : 'No observations'
  return casualtyLabel(hex.casualtyRate, hex.casualties)
}
const partitions = new Map()
const cells = computed(() => props.history ? historyCells(props.regions, props.history, partitions)
  : new Map(props.regions.map(hex => {
    const seeds = currentControlSites(hex, radius.value, props.ages?.times)
    return [hex.id, territoryCells(hex, radius.value, seeds, false, partitions)]
  })))
const marker = computed(() => {
  if (props.selected) return props.selected
  if (!props.label || !props.region) return null
  const [px, py] = point(props.region, props.label, radius.value)
  return { px, py, name: props.label.name }
})
const highlighted = computed(() => {
  const selected = marker.value && props.region ? [{region:props.region.id, site:marker.value.i, point:props.selected ?? props.label}] : []
  const matches = new Set()
  for (const hit of props.matches ?? selected) {
    const group = cells.value.get(hit.region)
    if (!group?.length) continue
    if (!hit.point) { group.forEach(cell => matches.add(cell)); continue }
    const base = group.find(cell => cell.id === hit.site)
    if (base) { matches.add(base); continue }
    // Labels and facilities don't own cells. Use the same normalized distance
    // as the clipped Voronoi partition, not the nearest icon on screen.
    const hex = props.regions.find(r => r.id === hit.region)
    const [x,y] = point(hex, hit.point, radius.value)
    if (!insideHex([x,y], hex, radius.value)) continue
    const distance = cell => (cell.px-x)**2 + (cell.py-y)**2 * 4/3
    matches.add(group.reduce((a,b) => distance(a) <= distance(b) ? a : b))
  }
  return matches
})
let drag = null, release = null, suppressClick = false, hovered = '', mapSelection = null, holdTimer
const touchPreview = ref(false)
const atWaypoint = ref(false)
function cancelDrag() {
  clearTimeout(holdTimer)
  drag = release = null
}
onScopeDispose(cancelDrag)
watch(() => props.visible, visible => {
  if (!visible) { cancelDrag(); clearRouteHover() }
})
watch([() => props.region?.id, () => marker.value?.px, () => marker.value?.py], ([id, px, py], previous) => {
  // Re-entering the present capture may restore a bookmarked inspector region, not a camera target.
  if (!previous.length && camera.restored) return
  const [previousId] = previous
  const regionChanged = id !== previousId
  if (regionChanged) {
    hovered = ''
    cancelDrag()
    if (mapSelection !== id) cursor.value = null
    emit('route-hover', null)
  }
  if (!id || mapSelection === id) return
  if (regionChanged || (px != null && (!modeDetails.value || !onScreen(px, py, -symbolScale.value * 12)))) {
    camera.focus(px ?? props.region.cx, py ?? props.region.cy, !regionChanged)
  }
}, { immediate: true })
function selectSite(hex, site, e, pointer, target) {
  if (props.routeTool === 'waypoints') return
  if (mapRouting.value && pointer) {
    // The marker's invisible inspection target can overlap the road, deck or ground beside it.
    // Only the visible storage symbol selects its linked entrance; otherwise use the actual click.
    const position = site.category === 'stockpile' && !target?.closest('.site-hit')
      ? storagePosition(hex,site) : routePosition(clickPoint(e))
    if (position) emit('route-waypoint', position)
  }
  mapSelection = hex.id
  if (hex.id !== props.region?.id) emit('region', hex.id)
  emit('site', site.i)
  // Region and site emissions are handled together; neither changes the map view.
  queueMicrotask(() => { mapSelection = null })
}

const routing = computed(() => props.routeTool === 'nearest' || props.routeTool === 'waypoints')
const mapRouting = computed(() => props.routeTool === 'map')
const routingHover = computed(() => mapRouting.value || props.routeTool === 'nearest')
const routeDrawings = computed(() => [props.routeHoverDrawing, props.routeDrawing].filter(Boolean))
const cursorEta = computed(() => {
  if (!mapRouting.value || props.routeBusy) return
  // Never attach the previous total to an unreachable preview target.
  const route = atWaypoint.value ? !props.routeIssue && props.routeDrawing : props.routeHoverDrawing
  return route?.etas?.[0]?.time
})
// Rendering a wrap as one polyline would draw a shortcut across the continent.
function segments({shape:line, breaks:cuts}) {
  if (!cuts?.length) return [line]
  return [...cuts, line.length].map((end,i) => line.slice(cuts[i-1] ?? 0, end))
}
function routeLabelPosition({ shape: [[x, y]], timeLabel }) {
  const [left, top, width] = view.value
  const pad = Math.min(width / 2, (timeLabel.length * 2.4 + 3) * symbolScale.value)
  return [Math.max(left + pad, Math.min(left + width - pad, x)), Math.max(top + 10 * symbolScale.value, y - 6 * symbolScale.value)]
}
function undo() {
  if (mapRouting.value && props.hasRouteWaypoints && !props.routeBusy) emit('route-undo')
}
function clearRouteHover() {
  cursor.value = null
  atWaypoint.value = false
  touchPreview.value = false
  if (routingHover.value) emit('route-hover', null)
}
defineExpose({ clearRouteHover })
function zoom(factor) {
  if (camera.zoom(factor)) clearRouteHover()
}
function wheel(e) {
  if (camera.wheel(e)) clearRouteHover()
}
function keys(e) {
  if (e.key === '+' || e.key === '=') zoom(2)
  else if (e.key === '-') zoom(.5)
  else if (e.key === 'Backspace' && mapRouting.value && props.hasRouteWaypoints && !e.altKey && !e.metaKey && !e.ctrlKey) {
    if (!e.repeat) undo()
  } else if (e.key === 'Escape') {
    clearRouteHover()
    if (routing.value || mapRouting.value && props.hasRouteWaypoints) emit('route-exit')
    else if (props.region) emit('region', '')
    else camera.reset()
  } else if (camera.panKey(e.key)) clearRouteHover()
  else return
  e.preventDefault()
}

const hexAt = p => p && props.regions.find(hex => insideHex(p, hex, radius.value))
function hoverRegion(id) {
  if (hovered !== id) { hovered = id; emit('hover', id) }
}
watch(() => props.routeTool, () => emit('route-hover', null))
function routePosition(p, hex = hexAt(p)) {
  if (!hex || unavailable(hex)) return null
  const matrix = svg.value?.getScreenCTM()
  const scale = Math.hypot(matrix?.a ?? 0, matrix?.b ?? 0)
  const metres = metresPerUnit(radius.value)
  // At overview scale 25 m can be smaller than one pixel. Only the road-only fallback
  // gets a wider target; the route still stops on the road, not at the pointer.
  const roadLimit = mapRouting.value && scale ? Math.max(maxSnapMetres / metres, 12 / scale) : undefined
  return { point: p, roadLimit, pixelTolerance: scale ? Math.SQRT2 / scale : 0,
    fraction: scale ? Math.min(1, 8 * metres / (scale * maxSnapMetres)) : 1, region: hex.id }
}
function storagePosition(hex, site) {
  const position = routePosition([site.px,site.py],hex)
  if (position) position.storage = { iconType: site.iconType, x: site.x, y: site.y, flags: site.flags }
  return position
}
function hoveredPosition(target, p, hex) {
  const marker = props.hasRouteWaypoints && mapRouting.value && !target?.closest('.site-hit') && target?.closest('[data-route-storage]')
  if (marker) {
    const region = visible.value.find(r => r.id === marker.dataset.routeRegion)
    const site = region?.sites.find(s => String(s.i) === marker.dataset.routeStorage)
    if (site) return storagePosition(region,site)
  }
  return routePosition(p,hex)
}
function clickPoint(e) {
  // Chromium floors click coordinates but not pointerup. One CSS pixel can
  // move a valid preview off a narrow quay or across a terrain-mask edge.
  const p = release
  release = null
  return svgPoint(svg.value, p && Math.floor(p.clientX) === e.clientX && Math.floor(p.clientY) === e.clientY ? p : e)
}
// Browsers can redirect a touch to a nearby clickable marker. Touch capture
// also retains that target while sliding. Use only the symbol under the finger.
const touchTarget = e => document.elementFromPoint?.(e.clientX, e.clientY) ?? e.target
function activate(e) {
  const pointer = e.type === 'pointerup' || e.detail > 0
  if (pointer && suppressClick) return
  if (pointer && mapRouting.value) {
    cursor.value = svgPoint(svg.value, release ?? e)
    atWaypoint.value = true
  }
  if (pointer && props.routeTool === 'waypoints') return emit('route-waypoint', routePosition(clickPoint(e)))
  const target = e.pointerType === 'touch' ? touchTarget(e) : e.target
  const hit = target?.closest?.('[data-route-region]')
  if (hit) {
    const hex = visible.value.find(r => r.id === hit.dataset.routeRegion)
    if (!hex) return
    if (!hit.hasAttribute('data-site')) return choose(hex.id)
    const site = hex.sites.find(s => String(s.i) === hit.dataset.site)
    if (site) selectSite(hex, site, e, pointer, target)
  } else if (pointer && mapRouting.value) {
    const position = routePosition(clickPoint(e))
    if (position) emit('route-waypoint', position)
  }
}
function preview(target, p, hex) {
  if (mapRouting.value) {
    cursor.value = p
    atWaypoint.value = false
  }
  emit('route-hover', hoveredPosition(target, p, hex))
}
function previewTouch(e) {
  const p = svgPoint(svg.value, e)
  preview(touchTarget(e), p, hexAt(p))
}
function start(e) {
  clearTimeout(holdTimer)
  if (camera.touch(e)) {
    cancelDrag()
    suppressClick = true
    hoverRegion('')
    clearRouteHover()
    return
  }
  if (e.button !== 0 || e.isPrimary === false) return
  suppressClick = false
  release = null
  clearRouteHover()
  const matrix = svg.value?.getScreenCTM()
  if (!matrix) return
  drag = { x: e.clientX, y: e.clientY, scale: Math.hypot(matrix.a, matrix.b), id: e.pointerId, moved: false }
  if (mapRouting.value && e.pointerType === 'touch') {
    holdTimer = setTimeout(() => {
      touchPreview.value = suppressClick = true
      previewTouch(e)
    }, 450)
  }
}
function move(e) {
  if (e.type === 'pointerenter' && e.pointerType === 'touch') return
  if (e.type === 'pointermove' && camera.touch(e)) return
  if (!drag || drag.id !== e.pointerId) {
    if (e.type !== 'pointermove' && e.type !== 'pointerenter') return
    const p = svgPoint(svg.value, e)
    const hex = hexAt(p)
    hoverRegion(hex?.id ?? '')
    if (routingHover.value) {
      if (e.buttons) clearRouteHover()
      else preview(e.target, p, hex)
    }
    return
  }
  if (touchPreview.value) return previewTouch(e)
  if (!drag.moved) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return
    clearTimeout(holdTimer)
    suppressClick = drag.moved = true
    hoverRegion('')
    clearRouteHover()
    if (e.type === 'pointermove') svg.value.setPointerCapture?.(e.pointerId)
  }
  if (z.value !== 1 && drag.scale) pan((drag.x - e.clientX)/drag.scale, (drag.y - e.clientY)/drag.scale)
  drag.x = e.clientX
  drag.y = e.clientY
}
function end(e) {
  // Capture transferred from a marker to the SVG bubbles a loss from the marker.
  if (e.type === 'lostpointercapture' && e.target !== svg.value) return
  if (camera.touch(e) || drag?.id !== e.pointerId) return
  clearTimeout(holdTimer)
  if (e.type === 'pointerup') {
    move(e)
    if (e.pointerType === 'touch') {
      // Chromium can omit the click immediately after a gesture. Use the
      // precise release once and ignore any subsequent compatibility click.
      activate(e)
      suppressClick = true
    } else if (!drag.moved) release = { clientX:e.clientX, clientY:e.clientY }
  } else if (touchPreview.value) clearRouteHover()
  drag = null
}
function leave(e) {
  if (e.pointerType !== 'touch') cancelDrag()
  hoverRegion('')
  if (e.pointerType !== 'touch' || !touchPreview.value) clearRouteHover()
}
function choose(id) {
  svg.value.focus({ preventScroll: true })
  emit('region', id)
}
function labelKey(event, id) {
  if (props.minimal || !['Enter', ' '].includes(event.key)) return
  event.preventDefault()
  choose(id)
}

const hasRates = computed(() => props.regions.some(hex => hex.casualtyRate))
</script>

<template>
  <div class="canvas">
    <svg ref="svg" class="surface" :class="{zoomed:z!==1,waypoint:routeTool==='waypoints','history-surface':history}" :viewBox="view.join(' ')" tabindex="0" role="group" aria-label="World map. Scroll, pinch or use plus and minus to zoom. Drag or use arrow keys to pan. Select one waypoint to measure. Right-click or Backspace to undo the last waypoint."
      @wheel.prevent="wheel" @keydown="keys" @click.capture="activate" @contextmenu.prevent="!touchPreview && $event.pointerType !== 'touch' && undo()" @pointerdown="start" @pointerenter="move" @pointermove="move" @pointerup="end" @pointercancel="end" @lostpointercapture="end" @pointerleave="leave" @focusout="hoverRegion('')">
      <MapArt :atlas="atlas" :terrain="history?.terrain" :view="starting ? null : view" :pixels-per-unit="pixelsPerUnit" />
      <MapLayer><g v-for="hex in visible" :key="hex.id" class="region-overlay" :class="history && ['hex',hex.status]" :data-region="history && hex.id"
        :data-route-region="history && !minimal && !mapRouting ? hex.id : null">
        <polygon v-if="starting" :points="hexPoints(hex.cx, hex.cy, radius)" fill="none" stroke="#879096" />
        <polygon v-if="history" class="hex-fill" :class="{missing:!hex.observed}" :points="hex.points" />
        <polygon v-for="cell in cells.get(hex.id)" :key="cell.id" class="subhex" :points="cell.points"
          :style="captureTint(cell, history?.cursor ?? ages?.at)"
          :class="[cell.tone, cell.estimate && `estimate-${cell.estimate}`, {estimated:cell.estimate,contested:cell.wasTeam,highlight:highlighted.has(cell)}]" />
        <polygon v-if="history" class="hex-outline" :class="{missing:!hex.observed}" :points="hex.points" />
      </g></MapLayer>
      <RdzOverlay v-if="rdz" :regions="rdzRegions" :radius="radius" />
      <path v-if="roadLayer" :d="roadLayer" class="mapped-roads" vector-effect="non-scaling-stroke" aria-hidden="true" />
      <!-- Chrome makes SVG text click-focusable even without tabindex if it has a focus listener. -->
      <MapLayer v-if="!modeDetails"><g class="region-labels">
        <MapOverviewLabel v-for="hex in visible" :key="hex.id" :hex="hex" :radius="radius" :rate="hex.casualtyRate" :total="hex.casualties" :show-casualties="starting ? !!hex.casualties : !history || history.hasRegional"
          :unavailable="unavailable(hex) ? hex.status === 'disabled' ? 'Disabled' : '?' : ''"
          :role="minimal ? undefined : 'button'" :tabindex="minimal ? undefined : 0" :aria-label="minimal ? undefined : `Inspect ${hex.name}`"
          :data-route-region="minimal ? undefined : hex.id" @pointerenter="hoverRegion(hex.id)"
          v-on="minimal ? {} : { keydown: e => labelKey(e, hex.id), focus: () => hoverRegion(hex.id) }">
          <title>{{ hex.name }} · {{ summary(hex) }}</title>
        </MapOverviewLabel>
      </g></MapLayer>
      <HistoricalPositions v-if="positions.length" :sites="positions" :status-for="history?.statusFor" :scale="symbolScale" :radius="iconRadius" />
      <MapSubhexNames v-if="modeDetails && pixelsPerUnit >= .9" :view="view" :pixels-per-unit="pixelsPerUnit" :places="names" :icons="visibleIcons" :time="history?.cursor ?? ages?.at" :live="!history && ages?.live" />
      <MapLayer><g v-for="{hex,site:s,transfer} in sites" :key="`${hex.id}-${s.i}`" :transform="`translate(${s.px},${s.py}) scale(${symbolScale})`" class="site" :class="[teamClass(s.teamId),{scorched:isScorched(s)}]"
        :data-region="history && hex.id" :data-route-storage="s.category==='stockpile' ? s.i : null" :data-route-region="hex.id" :data-site="s.i">
        <title>{{ s.name || s.type }} · {{ s.type }} · {{ teams[s.teamId] ?? 'Unknown team' }}</title>
        <circle class="site-hit" :r="iconRadius + 1" fill="transparent" stroke="none" />
        <MapSiteIcon :class="{'transfer-port':transfer}" :icon-type="s.iconType" :team-id="s.teamId" :flags="s.flags" :r="iconRadius" />
      </g></MapLayer>
      <g v-for="(routeDrawing, i) in routeDrawings" :key="i" class="route-drawing" :class="{ 'hover-route': routeDrawing === routeHoverDrawing }" aria-hidden="true">
        <path v-if="routeDrawing.network" :d="routeDrawing.network" fill="none" stroke="#ffe0a2" stroke-opacity=".6" stroke-width="1" vector-effect="non-scaling-stroke" />
        <g class="route-lines" fill="none" :stroke="routeDrawing === routeHoverDrawing ? '#ddd' : '#ccc'" stroke-width="2" opacity=".55">
          <polyline v-for="(line,j) in routeDrawing.landShapes" :key="`truck-${j}`" class="route-truck" :points="line.join(' ')" />
          <template v-for="(line,j) in segments(routeDrawing)" :key="`main-${j}`">
            <polyline v-if="line.length>1" class="route-line" :points="line.join(' ')" />
          </template>
        </g>
        <template v-for="cut in routeDrawing.breaks" :key="cut">
          <circle v-for="p in routeDrawing.shape.slice(cut-1,cut+1)" :key="p[0]" class="ocean-exit" :cx="p[0]" :cy="p[1]" :r="symbolScale*3" />
        </template>
        <circle v-for="(p,i) in routeDrawing.waypoints" :key="i" :cx="p[0]" :cy="p[1]" :r="symbolScale*2" />
        <circle v-if="routeDrawing.shape.length && !routeDrawing.waypoints.length" :cx="routeDrawing.shape[0][0]" :cy="routeDrawing.shape[0][1]" :r="symbolScale*2" />
        <text v-if="!mapRouting && routeDrawing.timeLabel && routeDrawing.shape.length" class="route-time" text-anchor="middle"
          :transform="`translate(${routeLabelPosition(routeDrawing)}) scale(${symbolScale})`">{{ routeDrawing.timeLabel }}</text>
      </g>
      <MapRuler v-if="cursor && (cursorEta || rulerStart && !atWaypoint)" :start="!atWaypoint && rulerStart" :end="cursor" :eta="cursorEta" :hex-radius="radius" :view="view" :pixels-per-unit="pixelsPerUnit" />
    </svg>
    <Teleport v-if="!minimal" :to="inspectorTarget || 'body'" :disabled="!inspectorTarget"><div class="canvas-help" v-show="props.visible !== false">
    <p v-if="routeIssue || routeDrawing?.instruction" class="canvas-note" role="status">{{ routeIssue || routeDrawing.instruction }}</p>
    <div v-if="touchPreview" class="route-actions"><button type="button" @click="clearRouteHover">close preview</button></div>
    <div v-else-if="hasRouteWaypoints" class="route-actions">
      <button v-if="mapRouting" class="undo-waypoint" type="button" :disabled="routeBusy" title="Remove last waypoint (right-click or Backspace)" @click="undo">undo last</button>
      <button class="clear-waypoints" type="button" @click="emit('route-exit')">clear waypoints</button>
    </div>
    <p v-if="rateStatus || !history && !hasRates" class="canvas-note" role="status">{{ rateStatus || 'Recent rates need two comparable captures. A dash means not reported, not zero.' }}</p>
    <p v-if="routing" class="canvas-note">{{ routeTool==='waypoints' ? 'click to add a waypoint' : 'hover near the supplied network to find a route' }} · escape to inspect the map</p>
    <p v-else class="canvas-note"><span v-if="!modeDetails && (!history || history.hasRegional)">Warden and Colonial · casualties/h above the name, totals below · </span>one waypoint measures straight-line distance · right-click to undo last · Esc to clear</p>
    </div></Teleport>
  </div>
</template>

<style scoped src="./map-surface.css"></style>

<style scoped>
.hex-fill{fill:transparent;pointer-events:all}.hex.unknown .hex-fill{fill:#303b40}.hex.disabled .hex-fill{fill:#15191c}
.hex-outline{fill:none;stroke-width:.8;stroke-opacity:.55;vector-effect:non-scaling-stroke}
.hex-outline.missing,.hex.unknown .hex-outline{stroke:#82939a;stroke-dasharray:4 4}.hex.disabled .hex-outline{stroke:#535b60;stroke-dasharray:none}
.subhex.estimated{stroke-dasharray:1 3;stroke-opacity:.55}
.mapped-roads{fill:none;stroke:#ebd5a5;stroke-width:1;stroke-opacity:.55;pointer-events:none}
.route-actions{font-size:.8rem;display:flex;gap:.3rem;padding:.25rem 0}.canvas-note{color:#b4c3c6;font-size:.8rem;padding:.45rem .75rem;margin:0;border-top:1px solid #344249}
.region-overlay{pointer-events:none}.site.scorched{fill:#9a8175}
.surface.waypoint :is(.region-name,.site),.surface.waypoint:not(.zoomed){cursor:crosshair}
.route-drawing{pointer-events:none}.route-drawing .ocean-exit{fill:#162c37;stroke:#8be4f3;stroke-width:2;vector-effect:non-scaling-stroke}
.route-lines polyline{stroke-linecap:round;stroke-linejoin:round;vector-effect:non-scaling-stroke}.route-time{font:650 8px system-ui;fill:#fff0a8;paint-order:stroke;stroke:#142331;stroke-width:2.4px;stroke-linejoin:round}
@media (pointer:coarse){.route-actions button{min-height:42px;flex:1}}
</style>
