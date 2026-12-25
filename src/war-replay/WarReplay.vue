<script setup>
import { computed, onMounted, onBeforeUnmount, provide, ref, shallowRef, watch } from 'vue'
import WarMap from '../war-map/WarMap.vue'
import ReplayMap from './ReplayMap.vue'
import RandomTip from '../tips/RandomTip.vue'
import ReplayGraphs from './ReplayGraphs.vue'
import MapTimeline from './MapTimeline.vue'
import RecentEvents from './RecentEvents.vue'
import { eventKey, eventTimeline, liveSignals, pendingLosses, recentEvents, siteEvents, tabReports, victoryTowns } from './important-events.mjs'
import { liveSites } from './live-sites.mjs'
import { replaySites } from './openings.mjs'
import { geographyFile, geographyFor, locateSites, replayAtlas } from './geography.mjs'
import { useWarHistory } from './use-war-history.mjs'
import { victorySeries } from './victory.mjs'
import { baseControl, captureAges } from './capture-ages.mjs'
import { nativeHistory, withNativeRows } from './native-history.mjs'
import { useOpening } from './use-opening.mjs'
import { useHistoricalLayers } from './historical-layers.mjs'
import MapFrame from './MapFrame.vue'
import { useReplayFile, useReplayManifest } from './use-replay-file.mjs'
import { createMapCamera, mapCameraKey } from '../war-map/use-map-camera.mjs'
import { matchSubregion, nativeSiteIndex } from '../war-map/subregions.mjs'
import { ATLAS_URL, INDEX_URL, adjacentMoment, mapAt, observationTime, casualtySnapshot, liveCasualtySnapshot, readIndex, readOverview, readWar, replayTech, upperBound, readHexControl, hexGraph, controlReferences } from './model.mjs'

const props = defineProps({ embedded:Boolean, faction:String })
const camera = createMapCamera()
provide(mapCameraKey, camera)
const vehicleTarget = shallowRef(null), capture = shallowRef()
const requested = ref(''), at = ref(null), from = ref(null), hex = ref('')
const requests = new Set()
async function json(path, controller = new AbortController()) {
  requests.add(controller)
  const timeout = setTimeout(() => controller.abort(), path.startsWith('/.netlify/functions/history') ? 18_000 : 12_000)
  try {
    const response = await fetch(path, { signal:controller.signal })
    if (response.status === 204) return null
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const result = await response.json()
    if (controller.signal.aborted) throw new Error('Request aborted')
    return result
  } finally {
    clearTimeout(timeout)
    requests.delete(controller)
  }
}
const { data:index, error:indexError, retry:retryIndex } = useReplayFile(json, () => INDEX_URL, readIndex)
// The live canvas can mount before this request settles, even on a cache hit.
const atlasRequest = shallowRef(null)
function requestAtlas(url, controller) {
  return atlasRequest.value = json(url, controller)
}
const { data:atlas, error:atlasError, retry:retryAtlas } = useReplayFile(requestAtlas, () => ATLAS_URL, raw => {
  if (raw?.schemaVersion !== 1 || !['width','height','hexRadius'].every(k => Number.isFinite(raw.geometry?.[k]) && raw.geometry[k] > 0)
    || !Array.isArray(raw.regions) || !raw.regions.length || raw.regions.some(r => !r?.id || typeof r.name !== 'string' || !Number.isFinite(r.cx) || !Number.isFinite(r.cy))) throw new Error('Invalid map atlas')
  return raw
})

