<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import defaultBands from './forecast-bands.json'
import { activeWar, busyHexes, fresh, hexes, kinds, milestones, siteRows, techRows, usableRates } from './model.mjs'
import { dates } from './dates.mjs'
import WarInterval from './WarInterval.vue'
import TerritoryChart from './TerritoryChart.vue'

const replay = ref(new URLSearchParams(location.search).get('war') === 'wc142')
const activity = shallowRef(null), infrastructure = shallowRef(null), bands = shallowRef(defaultBands)
const errors = ref(''), wallClock = ref(Date.now()), filter = ref('')
const clock = computed(() => replay.value ? Date.parse(activity.value?.asOf) : wallClock.value)
const active = computed(() => activeWar(activity.value, clock.value))
const tech = computed(() => active.value ? techRows(activity.value.startTime, bands.value) : [])
const sites = computed(() => siteRows(infrastructure.value, activity.value, bands.value, clock.value))
const sitesByRegion = computed(() => {
  const map = new Map()
  for (const s of sites.value) { if (!map.has(s.region)) map.set(s.region, []); map.get(s.region).push(s) }
  return map
})
const visibleSites = computed(() => sites.value.filter(s => !filter.value || filter.value === s.region))
const hotspots = computed(() => busyHexes(activity.value, clock.value))
const coverage = computed(() => activity.value?.coverage)
const ratesUsable = computed(() => usableRates(activity.value, clock.value))
const sitesUsable = computed(() => infrastructure.value?.warNumber === activity.value?.warNumber && infrastructure.value?.status === 'ok' && fresh(infrastructure.value.asOf, clock.value))
const stamp = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
const fmt = value => Number.isFinite(Date.parse(value)) ? stamp.format(new Date(value)) : 'unknown'
const rate = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 })
const zone = dates.resolvedOptions().timeZone
const archive = import.meta.glob('../../parser/examples/war-dashboard/*.json', { import: 'default' })
let request, timer
async function load() {
  request?.abort()
  const ctl = request = new AbortController()
  const local = async name => archive[`../../parser/examples/war-dashboard/${name}.json`]()
  async function live(name) {
    const r = await fetch(`/war/${name}.json`, { cache: 'no-store', signal: ctl.signal })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return r.json()
  }
  const source = replay.value ? local : live
  const response = await Promise.allSettled([source('activity'), source('infrastructure'), replay.value ? local('forecast-bands') : defaultBands])
  if (ctl.signal.aborted) return
  const targets = [activity, infrastructure, bands]
  const missing = []
  response.forEach((r,i) => { if (r.status === 'fulfilled') targets[i].value = r.value; else missing.push(['war activity','site captures','historical bands'][i]) })
  errors.value = missing.length ? `could not refresh ${missing.join(', ')}` : ''
  if (!sitesByRegion.value.has(filter.value)) filter.value = ''
  wallClock.value = Date.now()
}
function switchMode(value) {
  if (value === replay.value) return
  const url = new URL(location.href)
  if (value) url.searchParams.set('war','wc142'); else url.searchParams.delete('war')
  history.replaceState(history.state,'',url)
  replay.value = value; activity.value = infrastructure.value = null; filter.value = errors.value = ''
  load()
}
function toggleHex(name) { filter.value = filter.value === name ? '' : name }
onMounted(() => { load(); timer = setInterval(() => { wallClock.value = Date.now(); if (!replay.value) load() }, 5*60_000) })
onBeforeUnmount(() => { clearInterval(timer); request?.abort() })
</script>

