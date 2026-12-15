<script setup>
import { formatMapCount } from './model.mjs'
defineProps({ rate:Object, total:Object })
</script>

<template>
  <div class="figures">
    <template v-for="(pair,i) in [rate,total]" :key="i">
      <div v-if="pair" :class="i ? 'cumulative' : 'hourly'"><span class="w" title="Warden">{{ formatMapCount(pair.wardens) }}</span> + <span class="c" title="Colonial">{{ formatMapCount(pair.colonials) }}</span> = <strong>{{ formatMapCount(pair.wardens + pair.colonials) }}{{ i ? '' : '/h' }}</strong></div>
    </template>
  </div>
</template>

<style scoped>
.figures{font-variant-numeric:tabular-nums;font-size:.86rem}.hourly strong{color:#ffdc91}.w{color:#b3cbdc}.c{color:#bfd2b2}.cumulative{font-size:.92em}
</style>
