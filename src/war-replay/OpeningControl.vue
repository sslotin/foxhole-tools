<script setup>
import { timestamp } from './model.mjs'

defineProps({ opening: Object, loading: Boolean, error: Boolean, pressed: Boolean, showUnavailable: Boolean })
defineEmits(['toggle', 'retry'])
</script>

<template>
  <div v-if="opening?.sites.length || opening?.image || showUnavailable" class="opening-toolbar">
    <button v-if="opening?.sites.length || opening?.image" type="button" :aria-pressed="pressed" @click="$emit('toggle')">opening map</button>
    <span v-else-if="loading" role="status">loading opening map…</span>
    <span v-else-if="error" role="status">could not load opening map. <button type="button" @click="$emit('retry')">retry opening map</button></span>
    <span v-else>no verified opening map in this archive</span>
    <p v-if="pressed">{{ opening.basis === 'area' ? 'faction shading at named base locations in the configured opening map; this does not establish base ownership' : opening.kind === 'configured' ? 'configured starting layout' : 'early observed layout' }}<span v-if="opening.at"> · {{ timestamp(opening.at) }}</span><span v-else> · exact in-game time unverified</span>.
    </p>
    <details v-if="pressed && (opening.note || opening.sources.length)">
      <summary>opening coverage and sources</summary>
      <p v-if="opening.note">{{ opening.note }}</p>
      <ul><li v-for="(s, i) in opening.sources" :key="i"><a :href="s.url">{{ s.label }}</a></li></ul>
    </details>
  </div>
</template>

<style scoped>
.opening-toolbar{color:#bac6ca;font-size:.81rem;margin-bottom:.4rem}
button{font:inherit;color:#eef3f6;min-height:2.1rem;padding:.22rem .45rem;border:1px solid #536674;border-radius:.32rem;background:#25343e;cursor:pointer}
button[aria-pressed=true]{border-color:#ffc875}
@media (pointer:coarse){button{min-height:40px}}
p{margin:.25rem 0}ul{margin:.25rem 0;padding-inline-start:1.3rem}a{color:#a7d6ff}summary{cursor:pointer}
</style>
