<script setup>
import { computed, ref } from 'vue'
import { sections } from './logi-tips.mjs'

const choices = sections.flatMap(({ id, title, tips }) => tips.map(text => ({ id, title, text })))
const index = ref(Math.floor(Math.random() * choices.length))
const tip = computed(() => choices[index.value])
function another() {
  index.value = (index.value + 1 + Math.floor(Math.random() * (choices.length - 1))) % choices.length
}
</script>

<template>
  <aside class="random-tip" aria-label="Random tip">
    <header>
      <strong>random tip</strong> ·
      <a :href="`/tips#${tip.id}`" target="_blank" rel="noopener">{{ tip.title.toLowerCase() }}</a>
      <button type="button" aria-label="reroll tip" title="reroll tip" @click="another">↻</button>
    </header>
    <div class="tip-body">
      <p aria-live="polite">{{ tip.text }}</p>
      <!-- Size one grid cell to the tallest tip at the current width and font. -->
      <span v-for="choice in choices" :key="choice.text" aria-hidden="true">{{ choice.text }}</span>
    </div>
  </aside>
</template>

<style scoped>
.random-tip {
  position: absolute;
  bottom: 8px;
  left: 8px;
  width: min(520px, 55%);
}
header { display: flex; gap: 5px; align-items: center; color: #aaa; }
strong { color: #ddd; font-weight: 600; }
button, a { pointer-events: auto; cursor: pointer; color: inherit; text-decoration: none; padding: 3px 0; }
button { margin-left: auto; width: 32px; margin-right: -6px; background: none; border: 0; font: inherit; font-size: 20px; line-height: 21px; }
button:hover, a:hover { color: white; }
a:hover { text-decoration: underline; }
.tip-body { display: grid; margin-top: 3px; }
.tip-body > * { grid-area: 1 / 1; margin: 0; }
.tip-body span { visibility: hidden; }
/* Keep the tip inside the fixed-height map on two-column layouts. */
@container replay-view (width < 676px) {
  .random-tip { position: static; width: 100%; }
  button, a { padding-block: 10px; }
  button { width: 42px; }
  .tip-body { margin-top: 0; }
}
</style>