// Only a cursor at the right edge follows subsequent captures.
const snapshot = computed(() => capture.value?.snapshot)
const captureId = computed(() => snapshot.value ? `able-${snapshot.value.warNumber}` : '')
const warId = computed(() => requested.value || captureId.value)
const matching = computed(() => !!captureId.value && warId.value === captureId.value)
const samples = shallowRef([])
watch(snapshot, map => { samples.value = nativeHistory(samples.value, map) })
const points = computed(() => matching.value ? samples.value : [])
const { extra, feed, hexFeed, native, conquest, frozenOverview, frozenRegion, recovery, feedError, retryFeed } = useWarHistory(json, {
  snapshot, capture, warId, matching, index, atlas, hex, rewind:() => !recorded.value && !atCapture.value,
})
const choices = computed(() => {
  const entries = [...extra.value, ...index.value?.wars ?? []].map(w => w.id === warId.value && feed.value?.entry ? feed.value.entry : w)
  if (!captureId.value) return entries
  const existing = entries.find(w => w.id === captureId.value)
  const current = snapshot.value.historical ? existing : matching.value && feed.value?.entry
  // Without a matching history feed only tab observations are seekable.
  const entry = current || { id:captureId.value, war:snapshot.value.warNumber, shard:'able',
    anchorMs:points.value[0]?.map.anchorMs, startAt:points.value[0]?.t }
  return [entry, ...entries.filter(w => w.id !== captureId.value)]
})
const selected = computed(() => choices.value.find(w => w.id === warId.value))
const shard = computed(() => selected.value?.shard ?? (index.value?.shards.find(s => warId.value.startsWith(`${s.id}-`))?.id || 'able'))
const wars = computed(() => choices.value.filter(w => w.shard === shard.value))
const { data:archive, error:warError, retry:retryWar } = useReplayFile(json,
  () => selected.value?.file ? `/replay/${selected.value.file}` : null,
  raw => readWar(raw, selected.value), { cacheSize:2 })
const data = computed(() => selected.value?.rewind ?? archive.value)
const start = computed(() => data.value?.startAt ?? points.value[0]?.t)
// A tab-only timeline may begin days after the actual conquest started.
const warStart = computed(() => selected.value?.anchorMs ? Math.ceil(selected.value.anchorMs / 1000) : start.value)
// An offline map may be an earlier snapshot of a now complete archive.
// Open at the snapshot, but let the user seek past it without reusing its map.
const pinned = computed(() => matching.value && snapshot.value.historical ? Math.floor(Date.parse(snapshot.value.capturedAt) / 1000) : null)
const end = computed(() => points.value.at(-1)?.t ?? data.value?.endAt)
const cursor = computed(() => end.value == null ? null : Math.max(start.value,
  Math.min(end.value, at.value ?? (!requested.value ? pinned.value : null) ?? end.value)))
const atCapture = computed(() => !warId.value || matching.value && (cursor.value == null
  ? at.value == null : cursor.value === (pinned.value ?? end.value)))
const { data:extras } = useReplayFile(json, () => '/replay/comparison.json', raw => raw)
const tech = computed(() => replayTech(extras.value?.wardenTech, selected.value, selected.value?.anchorMs))
const { data:regional } = useReplayManifest(json, '/replay/regions/manifest.json')
const { data:scoreboards } = useReplayManifest(json, '/replay/victory.json')
const recorded = computed(() => {
  if (atCapture.value) return
  const frame = points.value.findLast(p => p.t <= cursor.value)
  if (frame && cursor.value - frame.t <= 90) return frame.map
})
const victory = computed(() => hex.value ? [] : victorySeries(scoreboards.value?.[warId.value], data.value,
  matching.value ? recorded.value ?? snapshot.value : null))
const { data:overview } = useReplayFile(json, () => selected.value?.file && regional.value?.[warId.value]
  ? `/replay/regions/${warId.value}/overview.json` : null,
  raw => readOverview(raw, selected.value, regional.value[warId.value].regionCount), { cacheSize:2 })
