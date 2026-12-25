<script setup>
import { computed, onMounted, onUnmounted, shallowRef, watch } from 'vue'
import { RATE_FRESHNESS_SECONDS, dayGrid, hourlyGraph, smoothRates, timestamp, upperBound, warDays } from './model.mjs'
import { comparisonPaths, rateCeiling, seriesPath, timeScale } from './graph-paths.mjs'
import { useGraphPointer } from './use-graph-pointer.mjs'
import { formatMapCount as value } from '../war-map/model.mjs'

const props = defineProps({ native:Boolean, warStart:Number, recovery:Object, paired: Boolean, victory: Array, inspectOnly:Boolean, directRates:Boolean, graph: Array, overview: Object, count: Number, start: Number, end: Number, from: Number, cursor: Number, beyondCoverage: Boolean, capabilities: Object, references: Array, referenceStart: Number, region: String, regionalRows: Array, regionalLoading: Boolean, regionalError: Boolean, regionSelected: Boolean })
const emit = defineEmits(['seek', 'retry-region'])
const metrics = [
  { title: 'territory', detail: 'Share of captured locations. VP: held victory towns / required to win, where recorded.', columns: [1, 2], share:true },
  { title: 'casualties', columns: [3, 4], rate: true },
]
const isRegional = computed(()=>!props.paired && !!props.regionalRows)
const world = computed(() => props.directRates ? props.graph : hourlyGraph(props.graph, props.overview))
const activeRows = computed(()=>isRegional.value ? props.regionalRows : world.value)
// Native rates already weight the last 30 minutes; don't smooth them twice.
const rateRows = computed(() => props.native ? activeRows.value : smoothRates(activeRows.value,props.recovery))
const count = computed(()=>isRegional.value ? upperBound(activeRows.value,props.cursor) : props.count)
const preview = shallowRef(null)
const { cancelPress, cursorChanged, inspect, press, release, seek } = useGraphPointer(preview, emit)
const share = (row,i) => row?.[1]!=null && row?.[2]!=null && row[1]+row[2]>0 ? 100*row[i]/(row[1]+row[2]) : null
const from = computed(() => Math.max(props.start, Math.min(props.from ?? props.start, props.cursor)))
const grid = computed(() => props.cursor > from.value ? dayGrid(props.start, props.end, props.warStart) : '')
const graphs = shallowRef(null), width = shallowRef(320)
let resize
onMounted(() => {
  if (!globalThis.ResizeObserver) return
  resize = new ResizeObserver(([entry]) => { width.value = entry.contentRect.width })
  resize.observe(graphs.value.querySelector('.plot') ?? graphs.value)
})
onUnmounted(() => resize?.disconnect())
const marks = computed(() => {
  const span = props.cursor - from.value, pixels = Math.max(1,width.value)
  // Keep the 24-hour lines even when neighboring two-digit labels would touch.
  const step = Math.max(1,Math.ceil(span / 86400 * 16 / pixels))
  return warDays(from.value,props.cursor,props.warStart ?? props.start).flatMap(({day,t}) => {
    const offset = (t-from.value)/span
    if (day % step || Math.min(offset,1-offset)*pixels < 8) return []
    return [{day,left:`${100*offset}%`}]
  })
})
const recovered = row => row && props.recovery && row[0] >= props.recovery.first && row[0] <= props.recovery.last
const scale = computed(() => timeScale(props.start, props.end))
const x = t => scale.value(t)
// Both plots use the same timeline interval. Crop in war coordinates so day
// lines and earlier-war comparisons stay anchored while either thumb moves.
const viewBox = computed(() => props.cursor > from.value
  ? `${x(from.value)} 0 ${x(props.cursor) - x(from.value)} 100` : '0 0 1000 100')
