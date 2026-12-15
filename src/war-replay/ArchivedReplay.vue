<script setup>
import { computed, ref, watch } from 'vue'

const props = defineProps({ shard: String, war: Number })
const open = ref(false)
watch(() => [props.shard, props.war], () => { open.value = false })

// FoxholeStats' linked archive has every numbered video WC34–143 at this revision.
const pinned = 'cb723b79b282bb11d93cf6ec6113ab8bb71da8cd'
const base = 'https://raw.githubusercontent.com/hayden-t/foxholestats-resources'
const videoUrl = computed(() => props.shard === 'able' && Number.isInteger(props.war) && props.war >= 34 && props.war <= 143
  ? `${base}/${pinned}/videos/WC${props.war}.mp4` : null)
</script>

<template>
  <div v-if="videoUrl" class="archive-video">
    <button type="button" :aria-expanded="open" @click="open = !open">{{ open ? 'hide FoxholeStats replay' : 'watch FoxholeStats replay' }}</button>
    <div v-if="open" class="player">
      <video :key="videoUrl" :src="videoUrl" controls playsinline preload="metadata" :aria-label="`FoxholeStats WC${war} map replay`" />
      <a :href="videoUrl">open video directly</a>
    </div>
  </div>
</template>

<style scoped>
.archive-video{margin:.35rem 0;font-size:.81rem}
button{font:inherit;color:#eef3f6;min-height:2.1rem;padding:.22rem .45rem;border:1px solid #536674;border-radius:.32rem;background:#25343e;cursor:pointer}
.player{display:grid;justify-items:start;gap:.3rem;margin-top:.4rem}
video{display:block;width:min(100%,36rem);max-height:70vh;background:#10191f}
a{color:#a7d6ff}
</style>