<template>
<section class="war-dashboard" aria-label="current war dashboard">
  <header>
    <h2>Able<span v-if="activity?.warNumber"> · war {{ activity.warNumber }}</span></h2>
    <div class="modes" aria-label="dashboard time">
      <button :aria-pressed="!replay" @click="switchMode(false)">live</button>
      <button :aria-pressed="replay" @click="switchMode(true)">WC142 forecast example</button>
    </div>
  </header>
  <p v-if="replay" class="replay">Historical forecast snapshot<span v-if="activity"> · {{ fmt(activity.asOf) }}</span> · not live</p>
  <p v-if="errors" role="status">{{ errors }}</p>
  <p v-if="!activity && !errors">Loading war data…</p>
  <template v-if="activity">
    <p class="note">Times in <b>{{ zone }}</b><span v-if="!replay"> · checked {{ fmt(activity.asOf) }}</span></p>
    <p v-if="!replay && !fresh(activity.asOf, clock)">Snapshot out of date. Live estimates are hidden until the feed refreshes.</p>
    <p v-else-if="activity.warStatus === 'resistance' || activity.warStatus === 'ended'"><b>{{ activity.warStatus === 'resistance' ? 'Resistance phase.' : 'War ended.' }}</b> War {{ activity.warNumber }} ended {{ fmt(activity.endTime) }}. No active-war forecasts or combat rates.</p>
    <p v-else-if="!active">{{ activity.warStatus === 'scheduled' ? 'War has not started.' : 'No confirmed active war.' }}</p>
    <TerritoryChart :activity="activity" :replay="replay" />
    <template v-if="active">
      <section class="research">
        <h3>Warden technology</h3>
        <p class="note">From war start, {{ fmt(activity.startTime) }}. Median unlock and historical 95% range (P2.5–P97.5); not confirmed unlocks. Milestones use historical tree placements.</p>
        <table><thead><tr><th>Tier</th><th>Aluminum</th><th>Vehicle</th></tr></thead><tbody>
          <tr v-for="t in tech" :key="t.tier"><th>T{{ t.tier }}</th>
            <td><component :is="milestones[t.tier] ? 'strong' : 'span'"><template v-if="milestones[t.tier]">{{ milestones[t.tier] }} · </template><WarInterval :value="t.aluminum"/></component></td>
            <td><WarInterval :value="t.vehicle"/></td></tr>
        </tbody></table>
      </section>
      <section class="rebuilds">
        <h3>Map · infrastructure rebuilds</h3>
        <p class="note">Median and historical 95% range among rebuilds that took at least as long as this site has already waited. Assumes the base is held and a rebuild is completed. Industry predicts the first seaport or storage depot; aircraft estimates use relic bases only. Only sites identified in the available map events are shown.</p>
        <p v-if="!sitesUsable">No current, verified site data.</p>
        <p v-else-if="!sites.length">No eligible pending rebuilds identified in the available map events.</p>
        <template v-else>
          <svg viewBox="-1 -1 202 124" role="group" aria-label="Filter rebuild forecasts by hex">
            <g v-for="h in hexes" :key="h.id" :transform="`translate(${h.x} ${h.y})`" :class="{ covered: sitesByRegion.has(h.name), chosen: filter === h.name }"
               :role="sitesByRegion.has(h.name) ? 'button' : undefined" :tabindex="sitesByRegion.has(h.name) ? 0 : undefined"
               :aria-label="h.name" @click="sitesByRegion.has(h.name) && toggleHex(h.name)" @keydown.enter.prevent="sitesByRegion.has(h.name) && toggleHex(h.name)" @keydown.space.prevent="sitesByRegion.has(h.name) && toggleHex(h.name)">
              <title>{{ h.name }}<template v-for="s in sitesByRegion.get(h.name)" :key="s.site+s.kind"> · {{ s.site }}: {{ kinds[s.kind] }}<template v-if="s.eta"> {{ dates.format(s.eta.mid) }} (95%: {{ dates.formatRange(s.eta.low,s.eta.high) }})</template><template v-else> · insufficient history</template></template></title>
              <path d="M-10,0 -5,-8.66 5,-8.66 10,0 5,8.66 -5,8.66Z"/><text v-if="sitesByRegion.has(h.name)" y="2.3">{{ sitesByRegion.get(h.name).length }}</text>
            </g>
          </svg>
          <p class="note">Select a numbered hex to filter. <button v-if="filter" @click="filter = ''">show all · {{ filter }} ×</button></p>
          <table><thead><tr><th>Site / hex</th><th>Rebuild</th><th>Local estimate</th></tr></thead><tbody>
            <tr v-for="s in visibleSites" :key="[s.region,s.site,s.kind].join('|')"><td>{{ s.site }}<small>{{ s.region }}</small></td>
              <td>{{ kinds[s.kind] }}<small :class="s.faction?.toLowerCase()">{{ s.faction === 'WARDENS' ? 'Warden' : 'Colonial' }} · {{ s.cohort === 'neutral' ? 'neutral capture' : 'recapture' }}</small></td>
              <td><WarInterval v-if="s.eta" :value="s.eta"/><small v-else>too few comparable rebuilds (n={{ s.n }})</small></td></tr>
          </tbody></table>
        </template>
      </section>
      <section class="rates">
        <h3>Hexes with ≥100 casualties/h</h3>
        <p class="note" v-if="ratesUsable">Observed rates · {{ fmt(coverage.windowStart) }} – {{ fmt(coverage.windowEnd) }} · {{ coverage.measuredRegions }}/{{ coverage.expectedRegions }} regions measured</p>
        <p v-if="!ratesUsable">{{ coverage?.status === 'warming-up' ? 'Collecting the first hour of casualty counts.' : 'No recent hourly casualty measurements.' }}</p>
        <table v-else-if="hotspots.length"><thead><tr><th>Hex</th><th class="wardens">Warden</th><th class="colonials">Colonial</th><th>Total/h</th></tr></thead><tbody>
          <tr v-for="r in hotspots" :key="r.region"><td>{{ r.region }}</td><td class="wardens">{{ rate.format(r.warden) }}</td><td class="colonials">{{ rate.format(r.colonial) }}</td><td>{{ rate.format(r.total) }}</td></tr>
        </tbody></table>
        <p v-else>No measured hex reached 100/h.</p>
      </section>
      <p class="note">Tech: Warden records through WC{{ bands.trainingThroughWar.tech }}. Rebuilds: Able events through WC{{ bands.trainingThroughWar.infrastructure }}. Ranges describe recorded completions, not calibrated guarantees.</p>
    </template>
  </template>