// Keep the preceding step when the left thumb falls between observations.
const first = computed(() => Math.max(0, upperBound(activeRows.value, from.value) - 1))
const ceiling = computed(() => rateCeiling(rateRows.value, first.value, count.value))
// Both shares are reported, but only the Warden line is plotted.
const territory = computed(() => seriesPath(activeRows.value, scale.value, row => share(row, 1), 100, true))
const rates = computed(() => [3, 4].map(i => seriesPath(rateRows.value, scale.value, row => row[i], ceiling.value)))
const plots = computed(() => metrics.filter(metric => props.paired || (isRegional.value ? metric.rate :
  props.capabilities?.[metric.share ? 'captures' : 'casualties'] !== false)).map(metric => {
  const lines = metric.share ? [territory.value] : rates.value
  const paths = lines.map(line => line(first.value, count.value, props.cursor))
  const source = props.directRates || isRegional.value || props.overview ? 'Deaths/hour as reported by FoxholeStats.' : 'Hourly average between consecutive archive reports.'
  const detail = metric.detail ?? (props.native
    ? 'Live War API deaths/hour over the last 30 minutes (10-minute intervals weighted 4:2:1, newest first). Earlier history uses rates reported by FoxholeStats where available.'
    : `${source} Lines smoothed with a one-hour half-life; figures show the original rates.`)
  const key = `${isRegional.value ? props.region : 'world'}:${metric.title}`
  const latest = activeRows.value[count.value - 1]
  const stale = latest && props.cursor - latest[0] > RATE_FRESHNESS_SECONDS
  const estimate = metric.rate && recovered(latest) && latest[3] != null && !stale
  return { ...metric, key, detail, paths, ceiling:metric.share ? 100 : ceiling.value, start:from.value, end:props.cursor, latest, stale, estimate }
}))
const comparisons = computed(() => comparisonPaths(props.references ?? [], props.start, props.end, props.referenceStart ?? props.start))
const ghosts = computed(() => count.value ? comparisons.value(props.cursor) : [])
// Keep isolated regional comparisons legible without washing out a dense world overlay.
const traceOpacity = computed(() => Math.min(.42, 1.65 / Math.sqrt(ghosts.value.length || 1)))
// Inspect the step at the seek target, not the nearest (possibly future) sample.
function clear(title) {
  // Clicking another plot moves focus after its pointerdown preview.
  if (!title || preview.value?.title === title) preview.value = null
}
watch([activeRows, from, () => props.start, () => props.end, () => props.inspectOnly,
  () => props.paired, () => props.region], cancelPress)
watch(() => props.cursor, cursorChanged)
const report = computed(() => {
  const time = preview.value?.time
  if (time == null || time > props.cursor) return
  return activeRows.value[Math.min(count.value, upperBound(activeRows.value, time)) - 1]
})
const reportAge = computed(() => report.value && preview.value.time - report.value[0])
function extraStats(plot, row, i, time) {
  if (plot.rate) {
    const total = row?.[isRegional.value ? i - 2 : i + 2]
    return total == null ? '' : ` (${value(total)} total)`
  }
  const n = share(row, i)
  const vp = props.victory?.[upperBound(props.victory, time) - 1]
  const stats = []
  if (n != null) stats.push(`${n.toFixed(1)}%`)
  if (vp) stats.push(`${vp[i]}/${vp[3]}`)
  return stats.length ? ` (${stats.join(', ')})` : ''
}
function observation(plot) {
  const row = plot.latest
  if (!row) return 'No observations by this time'
  if (plot.columns.every(i => row[i] == null)) return `Missing at ${timestamp(row[0])}`
  if (plot.rate && plot.stale) return 'No rate reported in the past hour'
  if (plot.rate && !props.directRates && !isRegional.value && !props.overview) return `Interval average · ${timestamp(row[0])}`
  return `${props.cursor - row[0] > RATE_FRESHNESS_SECONDS ? 'Gap · last report' : 'Observed'} ${timestamp(row[0])}`
}
function keys(e, plot) {
  const { title } = plot
  if (e.key === 'Escape') return cancelPress()
  if (e.altKey || e.ctrlKey || e.metaKey) return
  const rows = activeRows.value
  const time = preview.value?.title === title ? preview.value.time : props.cursor
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    if (props.inspectOnly) return
    clear()
    emit('seek', time)
    return
  }
  const first = upperBound(rows, plot.start - 1)
  const last = Math.min(count.value, upperBound(rows, plot.end)) - 1
  if (last < first) return
  let index
  switch (e.key) {
    case 'Home': index = 0; break
    case 'End': index = count.value - 1; break
    case 'ArrowLeft': index = upperBound(rows, time - 1) - 1; break
    case 'ArrowRight': index = upperBound(rows, time); break
    default: return
  }
  e.preventDefault()
  preview.value = { title, time: rows[Math.max(first, Math.min(last, index))][0], keyboard: true }
}
</script>

