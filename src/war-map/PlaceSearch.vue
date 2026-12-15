<script setup>
import { nextTick, onMounted, onBeforeUnmount, ref, useId, watch } from 'vue'

const props = defineProps({ results: { type: Array, default: () => [] }, query: { type: String, default: '' } })
const emit = defineEmits(['update:query', 'select'])
const field = ref(null), list = ref(null), cursor = ref(-1), floating = ref(false)
const search = ref(null), beside = ref(false)
const listId = useId()
const optionId = i => `${listId}-${i}`
const shortHint = ref(false)
let returnFocus, hintSize
watch(() => props.results, () => {
  cursor.value = -1
  if (list.value) list.value.scrollTop = 0
})

// A soft keyboard can shrink just the visual viewport, leaving vh unchanged.
function fit() {
  if (document.activeElement !== field.value) return
  const viewport = window.visualViewport
  const top = viewport?.offsetTop ?? 0
  const bottom = top + (viewport?.height ?? window.innerHeight)
  const rect = field.value.getBoundingClientRect()
  const bar = headerHeight()
  if (rect.top < top + bar || rect.bottom + 120 > bottom) floating.value = true
  const panelTop = floating.value ? top + bar + 4 : rect.top
  beside.value = floating.value && window.innerWidth >= 540 && bottom - panelTop < 150
  const edge = beside.value ? panelTop : panelTop + rect.height
  search.value.style.setProperty('--offset', `${top}px`)
  search.value.style.setProperty('--room', `${Math.max(0, bottom - edge - 10)}px`)
}
function headerHeight() {
  return parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0
}

function type(event) {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.repeat || !/^[\p{L}\p{N}]$/u.test(event.key)) return
  const origin = event.target?.nodeType === 1 ? event.target : document.activeElement
  if (origin?.closest('input, textarea, select, [contenteditable], [role="textbox"]')) return
  const map = origin?.closest('svg[role="group"]')
  if (!map && origin?.closest('button, a, summary, [role="button"], [tabindex]')) return
  if (!field.value) return

  event.preventDefault()
  returnFocus = map
  field.value.focus({ preventScroll: true })
  emit('update:query', event.key)
}
function dismiss() {
  floating.value = beside.value = false
  returnFocus = null
  emit('update:query', '')
}
function finish() {
  if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true })
  else field.value.blur()
  dismiss()
}
async function select(hit) {
  emit('select', hit)
  finish()
  field.value.blur() // Dismiss the touch keyboard even for inline search.
  await nextTick()
  // Type-to-search also works from below the map. Reveal it only if needed.
  const area = search.value?.parentElement
  const map = area?.querySelector('.history-surface') ?? area?.querySelector('.surface')
  if (!map) return
  const { top, height } = map.getBoundingClientRect()
  const center = top + height / 2
  if (height && (center < headerHeight() || center > window.innerHeight)) map.scrollIntoView({ block: 'center' })
}
async function pick(event) {
  if (event.isComposing) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    finish()
    return
  }
  const length = props.results.length
  if (!length || !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return
  event.preventDefault()
  if (event.key === 'Enter') return select(props.results[Math.max(0, cursor.value)])
  cursor.value = cursor.value < 0 ? (event.key === 'ArrowDown' ? 0 : length - 1)
    : (cursor.value + length + (event.key === 'ArrowDown' ? 1 : -1)) % length
  await nextTick()
  // Scroll only the popup, even when it is on top of a scrolled map.
  const popup = list.value, option = popup?.children[cursor.value]
  if (!option) return
  if (option.offsetTop < popup.scrollTop) popup.scrollTop = option.offsetTop
  else if (option.offsetTop + option.offsetHeight > popup.scrollTop + popup.clientHeight) {
    popup.scrollTop = option.offsetTop + option.offsetHeight - popup.clientHeight
  }
}
onMounted(() => {
  // The text box can shrink when nearby controls change, even without a window resize.
  if (typeof ResizeObserver !== 'undefined') {
    hintSize = new ResizeObserver(([entry]) => { shortHint.value = entry.contentRect.width < 190 })
    hintSize.observe(field.value)
  }
  window.addEventListener('keydown', type)
  window.addEventListener('resize', fit)
  window.addEventListener('scroll', fit)
  window.visualViewport?.addEventListener('resize', fit)
  window.visualViewport?.addEventListener('scroll', fit)
})
onBeforeUnmount(() => {
  hintSize?.disconnect()
  window.removeEventListener('keydown', type)
  window.removeEventListener('resize', fit)
  window.removeEventListener('scroll', fit)
  window.visualViewport?.removeEventListener('resize', fit)
  window.visualViewport?.removeEventListener('scroll', fit)
})
</script>