</section>
</template>

<style scoped>
.war-dashboard { margin: 0 14px 24px; font-size: 14px; color: #ccc; line-height: 1.4 }
header,.modes { display: flex; align-items: center; flex-wrap: wrap; gap: 6px }
header { justify-content: space-between; border-bottom: 1px solid #444; padding-bottom: 6px }
h2 { font-size: 21px; font-weight: 500; margin: 0 }
h3 { font-size: 17px; margin: 18px 0 4px }
p { margin: 7px 0 }
.note,td small { color: #aaa; font-size: .88em }
td small { display: block }
button { background: #242424; color: #ccc; border: 1px solid #555; border-radius: 4px; padding: 3px 7px; cursor: pointer }
button[aria-pressed=true] { color: #fff; background: #394d39 }
.replay { color: #f2cc8f }
table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums }
td,th { border-bottom: 1px solid #373737; padding: 4px; text-align: left; vertical-align: top }
strong { color: #f1e6bf }
.wardens { color: #94bfff } .colonials { color: #a4cd86 }
.rates :is(th,td):not(:first-child) { text-align: right }
svg { width: 90%; max-width: 370px; display: block; margin: 8px auto }
svg path { fill: #2e3233; stroke: #777; stroke-width: .3 }
.covered { cursor: pointer } .covered path { fill: #516d6c }.covered:hover path,.chosen path,.covered:focus path { fill: #896d40; stroke: white }
svg text { text-anchor: middle; font-size: 6px; fill: white; pointer-events: none }
</style>
