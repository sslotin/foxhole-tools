<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { dayPhase, scanAge } from './day-clock.mjs'

const props = defineProps({ at: Number })
const now = ref(Date.now())
const phase = computed(() => dayPhase(now.value))
const age = computed(() => scanAge(props.at, now.value))

let timer
function refresh() { now.value = Date.now() }
onMounted(() => {
  timer = setInterval(refresh, 1_000)
  document.addEventListener('visibilitychange', refresh)
})
onUnmounted(() => {
  clearInterval(timer)
  document.removeEventListener('visibilitychange', refresh)
})
</script>

<template>
  <div class="day-clock" role="img" :aria-label="`Last scan: ${age} (minutes:seconds) ago. Estimated ${phase.light}.`">
    {{ age }}
    <span class="marker" :style="{ left: `${phase.percent}%` }"></span>
  </div>
</template>

<style scoped>
.day-clock {
  position: relative;
  margin: 5px 0 7px;
  background: linear-gradient(to right, #5c5036 43%, #26374e 57%);
  border-radius: 2px;
  color: #ddd;
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 16px;
  text-align: center;
  text-shadow: 0 1px 2px #111;
}
/* Keep the marker below the digits as it crosses dusk. */
.marker {
  position: absolute;
  bottom: -3px;
  transform: translateX(-50%);
  border-inline: 4px solid transparent;
  border-bottom: 6px solid #ccc;
  filter: drop-shadow(0 -1px 1px #111);
}
</style>