<template>
  <div ref="graphs" class="graphs" :class="{paired}">
    <p v-if="!paired && region" class="region-caption">
      <strong>{{ region }}</strong><span v-if="regionalLoading"> · loading regional casualties… showing war totals.</span>
      <span v-else-if="regionalError" role="status"> · regional casualties failed to load. Showing war totals.
        <button v-if="regionSelected" type="button" @click="$emit('retry-region')">retry region</button>
      </span>
      <span v-else-if="!regionalRows"> · no regional casualty series in this replay. Showing war totals.</span>
    </p>
    <p v-if="!plots.length" class="note">No aggregate series in this archive.</p>
    <section v-for="plot in plots" :key="plot.key" class="graph" :class="{ inspecting: preview?.title === plot.title }">
      <div class="heading"><h3 :title="plot.share && ghosts.length ? `${plot.detail} Gray: Warden share in ${ghosts.length} earlier wars on this shard, aligned by elapsed time.` : plot.detail">{{ plot.title }}</h3>
      </div>
      <p class="values" :title="plot.estimate ? 'WCSitrep estimate · 30-minute losses × 2' : undefined">
        <span v-for="(column,i) in plot.columns" :key="column" :class="i ? 'colonial' : 'warden'">
          {{ i ? 'colonials' : 'wardens' }} <strong>{{ plot.estimate ? '≈' : '' }}{{ value(plot.rate && plot.stale ? null : plot.latest?.[column]) }}</strong>{{ extraStats(plot, plot.latest, column, cursor) }}
        </span>
      </p>
      <div class="plot">
        <span v-if="plot.rate && plot.paths.some(Boolean)" class="rate-ceiling">{{ value(plot.ceiling) }}/h</span>
        <svg :viewBox="viewBox" preserveAspectRatio="none" :role="inspectOnly ? 'group' : 'button'" tabindex="0"
          :aria-label="`${plot.title}. Left and right arrows inspect reports.${inspectOnly ? '' : ' Enter seeks to the selected time.'}`"
          @pointerdown="press($event, plot)" @pointermove="inspect($event, plot)"
          @pointerup="release($event, plot)" @pointercancel="cancelPress" @pointerleave="clear(plot.title)" @click="!inspectOnly && seek($event, plot)"
          @focus="preview?.title !== plot.title && (preview = { title: plot.title, time: cursor, keyboard: true })"
          @keydown="keys($event, plot)" @blur="clear(plot.title)">
          <path class="grid" d="M0 6H1000 M0 50H1000 M0 94H1000" />
          <path v-if="grid" class="grid days" :d="grid" />
          <g v-if="plot.share" :stroke-opacity="traceOpacity">
            <path v-for="(path,i) in ghosts" :key="i" :d="path" class="ghost" />
          </g>
          <template v-for="(path, i) in plot.paths" :key="i">
            <path v-if="!paired || path" :d="path" class="series" :class="i === 0 ? 'warden' : 'colonial'" />
          </template>
          <line v-if="preview?.title === plot.title" class="probe" :x1="x(preview.time)" :x2="x(preview.time)" y1="0" y2="100" />
        </svg>
        <span v-for="mark in marks" :key="mark.day" class="day-mark" aria-hidden="true" :style="{left:mark.left}">{{ mark.day }}</span>
        <div v-if="preview?.title === plot.title" class="readout" :role="preview.keyboard ? 'status' : undefined">
          <strong>{{ plot.title }}</strong> · {{ inspectOnly ? 'Inspect reports' : preview.keyboard ? '← → · Enter to seek' : preview.touch ? 'Tap to seek' : 'Click to seek' }}
          <div>{{ timestamp(preview.time) }}</div>
          <template v-if="report">
            <div v-if="plot.rate && reportAge > RATE_FRESHNESS_SECONDS">No rate reported in the past hour</div>
            <template v-else>
              <div v-if="reportAge"><span v-if="reportAge > RATE_FRESHNESS_SECONDS">Gap · </span>Last report {{ timestamp(report[0]) }}</div>
              <div v-else>Report at this time</div>
              <div v-if="recovered(report) && plot.rate && report[3] != null">WCSitrep estimate · 30-minute losses × 2</div>
              <div v-if="plot.columns.every(i => report[i] == null)">Missing at this report</div>
              <div v-if="plot.columns.some(i => report[i] != null || plot.rate && extraStats(plot, report, i))" class="values">
                <span v-for="(column,i) in plot.columns" :key="column" :class="i ? 'colonial' : 'warden'">
                  {{ i ? 'colonials' : 'wardens' }} <strong>{{ value(report[column]) }}</strong>{{ extraStats(plot, report, column, preview.time) }}
                </span>
              </div>
            </template>
          </template>
          <div v-else>No observations by this time</div>
        </div>
      </div>
      <p v-if="!paired" class="observed">{{ observation(plot) }}<span v-if="!isRegional && beyondCoverage && plot.latest && plot.end >= cursor"> · no newer reports in this archive</span></p>
      <p v-if="!paired && plot.share && ghosts.length" class="note" title="Warden share in earlier wars on this shard, aligned by elapsed chart time">gray: {{ ghosts.length }} earlier wars · Warden share</p>
    </section>
  </div>
