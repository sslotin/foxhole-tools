<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import PlaceSearch from '../war-map/PlaceSearch.vue'
import { searchPlaces } from '../war-map/place-search.mjs'
import { casualtyLabel, hexPoints, point, teams, validPoint } from '../war-map/model.mjs'
import { useMapCamera } from '../war-map/use-map-camera.mjs'
import { insideHex, svgPoint } from '../war-map/geometry.mjs'
import MapOverviewLabel from '../war-map/MapOverviewLabel.vue'
import CasualtyFigures from '../war-map/CasualtyFigures.vue'
import MapSubhexNames from '../war-map/MapSubhexNames.vue'
import MapSiteIcon from '../war-map/MapSiteIcon.vue'
import MapRuler from '../war-map/MapRuler.vue'
import { captureTint, controlTone, territoryCells } from '../war-map/territory.mjs'
import { siteIdentity } from './openings.mjs'
import { matchSubregion } from '../war-map/subregions.mjs'
import { timestamp } from './model.mjs'

import { historyShading } from './history-shading.mjs'
import MapArt from '../war-map/MapArt.vue'
import RdzOverlay from '../war-map/RdzOverlay.vue'

const props = defineProps({ minimal: Boolean, eventHighlight: Object, atlas: Object, observations: Map, anchors: Map, openingSites: Array, useNativeSeeds: Boolean, region: String, observedAt: Number, cursor: Number, opening: Boolean, openingBasis: String, beyondCoverage: Boolean, casualties: Object, hasRegional: Boolean, casualtiesLoading: Boolean, casualtiesError: Boolean, inspectorTarget: Object, modernArt: Boolean, improved: Boolean, rdz: Boolean })
const emit = defineEmits(['region','hover','retry-casualties'])
const query = ref(''), svg = ref(null)
const camera = useMapCamera(() => props.atlas, svg)
const { z, view, zoom, viewport, details } = camera
const square = computed(() => props.atlas.geometry.shape === 'square')
// Art is an explicitly gated modern reference, never a fallback for other layouts.
const withArt = computed(() => props.modernArt && !square.value && !props.atlas.cameraOrigin)
const radius = computed(() => props.atlas.geometry.hexRadius)
const halfHeight = computed(() => square.value ? radius.value : Math.sqrt(3) * radius.value / 2)
const pixelsPerUnit = computed(() => (viewport.value?.[0] ?? 800) / view.value[2])
const symbolScale = computed(() => 1.65 / pixelsPerUnit.value)
const iconRadius = computed(() => Math.min(7, 4 + pixelsPerUnit.value * .65))
function onScreen(x, y, dx, dy = dx) {
  const [left, top, width, height] = view.value
  return x + dx >= left && x - dx <= left + width && y + dy >= top && y - dy <= top + height
}
function contains([x,y], hex) {
  return square.value ? Math.abs(x - hex.cx) <= radius.value && Math.abs(y - hex.cy) <= radius.value
    : insideHex([x,y], hex, radius.value)
}
const mapPoint = event => svg.value?.getScreenCTM ? svgPoint(svg.value, event) : null
// Replay has no route graph. Keep its ruler points separate from live waypoints.
const points = ref([]), cursorPoint = ref(null)
function placePoint(event, hex) {
  if (!withArt.value || !event || availability(hex)) return
  const p = mapPoint(event)
  if (!p || !contains(p, hex)) return
  cursorPoint.value = null
  points.value = points.value.length === 1 ? [points.value[0],p] : [p]
}
function undoPoint() {
  points.value.pop()
  cursorPoint.value = null
}
watch(withArt, () => { points.value = []; cursorPoint.value = null })
function wheel(event) {
  if (camera.wheel(event)) cursorPoint.value = null
}
let drag = null, suppressClick = false, hovered = ''
function hoverRegion(id) {
  if (hovered !== id) { hovered = id; emit('hover', id) }
}
function startPan(event) {
  cursorPoint.value = null
  if (camera.touch(event)) {
    suppressClick = true
    drag = null
    hoverRegion('')
    return
  }
  if (event.button || event.isPrimary === false) return
  suppressClick = false
  const matrix = svg.value?.getScreenCTM?.()
  if (matrix) drag = { x: event.clientX, y: event.clientY, scale: Math.hypot(matrix.a, matrix.b), id: event.pointerId, moved: false }
}
function pan(event) {
  if (camera.touch(event)) return
  if (!drag || drag.id !== event.pointerId) {
    if (event.pointerType === 'touch') return
    const p = mapPoint(event)
    if (p) hoverRegion(visible.value.find(hex => contains(p, hex))?.id ?? '')
    if (!event.buttons && points.value.length === 1) cursorPoint.value = p
    return
  }
  if (!drag.moved) {
    if (Math.hypot(event.clientX-drag.x, event.clientY-drag.y) < 4) return
    if (event.type === 'pointermove') svg.value.setPointerCapture?.(event.pointerId)
    suppressClick = drag.moved = true
    hoverRegion('')
  }
  if (z.value !== 1 && drag.scale) camera.pan((drag.x-event.clientX)/drag.scale, (drag.y-event.clientY)/drag.scale)
  drag.x = event.clientX
  drag.y = event.clientY
}
function endPan(event) {
  if (event.type === 'lostpointercapture' && event.target !== svg.value) return
  if (camera.touch(event) || drag?.id !== event.pointerId) return
  if (event.type === 'pointerup') {
    pan(event)
    if (event.pointerType === 'touch') {
      activate(event)
      suppressClick = true
    }
  }
  drag = null
}
function leave(event) {
  cursorPoint.value = null
  if (event.pointerType !== 'touch') drag = null
  hoverRegion('')
}
function keys(event) {
  if (['+','=','-'].includes(event.key)) zoom(event.key === '-' ? .5 : 2)
  else if (event.key === 'Backspace' && points.value.length && !event.altKey && !event.metaKey && !event.ctrlKey) {
    if (!event.repeat) undoPoint()
  } else if (event.key === 'Escape') {
    if (points.value.length) points.value = []
    else if (regionId.value) selectRegion('')
    else camera.reset()
  } else if (!camera.panKey(event.key)) return
  cursorPoint.value = null
  event.preventDefault()
}
const losses = id => props.casualties?.regions?.[id] ?? []
const missingCasualties = computed(() => Object.values(props.casualties?.regions ?? {}).every(([total, rate]) => total == null && rate == null))
const noRates = computed(() => Object.values(props.casualties?.regions ?? {}).every(([, rate]) => rate == null))
const rate = id => losses(id)[1]
const total = id => losses(id)[0]
const nameOrder = (a, b) => a.name.localeCompare(b.name)
const geography = computed(() => props.atlas.regions.map(r => {
  const points = square.value ? [[-1,-1],[1,-1],[1,1],[-1,1]]
    .map(([dx, dy]) => `${r.cx + dx * radius.value},${r.cy + dy * radius.value}`).join(' ') : hexPoints(r.cx, r.cy, radius.value)
  return { ...r, points }
}))
const visible = computed(() => geography.value.filter(hex => onScreen(hex.cx, hex.cy, radius.value, halfHeight.value)))
const availability = r => r.status === 'disabled' ? 'Disabled' : r.status === 'unknown' ? 'Availability unverified' : ''
const inactive = computed(() => geography.value.filter(r => r.status === 'disabled').length)
const ordered = computed(() => [...geography.value].sort(nameOrder))
const selectedPlace = ref(null), detailList = ref(null)
// The unified map keeps place search and site inspection separate from the stats scope.
const regionId = computed(() => props.minimal ? selectedPlace.value?.region : props.region)
const active = computed(() => geography.value.find(r => r.id === regionId.value))
const record = computed(() => props.observations.get(regionId.value))
const sites = computed(() => [...(record.value?.sites ?? [])].sort(nameOrder))
watch(() => props.opening, () => { selectedPlace.value = null; query.value = '' })
const markerId = computed(() => selectedPlace.value?.region === regionId.value ? selectedPlace.value?.site : null)
const searchResults = computed(() => searchPlaces(ordered.value, query.value, props.observations))
const searchCells = computed(() => {
  const selected = selectedPlace.value
  const matches = props.eventHighlight ? [props.eventHighlight] : query.value ? searchResults.value
    : selected && !selected.fromMap && selected.region === regionId.value ? [selected] : []
  const result = new Set()
  for (const hit of matches) {
    const area = controls.value.get(hit.region)
    if (!area?.cells.length) continue
    if (hit.site == null) { area.cells.forEach(cell => result.add(cell)); continue }
    const site = area.placed.find(s => s.id === hit.site)
    if (!site) continue
    const ownCell = area.cells.find(cell => cell.id === hit.site)
    if (ownCell) { result.add(ownCell); continue }
    const distance = cell => (cell.px-site.px)**2 + (cell.py-site.py)**2 * (square.value ? 1 : 4/3)
    result.add(area.cells.reduce((a,b) => distance(a) <= distance(b) ? a : b))
  }
  return result
})
function selectRegion(id) {
  selectedPlace.value = null
  query.value = ''
  if (!props.minimal) emit('region', id)
}
function regionKey(event, id) {
  if (props.minimal || !['Enter', ' '].includes(event.key)) return
  event.preventDefault()
  selectRegion(id)
}
function inspectRegion(id) {
  const hex = geography.value.find(r => r.id === id)
  if (hex) camera.focus(hex.cx, hex.cy)
  selectRegion(id)
}
function pickSite(region, site) {
  query.value = ''
  selectedPlace.value = { region, site, fromMap:true }
  if (!props.minimal) emit('region', region)
}
function activate(event) {
  const pointer = event.type === 'pointerup' || event.detail > 0
  if (pointer && suppressClick) return
  const target = event.pointerType === 'touch' ? document.elementFromPoint?.(event.clientX, event.clientY) ?? event.target : event.target
  if (!svg.value.contains(target)) return
  const hit = target.closest('[data-region]')
  const hex = visible.value.find(r => r.id === hit?.dataset.region)
  if (!hex) return
  if (pointer) placePoint(event, hex)
  if (hit.hasAttribute('data-site')) {
    const site = controls.value.get(hex.id).placed.find(s => String(s.id) === hit.dataset.site)
    if (site) pickSite(hex.id, site.id)
  } else if (!props.minimal) {
    svg.value.focus({ preventScroll:true })
    selectRegion(hex.id)
  }
}
async function openPlace(hit) {
  const sameRegion = regionId.value === hit.region
  selectedPlace.value = hit
  const region = geography.value.find(r => r.id === hit.region)
  const site = controls.value.get(hit.region)?.placed.find(s => s.id === hit.site)
  if (site) camera.focus(site.px, site.py, sameRegion)
  else if (region && !sameRegion) camera.focus(region.cx, region.cy)
  if (!props.minimal) emit('region', hit.region)
  query.value = ''
  if (hit.site == null) return
  await nextTick()
  const item = detailList.value?.querySelector('.highlighted')
  if (item) detailList.value.scrollTop = item.offsetTop
}
// Keep visual estimates out of the report, counters, site markers and search.
const estimates = computed(() => props.opening ? new Map()
  : historyShading(props.atlas, props.anchors, props.observations, props.openingSites))