// Keep matched geography and verified opening coordinates separate from dated
// observations. A configured opening alone is not a recorded capture.
const { opening } = useOpening(computed(() => selected.value?.id), atlas, () => selected.value, json)
const { data:geography, error:geographyError, retry:retryGeography } = useReplayFile(json, () => {
  const key = geographyFile(selected.value?.shard)
  return key ? `/replay/geography/${key}.json` : null
}, raw => raw, { cacheSize:2 })
const mapAtlas = computed(() => {
  let layout = geographyFor(geography.value, selected.value)
  if (!layout && native.value && atlas.value) {
    // Never assume an older footprint for a new war with a changed roster.
    const roster = native.value.samples[0].regions
    if (atlas.value.regions.length === Object.keys(roster).length && atlas.value.regions.every(r => Object.hasOwn(roster,r.id))) {
      layout = { shape:'hex', regions:atlas.value.regions.map(({id}) => ({id})) }
    }
  }
  if (!layout) return null
  const result = replayAtlas(atlas.value, selected.value, index.value?.historicalGeography, layout)
  return result?.history ? result : null
})
// Statistical scope is independent of map hover, search, camera and routing.
const hexes = computed(() => {
  const live = matching.value && snapshot.value.phase === 'Conquest'
  if (!live && !feed.value && !regional.value?.[warId.value]) return []
  const regions = mapAtlas.value?.regions ?? (matching.value ? atlas.value?.regions : null) ?? []
  return regions.filter(r => (!r.status || r.status === 'active') && (!live || Object.hasOwn(snapshot.value.regions, r.id)))
    .sort((a,b) => a.name.localeCompare(b.name))
})
watch(hexes, list => {
  if (hex.value && (mapAtlas.value || !regional.value?.[warId.value] && !matching.value) && !list.some(r => r.id === hex.value)) hex.value = ''
})
const { data:hexControl } = useReplayFile(json, () => hex.value && index.value && shard.value === 'able' &&
  (regional.value?.[warId.value] || feed.value) ? `/replay/regions/control/${hex.value}.json` : null,
  raw => readHexControl(raw, hex.value, index.value.wars), { cacheSize:4 })
// The replay clock retains only its five archive columns. Live charts carry
// the two original cumulative counters alongside their reported hourly rates.
const world = computed(() => feed.value?.graph ?? data.value?.graph ?? [])
const graph = computed(() => {
  if (!hex.value) return withNativeRows(world.value, points.value)
  if (feed.value || matching.value && !snapshot.value.historical) return withNativeRows(hexFeed.value?.graph ?? [], points.value, hex.value)
  return hexGraph(hex.value, hexControl.value?.[warId.value], overview.value)
})
const references = computed(() => controlReferences(index.value?.wars ?? [], selected.value,
  hex.value ? hexControl.value : extras.value?.series, !!hex.value))
const graphStart = computed(() => start.value ?? world.value[0]?.[0] ?? 0)
const graphEnd = computed(() => end.value ?? feed.value?.end ?? (matching.value ? Math.floor(Date.parse(snapshot.value.capturedAt) / 1000) : graphStart.value))
const graphTime = computed(() => cursor.value ?? graphEnd.value)
const graphFrom = computed(() => from.value != null && from.value < graphTime.value
  ? Math.max(graphStart.value, from.value) : graphStart.value)
watch(warId, () => { stopPlayback(); from.value = null })
const graphCount = computed(() => upperBound(graph.value, graphTime.value))
const modern = computed(() => selected.value?.shard === 'able' && selected.value.war >= 132 && mapAtlas.value &&
  !mapAtlas.value.cameraOrigin && mapAtlas.value.geometry.shape !== 'square' && mapAtlas.value.regions.length === atlas.value.regions.length)
const mappedSites = computed(() => {
  const located = locateSites(data.value?.sites ?? [], mapAtlas.value)
  return replaySites(located, opening.value).map(site => {
    if (!modern.value) return site
    const anchor = matchSubregion(site.region, site.kind, site.name, site.coordinates)
    return anchor ? { ...site, coordinates:site.coordinates ?? anchor.coordinates, seed:anchor.seed } : site
  })
})
const { data:storage } = useReplayFile(json, () => selected.value?.file ? '/replay/storage.json' : null,
  raw => raw?.schemaVersion === 1 ? raw.wars : null, { cacheSize:1 })
const { data:signals } = useReplayFile(json, () => selected.value?.file && shard.value === 'able' ? '/replay/civil-wars.json' : null,
  raw => raw?.schemaVersion === 1 ? raw.wars : null, { cacheSize:1 })
const combinedSites = computed(() => liveSites(points.value, mappedSites.value))
const towns = computed(() => victoryTowns(scoreboards.value?.[warId.value], matching.value ? snapshot.value : null))
// Detection scans every regional sample. Only the checkpoint shown on the
// event strip changes during a seek; do not run the detector on every frame.
const reports = computed(previous => tabReports(points.value, previous))
const liveCivil = computed(() => liveSignals(reports.value, frozenOverview.value, hex.value, frozenRegion.value,
  native.value?.samples, selected.value?.anchorMs))
