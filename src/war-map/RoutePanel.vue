<script setup>
import { computed, shallowRef } from 'vue'
import { storageTypes } from './routing-graph.mjs'
import { modes } from './routing-profiles.mjs'
import { borderDelay, formatRouteTime, maxSnapMetres } from './routing-solver.mjs'
import { maxWaypoints } from './use-routing.mjs'

const props = defineProps({ routing: { type: Object, required: true }, region: Object, regions: Array })
const emit = defineEmits(['region'])
const { graph, fileError, reading, origin, tool, mode, selected, team, ownTeam, iconTypes, waypoints, preflight, results,
  importGraph, loadGameRoads, loadGameTravel, clearGraph, undoWaypoint, clearWaypoints } = props.routing
const roads = shallowRef(null), travel = shallowRef(null)
async function manifest(path, target) {
  if (target.value) return
  try {
    const response = await fetch(path, { signal: AbortSignal.timeout(6000) })
    if (response.ok) target.value = await response.json()
  } catch { /* Optional bundled graph; local import still works. */ }
}
function openPanel(event) {
  if (!event.currentTarget.open) return
  manifest('/map/roads/manifest.json', roads)
  manifest('/map/travel/manifest.json', travel)
}
const areas = computed(() => {
  const choices = new Map()
  if (travel.value?.schemaVersion !== 1) return []
  for (const region of props.regions ?? []) for (const kind of ['land', 'water']) {
    const file = travel.value.regions?.[region.id]?.[kind]
    if (!file) continue
    if (!choices.has(file)) choices.set(file, { file, kind, names: [], ids: [] })
    choices.get(file).names.push(region.name)
    choices.get(file).ids.push(region.id)
  }
  return [...choices.values()]
})
function loadArea({ file, kind, ids }) {
  if (!ids.includes(props.region?.id)) emit('region', ids[0])
  loadGameTravel(file, kind)
}
const shownKinds = computed(() => modes[mode.value].kinds)
function pick(e) {
  importGraph(e.target.files?.[0])
  e.target.value = ''
}
function speedDetails({ speed = {}, note }) {
  const hasDefaults = Object.values(speed).some(value => !value.imported)
  return [hasDefaults ? note : null, ...Object.entries(speed).map(([kind, {mps, quality, source}]) => `${kind}: ${mps.toFixed(2)} m/s (${quality}; ${source})`)].filter(Boolean).join(' · ')
}
</script>