</template>

<style scoped>
.graphs{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,17rem),1fr));gap:.6rem}
.graph{display:grid;grid-template-columns:fit-content(45%) minmax(0,1fr);column-gap:.45rem;container:plot / inline-size;min-width:0;padding:.42rem .55rem;border:1px solid #48505a;border-radius:.45rem;background:#1a2229}
.paired .graph{grid-template-rows:auto minmax(clamp(4rem,12vh,8rem),1fr);padding-inline-end:.25rem}
.graph > :is(.plot,.observed,.note){grid-column:1/-1}
.graph > .values{justify-content:flex-end;align-self:center;text-align:right}
.graph > .values span{white-space:nowrap}
@container plot (width < 29rem){.graph > .values{font-size:.69rem;column-gap:.4rem}.heading h3{font-size:.79rem}}
@container plot (width < 17rem){.heading h3{max-width:5rem}.graph > .values{font-size:.68rem;row-gap:0}.graph > .values span{white-space:normal}}
.paired .plot svg{height:auto;contain:size}
.region-caption{grid-column:1/-1;margin:0;font-size:.81rem;color:#bac6ca}
.region-caption button{font:inherit;color:#eef3f6;cursor:pointer;background:#25343e;border:1px solid #536674;border-radius:.32rem;padding:.22rem .45rem}
@media (pointer:coarse){.region-caption button{min-height:40px}}
.ghost{stroke:#a8acb3;stroke-width:.7}h3,.values,.observed,.note{margin:0 0 .35rem}
h3{font-size:.87rem;font-weight:400}.values{display:flex;flex-wrap:wrap;gap:.15rem .65rem;font-size:.76rem}
.heading{align-self:center}
.inspecting>:is(.heading,.values){opacity:0}.inspecting>.observed{color:#ffdd98}
.plot{display:flex;align-items:stretch;gap:.35rem;position:relative}
.day-mark{position:absolute;bottom:1px;transform:translateX(-50%);font-size:10px;line-height:1;color:#83909a;text-shadow:0 0 2px #131c23;pointer-events:none;user-select:none}
/* Match the top gridline without stretching the number with the SVG viewBox. */
.rate-ceiling{position:absolute;left:4px;top:max(6%,.55rem);transform:translateY(-50%);font-size:.7rem;line-height:1;color:#bac6ca;background:#131c23dc;padding:1px 3px;pointer-events:none}
.readout{position:absolute;inset:auto -.4rem 100%;z-index:1;pointer-events:none;background:#101a21;color:#f1f5f7;border:1px solid #90b8cc;border-radius:.35rem;padding:.18rem .4rem;font-size:.7rem;font-variant-numeric:tabular-nums;line-height:1.32}
.paired .readout{inset-inline-end:-.25rem}
.readout .values{margin:0;font-size:inherit}.probe{stroke:#fff;stroke-dasharray:3 2;stroke-width:1.5}
svg:focus-visible{outline:2px solid #90b8cc;outline-offset:2px}
svg{display:block;width:100%;min-width:0;height:clamp(3.35rem,10vh,7rem);background:#131c23;cursor:crosshair;touch-action:pan-y;overflow:hidden;user-select:none}
svg path,svg line{vector-effect:non-scaling-stroke;fill:none}.grid{stroke:#3d4951;stroke-width:1}.days{stroke-opacity:.65}.series{stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.warden{color:#86c2f5}.colonial{color:#b0d594}.series.colonial{stroke-dasharray:4 2}
.observed{margin:.2rem 0 0;font-size:.67rem}.note{font-size:.7rem;color:#bac6ca;margin:0}
</style>
