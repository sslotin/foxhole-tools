<script>
import { computed } from 'vue'
import { metadata, recipes } from '../game-data.mjs'
import { catalogCategories, catalogEntries, deduplicateEntries } from './catalog-comparison.mjs'
import { createCatalogSearch } from './catalog-search.mjs'
import { isCalculatorTarget } from '../facility-calc/state.mjs'

// The catalog is fixed for the page lifetime. Build each index on first use,
// not on every workspace visit or while viewing a read-only calculator share.
const entries = computed(() => catalogEntries(metadata, recipes.facilities, { includeFamilyMembers: true }))
const articles = computed(() => entries.value.filter(e => !metadata[e.codeName].inFamily))
const products = computed(() => entries.value.filter(e => isCalculatorTarget(e.codeName))
  .sort((a, b) => a.displayName.localeCompare(b.displayName)))
const categoryIndex = computed(() => catalogCategories(deduplicateEntries(articles.value, metadata)))
const articleSearch = computed(() => createCatalogSearch(articles.value, categoryIndex.value))
const productSearch = computed(() => createCatalogSearch(products.value, categoryIndex.value))
</script>

<script setup>
import { nextTick, onBeforeUnmount, onMounted, provide, ref, useId, watch } from 'vue'
import { catalogLocation, categoryPath, followCatalogLink, itemPath } from './catalog-comparison.mjs'
import { addDesired, calc as sharedCalc, calculatorKey, loadCalculatorPreview, serializeCalculatorState } from '../facility-calc/store.mjs'
import { hydrateCalculatorState } from '../facility-calc/state.mjs'
import { gameIconUrl } from '../game-icon.mjs'
import CalculatorLauncherIcon from './CalculatorLauncherIcon.vue'
import CatalogComparison from './CatalogComparison.vue'
import ItemDetail from './ItemDetail.vue'
import FacilityCalc from './FacilityCalc.vue'
import FacDesired from './FacDesired.vue'
const props = defineProps({
  mode: { type: String, default: 'data' },
  path: { type: String, default: '/data' },
  previewState: { type: Object, default: undefined },
})
const emit = defineEmits(['navigate'])
const preview = props.previewState !== undefined
const calc = preview ? loadCalculatorPreview(props.previewState) : sharedCalc
if (preview) watch(() => props.previewState, payload => Object.assign(calc, hydrateCalculatorState(payload)))
provide(calculatorKey, calc)
defineExpose({ hasProducts: computed(() => calc.desired.length > 0), serializeCalculatorState: () => serializeCalculatorState(calc) })