<template>
  <details class="routing-panel" @toggle="openPanel">
    <summary>route planner <small v-if="tool !== 'inspect'">· {{ mode }}</small></summary>
    <div v-if="areas.length" class="route-controls">
      <button v-for="area in areas" :key="area.file" type="button" class="load-game-travel" :disabled="reading" @click="loadArea(area)">
        {{ area.names.join(' / ') }} · {{ area.kind }} model
      </button>
    </div>
    <p v-if="!region">select a region name to load its authored roads.</p>
    <p v-else-if="roads?.[region.id]"><button type="button" class="load-game-roads" :disabled="reading" @click="loadGameRoads(region.id)">load {{ region.name }} roads</button></p>
    <p v-else-if="roads">no verified in-region road data for {{ region.name }}.</p>
    <label class="route-file">import local routing JSON <input type="file" accept=".json,application/json" @change="pick" /></label>
    <p v-if="reading" role="status">reading graph…</p>
    <p v-if="fileError" role="alert">{{ fileError }}</p>
    <p v-if="!graph">load in-region road data where available, or import a compatible graph. Imported files stay in this tab.</p>
    <template v-else>
      <div class="route-controls">
        <label>tool <select v-model="tool"><option value="inspect">inspect map</option><option value="nearest">hover to friendly storage</option><option value="waypoints">draw waypoints</option></select></label>
        <label>travel mode <select v-model="mode"><option v-for="(row,id) in modes" :key="id" :value="id">{{ row.label }}</option></select></label>
        <button type="button" @click="clearGraph">remove graph</button>
      </div>
      <template v-if="tool === 'nearest'">
        <label>faction <select v-model="team"><option value="">site preference{{ ownTeam && !team ? ` (${ownTeam.toLowerCase()})` : '' }}</option><option value="WARDENS">Warden</option><option value="COLONIALS">Colonial</option></select></label>
        <fieldset><legend>destination types</legend><label v-for="(name,code) in storageTypes" :key="code"><input v-model="iconTypes" type="checkbox" :value="Number(code)" /> {{ name }}</label></fieldset>
      </template>
      <div v-if="tool === 'waypoints'" class="route-controls">
        <span>{{ waypoints.length }} / {{ maxWaypoints }} waypoints</span>
        <button type="button" :disabled="!waypoints.length" @click="undoWaypoint">undo point</button>
        <button type="button" :disabled="!waypoints.length" @click="clearWaypoints">clear points</button>
      </div>
      <template v-if="tool !== 'inspect'">
        <p v-if="preflight" role="status">{{ preflight }}</p>
        <template v-else>
          <p>{{ tool === 'waypoints' ? 'click the map to add waypoints in order.' : 'hover over the map to compare routes to observed friendly storage.' }} Snaps to covered paths within {{ maxSnapMetres }} m; the gap to the path is not routed or timed.</p>
          <fieldset class="route-results"><legend>estimated travel time · select path to show</legend>
            <label v-for="{profile,route,issue} in results" :key="profile.id">
              <input v-model="selected" type="radio" name="map-route-profile" :value="profile.id" />
              <span><strong>{{ profile.label }}</strong> <b v-if="route">{{ formatRouteTime(route.seconds) }}</b>
                <small v-if="route && route.label">{{ route.label }}</small>
                <small v-if="route && route.borders">{{ route.borders }} border {{ route.borders === 1 ? 'crossing' : 'crossings' }} · +{{ route.borders * borderDelay }} s included</small>
                <small v-if="issue">{{ issue }}</small>
                <small v-if="speedDetails(profile)" class="speed-details">{{ speedDetails(profile) }}</small>
              </span>
            </label>
          </fieldset>
          <p>Estimates for covered paths only. No live obstacles or danger modeled.</p>
        </template>
      </template>
      <details class="route-evidence"><summary>network coverage and source</summary>
        <p class="routing-source"><strong>{{ graph.source.label }}</strong> · {{ origin }}<br>{{ graph.source.reference }} · {{ graph.source.terms }}<br v-if="graph.warNumbers" /><span v-if="graph.warNumbers">Able {{ graph.warNumbers.map(n => `WC${n}`).join(', ') }}</span></p>
        <ul class="route-coverage"><li v-for="kind in shownKinds" :key="kind">{{ kind }}: {{ graph.coverage[kind].status }} — {{ graph.coverage[kind].note }}</li></ul>
      </details>
    </template>
  </details>
</template>

<style scoped>
.routing-panel{font-size:.84rem;margin:.5rem 0;border-block:1px solid #435058;padding:.45rem 0;overflow-wrap:anywhere}.routing-panel summary{cursor:pointer}.routing-panel p{margin:.45rem 0}.route-file{display:grid;gap:.2rem;margin:.4rem 0}.route-file input{max-width:100%;font:inherit}.route-controls{display:flex;gap:.25rem .55rem;align-items:center;flex-wrap:wrap}.route-coverage{padding-left:1rem;margin:.35rem 0}.routing-panel fieldset{margin:.4rem 0;min-width:0;padding:.25rem .4rem;border:1px solid #435058}.routing-panel fieldset label{display:flex;align-items:flex-start;gap:.25rem}.route-results label{padding:.15rem 0}.route-results b{font-variant-numeric:tabular-nums;color:#ffdc91}.route-results small{display:block;color:#cad5d6}.route-results label:not(:has(:checked)) .speed-details{display:none}
</style>