const civil = computed(() => {
  if (selected.value?.file) return signals.value?.[warId.value]
  // The detector covers only the first 240 h, and the strip the last 24 h.
  if (cursor.value > selected.value?.anchorMs / 1000 + 264 * 3600) return []
  return liveCivil.value
})
// Sampler incidents can predate the first seekable tab frame. They are
// evidence of losses, not map positions, so never extend the timeline for them.
const eventStart = computed(() => points.value.length && !selected.value?.file
  ? Math.ceil(points.value[0].map.anchorMs / 1000) : start.value)
const eventLog = computed(() => eventTimeline(
  siteEvents(combinedSites.value, feed.value?.storage ?? storage.value?.[warId.value]), eventStart.value))
// Before the first poll, reuse the dated map projection across cursor ticks.
const hasPollEvidence = computed(() => cursor.value >= (points.value.at(-1)?.evidence.start ?? Infinity))
const losses = computed(() => {
  // Between checkpoints and after they expire, resolve losses against the
  // same sparse evidence as captures. Exact frames still require a marker.
  if (hasPollEvidence.value && !atCapture.value &&
      (!recorded.value || Date.parse(recorded.value.capturedAt) < cursor.value * 1000)) {
    return pendingLosses(mapAt(combinedSites.value, cursor.value))
  }
  return pendingLosses(observations.value, ages.value)
})
const recent = computed(() => recentEvents(eventLog.value, civil.value, towns.value,
  (mapAtlas.value ?? atlas.value)?.regions ?? [], cursor.value, hex.value, losses.value))
const hoveredEvent = ref(null)
const eventHighlight = computed(() => hoveredEvent.value && recent.value.find(e => eventKey(e) === hoveredEvent.value))
watch([warId, hex], () => { hoveredEvent.value = null })
watch(eventHighlight, e => { if (!e) hoveredEvent.value = null })
const withOpening = times => opening.value?.at == null ? times : [...new Set([...times, opening.value.at])].sort((a,b) => a-b)
const moments = computed(() => points.value.length
  ? withOpening([...(data.value?.moments ?? []), ...points.value.map(p => p.t)].sort((a,b) => a-b))
  : withOpening(data.value?.moments ?? []))
const mapTimes = computed(() => withOpening(data.value?.mapTimes ?? []))
const mapTime = computed(() => observationTime(mapTimes.value, cursor.value))
const observations = computed(() => mapAt(mappedSites.value, mapTime.value))
const ages = computed(() => {
  if (!matching.value || (!atCapture.value && !recorded.value)) return
  const map = recorded.value ?? snapshot.value
  const time = Math.floor(Date.parse(map.capturedAt) / 1000)
  const frame = points.value.findLast(p => p.map === map)
  const evidence = frame ? mapAt(combinedSites.value, time) : observations.value
  const ages = captureAges(frame?.controls ?? baseControl(map, time), evidence, cursor.value ?? time)
  return { ...ages, live:atCapture.value && !map.historical }
})
const openingSites = computed(() => opening.value?.at == null || opening.value.at <= cursor.value ? opening.value?.sites : undefined)
const anchors = computed(() => modern.value ? nativeSiteIndex : Map.groupBy(openingSites.value ?? [], s => s.region))
// Start on first rewind, but don't cancel an in-flight layout when the
// slider briefly crosses a full native frame of the same war.
const historicalWar = computed(previous => {
  const id = selected.value?.id
  return previous === id || (!atCapture.value && !recorded.value) ? id : null
})
const layers = useHistoricalLayers(json, historicalWar, mapAtlas, {
  snapshot:computed(() => matching.value && modern.value ? snapshot.value : null), conquest, native, cursor,
})
const historyMap = computed(() => {
  if (atCapture.value || recorded.value || !mapAtlas.value?.regions.length || cursor.value == null) return
  return { atlas:mapAtlas.value, observations:observations.value, anchors:anchors.value, openingSites:openingSites.value,
    useNativeSeeds:!!modern.value, cursor:cursor.value, warNumber:selected.value.war, shard:selected.value.shard,
    terrain:layers.terrain.value, positions:layers.positions.value, statusFor:layers.statusFor,
    hasRegional:!!regional.value?.[warId.value] || !!frozenOverview.value || !!native.value,
    casualties:recovery.value && cursor.value >= recovery.value.first && cursor.value <= recovery.value.last ? null
      : selected.value?.rewind ? liveCasualtySnapshot(frozenOverview.value, cursor.value, native.value?.graphs) : casualtySnapshot(overview.value, cursor.value) }
})
const useCanvas = computed(() => atCapture.value || !!recorded.value || !!(historyMap.value && modern.value))
const playing = ref(false)
const showNotes = computed(() => !playing.value && !props.embedded && camera.atOverview(historyMap.value?.atlas ?? (useCanvas.value ? atlas.value : null)))
const hotkeysKey = 'foxhole.map.hotkeys'
const hotkeysOverride = ref(null)
try {
  if (!props.embedded && localStorage.getItem(hotkeysKey) === 'hidden') hotkeysOverride.value = false
} catch { /* Storage can be blocked. */ }
const hotkeysOpen = computed(() => {
  const [width, height] = camera.viewport.value ?? []
  return hotkeysOverride.value ?? (width >= 660 && height >= 390)
})
function toggleHotkeys() {
  // Only an explicit dismissal should persist, not automatic collapse on small screens.
  hotkeysOverride.value = !hotkeysOpen.value
  try {
    if (hotkeysOpen.value) localStorage.removeItem(hotkeysKey)
    else localStorage.setItem(hotkeysKey, 'hidden')
  } catch { /* Keep the choice in memory for this visit. */ }
}

