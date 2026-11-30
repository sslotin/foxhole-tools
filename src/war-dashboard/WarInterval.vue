<script setup>
import { dates } from './dates.mjs'
defineProps({ value: Object })
</script>
<template>
  <template v-if="value">
    <time :datetime="new Date(value.mid).toISOString()">{{ dates.format(value.mid) }}</time>
    <small :title="`historical P2.5–P97.5; ${value.n} observations`">{{ dates.formatRange(value.low, value.high) }}</small>
  </template>
  <template v-else>—</template>
</template>
<style scoped>
small { display: block; color: #aaa; font-size: .83em; font-weight: normal }
</style>
