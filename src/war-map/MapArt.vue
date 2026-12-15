<script setup>
import { computed, shallowRef, useId, watch } from 'vue'
import { hdTiles } from './foxholestats-hd.mjs'
import { hexPoints } from './model.mjs'
import { insideHex } from './geometry.mjs'

const props = defineProps({ atlas: Object, improved: Boolean, view: Array, pixelsPerUnit: Number })
const failed = shallowRef(new Set())
watch(() => props.improved, () => { failed.value = new Set() })
const size = computed(() => props.atlas.geometry)
const hexHeight = computed(() => Math.sqrt(3) * size.value.hexRadius)
const density = () => Math.min(globalThis.devicePixelRatio || 1, 2)
// The source JPEG has black padding outside the playable footprint. Use one
// compound path so adjacent cells share edges without per-hex image seams.
const clipId = `terrain-${useId()}`
const footprint = computed(() => props.atlas.regions.map(({ cx, cy }) => `M${hexPoints(cx, cy, size.value.hexRadius)}Z`).join(''))
const visible = computed(() => {
  if (!props.view) return []
  const radius = size.value.hexRadius, halfHeight = hexHeight.value / 2
  const [x,y,w,h] = props.view
  return props.atlas.regions.filter(r => r.cx + radius >= x && r.cx - radius <= x + w && r.cy + halfHeight >= y && r.cy - halfHeight <= y + h)
})
function overlapsMap({ x, y, width, height }) {
  // Test the closest point of the tile to each flat-topped hex center.
  return visible.value.some(hex => insideHex([
    Math.max(x, Math.min(hex.cx, x + width)),
    Math.max(y, Math.min(hex.cy, y + height)),
  ], hex, size.value.hexRadius))
}
const tiles = computed(() => props.improved ? hdTiles(size.value, props.view, props.pixelsPerUnit, density()).filter(overlapsMap) : [])
const detail = computed(() => {
  if (tiles.value.length && !tiles.value.some(tile => failed.value.has(tile.id))) return []
  return props.pixelsPerUnit * size.value.hexRadius * 2 * density() >= 120 ? visible.value : []
})
</script>

<template>
  <defs><clipPath :id="clipId"><path :d="footprint" /></clipPath></defs>
  <g class="terrain-art" :clip-path="`url(#${clipId})`" aria-hidden="true">
    <g class="native-terrain">
      <image href="/map/terrain/overview.webp" :width="size.width" :height="size.height" preserveAspectRatio="none" />
      <image v-for="hex in detail" :key="hex.id" class="terrain-detail" :href="`/map/terrain/${hex.id}.webp`"
        :x="hex.cx-size.hexRadius" :y="hex.cy-hexHeight/2" :width="size.hexRadius*2" :height="hexHeight" preserveAspectRatio="none" />
    </g>
    <!-- Clip the padded CRS.Simple square to the modern atlas; use the upstream tiles unmodified. -->
    <svg v-if="tiles.length" class="foxholestats-hd" :width="size.width" :height="size.height" overflow="hidden">
      <template v-for="tile in tiles" :key="tile.id">
        <image v-if="!failed.has(tile.id)" :href="tile.href" :x="tile.x" :y="tile.y" :width="tile.width" :height="tile.height"
          preserveAspectRatio="none" @error="failed = new Set([...failed, tile.id])" />
      </template>
    </svg>
  </g>
</template>

<style scoped>
.terrain-art{pointer-events:none}.native-terrain{filter:brightness(.86) saturate(.9)}
</style>
