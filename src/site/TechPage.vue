<script setup>
const props = defineProps({ scan: Object })
</script>

<template>
  <article class="text-page tech-page">
    <h1>tech</h1>
    <p v-if="!props.scan">paste a tech tree screenshot with at least two item names clearly visible. use a PNG, JPEG or WebP up to 4 MiB. the local dev server reads the names, not which items are unlocked.</p>
    <p v-else>paste a screenshot of the tech tree. text recognition runs on the local dev server; the image is not uploaded to production.</p>
    <template v-if="props.scan">
      <p role="status">{{ props.scan.status }}</p>
      <div v-if="props.scan.labels?.length">
        <p>recognized item names, not unlock times or completion status:</p>
        <ul><li v-for="name in props.scan.labels" :key="name">{{ name }}</li></ul>
      </div>
      <details v-if="props.scan.text"><summary>recognized text</summary><pre>{{ props.scan.text }}</pre></details>
      <img v-if="props.scan.url" class="screenshot" :src="props.scan.url" alt="pasted tech screenshot">
    </template>
  </article>
</template>

<style scoped lang="sass">
.screenshot
  display: block
  margin-top: 1rem
  max-width: 100%
pre
  white-space: pre-wrap
  overflow-wrap: anywhere
  font-size: .85rem
@media (max-width: 675px)
  summary
    min-height: 44px
    font-size: 1rem
    line-height: 44px
</style>
