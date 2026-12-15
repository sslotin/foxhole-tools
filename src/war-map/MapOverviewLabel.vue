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
// Budget the two operators and /h separately from the tabular digits. Reduce
// type size only for long counters; never stretch the glyphs to fill the hex.
const rows = computed(() => [props.rate, props.total].map((pair, i) => {
  const figures = pair && [pair.wardens, pair.colonials, pair.wardens + pair.colonials].map(formatMapCount)
  const text = figures?.join('') ?? ''
  const commas = text.split(',').length - 1
  const size = Math.min(i ? 13 : 16, 145 / ((text.length - commas) * .64 + commas * .32 + (i ? 2.6 : 3.6)))
  return { figures, size }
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
      <tspan v-for="({figures,size},i) in rows" :key="i" :class="i ? 'cumulative' : 'hourly'" :x="hex.cx" :y="hex.cy+(i ? 34 : -23)" :font-size="size">
        <template v-if="figures"><tspan class="w">{{ figures[0] }}</tspan> + <tspan class="c">{{ figures[1] }}</tspan> = {{ figures[2] }}{{ i ? '' : '/h' }}</template><template v-else>—</template>
      </tspan>
    </tspan>
  </text>
</template>

<style scoped>
.region-name{font:600 16px system-ui;fill:#fff;paint-order:stroke;stroke:#13191c;stroke-width:3px;stroke-linejoin:round}
.casualty-count{pointer-events:none;fill:#d7dada;font-variant-numeric:tabular-nums;word-spacing:-.12em;stroke-width:2.5px}
.hourly{fill:#ffdc91;font-weight:700}.cumulative{font-weight:500}
.w{fill:#b3cbdc}.c{fill:#bfd2b2}
</style>
