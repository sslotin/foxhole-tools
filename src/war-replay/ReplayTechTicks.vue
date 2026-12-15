<script setup>
import { computed, onMounted, onUnmounted, shallowRef } from 'vue'

const props = defineProps({ end: Number, fraction: Function, rows: Array, track: String, activeKey: String, tooltipId: String })
const emit = defineEmits(['seek', 'preview'])
const iron = computed(() => props.track === 'vehicle')
const label = computed(() => iron.value ? 'vehicles' : 'weapons & structures')
const material = computed(() => iron.value ? 'Iron' : 'Aluminum')
// Observed placements, not fixed unlocks (TECH.md).
const archivedUnlocks = {
  aluminum: { 4: 'sledge hammers', 5: 'T2 facilities', 10: 'T3 facilities' },
  vehicle: { 6: 'trains' },
}
const ticks = shallowRef(null)
const size = shallowRef({ width: 0, target: 26 })
let resize
let pointerType

function measure() {
  const { width } = ticks.value.getBoundingClientRect()
  const target = 2 * parseFloat(getComputedStyle(ticks.value).getPropertyValue('--tick-inset')) || 26
  size.value = { width, target }
}
onMounted(() => {
  measure()
  if (typeof ResizeObserver !== 'undefined') {
    resize = new ResizeObserver(measure)
    resize.observe(ticks.value)
  }
})
onUnmounted(() => resize?.disconnect())

const result = computed(() => props.rows.map(row => {
  const unlock = archivedUnlocks[props.track]?.[row.tier]
  return {
    ...row, key: `${props.track}-${row.tier}`, material: material.value,
    fraction: props.fraction(row.second),
    note: unlock ? `${unlock} usually unlock here` : '',
  }
}))
const layout = computed(() => {
  const { width, target } = size.value
  const lanes = []
  const rows = result.value.map(row => {
    const x = row.fraction * width
    let lane = width ? lanes.findIndex(end => x - end >= target) : 0
    if (lane === -1) lane = lanes.length
    lanes[lane] = x
    return { row, lane }
  })
  return { rows, count: lanes.length }
})

function click(row, event) {
  const touch = (event.pointerType || pointerType) === 'touch'
  pointerType = null
  if (touch) emit('preview', row, event)
  if (row.second <= props.end) emit('seek', row.second)
}
</script>

<template>
  <div v-show="layout.count" class="track" :class="{ iron }" :style="{ '--lanes': layout.count }" role="group" :aria-label="label">
    <div ref="ticks" class="ticks">
      <button v-for="{ row, lane } in layout.rows" :key="row.key" type="button"
        :style="{ left: `${row.fraction * 100}%`, '--lane': lane }" :class="{ milestone: Boolean(row.note) }"
        :aria-disabled="row.second > end || undefined"
        :aria-label="`${row.material} T${row.tier} · estimated unlock (median) ${row.label}${row.note ? ` · ${row.note}` : ''}`"
        :aria-describedby="activeKey === row.key ? tooltipId : undefined"
        @pointerenter="emit('preview', row, $event)" @pointerleave="emit('preview', row, $event)"
        @focus="pointerType !== 'touch' && emit('preview', row, $event)" @blur="emit('preview', row, $event)"
        @pointerdown="pointerType = $event.pointerType" @pointercancel="pointerType = null" @keydown="pointerType = null"
        @click="click(row, $event)">T{{ row.tier }}</button>
    </div>
  </div>
</template>

<style scoped>
.track{--tick-height:1rem;--tick-inset:var(--timeline-inset);--track-color:#abe2ee;min-width:0}
.track.iron{--track-color:#dbc4aa}
.ticks{position:relative;margin-inline:var(--timeline-inset);height:calc(var(--lanes) * var(--tick-height))}
button{position:absolute;bottom:calc(var(--lane) * var(--tick-height));width:calc(2 * var(--tick-inset));height:var(--tick-height);transform:translateX(-50%);border:0;border-radius:.2rem;padding:0;background:none;color:var(--track-color);cursor:pointer;font:500 .68rem 'Open Sans',sans-serif;line-height:1}
.iron button{bottom:auto;top:calc(var(--lane) * var(--tick-height))}
button.milestone{font-weight:800;color:#fff}
button[aria-disabled=true]{color:#949ba2;cursor:help}
button:is(:focus-visible,:hover){background:#394653;color:#ffdc91;z-index:1}
@media (pointer:coarse){
  .track{--tick-height:2.5rem}
  button{font-size:.77rem}
  /* Keep a 24px tap target in dense tracks without adding tall stacks of lanes. */
  @container timeline (max-width:24rem){
    .track{--tick-height:24px;--tick-inset:12px}
    button{font-size:.68rem}
  }
}
</style>