<template>
  <div ref="search" class="place-search">
    <div class="search-panel" :class="{ floating, beside }">
      <input ref="field" type="search" role="combobox" aria-label="Find a region or place" aria-autocomplete="list"
        :aria-expanded="!!(query.trim() && results.length)" :aria-controls="query.trim() && results.length ? listId : undefined"
        :aria-activedescendant="cursor >= 0 ? optionId(cursor) : undefined" :value="query" :placeholder="shortHint ? 'find a place…' : 'Find a region or place…'" title="Type anywhere on the map to search · ↑ ↓ to navigate · Enter to select"
        autocomplete="off" spellcheck="false" enterkeyhint="search" @focus="fit" @input="emit('update:query', $event.target.value)" @keydown="pick" @blur="dismiss" />
      <button v-if="query" class="clear" aria-label="Clear place search" type="button" tabindex="-1"
        @mousedown.prevent @click="emit('update:query', ''); field.focus({ preventScroll: true })">×</button>
      <div v-if="query.trim()" class="results">
        <div v-if="results.length" :id="listId" ref="list" class="options" role="listbox" aria-label="Place search results">
          <button v-for="(hit, i) in results" :id="optionId(i)" :key="i" :aria-selected="i === cursor" role="option" tabindex="-1"
            type="button" @mousedown.prevent @click="select(hit)">{{ hit.name }}<small v-if="hit.note"> · {{ hit.note }}</small></button>
        </div>
        <span v-else class="empty" role="status">no matching locations</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.place-search{position:relative;width:min(100%,22rem);height:2.5rem;font-size:.84rem}
.search-panel{position:relative}
/* Keep the input focusable for type-to-search without reserving a toolbar row. */
@container map-pane (width > 0px){
  .place-search:not(:focus-within){opacity:0;pointer-events:none}
  .place-search{position:absolute;inset:.5rem auto auto .5rem;max-width:calc(100% - 1rem);z-index:3}
}
.search-panel.floating{position:fixed;inset:calc(var(--offset, 0px) + var(--bar-height, 0px) + 4px) auto auto 1rem;width:min(calc(100% - 2rem),22rem);z-index:10}
input,button{box-sizing:border-box;font:inherit;color:#e4e9e7;background:#232e33;border:1px solid #58666b;border-radius:.28rem;padding:.3rem .5rem;min-width:0}
input{width:100%;height:2rem;padding-right:2.5rem}
input::-webkit-search-cancel-button{display:none}
.search-panel .clear{position:absolute;text-align:center;inset:0 0 0 auto;width:2.5rem;padding:0;border:none;background:none;font-size:1.35rem}
.options button{overflow-wrap:anywhere;white-space:normal}
.options small{color:#bac6ca;white-space:nowrap}
.results{position:absolute;inset:calc(100% + .2rem) 0 auto;z-index:2;background:#1a2226;border:1px solid #58666b;border-radius:.28rem;box-shadow:0 .2rem .55rem #0007}
.options{position:relative;display:grid;gap:2px;box-sizing:border-box;max-height:min(12rem,var(--room,24vh));overflow:auto;overscroll-behavior:contain;padding:2px}
button{text-align:left;cursor:pointer}
.options button[aria-selected=true]{background:#46515b;border-color:#ffe0a6}
.empty{display:block;padding:.3rem .5rem}
@container replay-view (width < 1000px){
  .place-search{width:100%;height:3rem}
  input,button{min-height:40px;font-size:1rem}
  .options{max-height:min(14rem,var(--room,32dvh))}
}
.search-panel.beside{width:min(39vw,22rem)}
.beside .results{inset:0 auto auto calc(100% + .5rem);width:min(54vw,30rem)}
@media (pointer:coarse){
  .place-search{height:3rem}
  .search-panel input,.search-panel .options button{min-height:40px;font-size:1rem}
}
</style>