const controls = computed(() => new Map(geography.value.map(hex => {
  if (hex.status === 'disabled') return [hex.id, { placed: [], cells: [], names: [] }]
  function project(site) {
    const [px, py] = point(hex, site.coordinates, radius.value, square.value)
    return { ...site, i: site.id, px, py }
  }
  const placed = (props.observations.get(hex.id)?.sites ?? []).filter(s => validPoint(s.coordinates))
    .map(s => project({ ...s, region: hex.id })).filter(s => contains([s.px,s.py], hex))
  const known = new Set(placed.map(siteIdentity))
  // Verified opening geometry still bounds cells for sites the event log never mentions.
  const unobserved = (props.anchors?.get(hex.id) ?? []).filter(s => validPoint(s.coordinates) && !known.has(siteIdentity(s)))
    .map(s => project({ ...s, owner: null }))
  const names = [...placed, ...unobserved]
  const candidates = names.map(site => {
    const seed = site.seed ?? (props.useNativeSeeds && matchSubregion(hex.id, site.kind, site.name, site.coordinates)?.seed)
    if (!seed) return site
    const [px, py] = point(hex, seed, radius.value, square.value)
    return { ...site, px, py }
  })
  const partition = territoryCells(hex, radius.value, candidates, square.value)
  const byId = new Map(placed.map(s => [s.id, s]))
  const cells = partition.map(cell => {
    const report = byId.get(cell.id)
    const estimate = !report && cell.tone === 'unknown' && partition.length > 1 ? estimates.value.get(cell.id) : undefined
    return { ...cell, estimate, wasTeam: cell.tone === 'unknown' && partition.length > 1 ? report?.wasTeam : undefined }
  })
  return [hex.id, { placed, cells, names }]
})))
// A known place name is geography, not a cursor-visible ownership report.
const names = computed(() => visible.value.flatMap(hex => controls.value.get(hex.id).names))
const highlighted = computed(() => controls.value.get(regionId.value)?.placed.find(s => s.id === markerId.value))
const visibleSites = computed(() => details.value
  ? visible.value.flatMap(hex => controls.value.get(hex.id).placed).filter(site => onScreen(site.px, site.py, symbolScale.value * (iconRadius.value + 2))) : [])
