<script>
// Rebuild the same rows before native history scroll restoration. Separate visits
// to the same URL can have different sorts; don't change history or scroll manually.
const comparisons = new WeakMap()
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
  if (entry && state.keyboard && document.activeElement === document.body) {
    comparison.value.querySelector('.returned a')?.focus({ preventScroll: true })
  }
  state.keyboard = false
})

function openRow(event, code) {
  followCatalogLink(event, () => {
    state.code = code
    state.keyboard = event.detail === 0
    if (!entry) comparisons.set(props.category, state)
    emit('select', code)
  })
}

const table = computed(() => comparisonTable(props.category, metadata, productionRecipes))
const rows = computed(() => comparisonRows(table.value.rows, '', state.sortBy, state.descending))

function sort(id) {
  state.descending = state.sortBy === id && !state.descending
  state.sortBy = id
  state.code = null
}
</script>

<template>
  <section ref="comparison" class="comparison" aria-labelledby="comparison-title">
    <header class="comparison-header">
      <h1 id="comparison-title">{{ category.label }}</h1>
    </header>
    <p id="comparison-help" class="hint">
      Select a heading to sort or a name to open its details. A dash means not listed.
      <template v-if="table.rows.some(row => row.family)"> Families use their first tier.</template>
      <template v-if="table.columns.some(col => col.id.startsWith('speed-'))"> ≈ indicates a nominal estimate.</template>
    </p>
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
          <td v-for="col in table.columns.slice(1)" :key="col.id" role="cell">
            <span class="cell-label" aria-hidden="true">{{ col.label }}</span>
            <span>{{ row.cells[col.id]?.text ?? '—' }}</span>
          </td>
        </tr>
      </tbody>
    </table>
  </section>
</template>

<style scoped lang="sass">
.comparison
  container: catalog-comparison / inline-size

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
    overflow-wrap: anywhere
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
      overflow-wrap: anywhere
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
    overflow-wrap: anywhere
    padding: 9px 10px
    text-align: left
    background: none
    border: none
    color: #ddd
    font: inherit
    cursor: pointer
    &:hover, &:focus-visible
      background: #383838

.cell-label
  display: none

// Keep one semantic table, but give each value room and a visible label when
// side-by-side columns no longer fit. The explicit roles preserve table semantics.
=compact-table
  display: block
  thead, tbody
    display: block
  tr
    display: grid
    grid-template-columns: repeat(auto-fit, minmax(min(100%, max(92px, 17cqw)), 1fr))
  thead tr
    background: #242424
  thead th, tbody th, td
    border-bottom: 0
  thead button
    height: 100%
    padding-inline: 4px
    border-inline-end: 1px solid #444
    border-block-end: 1px solid #444
    outline-offset: -2px
  tbody tr
    border-bottom: 1px solid #444
    padding-block: 4px
  tbody th
    grid-column: 1 / -1
  tbody th, td
    padding: 4px 8px
  .cell-label
    display: block
    color: #bbb
    font-size: .85em

@container catalog-comparison (width < 22rem)
  table
    +compact-table

@container catalog-comparison (width < 32rem)
  table:has(thead th:nth-child(5))
    +compact-table

@container catalog-comparison (width < 45rem)
  table:has(thead th:nth-child(7))
    +compact-table

@container catalog-comparison (width < 56rem)
  table:has(thead th:nth-child(9))
    +compact-table
</style>
