<script setup>
import { computed, onMounted, onUnmounted, shallowRef, useId, watch } from 'vue'
import ReplayTechTicks from './ReplayTechTicks.vue'
import { dayGrid, timestamp } from './model.mjs'
import { elapsedLabel } from '../war-map/model.mjs'

const props = defineProps({ start: Number, end: Number, cursor: Number, from: Number, warStart: Number, capture: String, updated: Boolean, recentOnly: Boolean, tech: Object, playing: Boolean })
const emit = defineEmits(['seek', 'commit', 'keys', 'from', 'from-keys', 'playback', 'stop'])
const bounded = computed(() => Number.isSafeInteger(props.start) && Number.isSafeInteger(props.end) && props.start <= props.end)
const hasSpan = computed(() => bounded.value && props.start < props.end)
const thumb = computed(() => {
  if (!bounded.value) return undefined
  return Number.isFinite(props.cursor) ? Math.min(props.end, Math.max(props.start, Math.round(props.cursor))) : props.start
})
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
const timeLabel = computed(() => props.updated && props.capture ? props.capture : bounded.value ? timestamp(thumb.value) : props.capture)
function estimate(startMs, elapsed, name) {
  const second = Math.round(startMs / 1000 + elapsed * 3600)
  const label = timestamp(second)
  return label ? { name, second, label, iso: new Date(second * 1000).toISOString() } : null
}

// Normalize both tracks together so only displayable forecasts extend the axis.
const forecasts = computed(() => {
  const { startMs, rows } = props.tech ?? {}
  const tracks = { aluminum: [], vehicle: [] }
  if (!bounded.value || !Number.isSafeInteger(startMs) || startMs <= 0 || !Array.isArray(rows)) return tracks
  for (const row of rows) {
    if (row?.track !== 'aluminum' && row?.track !== 'vehicle') continue
    const { tier, n, low, mid, high, sd, fitted } = row
    if (!Number.isSafeInteger(tier) || tier < 1 || !Number.isSafeInteger(n) || n < 5
      || ![low, mid, high, sd].every(v => Number.isFinite(v) && v >= 0) || low > mid || mid > high) continue
    const { p5, p50, p95 } = fitted ?? {}
    const window = [p5, p50, p95].every(v => Number.isFinite(v) && v >= 0) && p5 <= p50 && p50 <= p95
      ? [estimate(startMs, p5, 'early'), estimate(startMs, p50, 'median'), estimate(startMs, p95, 'late')]
      : null
    const hasWindow = window?.every(Boolean)
    const median = hasWindow ? window[1] : estimate(startMs, mid, 'median')
    if (!median || median.second < props.start) continue
    tracks[row.track].push({ tier, second: median.second, label: median.label, estimates: hasWindow ? window : [median] })
  }
  for (const track of Object.values(tracks)) track.sort((a, b) => a.second - b.second)
  return tracks
})
const showTech = computed(() => forecasts.value.aluminum.length || forecasts.value.vehicle.length)
const axisEnd = computed(() => Math.max(props.end, forecasts.value.aluminum.at(-1)?.second ?? props.end,
  forecasts.value.vehicle.at(-1)?.second ?? props.end))
// A fresh tab has seconds of observations but days of forecasts. Give the
// playable segment its own scale rather than shrinking it below one pixel.
const split = computed(() => props.recentOnly && hasSpan.value && axisEnd.value - props.end > 2 * (props.end - props.start))
const grid = computed(() => dayGrid(split.value ? props.end : props.start, axisEnd.value, props.warStart))
function axisFraction(time) {
  if (split.value) return time <= props.end
    ? (time - props.start) / (props.end - props.start) / 3
    : (1 + 2 * (time - props.end) / (axisEnd.value - props.end)) / 3
  return (time - props.start) / (axisEnd.value - props.start || 1)
}
const available = computed(() => axisEnd.value > props.end ? `${100 * axisFraction(props.end)}%` : '100%')
const fromMax = computed(() => Math.max(props.start, thumb.value - 1))
const fromTime = computed(() => Number.isFinite(props.from)
  ? Math.min(fromMax.value, Math.max(props.start, Math.round(props.from))) : props.start)
const fromLabel = computed(() => timestamp(fromTime.value))
function position(time) {
  return hasSpan.value ? `${100 * (time - props.start) / (props.end - props.start)}%` : '0%'
}