const coverage = computed(() => geography.value.filter(r => r.status !== 'disabled' && props.observations.has(r.id)).length)
function observedAge(site) {
  const minutes=Math.floor((props.cursor-site.at)/60)
  return minutes >= 60 ? `${Math.floor(minutes/60)} h before cursor` : minutes > 0 ? `${minutes} min before cursor` : 'at cursor'
}
// Use the basic family glyph; the archive does not establish a base's tier or flags.
const markerIcon = site => site.kind === 'relic' ? 45 : site.kind === 'town' ? 56 : undefined
const markerOwner = site => props.openingBasis === 'area' ? null : site.owner
const team = site => site.owner == null ? site.source === 'opening' ? 'Unknown' : 'Unknown after loss' : `${teams[site.owner]}${props.openingBasis === 'area' ? ' area' : ''}`
const summary = r => r ? `Warden ${r.WARDENS}, Colonial ${r.COLONIALS}, unclaimed ${r.NONE}, unknown ${r.unknown}` : 'no matched observations by this time'
const hexSummary = hex => availability(hex) || (!props.hasRegional ? summary(props.observations.get(hex.id))
  : casualtyLabel(rate(hex.id), total(hex.id)))
</script>

<template>
  <PlaceSearch v-model:query="query" :results="searchResults" @select="openPlace" />
  <section class="canvas replay-map" :aria-label="opening ? 'Opening map' : 'Replay map'">
    <svg ref="svg" class="surface history-surface" :class="{zoomed:z!==1, 'with-art':withArt}" @click.capture="activate" @contextmenu.prevent="$event.pointerType !== 'touch' && undoPoint()" :viewBox="view.join(' ')" tabindex="0"
      @wheel.prevent="wheel" @keydown="keys" @pointerdown="startPan" @pointermove="pan" @pointerup="endPan" @pointercancel="endPan"
      @pointerleave="leave" @lostpointercapture="endPan" @focusout="hoverRegion('')" role="group" :aria-label="`Foxhole map. Scroll, pinch or use plus and minus to zoom. Drag or use arrow keys to pan.${minimal ? '' : ' Select a region to read its recorded sites.'}${withArt ? ' Click once to measure and again to fix the distance. Right-click or Backspace to undo.' : ''}`">
      <MapArt v-if="withArt" :atlas="atlas" :improved="improved" :view="view" :pixels-per-unit="pixelsPerUnit" />
      <g v-for="hex in visible" :key="hex.id" class="hex" :class="hex.status" :data-region="hex.id" :tabindex="minimal ? undefined : details ? -1 : 0" :role="minimal ? 'img' : 'button'"
        :aria-label="`${hex.name}: ${hexSummary(hex)}`" :aria-pressed="minimal ? undefined : hex.id === regionId"
        @pointerenter="$event.pointerType !== 'touch' && !drag && hoverRegion(hex.id)"
        v-on="minimal ? {} : { focus: () => hoverRegion(hex.id), keydown: e => regionKey(e, hex.id) }">
        <title>{{ hex.name }} · {{ hexSummary(hex) }}</title>
        <polygon class="hex-fill" :points="hex.points" :class="{ missing: !observations.has(hex.id),
          highlight:eventHighlight?.region === hex.id && !eventHighlight.icon && !controls.get(hex.id).cells.length }" />
        <polygon v-for="cell in controls.get(hex.id).cells" :key="cell.id" class="subhex" :points="cell.points"
          :style="captureTint(cell, cursor)"
          :class="[cell.tone, cell.estimate && `estimate-${cell.estimate}`, {estimated:cell.estimate,contested:cell.wasTeam,highlight:searchCells.has(cell)}]" />
        <polygon class="hex-outline" :points="hex.points" :class="{ missing: !observations.has(hex.id) }" />
      </g>
      <RdzOverlay v-if="rdz && !square && atlas.history" :regions="visible.filter(hex => !availability(hex))" :radius="radius" />
      <g v-if="!details" class="region-labels" aria-hidden="true" pointer-events="none">
        <MapOverviewLabel v-for="hex in visible" :key="hex.id" :class="hex.status" :hex="hex" :rate="rate(hex.id)" :total="total(hex.id)" :show-casualties="hasRegional"
          :unavailable="availability(hex) && (hex.status === 'disabled' ? 'Disabled' : '?')" />
      </g>
      <MapSubhexNames v-if="details && pixelsPerUnit >= .9" :view="view" :pixels-per-unit="pixelsPerUnit" :places="names" :icons="visibleSites" :time="cursor" />
      <g v-for="site in visibleSites" :key="`${site.region}-${site.id}`" class="site" :class="controlTone(markerOwner(site))" :transform="`translate(${site.px},${site.py}) scale(${symbolScale})`"
        :data-region="site.region" :data-site="site.id" :aria-label="`${site.name}: ${team(site)}`" :aria-pressed="site.region === regionId && site.id === markerId" role="button" tabindex="0"
        @focus="hoverRegion(site.region)" @pointerenter="$event.pointerType !== 'touch' && !drag && hoverRegion(site.region)"
        @keydown.enter.prevent="pickSite(site.region, site.id)" @keydown.space.prevent="pickSite(site.region, site.id)">
        <title>{{ site.name }} · {{ team(site) }}</title>
        <circle class="site-hit" :r="iconRadius + 1" fill="transparent" stroke="none" />
        <MapSiteIcon :icon-type="markerIcon(site)" :team-id="markerOwner(site)" :r="iconRadius" />
      </g>
      <circle v-if="points.length" class="ruler-anchor" :cx="points[0][0]" :cy="points[0][1]" :r="symbolScale*2" pointer-events="none" />
      <MapRuler v-if="points.length && (points[1] || cursorPoint)" :start="points[0]" :end="points[1] || cursorPoint" :hex-radius="radius" :view="view" :pixels-per-unit="pixelsPerUnit" />
    </svg>
    <Teleport v-if="!minimal" :to="inspectorTarget || 'body'" :disabled="!inspectorTarget"><div class="replay-inspector" role="region" aria-label="Map inspector">
    <p v-if="estimates.size" class="note estimate-key">Dotted cell borders mark control estimated from the opening layout or nearby reports. Counts include recorded sites only.</p>
    <p class="legend"><span class="control-swatch warden">Warden</span><span class="control-swatch colonial">Colonial</span><span class="control-swatch neutral">Unclaimed</span><span class="unknown">Unknown</span><span class="missing">No observations</span><span v-if="inactive" class="disabled">Disabled ({{ inactive }})</span></p>
    <p v-if="!opening && (hasRegional || casualtiesLoading || casualtiesError)" class="note">
      <span v-if="casualtiesLoading" role="status">Loading regional casualties…</span>
      <span v-else-if="casualtiesError" role="status">Regional casualties failed to load. <button type="button" @click="$emit('retry-casualties')">{{ hasRegional ? 'retry casualties' : 'retry regional history' }}</button></span>
      <span v-else-if="!casualties">No regional casualty reports by this time.</span>
      <span v-else-if="missingCasualties">Regional casualties missing at {{ timestamp(casualties.at) }}.</span>
      <span v-else-if="noRates">No recent rates at this time. Cumulative totals as of {{ timestamp(casualties.at) }}.<template v-if="!casualties.fresh"> Rates unavailable after a gap of more than one hour.</template></span>
      <span v-else>Warden + Colonial · casualties/hr above the name, total below. No interpolation. As of {{ timestamp(casualties.at) }}.<span v-if="!casualties.fresh"> Rates unavailable after a gap of more than one hour.</span></span></p>
    <p class="note">Voronoi cells use verified subregion centers where available and base locations elsewhere. They are not actual borders. Counts include unlocated reports. {{ withArt ? 'Modern terrain for reference, not a historical reconstruction.' : atlas.history ? 'Historical region layout, not a reconstruction of terrain.' : 'Modern atlas as a locator; this war’s region layout is not verified here.' }}<span v-if="!opening"> A white tint marks contested cells after a recorded faction loss.</span><span v-if="!hasRegional && !opening && !casualtiesLoading && !casualtiesError"> Regional casualty history is unavailable; see war totals.</span></p>
    <label class="region-field">Region <select :value="regionId" @change="inspectRegion($event.target.value)">
      <option value="">World overview</option>
      <option v-for="r in ordered" :key="r.id" :value="r.id">{{ r.name }}{{ availability(r) ? ` (${availability(r)})` : '' }}</option>
    </select></label>
    <p class="observed">{{ coverage }} matched {{ coverage === 1 ? 'region' : 'regions' }} {{ opening ? 'in the opening layout' : 'with observations' }}<span v-if="observedAt"> · latest {{ timestamp(observedAt) }}</span><span v-if="beyondCoverage"> · no newer reports in this archive</span></p>
    <div v-if="active" class="region-details">
      <h4>{{ active.name }}</h4>
      <CasualtyFigures v-if="hasRegional && !availability(active)" :rate="rate(active.id)" :total="total(active.id)" />
      <p v-if="active.status === 'disabled'">Disabled in this war’s archived layout.</p>
      <p v-else-if="!record">{{ active.status === 'unknown' ? 'Region availability is unverified.' : 'No matched site observations by this time.' }}</p>
      <template v-else>
        <p>{{ summary(record) }}<span v-if="record.latest && !opening"> · latest {{ timestamp(record.latest) }}</span></p>
        <div class="region-body">
          <p v-if="highlighted" class="marker-label" aria-live="polite">{{ highlighted.name }} · {{ team(highlighted) }}</p>
          <ul ref="detailList">
            <li v-for="site in sites" :key="site.id" :class="{ highlighted: site.id === markerId }"><span>{{ site.name }}<small v-if="site.kind === 'town' || site.kind === 'relic'">{{ site.kind === 'town' ? 'Town base' : 'Relic base' }}</small></span><span :class="site.owner === 'WARDENS' ? 'w' : site.owner === 'COLONIALS' ? 'c' : ''">{{ team(site) }}<small v-if="site.source === 'opening'">opening layout<span v-if="site.at"> · {{ timestamp(site.at) }}</span></small><small v-else>reported {{ timestamp(site.at) }} · {{ observedAge(site) }}</small></span></li>
          </ul>
        </div>
      </template>
    </div></div></Teleport>
  </section>
