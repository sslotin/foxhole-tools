<script setup>
import { computed, useId } from 'vue'
import { hexPoints } from './model.mjs'

const props = defineProps({ atlas: Object, view: Array, pixelsPerUnit: Number, terrain: Object })
const size = computed(() => props.atlas.geometry)
const hexHeight = computed(() => Math.sqrt(3) * size.value.hexRadius)
// Clip the overview and details together so adjacent hexes share edges.
const clipId = `terrain-${useId()}`
const footprint = computed(() => props.atlas.regions.map(({ cx, cy }) => `M${hexPoints(cx, cy, size.value.hexRadius)}Z`).join(''))
const detail = computed(() => {
  const radius = size.value.hexRadius, halfHeight = hexHeight.value / 2
  const density = Math.min(globalThis.devicePixelRatio || 1, 2)
  // The 1200 px overview provides 120 pixels across each hex.
  if (!props.view || (!props.terrain && props.pixelsPerUnit * radius * 2 * density < 120)) return []
  const [x,y,w,h] = props.view
  return props.atlas.regions.filter(r => r.cx + radius >= x && r.cx - radius <= x + w && r.cy + halfHeight >= y && r.cy - halfHeight <= y + h)
})
</script>

<template>
  <defs><clipPath :id="clipId"><path :d="footprint" /></clipPath></defs>
  <g class="terrain-art" :clip-path="`url(#${clipId})`" aria-hidden="true">
    <g class="native-terrain">
      <image v-if="!terrain" href="/map/terrain/overview.webp" :width="size.width" :height="size.height" preserveAspectRatio="none" />
      <image v-for="hex in detail" :key="hex.id" class="terrain-detail" :href="terrain ? terrain[hex.id] : `/map/terrain/${hex.id}.webp`"
        :x="hex.cx-size.hexRadius" :y="hex.cy-hexHeight/2" :width="size.hexRadius*2" :height="hexHeight" preserveAspectRatio="none" />
    </g>
  </g>
</template>

<style scoped>
.terrain-art{pointer-events:none}.native-terrain{filter:brightness(.86) saturate(.9)}
</style>
