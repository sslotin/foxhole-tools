<script setup>
import { computed, onMounted, onUnmounted, shallowRef, watch } from 'vue'
import { territoryPlot, territorySnapshot, territoryTrajectories } from './territory.mjs'
import { dates } from './dates.mjs'

const props = defineProps({ activity: Object, replay: Boolean })
const feed = shallowRef(null), history = shallowRef({}), zoomed = shallowRef(false), clock = shallowRef(Date.now())
const historyFailed = shallowRef(false)
let timer
onMounted(() => {
  timer = setInterval(() => { clock.value = Date.now() }, 30_000)
  import('./territory-history.json').then(({default: data}) => { history.value = data })
    .catch(() => { historyFailed.value = true })
})
onUnmounted(() => clearInterval(timer))
watch(() => [props.replay, props.activity], async ([replay, activity], previous, dispose) => {
  if (!previous || previous[0] !== replay || previous[1]?.warNumber !== activity?.warNumber) {
    feed.value = null
    zoomed.value = replay
  }
  if (activity?.warStatus !== 'active') return
  const request = new AbortController()
  dispose(() => request.abort())
  try {
    const data = replay ? (await import('../../parser/examples/war-dashboard/territory.json')).default
      : await fetch('/war/territory.json', { signal: request.signal, cache: 'no-store' }).then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json()
      })
    if (!request.signal.aborted) { feed.value = data; clock.value = Date.now() }
  } catch {
    if (!request.signal.aborted) feed.value = null
  }
}, { immediate: true })
const current = computed(() => territorySnapshot(feed.value, props.activity, props.replay, clock.value))
const series = computed(() => territoryTrajectories(history.value, props.activity, current.value, props.replay, clock.value))
const chart = computed(() => territoryPlot(series.value, zoomed.value))
const last = computed(() => series.value.find(s => s.style === 'last'))
const one = n => n.toFixed(1)
const age = seconds => seconds < 72*3600 ? `${one(seconds/3600)} h` : `${one(seconds/86400)} days`
const time = iso => dates.format(new Date(iso))
const percent = rank => rank?.n ? `Percentile: ${one(rank.percentile)}` : 'No eligible comparisons'
const hasEndPoint = curve => curve.end && curve.style === 'current'
  && (!zoomed.value || current.value.point.ageSeconds <= 3*86400)
</script>

