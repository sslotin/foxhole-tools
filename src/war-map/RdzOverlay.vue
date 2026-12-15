<script setup>
import { computed } from 'vue'
import { metresPerUnit } from './geometry.mjs'
import { hexPoints } from './model.mjs'

const props = defineProps({ regions: Array, radius: Number })
// Shrink by 150 m perpendicular to each edge, not 150 m along the corner radius.
// This is only the border band; Border Base grace and structure-specific exceptions are not modeled.
const apothem = Math.sqrt(3) / 2
const path = computed(() => {
  const inner = Math.max(0, props.radius - 150 / (apothem * metresPerUnit(props.radius)))
  const ring = (cx, cy, r) => `M${hexPoints(cx, cy, r).split(' ').join(' L')}Z`
  return props.regions.map(({ cx, cy }) => ring(cx, cy, props.radius) + ring(cx, cy, inner)).join(' ')
})
</script>

<template>
  <path class="rdz-band" :d="path" fill-rule="evenodd" fill="#d48571" fill-opacity=".11" stroke="#e9b397" stroke-opacity=".24"
    stroke-width=".55" vector-effect="non-scaling-stroke" pointer-events="none" aria-hidden="true" />
</template>