// Old bookmarks may carry a cursor, layer or selected region. Discard these
// on entry rather than creating browser-history entries for map interactions.
function cleanUrl() {
  if (!props.embedded && ['/', '/map'].includes(location.pathname) && (location.search || location.hash)) {
    history.replaceState(history.state, '', location.pathname)
  }
}
function chooseWar(id) {
  if (!id) return
  stopPlayback()
  requested.value = id === captureId.value && !snapshot.value.historical ? '' : id
  at.value = null
}
function chooseShard(id) { chooseWar(choices.value.find(w => w.shard === id)?.id) }
let playbackFrame
function stopPlayback() {
  if (!playing.value) return
  playing.value = false
  cancelAnimationFrame(playbackFrame)
}
function togglePlayback() {
  if (playing.value) return stopPlayback()
  if (!(start.value < end.value)) return
  if (cursor.value === end.value) moveTo(start.value)
  const origin = cursor.value, started = performance.now()
  playing.value = true
  // Use elapsed time rather than frame counts: dense maps can skip frames.
  function advance(now) {
    const seconds = Math.max(0, now - started) / 1000 * (4 * 3600)
    moveTo(origin + seconds)
    if (cursor.value == null || cursor.value === end.value) stopPlayback()
    else playbackFrame = requestAnimationFrame(advance)
  }
  playbackFrame = requestAnimationFrame(advance)
}
function visibilityChanged() {
  if (document.hidden) stopPlayback()
}
function seek(time) {
  stopPlayback()
  moveTo(time)
}
function moveTo(time) {
  if (end.value == null || !Number.isFinite(time)) return
  const next = Math.max(start.value, Math.min(end.value, Math.round(time)))
  // A map seek may cross the left endpoint (e.g. Home or an earlier tech
  // tick). Reopen the history rather than trapping the cursor at that thumb.
  if (next <= from.value) from.value = null
  at.value = next === end.value ? null : next
  requested.value = matching.value && pinned.value == null && at.value == null ? '' : warId.value
}
function setFrom(time) {
  if (cursor.value == null || !Number.isFinite(time)) return
  const left = Math.min(Math.round(time), cursor.value - 1)
  from.value = left > start.value ? left : null
}
function sliderKeys(event, left = false) {
  const direction = { ArrowLeft:-1, ArrowDown:-1, ArrowRight:1, ArrowUp:1 }[event.key]
  const next = direction ? adjacentMoment(moments.value, left ? graphFrom.value : cursor.value, direction)
    : { Home:start.value, End:left ? cursor.value - 1 : end.value }[event.key]
  if (next != null) { event.preventDefault(); left ? setFrom(next) : seek(next) }
}
onMounted(() => {
  cleanUrl()
  window.addEventListener('popstate', cleanUrl)
  document.addEventListener('visibilitychange', visibilityChanged)
})
onBeforeUnmount(() => {
  stopPlayback()
  document.removeEventListener('visibilitychange', visibilityChanged)
  window.removeEventListener('popstate', cleanUrl)
  for (const controller of requests) controller.abort()
})
</script>

