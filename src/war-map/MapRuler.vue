<script setup>
import { computed } from 'vue'
import { distance, metresPerUnit } from './geometry.mjs'
import { formatDistance } from './route-info.mjs'

const props = defineProps(['start','end','hexRadius','view','pixelsPerUnit','eta'])
const radius = computed(() => distance(props.start, props.end))
const label = computed(() => formatDistance(radius.value * metresPerUnit(props.hexRadius)))
// Share a screen-space anchor so the route time and straight-line ruler
// never overlap, including when both flip below the top edge.
const position = computed(() => {
  const [x,y,w,h] = props.view, scale = props.pixelsPerUnit
  const left = Math.max(x + 54/scale, Math.min(x+w-54/scale, props.end[0]))
  const extra = props.start && props.eta ? 19 : 0
  const top = props.end[1] + (props.end[1] < y+(40+extra)/scale ? 29+extra : -17)/scale
  return `translate(${left} ${Math.min(y+h-8/scale,top)}) scale(${1/scale})`
})
</script>

<template>
  <g :class="{ 'ruler-drawing':start }" pointer-events="none" text-anchor="middle">
    <template v-if="start">
      <circle :cx="start[0]" :cy="start[1]" :r="radius" />
      <line :x1="start[0]" :y1="start[1]" :x2="end[0]" :y2="end[1]" />
      <text :transform="position">{{ label }}</text>
    </template>
    <text v-if="eta" class="cursor-eta" :transform="position" :y="start ? -19 : 0">{{ eta }}</text>
  </g>
</template>

<style scoped>
circle,line{fill:none;stroke:#fff;stroke-opacity:.8;stroke-width:1.35;vector-effect:non-scaling-stroke}line{stroke-dasharray:4 4}
text{fill:#fff;font:600 15px 'Open Sans',sans-serif;paint-order:stroke;stroke:#17242b;stroke-width:4;stroke-linejoin:round}
.cursor-eta{fill:#ffe0a2;font-variant-numeric:tabular-nums}
</style>
