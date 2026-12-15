<script setup>
import { computed, shallowRef, watch } from 'vue'
import { RATE_FRESHNESS_SECONDS, dayGrid, hourlyGraph, smoothRates, timestamp, upperBound } from './model.mjs'
import { useGraphPointer } from './use-graph-pointer.mjs'
import { formatMapCount as value } from '../war-map/model.mjs'

const props = defineProps({ native:Boolean, rateReport:Array, paired: Boolean, victory: Array, inspectOnly:Boolean, directRates:Boolean, graph: Array, overview: Object, count: Number, start: Number, end: Number, from: Number, cursor: Number, beyondCoverage: Boolean, capabilities: Object, references: Array, referenceStart: Number, region: String, regionalRows: Array, regionalLoading: Boolean, regionalError: Boolean, regionSelected: Boolean })
const emit = defineEmits(['seek', 'retry-region'])
const metrics = [
  { title: 'territory', detail: 'Share of captured locations. VP: held victory towns / required to win, where recorded.', columns: [1, 2], share:true },
  { title: 'casualties', columns: [3, 4], rate: true },
]
const MAX_STEP_SECONDS = 3600
const isRegional = computed(()=>!props.paired && !!props.regionalRows)
const world = computed(() => props.directRates ? props.graph : hourlyGraph(props.graph, props.overview))
const activeRows = computed(()=>isRegional.value ? props.regionalRows : world.value)
// Native rates already weight the last 30 minutes; don't smooth them twice.
const rateRows = computed(() => props.native ? activeRows.value : smoothRates(activeRows.value))
const count = computed(()=>isRegional.value ? upperBound(activeRows.value,props.cursor) : props.count)
const preview = shallowRef(null)
const { cancelPress, inspect, press, release, seek } = useGraphPointer(preview, emit)
const share = (row,i) => row?.[1]!=null && row?.[2]!=null && row[1]+row[2]>0 ? 100*row[i]/(row[1]+row[2]) : null
const from = computed(() => Math.max(props.start, Math.min(props.from ?? props.start, props.cursor)))
const grid = computed(() => props.cursor > from.value ? dayGrid(props.start, props.end) : '')
const duration = computed(() => Math.max(1, props.end - props.start))
const x = t => Math.max(0, Math.min(1, (t - props.start) / duration.value)) * 1000
// Both plots use the same timeline interval. Crop in war coordinates so day
// lines and earlier-war comparisons stay anchored while either thumb moves.
const viewBox = computed(() => props.cursor > from.value
  ? `${x(from.value)} 0 ${x(props.cursor) - x(from.value)} 100` : '0 0 1000 100')
