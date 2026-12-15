<script setup>
import { onMounted } from 'vue'
import MapPage from '../war-replay/WarReplay.vue'

const props = defineProps({ embedded:Boolean, managed:Boolean, faction:String })
// A click on an already keyboard-focused SVG can retain :focus-visible.
// Let the browser refocus it in pointer mode, without disabling keyboard cues.
function pointerFocus(event) {
  const map = event.target.closest('.surface,.history-surface')
  if (map?.contains(document.activeElement) && document.activeElement.matches(':focus-visible')) document.activeElement.blur()
}
onMounted(() => {
  if (!props.embedded && !props.managed) document.title = 'war map · foxhole tools'
})
</script>

<template>
  <component :is="embedded?'section':'main'" class="map-workspace" :class="{embedded,standalone:!embedded && !managed,managed}" aria-label="War map and replay" @pointerdown.capture="pointerFocus">
    <nav v-if="!embedded && !managed" class="navigation"><a href="/">← foxhole tools</a><a href="/tips">logistics tips</a></nav>
    <a v-if="embedded" href="/">open full map ↗</a>
    <MapPage :embedded="embedded" :faction="faction" />
  </component>
</template>

<style>
body:has(.map-workspace.standalone) { background:#222;color:#ddd;margin:0;color-scheme:dark;font-family:'Open Sans',sans-serif }
</style>
<style scoped>
.map-workspace :deep(:is(.surface,.history-surface)){-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none}
.map-workspace :deep(:is(.surface,.history-surface):focus:not(:focus-visible)){outline:none}
.map-workspace{box-sizing:border-box;min-width:0;color:inherit;color-scheme:dark;font-size:1rem;line-height:1.45}.standalone{padding:.65rem clamp(.65rem,1.3vw,1.5rem) 2rem}.embedded{background:#151e22;border:1px solid #35444c;border-radius:.5rem;padding:.65rem .85rem}.navigation{display:flex;align-items:center;gap:.45rem;justify-content:space-between;flex-wrap:wrap;font-size:.88rem;padding-bottom:.65rem}.navigation a,.embedded > a{color:#aaa}.map-workspace :focus-visible{outline:2px solid #fedb90;outline-offset:2px}
</style>