const tooltipId = useId()
const timeline = shallowRef(null)
const tooltip = shallowRef(null)
const hovered = shallowRef(null)
const focused = shallowRef(null)
const tapped = shallowRef(null)
const active = computed(() => showTech.value ? hovered.value ?? tapped.value ?? focused.value : null)
const tooltipStyle = shallowRef({})
let resize

function dismiss() {
  hovered.value = focused.value = tapped.value = null
}
watch([() => props.tech?.rows, () => props.tech?.startMs], dismiss)
watch([() => props.start, () => props.end], ([start]) => {
  for (const preview of [hovered, focused, tapped]) {
    const time = preview.value?.row.second
    if (!showTech.value || time < start) preview.value = null
  }
})
watch(thumb, time => {
  if (tapped.value?.row.second !== time) tapped.value = null
})

function wheel(event) {
  if (!hasSpan.value || !event.deltaY || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey ||
      Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
  event.preventDefault()
  cancelDrag()
  // Wheel units vary by device; follow the slider's ArrowUp/ArrowDown direction.
  const time = Math.max(props.start, Math.min(props.end, thumb.value - Math.sign(event.deltaY) * 300))
  if (time !== thumb.value) emit('seek', time, true)
}

// Updating the whole replay for every pointer sample can starve paint. Keep
// the native range ahead of the map even if Vue patches it before the frame.
const pending = shallowRef(null)
let dragging = false, seekFrame = null
function beginDrag() {
  dragging = true
  emit('stop')
}
function cancelDrag() {
  dragging = false
  if (seekFrame !== null) cancelAnimationFrame(seekFrame)
  seekFrame = null
  pending.value = null
}
function finishDrag() {
  const time = pending.value
  cancelDrag()
  if (time !== null) emit('seek', time, false)
}
watch(() => props.start, cancelDrag)
onUnmounted(cancelDrag)

function input(event, left = false) {
  dismiss()
  const time = event.target.valueAsNumber
  if (!Number.isFinite(time)) return
  if (left) emit('from', time)
  else if (!dragging) emit('seek', time, false)
  else {
    pending.value = time
    if (seekFrame === null) seekFrame = requestAnimationFrame(() => {
      seekFrame = null
      emit('seek', pending.value, false)
      pending.value = null
    })
  }
}

function preview(row, event) {
  const anchor = event.currentTarget
  if (event.type === 'pointerenter' && event.pointerType !== 'touch') hovered.value = { row, anchor }
  if (event.type === 'pointerleave' && hovered.value?.anchor === anchor) hovered.value = null
  if (event.type === 'focus') focused.value = { row, anchor }
  if (event.type === 'blur' && focused.value?.anchor === anchor) focused.value = null
  if (event.type === 'click') {
    dismiss()
    tapped.value = { row, anchor }
  }
}

function placeTooltip() {
  if (!active.value || !timeline.value || !tooltip.value) return
  const panel = timeline.value.getBoundingClientRect()
  const anchor = active.value.anchor.getBoundingClientRect()
  if (anchor.bottom < 0 || anchor.top > window.innerHeight) {
    tooltipStyle.value = { visibility:'hidden' }
    return
  }
  const rightEdge = document.documentElement.clientWidth || window.innerWidth
  const inset = 4
  const left = Math.max(inset, Math.min(panel.left, rightEdge - inset))
  const right = Math.min(rightEdge - inset, panel.right)
  const width = Math.max(0, Math.min(232, right - left))
  const x = Math.max(left, Math.min(right - width, (anchor.left + anchor.right - width) / 2))
  const height = tooltip.value.offsetHeight
  const below = panel.bottom + inset
  const above = panel.top - height - inset
  const y = below + height <= window.innerHeight ? below : Math.max(inset, above)
  tooltipStyle.value = { left: `${x}px`, top: `${y}px`, width: `${width}px` }
}
watch([active, () => props.start, () => props.end], placeTooltip, { flush: 'post' })
// Recheck the position when the panel or teleported tooltip changes size.
for (const target of [timeline, tooltip]) watch(target, (element, previous) => {
  if (previous) resize?.unobserve(previous)
  if (element) resize?.observe(element)
})
function outside(event) {
  if (tapped.value && !tapped.value.anchor.contains(event.target)) tapped.value = null
}
onMounted(() => {
  window.addEventListener('scroll', placeTooltip, { capture: true, passive: true })
  window.addEventListener('resize', placeTooltip)
  document.addEventListener('pointerdown', outside, true)
  if (typeof ResizeObserver !== 'undefined') {
    resize = new ResizeObserver(placeTooltip)
    if (timeline.value) resize.observe(timeline.value)
  }
})
onUnmounted(() => {
  window.removeEventListener('scroll', placeTooltip, true)
  window.removeEventListener('resize', placeTooltip)
  document.removeEventListener('pointerdown', outside, true)
  resize?.disconnect()
})
</script>

<template>
  <section v-if="bounded || capture" ref="timeline" class="map-timeline" aria-label="Map timeline" @keydown.esc="dismiss" @wheel="wheel">
    <div class="time-label" :title="zone">
      <strong v-if="hasSpan">{{ fromLabel }}</strong>
      <span v-if="hasSpan" class="duration" title="war duration">{{ elapsedLabel(thumb - (warStart ?? start), true) }}
        <button type="button" class="playback" :aria-label="playing ? 'stop' : 'play'" :title="playing ? 'stop' : 'play · 4 hours per second'" @click="emit('playback')">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path :d="playing ? 'M3 3h10v10H3z' : 'M4 2v12l10-6z'" />
          </svg>
        </button>
      </span>
      <strong>{{ timeLabel }}</strong>
    </div>
    <ReplayTechTicks v-if="showTech" :end="end" :fraction="axisFraction" :rows="forecasts.aluminum" track="aluminum"
      :active-key="active?.row.key" :tooltip-id="tooltipId" @seek="emit('seek', $event, true)" @preview="preview" />
    <div v-if="bounded" class="slider-lane" :style="{ '--available': available }">
      <div v-if="axisEnd > end" class="future" aria-hidden="true"></div>
      <svg v-if="grid" :class="{ split }" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
        <path :d="grid" vector-effect="non-scaling-stroke" />
      </svg>
      <div class="playable">
        <input type="range" :min="start" :max="end" step="1" :value="pending ?? thumb" :disabled="!hasSpan" :style="{ '--from': position(fromTime), '--progress': position(pending ?? thumb) }" aria-label="Map time" :aria-valuetext="timeLabel"
          @pointerdown="beginDrag" @pointerup="finishDrag" @pointercancel="finishDrag" @blur="finishDrag"
          @input="input" @change="finishDrag(); emit('commit')" @keydown="cancelDrag(); emit('keys', $event)" />
        <div v-if="hasSpan" class="from-axis">
          <input type="range" :min="start" :max="fromMax" step="1" :value="fromTime" :style="{ '--limit': position(fromMax) }"
            aria-label="Graph start" :aria-valuetext="fromLabel" @input="input($event, true)" @keydown="emit('from-keys', $event)" />
        </div>
      </div>
    </div>
    <ReplayTechTicks v-if="showTech" :end="end" :fraction="axisFraction" :rows="forecasts.vehicle" track="vehicle"
      :active-key="active?.row.key" :tooltip-id="tooltipId" @seek="emit('seek', $event, true)" @preview="preview" />
    <Teleport to="body">
      <div v-if="active" :id="tooltipId" ref="tooltip" class="tech-tooltip" role="tooltip" :style="tooltipStyle">
        <div class="estimate-heading"><strong>{{ active.row.material }} · T{{ active.row.tier }}</strong><span>Estimated unlock</span></div>
        <dl class="estimate-window">
          <template v-for="estimate in active.row.estimates" :key="estimate.name">
            <dt>{{ estimate.name }}:</dt>
            <dd><time :datetime="estimate.iso">{{ estimate.label }}</time></dd>
          </template>
        </dl>
        <div v-if="active.row.note" class="estimate-note">{{ active.row.note }}</div>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.map-timeline{--timeline-inset:11px;--slider-height:1.125rem;container:timeline / inline-size;min-width:0;border-bottom:1px solid #48505a;padding-bottom:.25rem}
.time-label{display:flex;justify-content:space-between;align-items:center;gap:.5rem;text-wrap:balance;font-variant-numeric:tabular-nums;font-size:clamp(.72rem,1.15vw,.86rem)}
.time-label strong:not(:only-child){flex:1;min-width:0}
/* Reserve two digits per unit so the button stays put as the clock advances. */
.duration{position:relative;flex:0 0 11ch;text-align:center;white-space:nowrap;font-style:italic;color:#aaa}
/* Leave room on both sides so the time itself stays centered. */
.time-label:has(.duration){--play-size:22px;gap:var(--play-size)}
.playback{position:absolute;left:100%;top:50%;transform:translateY(-50%);display:grid;place-items:center;width:var(--play-size);height:var(--play-size);padding:0;border:0;background:none;color:inherit;cursor:pointer}
.playback:is(:hover,:focus-visible){color:#eee}
.time-label strong:first-child:not(:only-child){color:#abe2ee}
.time-label strong:last-child{text-align:right;margin-left:auto}
.slider-lane{position:relative;margin-inline:var(--timeline-inset)}
.slider-lane svg{position:absolute;inset:0;width:100%;height:100%;stroke:#626d74;pointer-events:none}
.slider-lane svg.split{left:var(--available);width:calc(100% - var(--available))}
.future{position:absolute;inset:0 0 0 var(--available);background:linear-gradient(#787e84,#787e84) center / 100% 3px no-repeat #81878e24}
/* Reserve a half-thumb beyond each end of the captured part of the axis. */
.playable{position:relative;margin-left:calc(-1 * var(--timeline-inset));width:calc(var(--available) + 2 * var(--timeline-inset))}
input[type=range]{position:relative;--thumb-width:calc(2 * var(--timeline-inset));display:block;appearance:none;box-sizing:border-box;width:100%;height:var(--slider-height);margin:0;border:0;padding:0;cursor:pointer;background:linear-gradient(to right,#59646e var(--from),#dcad67 var(--from) var(--progress),#59646e var(--progress)) center / calc(100% - var(--thumb-width)) 3px no-repeat}
input[type=range]::-webkit-slider-thumb{appearance:none;width:var(--thumb-width);height:12px;border:0;background:radial-gradient(circle,var(--color,#ffc875) 5.5px,transparent 6px)}
input[type=range]::-moz-range-thumb{width:var(--thumb-width);height:12px;border:0;background:radial-gradient(circle,var(--color,#ffc875) 5.5px,transparent 6px)}
/* Shorten the native start range to its legal travel. Only its thumb catches
   drags, and the cursor's right half stays reachable even at the same pixel. */
.from-axis{position:absolute;inset:0 var(--timeline-inset);pointer-events:none}
.from-axis input[type=range]{--color:#abe2ee;width:calc(var(--limit) + var(--thumb-width));margin-left:calc(-1 * var(--timeline-inset));background:none;pointer-events:none;clip-path:inset(0 var(--timeline-inset) 0 0);touch-action:none}
.from-axis input::-webkit-slider-thumb{pointer-events:auto;cursor:ew-resize;height:var(--slider-height)}
.from-axis input::-moz-range-thumb{pointer-events:auto;cursor:ew-resize;height:var(--slider-height)}
.from-axis input:focus-visible::-webkit-slider-thumb{outline:2px solid white;outline-offset:-2px}
.from-axis input:focus-visible::-moz-range-thumb{outline:2px solid white;outline-offset:-2px}
.tech-tooltip{position:fixed;z-index:100;box-sizing:border-box;pointer-events:none;border:1px solid #516373;border-radius:.45rem;background:#18232c;color:#f5f7f8;padding:.5rem .65rem;box-shadow:0 6px 22px #0008;font:inherit;font-size:.75rem;line-height:1.35}
.estimate-heading{display:flex;justify-content:space-between;column-gap:.45rem;flex-wrap:wrap;color:#aac0cd;font-size:.67rem}
.estimate-heading strong{color:#ffdc91;font-size:.75rem;letter-spacing:.01em}
.tech-tooltip time{display:block;font-size:.8rem;font-weight:700;font-variant-numeric:tabular-nums}
.estimate-window{display:grid;grid-template-columns:max-content minmax(0,1fr);column-gap:.45rem;align-items:baseline;margin:.2rem 0}
.estimate-window dt{color:#aac0cd}
.estimate-window dd{margin:0}
.estimate-note{color:#b9c9d3;font-size:.67rem}
@media (pointer:coarse){
  .map-timeline{--timeline-inset:20px;--slider-height:2.5rem}
  .time-label{min-height:2.5rem}
  .time-label:has(.duration){--play-size:40px}
  /* Leave more slider travel on small screens without shortening the touch lane. */
  @media (max-width:420px){.map-timeline{--timeline-inset:18px}}
  @media (max-width:365px){.map-timeline{--timeline-inset:16px}}
}
</style>