const plots = computed(() => metrics.filter(metric => props.paired || (isRegional.value ? metric.rate :
  props.capabilities?.[metric.share ? 'captures' : 'casualties'] !== false)).map(metric => {
  // Keep the preceding step when the left thumb falls between observations.
  const first = Math.max(0, upperBound(activeRows.value, from.value) - 1)
  const rows = (metric.rate ? rateRows.value : activeRows.value).slice(first, count.value)
  const columns = metric.columns
  const max = rows.reduce((v, row) => Math.max(v, row[columns[0]] ?? 0, row[columns[1]] ?? 0), 0)
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, max)) - .001))
  const ceiling = metric.share ? 100 : Math.max(1, Math.ceil(max / unit) * unit)
  // The Colonial territory share is the exact complement. Keep both readings,
  // but draw only the Warden line against the Warden comparison traces.
  const paths = (metric.share ? [1] : columns).map(i => {
    let previous, path = ''
    for (const row of rows) {
      const n = metric.share ? share(row,i) : row[i]
      if (n == null) { previous = undefined; continue }
      const pos = x(row[0]).toFixed(5), y = (94 - 88 * n / ceiling).toFixed(2)
      if (previous == null || row[0] - previous > MAX_STEP_SECONDS) path += `M${pos},${y}h.001`
      else path += metric.share ? `H${pos}V${y}` : `L${pos},${y}`
      previous = row[0]
    }
    // A report still valid at the cursor extends to the right edge. Never
    // stretch a stale value through an outage or use the next report.
    if (previous != null && previous < props.cursor && props.cursor - previous <= MAX_STEP_SECONDS) path += `H${x(props.cursor)}`
    return path
  })
  const source = props.directRates || isRegional.value || props.overview ? 'Deaths/hour as reported by FoxholeStats.' : 'Hourly average between consecutive archive reports.'
  const detail = metric.detail ?? (props.native
    ? 'Live War API deaths/hour over the last 30 minutes (10-minute intervals weighted 4:2:1, newest first). Earlier history uses rates reported by FoxholeStats where available.'
    : `${source} Lines smoothed with a one-hour half-life; figures show the original rates.`)
  const key = `${isRegional.value ? props.region : 'world'}:${metric.title}`
  const latest = activeRows.value[count.value - 1]
  const stale = latest && props.cursor - latest[0] > RATE_FRESHNESS_SECONDS
  // A partial set of native regional rates is not a world rate. Keep a
  // verified aggregate in the header only; don't fill gaps in the series.
  const prior = props.rateReport
  const fallback = metric.rate && !stale && prior && latest && prior[0] <= latest[0] && props.cursor - prior[0] <= RATE_FRESHNESS_SECONDS &&
    columns.every(i => latest[i] == null && prior[i] != null && prior[i+2] != null && latest[i+2] >= prior[i+2]) ? prior : null
  return { ...metric, key, detail, paths, ceiling, start:from.value, end:props.cursor, latest, fallback, stale }
}))
const ghosts = computed(()=> (count.value ? props.references ?? [] : []).map(rows=>{
  let previous, path=''
  for(const [age,p] of rows){
    const t=(props.referenceStart ?? props.start)+age
    if(t>props.cursor || t>props.end)break
    if(t<props.start || p==null){previous=undefined;continue}
    const X=x(t).toFixed(5),Y=(94-88*p/1000).toFixed(2)
    path += previous!=null && age-previous<=21600 ? `L${X},${Y}` : `M${X},${Y}h.001`
    previous=age
  }
  return path
}).filter(Boolean))
// Keep isolated regional comparisons legible without washing out a dense world overlay.
const traceOpacity = computed(() => Math.min(.42, 1.65 / Math.sqrt(ghosts.value.length || 1)))
// Inspect the step at the seek target, not the nearest (possibly future) sample.
function clear(title) {
  // Clicking another plot moves focus after its pointerdown preview.
  if (!title || preview.value?.title === title) preview.value = null
}
watch([activeRows, from, () => props.cursor, () => props.paired ? undefined : props.region], cancelPress)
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
  return `${props.cursor - row[0] > MAX_STEP_SECONDS ? 'Gap · last report' : 'Observed'} ${timestamp(row[0])}`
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
  <div class="graphs" :class="{paired}">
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
      <p class="values" :title="plot.fallback ? `Hourly rates reported ${timestamp(plot.fallback[0])} · totals updated ${timestamp(plot.latest[0])}` : undefined">
        <span v-for="(column,i) in plot.columns" :key="column" :class="i ? 'colonial' : 'warden'">
          {{ i ? 'colonials' : 'wardens' }} <strong>{{ value(plot.rate && plot.stale ? null : (plot.fallback ?? plot.latest)?.[column]) }}</strong>{{ extraStats(plot, plot.latest, column, cursor) }}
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
        <div v-if="preview?.title === plot.title" class="readout" :role="preview.keyboard ? 'status' : undefined">
          <strong>{{ plot.title }}</strong> · {{ inspectOnly ? 'Inspect reports' : preview.keyboard ? '← → · Enter to seek' : preview.touch ? 'Tap to seek' : 'Click to seek' }}
          <div>{{ timestamp(preview.time) }}</div>
          <template v-if="report">
            <div v-if="plot.rate && reportAge > RATE_FRESHNESS_SECONDS">No rate reported in the past hour</div>
            <template v-else>
              <div v-if="reportAge"><span v-if="reportAge > MAX_STEP_SECONDS">Gap · </span>Last report {{ timestamp(report[0]) }}</div>
              <div v-else>Report at this time</div>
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
