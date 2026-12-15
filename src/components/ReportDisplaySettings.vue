<script setup>
import { computed, inject, ref } from 'vue'
import { metadata } from '../game-data.mjs'
import { defaultSettings, eligibleCodes, resetMode, rowPreference, setRowPreference } from './report-settings.mjs'

const props = defineProps({ mode: { type: String, required: true } })
const settings = inject('settings')
const open = ref(false), search = ref(''), edited = ref(false), confirming = ref(false)
const modeName = computed(() => props.mode === 'frontline' ? 'Frontline' : 'Stockpile')
const codes = computed(() => eligibleCodes[props.mode].slice().sort((a,b) => metadata[a].displayName.localeCompare(metadata[b].displayName) || a.localeCompare(b)))
const visible = computed(() => {
  const query = search.value.trim().toLowerCase()
  return codes.value.filter(c => (!edited.value || rowPreference(settings, props.mode, c) !== 'auto') &&
    (!query || `${metadata[c].displayName} ${c}`.toLowerCase().includes(query)))
})
const changes = computed(() => { const { include, exclude } = settings.display[props.mode]; return include.length + exclude.length })
function resetAll() {
  Object.assign(settings, defaultSettings())
  search.value = ''; edited.value = false; confirming.value = false
}
</script>

<template>
  <details class="display-settings" @toggle="open = $event.target.open; confirming = false">
    <summary>{{ modeName }} display settings <small v-if="changes">({{ changes }} customized)</small></summary>
    <div v-if="open" class="panel">
      <p><b>Auto</b> uses the normal report. <b>Show</b> keeps a row even when empty. <b>Hide</b> removes it.</p>
      <p v-if="mode === 'stockpile'">Crate filters still control what goes into the shopping list.</p>
      <div class="tools"><label>Find an item <input type="search" v-model="search" placeholder="Name or code"></label>
        <label><input type="checkbox" v-model="edited"> Customized only</label></div>
      <div class="rows" v-if="visible.length">
        <label v-for="code in visible" :key="code" class="row"><span :data-item-code="code">{{ metadata[code].displayName }} <small>{{ code }}</small></span>
          <select :aria-label="`Display ${metadata[code].displayName} (${code})`" :value="rowPreference(settings, mode, code)" @change="setRowPreference(settings, mode, code, $event.target.value)">
            <option value="auto">Auto</option><option value="show">Show</option><option value="hide">Hide</option>
          </select></label>
      </div>
      <p v-else>No matching items.</p>
      <div class="tools"><button type="button" :disabled="!changes" @click="resetMode(settings, mode)">Reset this list</button>
        <button type="button" v-if="!confirming" @click="confirming = true">Reset all report settings…</button>
        <template v-else><span>Restore both lists, faction, filters, and targets? Imported reports are kept.</span>
          <button type="button" @click="resetAll">Yes, reset settings</button><button type="button" @click="confirming = false">Cancel</button></template>
      </div>
    </div>
  </details>
</template>

<style scoped>
.display-settings { margin: .25rem auto .7rem; max-width: 62rem; color: #ddd; font: 0.88rem/1.45 system-ui, sans-serif }
summary { width: fit-content; cursor: pointer; color: #c3d6e5; padding: .3rem .55rem }
.panel { background: #191c1e; padding: .5rem .85rem .75rem; border: 1px solid #474c4e; border-radius: .35rem }
p { margin: .35rem 0 }.tools { display: flex; flex-wrap: wrap; align-items: center; gap: .45rem .8rem; margin-top: .55rem }
input, select, button { font: inherit; color-scheme: dark }.rows { max-height: 17rem; overflow: auto; margin: .65rem 0; border-block: 1px solid #45494b }
.row { display: flex; gap: .7rem; justify-content: space-between; align-items: center; padding: .3rem .2rem; border-bottom: 1px solid #34393a }
.row span { min-width: 0; overflow-wrap: anywhere }.row small { color: #a1a8ac; font-size: .73rem }.row:first-child { border-top: 0 }
</style>
