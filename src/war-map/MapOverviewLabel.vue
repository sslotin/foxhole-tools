<script setup>
import { computed, useId } from 'vue'
import { formatMapCount, hexPoints } from './model.mjs'

defineOptions({ inheritAttrs:false })
const props = defineProps({ hex:Object, radius:Number, rate:Object, total:Object, unavailable:String, showCasualties:Boolean })
const id = useId()
const minimumRate = 50
const points = computed(() => props.hex.points ?? hexPoints(props.hex.cx, props.hex.cy, props.radius))
// Missing rates aren't quiet fronts. Keep the dated total but never glow on stale data.
const frontline = computed(() => {
  if (!props.showCasualties || props.unavailable || !props.rate) return null
  const n = props.rate.wardens + props.rate.colonials
  if (n < minimumRate) return null
  // A fixed continuous scale keeps the same rate comparable across wars.
  // Saturate gradually so an extreme report can't wash out the terrain.
  const scale = (n - minimumRate) / 950
  const heat = 1 - Math.exp(-scale * scale)
  return {
    color: `hsl(${40 - 36*heat} 96% ${73 - 15*heat}%)`,
    strength: 1 - Math.exp(-n * (1 + heat) / 720),
    width: 12 + 12*heat, edge: 1.2 + 2.4*heat,
  }
})
// Budget the gap and both /h suffixes separately from the tabular digits. Reduce
// type size only for long counters; never stretch the glyphs to fill the hex.
const rows = computed(() => [props.rate, props.total].map((pair, i) => {
  const figures = pair && [pair.wardens, pair.colonials].map(formatMapCount)
  const text = figures?.join('') ?? ''
  const commas = text.split(',').length - 1
  const size = Math.min(i ? 13 : 16, 145 / ((text.length - commas) * .64 + commas * .32 + (i ? .7 : 2.8)))
  const lower = pair && Math.min(pair.wardens, pair.colonials)
  const gap = lower >= 10 && Math.abs(pair.wardens - pair.colonials)
  const percent = gap && Math.round(100 * gap / lower)
  const comparison = gap && (!i || gap <= 2 * lower) ? (percent ? `+${formatMapCount(percent)}%` : '<1%') : ''
  return { figures, size, comparison, side: pair?.wardens > pair?.colonials ? 'w' : 'c' }
}))
</script>

<template>
  <g v-if="frontline" class="frontline" pointer-events="none" aria-hidden="true" :color="frontline.color">
    <defs>
      <clipPath :id="`${id}-hex`"><polygon :points="points" /></clipPath>
      <filter :id="`${id}-glow`" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6" /></filter>
    </defs>
    <polygon :points="points" fill="currentColor" :opacity="frontline.strength * .19" />
    <g :clip-path="`url(#${id}-hex)`" fill="none" stroke="currentColor">
      <polygon :points="points" :stroke-width="frontline.width" :opacity="frontline.strength" :filter="`url(#${id}-glow)`" />
      <polygon :points="points" :stroke-width="frontline.edge" :opacity="frontline.strength" />
    </g>
  </g>
  <text v-bind="$attrs" class="region-name" text-anchor="middle" :x="hex.cx" :y="hex.cy">
    <slot />
    <tspan class="hex-title" :x="hex.cx" :y="hex.cy+6">{{ hex.name }}</tspan>
    <tspan v-if="unavailable" :x="hex.cx" :y="hex.cy+34">{{ unavailable }}</tspan>
    <tspan v-else-if="showCasualties" class="casualty-count">
      <template v-for="({figures,size,comparison,side},i) in rows" :key="i">
        <tspan :class="i ? 'cumulative' : 'hourly'" :x="hex.cx" :y="hex.cy+(i ? 34 : -23)" :font-size="size">
          <template v-if="figures"><tspan class="w">{{ figures[0] }}<tspan v-if="!i" class="unit">/h</tspan></tspan> <tspan class="c">{{ figures[1] }}<tspan v-if="!i" class="unit">/h</tspan></tspan></template><template v-else>—</template>
        </tspan>
        <tspan v-if="comparison" class="comparison" :class="side" :x="hex.cx" :y="hex.cy+(i ? 52 : -45)">{{ comparison }}</tspan>
      </template>
    </tspan>
  </text>
</template>

<style scoped>
.region-name{font:600 16px system-ui;fill:#fff;paint-order:stroke;stroke:#13191c;stroke-width:3px;stroke-linejoin:round}
.casualty-count{pointer-events:none;fill:#d7dada;font-variant-numeric:tabular-nums;word-spacing:.35em;stroke-width:2.5px}
.hourly{font-weight:700}.unit{font-size:.75em;font-weight:400;fill:#fff}.cumulative{font-weight:500}
.comparison{font-size:11px;stroke-width:2px}
.w{fill:#97caff}.c{fill:#afdc96}
</style>