</template>

<style scoped src="../war-map/map-surface.css"></style>

<style scoped>
.legend{display:flex;align-items:center;gap:.45rem}.note button,select{font:inherit;color:inherit;background:#333;border:1px solid #555;border-radius:.28rem;max-width:100%;padding:.23rem .5rem}
h4,p{margin:0 0 .35rem}.observed,.region-field{font-size:.82rem}.region-field{display:grid;gap:.2rem;margin:.5rem 0}.replay-inspector{background:#1b2529;border:1px solid #38474d;border-radius:.4rem;padding:.8rem}
.hex[role=button]{cursor:pointer;outline:none}.hex-fill,.legend .unknown{fill:#303b40;background:#303b40}.hex-fill:where(.missing),.legend .missing{fill:#202b31;background:#202b31}
.hex-outline{pointer-events:none;fill:none;stroke:#82939a;stroke-width:.8;stroke-opacity:.55;vector-effect:non-scaling-stroke}
.hex-outline.missing,.hex.unknown .hex-outline{stroke-dasharray:4 4}
/* Art and observed cells use the unmodified present-map compositing. */
.with-art .hex:not(.disabled,.unknown) .hex-fill:not(.highlight){fill:transparent}
.with-art .hex:not(.disabled,.unknown,:focus-visible) .hex-outline:not(.missing){stroke:none}
.hex:focus-visible .hex-outline{stroke:#ffdd98;stroke-width:2;stroke-opacity:1}
.hex.disabled .hex-fill,.legend .disabled{fill:#15191c;background:#15191c}.hex.disabled .hex-outline{stroke-dasharray:none}.hex.disabled:not(:focus-visible) .hex-outline{stroke:#535b60}
.region-labels :deep(.disabled){fill:#adb3b7}
.subhex.estimated{stroke-dasharray:1 3;stroke-opacity:.55}
.legend .control-swatch{background:var(--control-fill)}.w{color:#86c2f5}.c{color:#b0d594}
.legend{font-size:.74rem;padding:.45rem .75rem;flex-wrap:wrap}.legend span{border:1px solid #82939a;border-radius:.25rem;padding:.1rem .3rem}.legend .missing{border-style:dashed}
.note button{cursor:pointer}
@media (pointer:coarse){.note button{min-height:40px}}
.note{font-size:.76rem;color:#bac6ca;margin:0;padding:.45rem .75rem;border-top:1px solid #344249}.region-details{border-top:1px solid #48505a;margin-top:.55rem;padding-top:.45rem;font-size:.84rem}
ul{position:relative;margin:.4rem 0 0;padding:0;list-style:none;max-height:13rem;overflow:auto;overscroll-behavior:contain}
li{display:flex;justify-content:space-between;align-items:start;gap:.4rem;border-top:1px solid #36434d;padding:.25rem .25rem .25rem 0}li span+span{text-align:right}small{display:block;color:#bac6ca;font-size:.72rem}
.site:focus-visible{outline:2px solid #ffdd98}.marker-label{margin:.25rem 0;color:#ffe2a6}li.highlighted{background:#374856}
</style>