<template>
  <!-- Keep the grid mounted on the first rewind: changing the range's
       containing layout during a drag cancels pointer capture in Chromium. -->
  <MapFrame :live="(!requested || matching) && !snapshot?.historical">
      <template #default>
        <div v-show="useCanvas" class="present-map">
          <WarMap v-if="atlasRequest" :embedded="props.embedded" :provided-atlas="atlas ?? atlasRequest" :event-highlight="eventHighlight" :faction="props.faction" :visible="useCanvas" :recorded="recorded" :ages="ages" :history="modern ? historyMap : undefined"
            :vehicle-target="vehicleTarget" rdz managed unified minimal @capture="capture = $event" />
        </div>
        <template v-if="!useCanvas">
          <ReplayMap v-if="historyMap" :key="warId" :event-highlight="eventHighlight" :atlas="historyMap.atlas" :observations="historyMap.observations"
            :terrain="historyMap.terrain" :positions="historyMap.positions" :status-for="historyMap.statusFor" :anchors="historyMap.anchors" :cursor="cursor" :opening-sites="openingSites"
            :has-regional="historyMap.hasRegional" :casualties="historyMap.casualties" rdz minimal />
          <div v-else class="empty-map" role="status">
            <p v-if="indexError">War list unavailable. <button @click="retryIndex">Retry</button></p>
            <p v-else-if="!index || !selected && capture === undefined">Loading map…</p>
            <p v-else-if="!selected">No verified data for this war.</p>
            <p v-else-if="warError">Could not load this war. <button @click="retryWar">Retry</button></p>
            <p v-else-if="feedError">War observations unavailable. <button @click="retryFeed">Retry</button></p>
            <p v-else-if="atlasError">Map unavailable. <button @click="retryAtlas">Retry</button></p>
            <p v-else-if="geographyError">Map geography unavailable. <button @click="retryGeography">Retry</button></p>
            <p v-else-if="geography && !mapAtlas?.regions.length && atlas">No verified region positions for this war.</p>
            <p v-else-if="feed && !data">No verified site reports for this war.</p>
            <p v-else>Loading map…</p>
          </div>
        </template>
        <template v-if="!embedded">
          <details v-show="showNotes" class="map-note map-help" :open="hotkeysOpen">
            <summary @click.prevent="toggleHotkeys">{{ hotkeysOpen ? 'hotkey' : 'hotkeys' }}</summary>
            <dl>
              <template v-if="useCanvas">
                <dt>LMB click</dt><dd>ruler/waypoint</dd>
                <dt>RMB click</dt><dd>delete waypoint</dd>
              </template>
              <dt>type</dt><dd>search</dd>
              <dt>esc</dt><dd>reset</dd>
            </dl>
          </details>
          <RandomTip v-show="showNotes || !atlas" class="map-note" :style="!atlas && { visibility:'hidden' }" />
        </template>
      </template>
      <template #side>
        <header class="filters">
          <div class="war-choices">
            <select aria-label="shard" :value="shard" @change="chooseShard($event.target.value)">
              <option v-if="!index" disabled value="able">Able</option>
              <option v-for="s in index?.shards" :key="s.id" :value="s.id">{{ s.name }}</option>
            </select>
            <select aria-label="war" :value="warId" @change="chooseWar($event.target.value)">
              <option v-if="!selected" disabled :value="warId">{{ warId || '…' }}</option>
              <option v-for="w in wars" :key="w.id" :value="w.id">{{ w.label || `WC${w.war}` }}</option>
            </select>
            <select v-model="hex" aria-label="hex" :disabled="!hexes.length"
              :title="hexes.length ? hexes.find(r => r.id === hex)?.name ?? 'World' : 'No regional statistics for this war'">
              <option value="">World</option>
              <option v-for="r in hexes" :key="r.id" :value="r.id">{{ r.name }}</option>
            </select>
          </div>
          <div ref="vehicleTarget" class="vehicle-target"></div>
        </header>
        <small v-if="matching && atCapture && snapshot.historical" role="status">Live unavailable · showing historical snapshot</small>
        <MapTimeline :key="warId" :recent-only="!data && !!points.length" :war-start="warStart" :start="start" :end="end" :cursor="cursor" :from="graphFrom" :capture="matching ? capture?.at : undefined" :updated="matching && atCapture && !snapshot.historical" :tech="tech ?? undefined"
          :playing="playing" @playback="togglePlayback" @stop="stopPlayback" @seek="seek" @keys="sliderKeys" @from="setFrom" @from-keys="sliderKeys($event, true)" />
        <RecentEvents :key="`${warId}:${hex}`" :events="recent" :cursor="cursor" @hover="hoveredEvent = $event" />
        <ReplayGraphs paired :war-start="warStart" :recovery="recovery" :from="graphFrom" :victory="victory" :graph="graph" :overview="overview" :count="graphCount" :start="graphStart" :end="graphEnd"
          :references="references" :reference-start="world[0]?.[0] ?? (points.length ? Math.ceil(snapshot.anchorMs / 1000) : graph[0]?.[0])" :cursor="graphTime" :direct-rates="!!hex || !!feed || !!points.length" :native="!!points.length || !!native"
          :inspect-only="end == null" @seek="seek" />
      </template>
  </MapFrame>
