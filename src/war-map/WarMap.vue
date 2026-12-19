<script setup>
import { computed, defineAsyncComponent, onMounted, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import OpeningControl from '../war-replay/OpeningControl.vue'
import { openingSites } from '../war-replay/openings.mjs'
import { mapAt, timestamp } from '../war-replay/model.mjs'
import { useOpening } from '../war-replay/use-opening.mjs'
import MapCanvas from './MapCanvas.vue'
import { historyRows } from './history-rows.mjs'
import { matchSubregion } from './subregions.mjs'
import { baseKind } from './territory.mjs'
import { historyRouting } from './history-routing.mjs'
import CasualtyFigures from './CasualtyFigures.vue'
import MapSiteIcon from './MapSiteIcon.vue'
import PlaceSearch from './PlaceSearch.vue'
import RoutePanel from './RoutePanel.vue'
import VehicleSelect from './VehicleSelect.vue'
import { activeVehicle, routeChoices } from './route-choices.mjs'
import { useRouting } from './use-routing.mjs'
import { useLiveMap } from './use-live-map.mjs'
import { localMinute as date } from '../local-time.mjs'
import { useBackgroundRouting } from './use-background-routing.mjs'
import MapRebuildEstimate from './MapRebuildEstimate.vue'
import { formatDistance } from './route-info.mjs'
import { formatRouteTime } from './routing-solver.mjs'
import { searchPlaces } from './place-search.mjs'
import { isScorched, isVictory, layers, matchesLayer, readSnapshot, regionsIndex, teams } from './model.mjs'

const props=defineProps({embedded:Boolean,managed:Boolean,unified:Boolean,minimal:Boolean,providedAtlas:Object,history:Object,recorded:Object,ages:Object,eventHighlight:Object,faction:String,visible:{type:Boolean,default:true},inspectorTarget:Object,vehicleTarget:Object,rdz:Boolean})
const emit=defineEmits(['navigation','capture'])
const atlas=shallowRef(null), archive=shallowRef(null), published=shallowRef(null)
const loadError=ref(''), latestError=ref(''), archiveError=ref(''), updating=ref(false), ready=ref(false)
const checkedAt = ref(Date.now()), refreshing = ref(false), nextRefreshAt = ref(0)
let archiveRequest, latestRequest, pollTimer
let disposed = false
const regionId=ref(''), layer=ref('all'), source=ref('latest'), selection=ref(null), label=ref(null), query=ref(''), pins=ref([])
// Map clicks inspect a site without drawing the selection ring used for search results.
const fromMap = ref(false), searchedRegion = ref('')
const hover=ref('')
function setRegion(id) {
  regionId.value = id
  hover.value = searchedRegion.value = query.value = ''
  selection.value = label.value = null
}
const controllers=new Set()
async function json(url, abort = new AbortController()) {
  // An aborted seed or shared atlas can settle after unmount. Its fallback
  // must not start a new request after the controller cleanup has run.
  if (disposed) throw new DOMException('Map closed', 'AbortError')
  controllers.add(abort); const timer=setTimeout(()=>abort.abort(),8000)
  try {const response=await fetch(url,{signal:abort.signal,cache:url.endsWith('live.json')?'no-cache':'default'});if(!response.ok) throw Error(`HTTP ${response.status}`);return await response.json()}
  finally {clearTimeout(timer);controllers.delete(abort)}
}
function fromUrl() {
  const p = new URLSearchParams(location.search)
  setRegion(p.get('region') ?? '')
  layer.value = Object.hasOwn(layers, p.get('layer')) ? p.get('layer') : 'all'
  source.value = p.get('view') === 'archive' ? 'archive' : 'latest'
}
function recordUrl(push=false) {
  if (props.unified) return
  const u=new URL(location.href);for(const [k,v] of [['region',regionId.value],['layer',layer.value==='all'?'':layer.value],['view',source.value==='archive'?'archive':'']]) {if(v)u.searchParams.set(k,v);else u.searchParams.delete(k)}
  if(u.href!==location.href){history[push?'pushState':'replaceState'](null,'',u);emit('navigation')}
}
// On a static host the first batch also identifies the live war in the picker.
// A fast switch to history must neither cancel that discovery nor wait for it.
const preview = shallowRef(null)
const direct = props.unified ? useLiveMap(first =>
  (first && !published.value) || (props.visible && !props.history && !props.recorded), import.meta.env.DEV ? null : published,
  async () => { await loadArchive(); return archive.value }, undefined, preview) : shallowRef(null)
// Don't briefly open the bundled historical war while the first live request runs.
const awaitingLive = computed(() => direct.value === undefined && !published.value)
const current = computed(() => source.value === 'archive' ? archive.value : direct.value ?? published.value ?? (awaitingLive.value ? null : archive.value))
const snapshot = computed(() => props.recorded ?? current.value)
const starting = computed(() => awaitingLive.value && !props.history && !props.recorded)
// Only paint the cached figures. Never emit them as a capture or pass them to routing.
const previewRows = computed(() => starting.value && preview.value && atlas.value
  ? regionsIndex(atlas.value, preview.value) : null)
watch(() => direct.value, value => {
  checkedAt.value = Date.now()
  if (!value && !current.value) emit('capture', null)
})
const historical=computed(()=>!!snapshot.value && snapshot.value===archive.value)
const OpeningMap = defineAsyncComponent(() => import('../war-replay/ReplayMap.vue'))
const warId = computed(() => !props.unified && snapshot.value ? `able-${snapshot.value.warNumber}` : null)
// The unified parent already loads the opening for the selected war.
const { opening, showOpening } = props.unified ? {} : useOpening(warId, atlas,
  () => ({ id: warId.value, endAt: Date.parse(snapshot.value?.capturedAt) / 1000 }), json)
const openingRegion = ref('')
const openingMap = computed(() => mapAt(openingSites(opening.value), opening.value?.at ?? 0))
function toggleOpening() {
  if (!showOpening.value) openingRegion.value = regionId.value
  showOpening.value = !showOpening.value
}
const projections = new WeakMap()
const indexed = computed(previous => {
  const next = atlas.value ? regionsIndex(atlas.value, snapshot.value, projections) : []
  return previous?.length === next.length && next.every((r,i) => r === previous[i]) ? previous : next
})
const rows = computed(() => {
  if (props.history) return historyRows(props.history.atlas, props.history)
  const expired = row => row.casualtyRate && (row.casualtyRate.at > checkedAt.value || checkedAt.value - row.casualtyRate.at > 3_600_000)
  // Retain row identity (including routing caches) across unchanged polls.
  if (!indexed.value.some(expired)) return indexed.value
  return indexed.value.map(row => expired(row) ? { ...row, casualtyRate: undefined } : row)
})
const rateStatus = computed(() => {
  const rates = rows.value.map(row => row.casualtyRate).filter(Boolean)
  if (rates.length) {
    const times = rates.map(rate => rate.at)
    const from = rates[0].since ?? Math.min(...times), until = Math.max(...times)
    const interval = from === until ? date(until) : `${date(from)} → ${date(until)}`
    return `War API average · ${rates.length}/${rows.value.length} regions · ${interval}`
  }
  if (historical.value) return 'This archived capture contains totals only.'
  if (refreshing.value) return 'Checking for recent casualty reports…'
  if (!snapshot.value || snapshot.value.phase !== 'Conquest') return 'No recent Conquest reports available.'
  if (checkedAt.value - Date.parse(snapshot.value.capturedAt) > 3_600_000) return 'Capture over an hour old. Recent rates unavailable.'
  const next = nextRefreshAt.value > checkedAt.value ? ` Next check at ${date(nextRefreshAt.value).slice(11)}.` : ''
  return `War API rates need 30 minutes of comparable reports.${next}`
})
const active=computed(()=>rows.value.find(r=>r.id===regionId.value))
const focused=computed(()=>rows.value.find(r=>r.id===hover.value) ?? active.value)
const ordered=computed(()=>[...rows.value].sort((a,b)=>a.name.localeCompare(b.name)))
const pinned=computed(()=>ordered.value.filter(r=>pins.value.includes(r.id)))
const counts=computed(()=>rows.value.reduce((acc,r)=>{if(r.observed)acc.covered++;acc.w+=r.counts.WARDENS;acc.c+=r.counts.COLONIALS;return acc},{covered:0,w:0,c:0}))
const featuredFaction=computed(()=>({warden:'WARDENS',colonial:'COLONIALS'})[props.faction])
const routing=useRouting({atlas,rows,snapshot,faction:featuredFaction})
const {active:routeActive,tool:routeTool,drawing:routeDrawing,updateHover,addWaypoint}=routing
// Use one routing session and one native atlas across time. Only the
// observations used for ownership and origin eligibility change on seek.
const pastRoutes = computed(() => props.history && atlas.value ? historyRouting(atlas.value, props.history) : null)
// Updating the clock and death counters does not invalidate route ownership.
const routingSnapshot = computed(previous => {
  if (pastRoutes.value) return pastRoutes.value.snapshot
  const next = snapshot.value
  if (next?.warId && previous?.warId === next.warId && previous.phase === next.phase &&
      Object.keys(next.regions).length === Object.keys(previous.regions).length &&
      Object.entries(next.regions).every(([id, row]) => row.mapItems === previous.regions[id]?.mapItems)) return previous
  return next
})
const mapRouting=props.unified ? useBackgroundRouting({atlas, faction:featuredFaction,
  snapshot:routingSnapshot,
  rows:computed(() => pastRoutes.value?.rows ?? rows.value),
}) : null
const autoDrawing=mapRouting?.drawing, hoverDrawing=mapRouting?.hoverDrawing, routeEditing=mapRouting?.editing, routeIssue=mapRouting?.issue
const routeBusy=mapRouting?.queued, shortestRoad=mapRouting?.shortest, waterLogi=mapRouting?.waterLogi, waterStops=mapRouting?.waterStops, avoidOpposing=mapRouting?.avoidOpposing
const showRoads=mapRouting?.showRoads, roadLayer=mapRouting?.roadLayer, roadLayerStatus=mapRouting?.roadLayerStatus
const canvas = ref(null)
const vehicles = computed(() => ['land', 'water'].map(mode => {
  const options = routeChoices(featuredFaction.value, mode, waterLogi.value)
  const selected = mapRouting[`${mode}Vehicle`].value
  const { id } = activeVehicle(options,selected)
  return { mode, options, id }
}))
const comparing = mapRouting?.compareMode, comparison = mapRouting?.comparison
// The selected list entry keeps the committed total while the pointer previews the next leg.
const vehicleEta = computed(() => autoDrawing.value?.etas?.[0] ?? hoverDrawing.value?.etas?.[0])
function compare(mode, open) {
  if (open || comparing.value === mode) comparing.value = open ? mode : false
}
watch(() => props.history?.observations, () => {
  selection.value = label.value = null
  searchedRegion.value = query.value = ''
})
watch(() => props.visible, visible => {
  if (!visible) {
    query.value = ''
    mapRouting?.updateHover(null)
    if (comparing) comparing.value = false
  }
})
const sites=computed(()=>active.value?.sites.filter(s=>matchesLayer(s,layer.value))??[])
const selected=computed(()=>sites.value.find(s=>s.i===selection.value))
const results=computed(()=>searchPlaces(ordered.value,query.value))
const highlightedPlaces = computed(() => {
  const event = props.eventHighlight
  if (!event) return query.value ? results.value : searchedRegion.value && searchedRegion.value === regionId.value ? [{region:regionId.value}] : null
  const { region, icon, name } = event
  if (!icon) return [{ region }]
  // Event site IDs index the dated feed, not the current War API marker array.
  // Storage events highlight the owning base, not the building's nearest cell.
  const sites = rows.value.find(r => r.id === region)?.sites ?? []
  const kind = icon === 45 || icon === 88 ? 'relic' : 'town'
  const anchor = matchSubregion(region, kind, name)
  const point = props.history ? sites.find(s => s.id === event.site)
    : anchor && sites.find(s => baseKind(s.iconType) === kind && matchSubregion(region,kind,null,s) === anchor)
  return point ? [{ region, site:point.i, point }] : []
})
const changes=computed(()=>(snapshot.value?.changes??[]).filter(c=>!active.value||c.region===active.value.id))
const byId=computed(()=>new Map(rows.value.map(r=>[r.id,r])))
function openChange(c) {
  const r=byId.value.get(c.region);if(!r)return
  choose(c.region)
  // Archived captures name the town, not its later tier. Only highlight an unambiguous base.
  const matching=r.sites.filter(s=>c.x!=null&&c.y!=null ? s.x===c.x&&s.y===c.y&&s.iconType===c.iconType
    : c.name && s.category==='base' && s.name?.replace(/ (?:Town Base T[123]|Relic Base)$/,'')===c.name)
  const s=matching.length===1 ? matching[0] : null
  if(s){if(!matchesLayer(s,layer.value))filter('all');selectSite(s.i)}
}
const selectedReport=computed(()=>{
  const s=selected.value, r=active.value
  if(!s||!r||!['WARDENS','COLONIALS'].includes(s.teamId)||![45,46,47,56,57,58].includes(s.iconType)||isScorched(s)||s.flags&4)return null
  const baseName=s.name?.replace(/ (?:Town Base T[123]|Relic Base)$/,'')
  return changes.value.find(c=>c.teamId===s.teamId && c.at<=r.lastUpdated && (c.kind==='observed'
    ? c.x===s.x && c.y===s.y && c.iconType===s.iconType
    : c.kind==='capture' && baseName===c.name && r.sites.filter(o=>o.category==='base' && o.name?.replace(/ (?:Town Base T[123]|Relic Base)$/,'')===c.name).length===1))
})
const ageHours=computed(()=>selectedReport.value ? Math.floor((Date.parse(snapshot.value.capturedAt)-selectedReport.value.at)/3600000) : null)
const archivedAt=computed(()=>snapshot.value?date(snapshot.value.capturedAt):'')
watch(current, value => {
  if (!props.unified || !value) return
  const war = `WC${value.warNumber}`
  emit('capture', { war, at:timestamp(Math.floor(Date.parse(value.capturedAt) / 1000)), snapshot:value })
})
const captureLabel=computed(()=>historical.value?'Historical snapshot':checkedAt.value-Date.parse(snapshot.value?.capturedAt)>60*60_000?'Last published snapshot · over 1 h old':'Published snapshot')
function loadArchive() {
  if(archive.value) return Promise.resolve()
  return archiveRequest ??= json('/map/snapshot.json').then(raw=>{archive.value=readSnapshot(raw);archiveError.value=''})
    .catch(()=>{archiveError.value='The archive could not be loaded.'}).finally(()=>{archiveRequest=null})
}
function latest() {
  if(latestRequest) return latestRequest
  clearTimeout(pollTimer)
  updating.value=true;latestError.value=''
  latestRequest=json('/map/live.json').then(raw=>{
    const next=readSnapshot(raw)
    refreshing.value = raw.updating === true
    nextRefreshAt.value = Number.isFinite(raw.nextRefreshAt) ? raw.nextRefreshAt : 0
    if (next && next.capturedAt === published.value?.capturedAt) return
    if (next) {
      const marker = snapshot.value?.warNumber === next.warNumber ? selected.value : null
      published.value = next
      label.value = null
      const matches = marker && active.value?.sites.filter(s => s.x === marker.x && s.y === marker.y &&
        (s.iconType === marker.iconType || (s.category === 'base' && marker.category === 'base')))
      selection.value = matches?.length === 1 ? matches[0].i : null
    } else {
      latestError.value = raw.updating ? 'Updating the Able capture…' : published.value ? 'No newer capture is available.' : 'No current Able capture has been published.'
    }
  }).catch(()=>{refreshing.value=false;latestError.value=published.value?'Could not refresh; keeping the last loaded capture.':'Latest capture unavailable.'})
    .then(()=>published.value?undefined:loadArchive()).finally(()=>{
      updating.value=false;latestRequest=null
      checkedAt.value = Date.now()
      const remaining = nextRefreshAt.value - checkedAt.value
      const delay = refreshing.value ? 3000 : remaining > 0 ? Math.min(120_000, remaining + 250) : 120_000
      if (!disposed && (!props.unified || import.meta.env.DEV)) pollTimer = setTimeout(checkVisible, delay)
    })
  return latestRequest
}
function checkVisible() {
  if (!disposed && props.visible && !props.history && !props.recorded && source.value === 'latest' && !document.hidden && (!props.unified || import.meta.env.DEV)) latest()
}
// Do not invalidate the event feed mid-drag. Resume polling at the latest timestamp.
watch(() => props.visible && !props.history && !props.recorded, visible => { if (visible && ready.value) checkVisible() })
const loadCapture=()=>source.value==='archive'?loadArchive():latest()
watch(source,()=>{if(ready.value)loadCapture()})
async function loadAtlas() {
  if (props.providedAtlas) {
    try { return await props.providedAtlas }
    catch { /* Retry independently if the replay atlas failed. */ }
  }
  return json('/map/atlas.json')
}
async function init() {
  loadError.value=''
  try {
    // Geography is useful before the published seed or live batch settles.
    const capture = loadCapture()
    const a = await loadAtlas()
    if (!props.unified) await capture
    if(a?.schemaVersion!==1||!a.geometry?.hexRadius||!a.regions?.length) throw Error('Invalid map geography')
    atlas.value=a;ready.value=true
  } catch {loadError.value='Could not load the region map.'}
  if (!disposed && props.unified && !snapshot.value && !awaitingLive.value) emit('capture', null)
}
onMounted(() => {
  if (!props.embedded && !props.managed) document.title = 'Able war map · Foxhole tools'
  if (!props.unified) {
    fromUrl()
    window.addEventListener('popstate', fromUrl)
    try {
      const p = JSON.parse(localStorage.getItem('able-map-regions'))
      if (Array.isArray(p)) pins.value = p.filter(v => typeof v === 'string')
    } catch {}
  }
  init()
  document.addEventListener('visibilitychange', checkVisible)
})
onBeforeUnmount(() => {
  disposed = true
  clearTimeout(pollTimer)
  document.removeEventListener('visibilitychange', checkVisible)
  if (!props.unified) window.removeEventListener('popstate', fromUrl)
  for (const c of controllers) c.abort()
})
function choose(id, push=true) {
  setRegion(id)
  recordUrl(push)
}
function selectSite(i, clicked=false) {selection.value=i;label.value=null;fromMap.value=clicked;searchedRegion.value=''}
function openResult(hit) {if(!hit)return;choose(hit.region);if(hit.site!=null){if(!sites.value.some(s=>s.i===hit.site)){layer.value='all';recordUrl()}selectSite(hit.site)}else if(hit.label)label.value=hit.label;else searchedRegion.value=hit.region}
function filter(value) {layer.value=value;selection.value=null;label.value=null;recordUrl()}
function dataset(value) {source.value=value;selection.value=null;label.value=null;recordUrl(true)}
function togglePin(id) {pins.value=pins.value.includes(id)?pins.value.filter(k=>k!==id):[...pins.value,id];try{localStorage.setItem('able-map-regions',JSON.stringify(pins.value))}catch{}}
</script>

<template>
  <section class="war-map" :class="{compact:embedded}">
    <header v-if="!unified" class="headline"><div><p class="eyebrow">Public map · Able shard</p><component :is="embedded?'h2':'h1'" class="map-title">War map</component></div><div v-if="snapshot" class="stamp"><strong>{{captureLabel}} · WC{{snapshot.warNumber}}</strong><span>Captured {{archivedAt}}<template v-if="snapshot.phase || snapshot.warStatus==='active'"> · {{snapshot.phase ?? 'Conquest'}}</template></span></div></header>
    <div v-if="!ready" class="loading-map" role="status"><p v-if="loadError">{{loadError}} <button @click="init">Retry</button></p><p v-else>Loading map…</p></div>
    <template v-else>
      <Teleport v-if="!minimal" :to="inspectorTarget || 'body'" :disabled="!inspectorTarget">
      <div v-show="visible" class="capture-info"><div class="summary"><span v-if="unified && snapshot" class="capture-summary">{{ captureLabel }} · Able WC{{ snapshot.warNumber }} · {{ archivedAt }}</span>
        <template v-if="snapshot && !showOpening"><span><b class="w">W {{counts.w}}</b> / <b class="c">C {{counts.c}}</b> recorded victory towns</span><span v-if="!unified">{{counts.covered}} / {{rows.length}} regions observed</span></template><span v-else-if="!snapshot">Geography only · no observations</span>
        <label v-if="!unified">Capture <select :value="source" @change="dataset($event.target.value)"><option value="latest">Latest available</option><option value="archive">WC142 archive</option></select></label>
        <button v-if="source!=='archive'" type="button" @click="latest" :disabled="updating">{{updating?'Checking…':'Check for update'}}</button></div>
      <p v-if="archiveError && !snapshot" role="status">{{archiveError}} <button @click="loadArchive">Retry archive</button></p>
      <p v-if="latestError && source!=='archive'" class="notice" role="status">{{latestError}} <template v-if="historical">Showing the dated archive, not live conditions.</template></p></div>
      </Teleport>
      <OpeningControl v-if="!unified" :opening="opening" :pressed="showOpening" @toggle="toggleOpening" />
      <OpeningMap v-if="!unified && showOpening" :atlas="atlas" :observations="openingMap" :region="openingRegion" opening use-native-seeds :opening-basis="opening?.basis" @region="openingRegion = $event" />
      <div v-else class="grid" :class="{ unified }"><div class="map-column">
        <PlaceSearch v-if="visible" v-model:query="query" :results="results" @select="openResult" />
        <div v-if="!unified" class="layerbar" aria-label="Map layers"><button v-for="(name,key) in layers" :key="key" :aria-pressed="layer===key" @click="filter(key)">{{name}}</button></div>
        <MapCanvas ref="canvas" :ages="ages" :minimal="minimal" :history="history" :rate-status="minimal ? undefined : rateStatus" :atlas="history?.atlas ?? atlas" :regions="previewRows ?? rows" :starting="starting" :region="active" :layer="layer" :selected="fromMap ? null : selected" :label="label" :matches="highlightedPlaces" :rdz="rdz" :inspector-target="inspectorTarget" :visible="visible" @region="choose" @site="selectSite($event,true)" @hover="hover=$event"
          :route-tool="unified ? 'map' : routeActive ? routeTool : 'inspect'" :route-drawing="unified ? autoDrawing : routeDrawing" :route-hover-drawing="hoverDrawing" :road-layer="roadLayer" :water-stops="waterStops" :has-route-waypoints="routeEditing" :route-issue="routeIssue"
          :route-busy="!!routeBusy" @route-undo="mapRouting?.undoWaypoint()" @route-hover="(mapRouting?.updateHover ?? updateHover)($event)"
          @route-waypoint="(mapRouting?.addWaypoint ?? addWaypoint)($event)" @route-exit="mapRouting ? mapRouting.clearWaypoints() : routeTool='inspect'" />
        <small v-if="starting" class="map-start" role="status">loading live map…<template v-if="preview"> · casualties {{ date(preview.capturedAt) }}</template></small>
      </div>
          <Teleport v-if="unified && (visible || minimal)" :to="vehicleTarget || 'body'" :disabled="!vehicleTarget">
            <div class="vehicle-choices">
              <VehicleSelect v-for="{mode,options,id} in vehicles" :key="mode" :label="mode === 'water' ? 'naval' : mode"
                :model-value="id" :options="options" :time="visible && vehicleEta?.id === id ? vehicleEta.time : undefined"
                :times="comparison?.mode === mode ? comparison.times : {}"
                :comparing="comparing === mode && !!comparison?.pending" @open="compare(mode,$event)"
                @update:model-value="mapRouting[`${mode}Vehicle`].value = $event" />
            </div>
          </Teleport>
      <Teleport v-if="!minimal" :to="inspectorTarget || 'body'" :disabled="!inspectorTarget"><div v-show="visible" class="inspector" role="region" aria-label="Map inspector">
        <template v-if="unified">
          <p class="route-note">Hover (touch: hold and slide) for routes from storage on land or from seaports on water. Click or tap to add waypoints. Open a vehicle list to compare times between waypoints. Train times assume track already exists.</p>
          <details v-if="visible" class="changes route-options">
            <summary @click="canvas?.clearRouteHover()">route options</summary>
            <label class="route-option"><input v-model="waterLogi" type="checkbox" :disabled="routeEditing" /> water logi · truck + ship</label>
            <p v-if="routeEditing">clear waypoints to change water logi mode.</p>
            <label v-if="!waterLogi" class="objective">waypoints
              <select v-model="shortestRoad"><option :value="false">fastest by vehicle</option><option :value="true">shortest road distance</option></select>
            </label>
            <template v-else>
              <p>choose two seaport icons in order. truck stops before and after are optional.</p>
              <p v-if="!waterStops?.size" role="status">{{ waterStops ? 'no water stops available' : 'loading water stops…' }}</p>
            </template>
            <p v-if="!waterLogi && shortestRoad">nearest storage still uses travel time.</p>
            <label class="route-option"><input type="checkbox" :disabled="!featuredFaction" :checked="!!featuredFaction && avoidOpposing" @change="avoidOpposing=$event.target.checked" /> avoid estimated enemy control</label>
            <p>{{ featuredFaction ? 'land only · unknown areas allowed' : 'use the top-right logo to choose a faction for land routes.' }}</p>
            <label class="route-option"><input v-model="showRoads" type="checkbox" /> show mapped roads</label>
            <p v-if="showRoads && roadLayerStatus" role="status">{{ roadLayerStatus }}</p>
          </details>
          <details class="changes"><summary>route assumptions</summary>
            <p>Times include 10 s per border crossing. Snap and docking gaps are not timed.</p>
            <p v-if="autoDrawing?.snapMetres >= 25">Snapped {{ formatDistance(autoDrawing.snapMetres) }} to the network.</p>
            <p v-if="autoDrawing?.quayGap">Dry-ground stop {{ Math.ceil(autoDrawing.quayGap) }} m from quay.</p>
            <p v-if="autoDrawing?.ocean">Ocean crossing: {{ autoDrawing.ocean }}</p>
            <p v-if="vehicleEta?.cost">{{ vehicleEta.cost.crates }} crates · {{ formatRouteTime(vehicleEta.cost.sailingSeconds) }} sailing · truck ({{ vehicleEta.cost.runs }}×) {{ formatRouteTime(vehicleEta.cost.landSeconds * vehicleEta.cost.runs) }}<template v-if="vehicleEta.cost.craneSeconds"> · {{ formatRouteTime(vehicleEta.cost.craneSeconds) }} crane</template></p>
            <p>Water logi: one truck + 15 crates on the barge, five trucks + 10 crates on the freighter. Allow 10 s per lift on and off the freighter. No return trips, packing, queues or dock gaps.</p>
            <p>Neutral shows both factions. The control filter permits unknown areas. Ground routes and storage stops are approximate. Live obstacles and bridge state are unknown.</p>
            <p>Assumes intact road decks, open waterways and built track. Only large trains use railway bridges. Some spans lack a checked approach. Backward means pushing.</p>
            <p>All vessels share approximate waterways. Ocean travel links the western edge of The Oarbreaker Isles to the eastern edge of Lykos Isle on the full map. Cyan circles mark route exits and arrivals. The crossing adds one border delay, not the distance across the map.</p>
          </details>
        </template>
        <details v-if="autoDrawing?.directions?.length" class="changes road-directions">
          <summary>{{ formatDistance(autoDrawing.metres) }} · road directions · {{ autoDrawing.vehicle }}</summary>
          <p>Approximate turns at mapped road junctions; no live closure or road-name data.</p>
          <ol><li v-for="(step,i) in autoDrawing.directions" :key="i">{{ step.after == null ? '' : `In ${formatDistance(step.after)}: ` }}{{ step.text }}</li></ol>
        </details>
        <div class="legend" v-if="active"><span class="w">Warden</span><span class="c">Colonial</span></div>
        <RoutePanel v-if="!unified" :routing="routing" :region="active" :regions="atlas.regions" @region="choose" />
        <div v-else class="layerbar" aria-label="Map layers"><button v-for="(name,key) in layers" :key="key" :aria-pressed="layer===key" @click="filter(key)">{{name}}</button></div>
        <section v-if="focused" class="casualty-summary" :aria-label="`Casualties in ${focused.name}`">
          <h3>{{ focused.name }} · casualties</h3>
          <CasualtyFigures v-if="focused.casualties" :rate="focused.casualtyRate" :total="focused.casualties" />
          <p v-else>no casualty report in this capture</p>
          <small v-if="focused.casualties && focused.casualtiesLastUpdated">reported {{date(focused.casualtiesLastUpdated)}}</small>
          <p v-if="focused.casualtyRate"><small>War API average {{date(focused.casualtyRate.since)}} → {{date(focused.casualtyRate.at)}}</small></p>
          <p v-else-if="focused.casualties">Recent rate unavailable. {{ rateStatus }}</p>
        </section>
        <label class="field">Region<select :value="active?.id??''" @change="choose($event.target.value)"><option value="">World overview</option><option v-for="r in ordered" :key="r.id" :value="r.id">{{r.name}}</option></select></label>
        <p v-if="regionId && !active" class="notice">That region is not in this atlas.</p>
        <div v-if="pinned.length" class="pins"><small>Pinned regions</small><button v-for="r in pinned" :key="r.id" @click="choose(r.id)">{{r.name}}</button></div>
        <template v-if="active"><div class="region-head"><h2>{{active.name}}</h2><button @click="togglePin(active.id)" :aria-pressed="pins.includes(active.id)">{{pins.includes(active.id)?'Unpin':'Pin region'}}</button></div>
          <p v-if="!active.observed">No public observations in this capture.</p>
          <template v-else><p class="observed" v-if="active.lastUpdated">Markers as of {{date(active.lastUpdated)}}</p>
            <div v-if="selected" class="selected" aria-live="polite"><b>{{selected.name || selected.type}}</b><span>{{selected.type}} · {{teams[selected.teamId]??'Unknown team'}}</span><small v-if="isVictory(selected)">Victory town{{isScorched(selected)?' · scorched':''}}</small><small v-if="selected.flags & 4">Build site</small><small v-if="selectedReport?.kind==='capture'">matching takeover report · {{ ageHours===0 ? 'less than an hour' : `${ageHours} h` }} before this capture</small><small v-else-if="selectedReport">ownership changed between {{ date(selectedReport.since) }} and {{ date(selectedReport.at) }}</small></div>
            <div v-else-if="label" class="selected"><b>{{label.name}}</b><span>Map label</span></div>
            <MapRebuildEstimate :snapshot="snapshot" :region="active" :site="selected" />
            <h3>{{sites.length}} {{layer==='all'?'public sites':layers[layer].toLowerCase()}}</h3><div v-if="sites.length" class="sites"><button v-for="s in sites" :key="s.i" :aria-pressed="selected?.i===s.i" @click="selectSite(s.i)"><svg class="site-symbol" viewBox="-12 -12 24 24" role="img" :aria-label="teams[s.teamId] || 'Unknown team'"><MapSiteIcon :icon-type="s.iconType" :team-id="s.teamId" :flags="s.flags" :r="12" /></svg><span>{{s.name||s.type}}<small v-if="s.name">{{s.type}}</small></span></button></div>
          </template>
        </template><template v-else><h2>Read the map</h2><p>Scroll to zoom in to towns, storage, industry, and resources. Select a region name or search for a place to inspect it.</p><p>Pin regions to revisit them on this device. A linked region and layer open without an account.</p></template>
        <details class="changes"><summary>Recent control changes ({{changes.length}})</summary>
          <p v-if="!changes.length">No changes in the available log{{active?' for this region':''}}. This is not a complete war history.</p>
          <ol v-else><li v-for="(c,i) in changes" :key="i"><button @click="openChange(c)"><span>{{c.name || atlas.iconTypes[c.iconType]?.name || 'Base'}} · {{byId.get(c.region)?.name??c.region}}</span><small :class="c.teamId==='WARDENS'?'w':'c'">{{teams[c.teamId]}} · {{c.kind==='observed'?'observed by':'reported at'}} {{date(c.at)}}</small><small v-if="c.kind==='observed' && c.since">Previous observation {{date(c.since)}}</small></button></li></ol>
        </details>
      </div></Teleport></div>
    </template>
  </section>
</template>
<style scoped>
.map-column{position:relative}
.map-start{position:absolute;top:6px;left:6px;padding:3px 6px;border-radius:5px;background:rgb(34 34 34 / 85%);color:#ccc;font-size:12px;pointer-events:none;max-width:60%}
.war-map{margin:auto}.compact .headline{margin:.5rem 0}.map-title{font-size:clamp(1.7rem,3vw,2.5rem);line-height:1.12}.compact .grid{grid-template-columns:minmax(0,1fr) minmax(12rem,26%)}.compact :deep(.surface){height:clamp(17rem,40vh,31rem)}.top,.headline,.summary,.layerbar,.legend,.pins,.region-head{display:flex;align-items:center;gap:.45rem 1rem;flex-wrap:wrap}.top{justify-content:space-between;font-size:.88rem}.war-map a{color:#abd5e4}.headline{margin:1rem 0;justify-content:space-between}.eyebrow,h1,h2,h3,p{margin:0}.eyebrow,.observed,.sites small,.casualty-summary small,.legend,.pins small,.stamp span{color:#b6c4c6}.eyebrow{font-size:.72rem;text-transform:uppercase;letter-spacing:.13em}h1{font-size:clamp(2rem,4vw,2.7rem);line-height:1.12}.stamp{border-left:3px solid #c3ad76;padding-left:.65rem}.stamp span,.sites small,.casualty-summary small,.selected span,.selected small{display:block;font-size:.8rem}h2{font-size:1.17rem}h3{font-size:.9rem}.summary{padding:.5rem 0;border-block:1px solid #354047;font-size:.88rem}.summary label{margin-left:auto}.w{color:#8fcbfc}.c{color:#aad888}.notice{font-size:.85rem;color:#dbcb9a;margin:.35rem 0}.grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(15rem,21rem);gap:1rem;margin-top:.85rem}.map-column,.inspector{min-width:0}.summary + :deep(.opening-toolbar),.notice + :deep(.opening-toolbar){margin-top:.65rem}.layerbar{gap:.3rem;margin-bottom:.5rem}.war-map :deep(button),.war-map input,.war-map select{font:inherit;color:#e4e9e7;border:1px solid #58666b;border-radius:.28rem;background:#232e33;padding:.23rem .5rem}.war-map :deep(button){cursor:pointer}.war-map :deep(button:disabled){opacity:.5;cursor:default}.war-map :deep(button[aria-pressed=true]){color:#ffdc91;border-color:#bf9e5e;background:#36342b}.war-map :deep(:focus-visible){outline:2px solid #fedb90;outline-offset:2px}.layerbar button,.region-head button,.pins button{font-size:.82rem}.legend{margin-top:.45rem;font-size:.8rem}.inspector{background:#1b2529;border:1px solid #38474d;border-radius:.4rem;padding:.8rem;height:fit-content}.field{display:grid;gap:.2rem;margin-bottom:.65rem;font-size:.85rem}.field select,.field input{width:100%;min-width:0;box-sizing:border-box}.region-head{justify-content:space-between;border-top:1px solid #445258;padding-top:.6rem}.inspector p{margin:.45rem 0;font-size:.87rem}.selected{background:#293338;border-left:3px solid #c7ac72;margin:.55rem 0;padding:.4rem .55rem}.sites{display:grid;gap:2px;max-height:18rem;overflow:auto;margin-top:.3rem}.sites button{display:flex;align-items:center;gap:.5rem;text-align:left;background:#1a2226;border-color:#36444a;font-size:.84rem}.site-symbol{flex:none;width:1.45rem;height:1.45rem;fill:#bac6c7}.pins{gap:.3rem;margin-bottom:.7rem}.pins small{flex-basis:100%}
.casualty-summary{border-block:1px solid #435058;margin:.6rem 0;padding:.4rem 0}.changes{margin-top:.7rem;border-top:1px solid #435058;padding-top:.45rem}.changes summary{cursor:pointer;font-size:.88rem}.changes ol{list-style:none;padding:0;max-height:17rem;overflow:auto;margin:.4rem 0}.changes li+li{margin-top:.2rem}.changes button{text-align:left;font-size:.83rem;width:100%}.changes small{display:block;font-size:.73rem}
.route-options{font-size:.9rem}
.route-option,.objective{display:flex;align-items:center;gap:.45rem;min-height:40px}
.route-option{cursor:pointer}
.route-option input{margin:0;width:1rem;height:1rem;flex:none}
.route-option:has(:disabled){color:#bac6ca;cursor:default}
.objective{flex-wrap:wrap;gap:.15rem .45rem}
.objective select{min-width:0;flex:auto;min-height:40px}
.route-options p{font-size:.82rem;color:#bac6ca}
.route-options p[role=status]{color:#ffdc91}
.vehicle-choices{display:flex;justify-content:flex-end;align-items:center;gap:0 .55rem;min-width:0}
@container map-filters (width < 34rem){.vehicle-choices{flex-direction:column;align-items:flex-end}}
.route-note{color:#bac6ca;font-size:.81rem;padding:.45rem 0}.grid.unified{display:block;margin:0}.loading-map{min-height:var(--map-height,22rem);display:grid;place-items:center}.capture-info :is(button,input,select),.inspector :is(button,input,select){font:inherit;color:#e4e9e7;border:1px solid #58666b;border-radius:.28rem;background:#232e33;padding:.23rem .5rem}.inspector button[aria-pressed=true]{color:#ffdc91;border-color:#bf9e5e;background:#36342b}
@media (max-width:760px){.grid,.compact .grid{grid-template-columns:minmax(0,1fr)}.summary label{margin-left:0}.headline{gap:.65rem}.war-map:not(:has(.grid.unified)){padding:.7rem}.sites{max-height:14rem}}
</style>