const query = ref('')
const search = ref(null)
const resultList = ref(null)
const resultId = useId()
const browsing = ref(false)
const detail = ref(null)
const scrollToTop = () => { if (detail.value) detail.value.scrollTop = 0 }
const dataMode = computed(() => props.mode === 'data')
const route = computed(() => dataMode.value ? catalogLocation(props.path.split(/[?#]/, 1)[0]) : null)
// Without Navigation API, pending returns are keyed by this workspace's category identity.
const categories = computed(() => categoryIndex.value.map(category => ({ ...category })))
const selectedCode = computed(() => route.value?.kind === 'item' && Object.hasOwn(metadata, route.value.id) ? route.value.id : undefined)
const activeCategory = computed(() => route.value?.kind === 'category' ? categories.value.find(c => c.id === route.value.id) : undefined)
const unavailable = computed(() => route.value && !selectedCode.value && !activeCategory.value ? route.value : null)
const searchText = computed(() => query.value.trim())
const pinned = computed(() => new Set(calc.desired.map(d => d.codeName)))
const searchable = computed(() => dataMode.value ? articles.value : products.value)
const placeholder = computed(() => {
  const choices = searchable.value.filter(({ codeName }) =>
    ['item', 'vehicle'].includes(metadata[codeName].itemType) && (dataMode.value || !pinned.value.has(codeName)))
  return choices[Math.floor(Math.random() * choices.length)]?.displayName ?? 'search…'
})
const matches = computed(() => (dataMode.value ? articleSearch : productSearch).value(searchText.value))
const results = computed(() => {
  if (dataMode.value) return deduplicateEntries(matches.value, metadata)
  return searchText.value ? matches.value.filter(e => !pinned.value.has(e.codeName)) : []
})
const pinnedMatch = computed(() => !dataMode.value && matches.value.length > 0)

// On a phone the results sit *above* the article or plan. Let a selection
// uncover it, but keep the query and scroll position for the next search.
const collapsible = computed(() => dataMode.value ? !!(selectedCode.value && searchText.value)
  : !!(pinned.value.size && searchText.value))
const compactClosed = computed(() => collapsible.value && !browsing.value)
function finishChoice() {
  browsing.value = false
  if (window.matchMedia('(max-width: 760px)').matches) {
    if (document.activeElement === search.value) search.value.blur()
    return true
  }
}
function navigate(path) { finishChoice(); emit('navigate', path) }
function select(code) { navigate(itemPath(code)) }
function chooseCategory(id) {
  query.value = ''
  navigate(id ? categoryPath(id) : '/data')
}
function launch(code) {
  if (!pinned.value.has(code)) addDesired(code)
  navigate('/calc')
}
function clearSearch() {
  browsing.value = true
  query.value = ''
  search.value.focus()
}
function searchKeys(event) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const fromSearch = event.target === search.value
  if (!fromSearch && !event.target.matches('.result-link')) return
  if (event.key === 'Escape' && (!fromSearch || query.value)) {
    event.preventDefault()
    if (fromSearch) clearSearch()
    else search.value.focus()
  } else if (event.key === 'Enter' && (event.repeat || (fromSearch && searchText.value))) {
    const first = resultList.value?.querySelector('.result-link')
    if (!first && !event.repeat) return
    event.preventDefault()
    if (fromSearch && !event.repeat) first.click()
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    const up = event.key === 'ArrowUp'
    const row = event.target.parentElement
    const neighbor = fromSearch
      ? (up ? resultList.value?.lastElementChild : resultList.value?.firstElementChild)
      : (up ? row.previousElementSibling : row.nextElementSibling)
    const link = neighbor?.querySelector('.result-link')
    if (fromSearch && !link) return
    event.preventDefault()
    if (link) link.focus()
    else if (up) search.value.focus()
  }
}
async function pinResult(code, event) {
  const button = event.currentTarget
  const restoreFocus = event.detail === 0 && document.activeElement === button
  const row = button.parentElement
  addDesired(code)
  if (finishChoice()) return
  if (restoreFocus) {
    const neighbor = row.nextElementSibling ?? row.previousElementSibling
    await nextTick()
    if (document.activeElement === document.body) (neighbor?.querySelector('.result-link') ?? search.value)?.focus()
  }
}
function typeToSearch(event) {
  // Only start from idle page focus; leave other controls and browser shortcuts alone.
  if (event.target !== document.body || document.designMode === 'on' || document.getSelection()?.isCollapsed === false ||
    event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat || event.altKey || event.ctrlKey || event.metaKey ||
    !/^[\p{L}\p{N}]$/u.test(event.key)) return
  event.preventDefault()
  query.value = event.key
  search.value.focus()
}
// A multi-entry history jump can land on the same category URL with a
// different sort. Remount only the comparison, not the sidebar or calculator.
const comparisonVisit = ref(0)
function retrace() {
  if (activeCategory.value && props.path === location.pathname && window.navigation?.currentEntry) comparisonVisit.value++
}
onMounted(() => {
  if (preview) return
  window.addEventListener('keydown', typeToSearch)
  window.addEventListener('popstate', retrace)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', typeToSearch)
  window.removeEventListener('popstate', retrace)
})
watch(searchText, () => { if (resultList.value) resultList.value.scrollTop = 0 }, { flush: 'post' })
watch(() => props.path, scrollToTop)
watch(() => props.mode, () => { query.value = ''; scrollToTop() })
</script>

<template>
  <div v-if="preview" class="shared-chain"><FacilityCalc readonly /></div>
  <div v-else class="catalog-workspace" :class="{ calculator: !dataMode }">
    <aside class="panel workspace-sidebar" :aria-label="dataMode ? 'Data sidebar' : 'Calculator sidebar'">
      <div class="search-wrap">
        <input ref="search" v-model="query" class="search" type="text" :placeholder="placeholder" aria-label="Search names or categories" enterkeyhint="search"
          @focus="browsing = true" @click="browsing = true" @input="browsing = true" @keydown="searchKeys" />
        <button v-if="query" type="button" class="clear" aria-label="Clear search" @click="clearSearch">×</button>
        <button v-if="collapsible" type="button" class="results-toggle" :aria-controls="resultId" :aria-expanded="browsing"
          :aria-label="browsing ? 'hide results' : 'show results'" @click="browsing = !browsing">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 5l6 6 6-6" stroke="currentColor" stroke-width="2" fill="none" /></svg>
        </button>
      </div>
      <FacDesired v-if="!dataMode" />
      <div v-if="!dataMode || searchText" :id="resultId" ref="resultList" class="results" :class="{ 'compact-closed':compactClosed }" @keydown="searchKeys">
        <div v-for="e in results" :key="e.codeName" v-memo="[e, dataMode, e.codeName === selectedCode]" class="row" :class="{ active: e.codeName === selectedCode }">
          <a v-if="dataMode" class="result-link" :href="itemPath(e.codeName)" :data-item-code="e.codeName"
            :aria-current="e.codeName === selectedCode ? 'page' : undefined"
            @click="followCatalogLink($event, () => select(e.codeName))">
            <img :src="gameIconUrl(e.codeName)" loading="lazy" alt="" @error="$event.target.style.visibility = 'hidden'" />
            <span class="name">{{ e.displayName }}</span>
          </a>
          <button v-else type="button" class="result-link" :title="e.displayName" :data-item-code="e.codeName" @click="pinResult(e.codeName, $event)">
            <img :src="gameIconUrl(e.codeName)" loading="lazy" alt="" @error="$event.target.style.visibility = 'hidden'" />
            <span class="name" :class="{ warden: metadata[e.codeName]?.warden === true, collie: metadata[e.codeName]?.warden === false }">{{ e.displayName }}</span>
          </button>
          <a v-if="dataMode && isCalculatorTarget(e.codeName)" class="open-calculator" href="/calc"
            :aria-label="`Open calculator with ${e.displayName}`" :title="`Open calculator with ${e.displayName}`"
            @click="followCatalogLink($event, () => launch(e.codeName))">
            <CalculatorLauncherIcon />
          </a>
        </div>
        <p v-if="searchText && !results.length" class="no-results">{{ pinnedMatch ? 'already added' : 'no matches' }}</p>
      </div>
      <nav v-else class="categories" aria-label="Catalog categories">
        <ul>
          <li v-for="category in categories" :key="category.id">
            <a :href="categoryPath(category.id)" :aria-current="category === activeCategory ? 'page' : undefined"
              @click="followCatalogLink($event, () => chooseCategory(category.id))">
              {{ category.label }} <span>{{ category.entries.length }}</span>
            </a>
          </li>
        </ul>
        <select aria-label="Catalog category" :value="activeCategory?.id ?? ''" @change="chooseCategory($event.target.value)">
          <option value="">browse categories…</option>
          <option v-for="category in categories" :key="category.id" :value="category.id">{{ category.label }} ({{ category.entries.length }})</option>
        </select>
      </nav>
    </aside>
    <div ref="detail" class="detail" :class="{ 'category-detail': activeCategory }">
      <FacilityCalc v-if="!dataMode" />
      <ItemDetail v-else-if="selectedCode" :code-name="selectedCode" design="technical" @select="select" />
      <CatalogComparison v-else-if="activeCategory" :key="`${activeCategory.id}:${comparisonVisit}`" :category="activeCategory" @select="select" />
      <section v-else class="text-page">
        <h1>Metadata search</h1>
        <p v-if="unavailable"><template v-if="unavailable.kind === 'category'">category </template><strong>{{ unavailable.id }}</strong> is not in the current game catalog.</p>
        <p>Item metadata extracted from game files.</p>
        <p>Machine-readable version: <a href="/metadata.json">metadata.json</a></p>
      </section>
    </div>
  </div>
</template>

<style scoped lang="sass">
.shared-chain
  padding: 16px 20px

.shared-chain, .catalog-workspace
  --green-active: #183018

.catalog-workspace
  display: grid
  grid-template-columns: min(26vw, 370px) minmax(0, 1fr)
  align-items: start
  min-width: 0

.panel
  display: flex
  flex-direction: column
  min-width: 0
  overflow: auto

.detail
  min-width: 0
  overflow: auto
  padding: 16px 18px

.category-detail
  overflow: visible

.search-wrap
  position: relative
  margin: 12px

.search, .categories select
  box-sizing: border-box
  width: 100%
  background: #171717
  border: 1px solid #444
  border-radius: 4px
  color: inherit
  font: inherit
  padding: 8px

.search
  background: #141414
  border: none
  border-radius: 8px
  padding: 10px 32px 10px 14px
  text-overflow: ellipsis

.search, .result-link, .clear, .open-calculator
  scroll-margin-top: 4px

.search:focus, .result-link:focus-visible, .clear:focus-visible, .open-calculator:focus-visible
  outline: 2px solid #bbb
  outline-offset: -2px

.calculator
  .search:focus
    outline: none
    background: #0d0d0d
    &:focus-visible
      outline: 1px solid #555
  .search::placeholder
    color: #666
  .row
    padding: 0
  .name
    font-size: 16px
    &.warden::before, &.collie::before
      content: '*'
      font-weight: bold
      color: blue
      margin-right: 2px
    &.collie::before
      color: green

.results-toggle
  display: none

.clear
  position: absolute
  right: 4px
  top: 3px
  font: inherit
  background: transparent
  border: 0
  color: inherit
  padding: 5px 8px
  cursor: pointer

.panel, .results, .categories
  &::-webkit-scrollbar
    width: 3px
  &::-webkit-scrollbar-thumb
    background: #444
    border-radius: 2px

.results, .categories
  overflow: auto

.row
  display: flex
  align-items: center
  padding-right: 6px
  &:hover
    background: #2a2a2a
  &.active
    background: #333

.result-link
  display: flex
  align-items: center
  gap: 8px
  flex: 1
  min-width: 0
  border: 0
  padding: 6px 10px
  background: transparent
  color: inherit
  font: inherit
  text-decoration: none
  text-align: left
  cursor: pointer
  img
    width: 32px
    height: 32px
    flex-shrink: 0
    object-fit: contain
  overflow-wrap: anywhere
  .name
    min-width: 0

.categories
  padding: 0 10px 12px
  font-size: 15px
  color: #aaa
  ul
    padding: 0
    margin: 0
    list-style: none
  a
    display: flex
    gap: 8px
    justify-content: space-between
    padding: 5px 8px
    color: inherit
    text-decoration: none
    &:hover, &[aria-current]
      background: #333
      color: #ddd
    span
      opacity: .8
  select
    display: none

.no-results
  padding: 6px 10px 6px 26px
  margin: 0
  color: #aaa
  font-size: 16px

.open-calculator
  min-width: 32px
  justify-content: center
  display: inline-flex
  align-items: center
  color: #76c889
  background: transparent
  border: 0
  padding: 4px
  cursor: pointer
  &:hover
    color: #aff2b8

@media (min-width: 761px)
  .calculator
    .detail
      padding: 16px 20px
    .name
      white-space: nowrap
      overflow: hidden
      text-overflow: ellipsis
  .workspace-sidebar
    position: sticky
    top: var(--bar-height)
    max-height: calc(100dvh - var(--bar-height))

@media (max-width: 1100px)
  .panel
    font-size: 1rem
@media (max-width: 760px)
  .catalog-workspace
    grid-template-columns: minmax(0, 1fr)
  .detail
    padding: 10px
  .panel
    border: 0
    border-bottom: 1px solid var(--sidebar-border)
  .categories select
    min-height: 42px
  .search-wrap
    display: flex
    margin: 8px 10px
    background: #141414
    border-radius: 8px
  .search
    min-width: 0
    padding-right: 0
    min-height: 44px
  .results-toggle, .clear
    position: static
    display: grid
    place-items: center
    background: none
    border: 0
    color: #ddd
    min-width: 42px
    font-size: 1.15rem
    cursor: pointer
  .results-toggle[aria-expanded=true] svg
    transform: rotate(180deg)
  .results
    max-height: min(16rem, 32dvh)
    overscroll-behavior: contain
    &.compact-closed
      display: none
  .result-link, .open-calculator
    min-height: 44px
  .open-calculator
    box-sizing: border-box
    width: 44px
  .panel :deep(.fac-pinned)
    order: 1
  .categories
    ul
      display: none
    select
      display: block
</style>