</template>

<style scoped>
/* Only the controls intercept input; the map stays usable under both notes. */
.map-help{position:absolute;top:8px;right:8px;max-width:calc(100% - 16px)}
.map-help summary{display:flex;align-items:center;justify-content:space-between;gap:12px;cursor:pointer;pointer-events:auto;font-weight:600;color:#ddd;min-height:27px}
.map-help summary::after{content:'▾';color:#aaa}
.map-help[open] summary::after{content:'▴'}
.map-help dl{display:grid;grid-template-columns:auto auto;column-gap:12px;margin:3px 0 0}
/* Share the first column with the key names, including on maps without routing. */
@supports selector(details::details-content) {
  .map-help[open]{display:grid;grid-template-columns:max-content auto;column-gap:12px}
  .map-help[open]::details-content{display:contents}
  .map-help[open] :is(summary,dl){display:grid;grid-column:1/-1;grid-template-columns:subgrid;text-align:right}
}
.map-help dt{text-align:right;color:#aaa}
.map-help dd{text-align:left;margin:0}
:deep(.map-slot:has(.place-search:focus-within) .map-help){display:none}
@media (pointer:coarse){.map-help summary{min-height:42px}}
@media (max-height:640px){.map-help[open]{max-height:calc(var(--map-height) - 16px);overflow:auto;pointer-events:auto}}
.empty-map{display:grid;place-items:center;box-sizing:border-box;height:var(--map-height);padding:1rem;text-align:center}
.empty-map button{font:inherit;color:inherit;background:#25343e;border:1px solid #536674;cursor:pointer}
.filters{container:map-filters / inline-size;display:flex;align-items:center;gap:.4rem;font-size:.9rem;min-width:0}
.war-choices{display:flex;align-items:center;column-gap:.4rem;min-width:0}
.war-choices select:nth-child(2){min-width:calc(5.7ch + 20px)}
.war-choices select:last-child{max-width:10rem;text-overflow:ellipsis}
.filters select{font:inherit;border:0;background:transparent;color:#aaa;padding:.25rem 0;min-width:0;field-sizing:content;cursor:pointer}
.filters option{color:#ddd;background:#222}
.filters select:is(:hover,:focus-visible){color:#eee}
.vehicle-target{margin-left:auto;min-width:0;flex:1 1 0}
@container map-filters (width < 34rem){
  .war-choices{display:grid;grid-template-columns:auto auto;max-width:48%}
  .war-choices select:last-child{grid-column:1/-1;max-width:100%;justify-self:start}
  .war-choices select{max-width:100%}
}
@container replay-view (width < 1000px){.filters select{min-height:40px}}
@media (pointer:coarse){.filters select{min-height:42px}}
</style>
