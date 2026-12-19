<script setup>
import { formatMapCount } from './model.mjs'
defineProps({ rate:Object, total:Object })
</script>

<template>
  <div class="figures">
    <template v-for="(pair,i) in [rate,total]" :key="i">
      <div v-if="pair" :class="i ? 'cumulative' : 'hourly'"><span class="w" title="Warden">{{ formatMapCount(pair.wardens) }}<small v-if="!i">/h</small></span> <span class="c" title="Colonial">{{ formatMapCount(pair.colonials) }}<small v-if="!i">/h</small></span></div>
    </template>
  </div>
</template>

<style scoped>
.figures{font-variant-numeric:tabular-nums;font-size:.86rem;word-spacing:.35em}.hourly{font-weight:700}.hourly small{font-size:.75em;font-weight:400;color:#fff}.w{color:#97caff}.c{color:#afdc96}.cumulative{font-size:.92em}
</style>
