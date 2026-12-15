<script setup>
import { computed, ref } from 'vue'
import { hasResourceColor, mapSiteIcon } from './map-site-icon.mjs'

const props = defineProps({
  iconType: Number,
  teamId: String,
  flags: { type: Number, default: 0 },
  r: { type: Number, required: true },
})
const href = computed(() => mapSiteIcon(props.iconType, props.teamId, props.flags))
const dimmed = computed(() => !hasResourceColor(props.iconType) && !['WARDENS', 'COLONIALS', 'NONE'].includes(props.teamId))
const failed = ref(null)
</script>

<template>
  <image v-if="href && failed !== href" :key="href" class="site-icon" aria-hidden="true"
    :href="href" :x="-r" :y="-r" :width="2*r" :height="2*r"
    :opacity="dimmed ? .55 : 1"
    @error="failed = $event.currentTarget.getAttribute('href')" />
  <circle v-else class="site-icon" aria-hidden="true" :r="r * .7" />
</template>
