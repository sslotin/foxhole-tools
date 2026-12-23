<script setup>
import { computed } from 'vue'
import { teams, teamClass } from './model.mjs'
import { hasResourceColor } from './map-site-icon.mjs'
import { timestamp } from '../war-replay/model.mjs'
import MapSiteIcon from './MapSiteIcon.vue'

const props = defineProps({ sites:Array, scale:Number, radius:Number, statusFor:Function })
// Only visible markers consult the replay clock. Moving within a hold
// shouldn't rebuild labels, timestamps or SVG nodes on every input event.
const markers = computed(previous => {
  const rows = props.sites.map((site, i) => {
    const state = props.statusFor?.(site), old = previous?.[i]
    if (old?.site === site && old.at === state?.at && old.teamId === state?.teamId && old.flags === state?.flags) return old
    const { at, teamId, flags } = state ?? {}
    const label = flags & 16 ? 'scorched' : flags & 4 ? `${teams[teamId]} build site` : teams[teamId]
    const title = state ? `${site.name} · ${label}\nlast observed ${timestamp(at)}` : `${site.name} · status unknown`
    return { site, at, teamId, flags, title }
  })
  return previous?.length === rows.length && rows.every((r,i) => r === previous[i]) ? previous : rows
})
</script>

<template>
  <g v-if="sites.length" class="historical-positions" pointer-events="none" role="group" aria-label="Historical locations and last observed status">
    <g v-for="{site:s, teamId, flags, title} in markers" :key="`${s.region}:${s.px}:${s.py}:${s.iconType}`" :data-region="s.region" :data-icon="s.iconType"
      :class="teamClass(teamId)" pointer-events="visiblePainted" :transform="`translate(${s.px},${s.py}) scale(${scale})`">
      <title>{{ title }}</title>
      <MapSiteIcon :icon-type="s.iconType" :team-id="teamId" :flags="flags" :r="radius" />
      <path v-if="flags & 16" d="M-4 -4L4 4M-4 4L4 -4" stroke="#eb996f" stroke-width="1.5" />
      <path v-else-if="flags & 4" :d="`M${-radius} ${radius}h${radius*2}`" stroke="#ffd165" stroke-width="1.5" stroke-dasharray="2 1" />
      <circle v-else-if="hasResourceColor(s.iconType) && teamId && teamId !== 'NONE'" :cx="radius*.7" :cy="radius*.7" r="1.8" stroke="#222" stroke-width=".5" />
    </g>
  </g>
</template>

<style scoped>
.warden{fill:#76b9f4}.colonial{fill:#a1ce79}
</style>
