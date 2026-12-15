<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { metadata } from '../game-data.mjs'
import ItemDetail from '../components/ItemDetail.vue'
import ItemTooltipCard from '../components/ItemTooltipCard.vue'
import ItemTooltipHost from '../components/ItemTooltipHost.vue'
import { CATALOG_DESIGNS, normalizeCatalogDesign } from '../components/catalog-presentation.mjs'

const samples = ['RifleW', 'RifleAmmo', 'Cloth', 'TruckC', 'FreighterLight', 'FacilityRefinery1']
const query = new URLSearchParams(location.search)
const item = ref(Object.hasOwn(metadata, query.get('item')) ? query.get('item') : samples[0])
const page = ref(normalizeCatalogDesign(query.get('page'))), tip = ref(normalizeCatalogDesign(query.get('tip')))
const labels = { compact: 'Compact', technical: 'Technical', editorial: 'Editorial' }
const search = ref(''), copied = ref('')
const options = Object.keys(metadata).sort((a,b) => metadata[a].displayName.localeCompare(metadata[b].displayName))
const matches = computed(() => {
  const q = search.value.trim().toLowerCase()
  return q ? options.filter(c => `${c} ${metadata[c].displayName}`.toLowerCase().includes(q)).slice(0, 25) : []
})
function select(c) { if (Object.hasOwn(metadata, c)) { item.value = c; search.value = '' } }
const url = computed(() => `/item-review?${new URLSearchParams({ item: item.value, page: page.value, tip: tip.value })}`)
watch(url, path => { history.replaceState(null, '', path); copied.value = '' }, { immediate: true })
watch(item, () => { document.title = `${metadata[item.value].displayName} · Design review` }, { immediate: true })
async function copy() {
  try { await navigator.clipboard.writeText(location.href); copied.value = 'Link copied.' }
  catch { copied.value = 'Copy the address from your browser.' }
}
onMounted(() => { document.documentElement.lang = 'en' })
</script>

<template>
  <main class="review">
    <ItemTooltipHost :design="tip" />
    <header><a href="/">← Back to tools</a><p class="eyebrow">Design review · not a separate catalog</p>
      <h1>Item pages &amp; tooltips</h1><p>Compare the same game data in three layouts. Page and tooltip choices are independent and only affect this preview.</p></header>
    <section class="controls" aria-label="Choose an item">
      <label>Find an item <input v-model="search" type="search" placeholder="Name or code" @keydown.enter="matches[0] && select(matches[0])"></label>
      <div v-if="search.trim()" class="matches"><button v-for="c in matches" :key="c" @click="select(c)">{{ metadata[c].displayName }} <small>{{ c }}</small></button><span v-if="!matches.length">No matching item.</span></div>
      <div class="samples"><span>Examples:</span> <button v-for="c in samples" :key="c" :aria-pressed="item === c" @click="select(c)">{{ metadata[c].displayName }}</button></div>
    </section>
    <h2>Tooltip comparison</h2>
    <div class="cards"><section v-for="d in CATALOG_DESIGNS" :key="d" class="option">
      <label><input type="radio" name="tooltip-design" v-model="tip" :value="d"> {{ labels[d] }}</label>
      <ItemTooltipCard :code="item" :design="d" />
    </section></div>
    <p class="try">Try the selected tooltip: <a :href="`/data/${item}`">{{ metadata[item].displayName }}</a> <small>Hover or focus; Esc dismisses. Follow the link for the regular catalog.</small></p>
    <div class="page-bar"><h2>Page preview</h2><fieldset><legend>Page layout</legend><label v-for="d in CATALOG_DESIGNS" :key="d"><input type="radio" name="page-design" v-model="page" :value="d"> {{ labels[d] }}</label></fieldset>
      <button @click="copy">Copy this combination’s link</button><small role="status">{{ copied }}</small></div>
    <div class="article"><ItemDetail :code-name="item" :design="page" @select="select" /></div>
  </main>
</template>

<style scoped>
.review { margin: 0 auto; max-width: 76rem; padding: 1.25rem clamp(.8rem, 3vw, 2.5rem) 4rem; line-height: 1.45 }
.review a { color: #b7d9e8 }.eyebrow { color: #bbbdab; text-transform: uppercase; letter-spacing: .1em; font-size: .73rem; margin: 1.7rem 0 .1rem }
h1 { margin: 0; font-size: clamp(1.7rem, 4vw, 2.55rem) }h2 { font-size: 1.28rem; margin: 1.3rem 0 .5rem }
header p:last-child { margin: .35rem 0 1.2rem }.controls { border-block: 1px solid #495154; padding: .8rem 0 }
input, button { font: inherit; color-scheme: dark }button { cursor: pointer; border: 1px solid #53595a; border-radius: .25rem; padding: .2rem .5rem; color: #ddd; background: #292e30 }button:hover, button[aria-pressed=true] { border-color: #b4cbd2; color: white }
.controls input { max-width: 100%; margin-left: .4rem }.samples, .matches, .page-bar, fieldset { display: flex; flex-wrap: wrap; align-items: center; gap: .45rem }.samples,.matches { margin-top: .6rem }.matches { max-height: 9rem; overflow: auto }
.cards { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%, 16rem),1fr)); gap: .8rem }.option { min-width: 0 }.option > label { cursor: pointer; display: block; margin: .3rem 0 }
small { color: #b3babc }.try { margin: .9rem 0 }.try small { display: inline-block }.page-bar { border-top: 1px solid #485052; margin: 1.2rem 0 .6rem; padding-top: .6rem; gap: .6rem 1rem }.page-bar h2 { margin: 0 }
fieldset { margin: 0; padding: 0; border: 0 }legend { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); overflow: hidden }
.article { max-width: 58rem; background: #202324; border: 1px solid #434849; padding: clamp(.5rem, 2vw, 1.1rem); overflow-wrap: anywhere }
</style>
