<script>
// Rebuild the same rows before native history scroll restoration. Separate visits
// to the same URL can have different sorts and horizontal table offsets.
const comparisons = new WeakMap()
// Only the unsorted cells are shared across visits within this workspace.
const tables = new WeakMap()
</script>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { metadata } from '../game-data.mjs'
import { gameIconUrl } from '../game-icon.mjs'
import { productionRecipes } from './production-recipes.js'
import { comparisonName, comparisonRows, comparisonTable, followCatalogLink, itemPath } from './catalog-comparison.mjs'

const props = defineProps({ category: { type: Object, required: true } })
const emit = defineEmits(['select'])
// Without navigation entries, keep just the pending return from a row.
// Direct category switches should always start in name order.
const entry = window.navigation?.currentEntry
const state = reactive(comparisons.get(entry ?? props.category) ?? { sortBy: comparisonName.id, descending: false })
if (entry) comparisons.set(entry, state)
else comparisons.delete(props.category)
const comparison = ref(null)

onMounted(() => {
  comparison.value.scrollLeft = state.left ?? 0
  if (entry && state.keyboard && document.activeElement === document.body) {
    comparison.value.querySelector('.returned a')?.focus({ preventScroll: true })
  }
  state.keyboard = false
})

function openRow(event, code) {
  followCatalogLink(event, () => {
    state.left = comparison.value.scrollLeft
    state.code = code
    state.keyboard = event.detail === 0
    if (!entry) comparisons.set(props.category, state)
    emit('select', code)
  })
}

const table = computed(() => {
  const category = props.category
  if (!tables.has(category)) tables.set(category, comparisonTable(category, metadata, productionRecipes))
  return tables.get(category)
})
const cellColumns = computed(() => table.value.columns.slice(1))
const rows = computed(() => comparisonRows(table.value.rows, '', state.sortBy, state.descending))

function sort(id) {
  state.descending = state.sortBy === id && !state.descending
  state.sortBy = id
  state.code = null
}
</script>

<template>
  <section class="comparison" aria-labelledby="comparison-title">
    <header class="comparison-header">
      <h1 id="comparison-title">{{ category.label }}</h1>
    </header>
    <p id="comparison-help" class="hint">
      Select a heading to sort or a name to open its details. A dash means not listed.
      <template v-if="table.rows.some(row => row.family)"> Families use their first tier.</template>
      <template v-if="table.columns.some(col => col.id.startsWith('speed-'))"> ≈ indicates a nominal estimate.</template>
    </p>
    <div ref="comparison" class="comparison-scroll">
      <table role="table" :aria-label="`${category.label} comparison`" aria-describedby="comparison-help">
        <thead role="rowgroup">
          <tr role="row">
            <th v-for="col in table.columns" :key="col.id" role="columnheader" scope="col"
              :aria-sort="state.sortBy === col.id ? (state.descending ? 'descending' : 'ascending') : undefined">
              <button type="button" @click="sort(col.id)">
                {{ col.label }}<span v-if="state.sortBy === col.id" aria-hidden="true"> {{ state.descending ? '↓' : '↑' }}</span>
              </button>
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          <tr v-for="row in rows" :key="row.codeName" role="row" :class="{ returned: row.codeName === state.code }">
            <th role="rowheader" scope="row">
              <a :href="itemPath(row.codeName)" @click="openRow($event, row.codeName)">
                <img :src="gameIconUrl(row.codeName)" loading="lazy" alt="" @error="$event.target.style.visibility = 'hidden'" />
                <span>{{ row.displayName }}</span>
              </a>
            </th>
            <td v-for="col in cellColumns" :key="col.id" role="cell">{{ row.cells[col.id]?.text ?? '—' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped lang="sass">
.comparison-scroll
  overflow-x: auto

.comparison-header
  display: flex
  align-items: baseline
  flex-wrap: wrap
  gap: 8px 16px
  margin-bottom: 12px
  justify-content: space-between

h1
  margin: 0
  font-size: 24px
  font-weight: 500

.hint
  color: #bbb
  font-size: 14px

table
  width: 100%
  border-spacing: 0
  font-size: 14px
  font-variant-numeric: tabular-nums
  text-align: left
  th, td
    padding: 6px 10px
    border-bottom: 1px solid #444
    white-space: nowrap
  th
    font-weight: 500
  thead th
    padding: 0
    background: #242424
  tbody tr
    background: #202020
    &:nth-child(even)
      background: #262626
    &:hover, &:focus-within
      background: #323232
    &.returned th
      box-shadow: inset 3px 0 #bbb
    th
      background: inherit
    a
      display: flex
      align-items: center
      gap: 6px
      color: inherit
      text-decoration: none
      &:hover, &:focus-visible
        text-decoration: underline
    img
      width: 25px
      height: 25px
      flex: 0 0 auto
      object-fit: contain
  button
    display: block
    width: 100%
    white-space: nowrap
    padding: 9px 10px
    text-align: left
    background: none
    border: none
    color: #ddd
    font: inherit
    cursor: pointer
    &:hover, &:focus-visible
      background: #383838
</style>