<template>
  <section class="territory" aria-label="Able territory history">
    <h3>Warden territory control</h3>
    <div v-if="current" class="snapshot">
      <p class="headline"><strong>{{ one(100*current.point.warden/(current.point.warden+current.point.colonial)) }}%</strong>
        <span>{{ current.point.warden }} Warden · {{ current.point.colonial }} Colonial locations</span></p>
      <p class="note">{{ replay ? 'Replay' : 'Live' }} WC{{ current.warNumber }} · observed {{ time(current.point.observedAt) }}
        · {{ age(current.point.ageSeconds) }} since chart start</p>
      <dl>
        <div v-for="[label, rank] in [
          ['Current share vs. history at the same age', current.sameAge],
          ['Current share vs. historical six-hour openings', current.vsOpenings],
        ]" :key="label">
          <dt>{{ label }}</dt>
          <dd><strong>{{ percent(rank) }}</strong> · {{ rank.n }} comparisons
            <small>{{ rank.below }} lower · {{ rank.tied }} tied · {{ rank.endedOrUnobservedBeforeAge }} ended or last seen earlier
              · {{ rank.missingAtAge }} missing / unusable</small></dd>
        </div>
      </dl>
      <p class="note">Both rows rank the share shown above. The opening comparison does not rank this war’s own opening.</p>
    </div>
    <p v-else-if="activity?.warStatus === 'active'" class="note">No verified territory observation for this {{ replay ? 'replay' : 'live' }} snapshot.</p>
    <p v-else-if="activity" class="note">No active war to rank.<template v-if="last"> WC{{ last.war }} is shown as the last completed war.</template></p>

    <p v-if="historyFailed" class="note">Earlier trajectories could not be loaded.</p>
    <div v-if="series.length" class="plot">
      <div class="legend" aria-label="Chart legend">
        <span class="past-key">Earlier Able wars</span>
        <span v-if="current" class="current-key">WC{{ current.warNumber }} {{ replay ? 'replay' : 'live' }}</span>
        <span v-if="last" class="last-key">WC{{ last.war }} · last completed</span>
        <button type="button" :aria-pressed="zoomed" @click="zoomed = !zoomed">{{ zoomed ? 'Show full wars' : 'Zoom to first 3 days' }}</button>
      </div>
      <svg viewBox="0 0 558 259" role="img" aria-label="Share of Warden-controlled locations versus days since first FoxholeStats chart observation">
        <text :x="chart.left" y="16">Warden share of controlled locations (%)</text>
        <g v-for="[tick, y] in chart.percents" :key="tick">
          <line :x1="chart.left" :x2="chart.right" :y1="y" :y2="y" :class="{ parity: tick === 50 }"/>
          <text :x="chart.left-7" :y="y+5" text-anchor="end">{{ tick }}%</text>
        </g>
        <g v-for="[tick, x] in chart.days" :key="tick">
          <line :x1="x" :x2="x" :y1="chart.top" :y2="chart.bottom"/>
          <text :x="x" :y="chart.bottom+20" text-anchor="middle">{{ tick }}</text>
        </g>
        <g v-for="c in chart.curves" :key="c.war" :class="c.style">
          <path :d="c.path"><title>WC{{ c.war }}</title></path>
          <circle v-if="hasEndPoint(c)" :cx="c.end[0]" :cy="c.end[1]" r="3.8"/>
        </g>
        <text :x="(chart.left+chart.right)/2" y="251" text-anchor="middle">Days since first chart observation (war-start proxy)</text>
      </svg>
    </div>
    <details>
      <summary>Source and comparison rules</summary>
      <p>FoxholeStats Able <a href="https://foxholestats.com/index.php?map=Conquest_Total&amp;days=999">Conquest_Total</a> chart, Warden Captures ÷ (Warden Captures + Collie Captures), the same metric as the original territory graph. It measures the share of counted faction-held locations, not land area, victory points, or net gains from the opening. Map layouts differ across wars.</p>
      <p>Both war ages use each chart’s first timestamp as zero, which can differ from the official start. Historical values use the latest sample at or before the comparison age, up to 35 minutes old. Zero totals are excluded. During the first six hours, counts below 98% of the peak observed <em>so far</em> are also excluded from ranks; initial map loading can still affect results. Unlike some original opening estimates, these six-hour references never interpolate using a later sample.</p>
      <p>Ranks use earlier wars with data that reaches the requested age; shorter wars drop out, so late ranks describe survivors, not all starts. Ties count half: (lower + ½ tied) ÷ eligible wars. No winner filtering or win probability. Plot lines are downsampled; ranks use the full capture counts.</p>
    </details>
  </section>
</template>

<style scoped>
.territory { margin: 18px 0; font-variant-numeric: tabular-nums; --past-curve: #88a9c5; --live-curve: #ffbf67; --last-curve: #8fd8ef }
h3 { margin: 0 0 4px; font-weight: 600; font-size: 17px }
p { margin: 5px 0 }
.headline { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px }
.headline strong { font-size: 25px; color: var(--live-curve) }
.note, dd small, details { color: #aaa; font-size: .88em }
dl { margin: 8px 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 215px), 1fr)); gap: 6px }
dl div { background: #262626; border: 1px solid #444; border-radius: 4px; padding: 6px 8px }
dt { color: #eee }
dd { margin: 0 }
dd small { display: block }
.plot { margin-top: 8px; max-width: 900px; border: 1px solid #454545; border-radius: 5px; background: #202224 }
.legend { display: flex; flex-wrap: wrap; gap: 4px 14px; align-items: center; padding: 7px 9px; font-size: .86em }
.legend span::before { content: ''; display: inline-block; width: 13px; border-bottom: 2px solid var(--key); margin: 0 5px 3px 0 }
.past-key { --key: var(--past-curve) }
.current-key { --key: var(--live-curve) }
.last-key { --key: var(--last-curve) }
button { color: #eee; background: #333; border: 1px solid #666; border-radius: 4px; padding: 2px 6px; cursor: pointer }
svg { width: 100%; height: auto; display: block }
text { fill: #c6c6c6; font-size: 15px }
line { stroke: #474a4d; stroke-width: .6 }
.parity { stroke: #aaa; stroke-width: 1; stroke-dasharray: 4 3 }
path { fill: none; stroke-linejoin: round }
.past path { stroke: var(--past-curve); stroke-width: .7; opacity: .23 }
.last path, .current path { stroke-width: 1.85 }
.last path { stroke: var(--last-curve) }
.current path { stroke: var(--live-curve) }
.current circle { fill: var(--live-curve) }
details { margin-top: 6px }
summary { cursor: pointer; width: fit-content }
a { color: #9dc9ed }
</style>
