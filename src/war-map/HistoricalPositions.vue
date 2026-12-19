<script setup>
import MapSiteIcon from './MapSiteIcon.vue'
defineProps({ sites:Array, scale:Number, radius:Number })
</script>

<template>
  <g v-if="sites.length" class="historical-positions" pointer-events="none" role="img" aria-label="Historical resource and industry locations, not operating status">
    <g v-for="s in sites" :key="`${s.region}:${s.px}:${s.py}:${s.iconType}`" :data-region="s.region" :data-icon="s.iconType"
      :transform="`translate(${s.px},${s.py}) scale(${scale})`">
      <title>{{ s.name }} · historical location only</title>
      <MapSiteIcon :icon-type="s.iconType" :r="radius" />
    </g>
  </g>
</template>
