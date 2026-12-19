<script setup>
import { computed, ref, watch } from 'vue'
import Filter from '../components/Filter.vue'
import TrashIcon from './TrashIcon.vue'
import { metadata } from '../game-data.mjs'
import { gameIconUrl } from '../game-icon.mjs'
import { catalog } from './profiles.mjs'
import { dropPosition, focusControl, move, sorted, visibleRows } from './settings-order.mjs'

const props = defineProps({ profile: Object, activeName: String, drag: Object, categoryItems: Function })
const root = ref(null)
const active = ref(null)
const selected = computed(() => props.profile.filters[active.value])
const candidate = ref('')
const members = computed(() => visibleRows(selected.value.codes))
const available = computed(() => sorted(catalog.midline.filter(code => !selected.value.codes.includes(code))))
const picker = 'select[aria-label="crate to add to filter"]'
watch(() => props.profile, () => { active.value = null })
watch(selected, () => { candidate.value = '' })

function addFilter() {
  const filters = props.profile.filters
  if (filters.length >= 32) return
  filters.push({ name:`filter ${filters.length + 1}`, codes:[] })
  active.value = filters.length - 1
  focusControl(root, '[aria-label="filter name"]')
}
function closeFilter() {
  const index = active.value
  active.value = null
  focusControl(root, `[data-category="${index}"]`)
}
function addCandidate() {
  addMember(candidate.value)
  focusControl(root, picker)
}
function rename(input) {
  selected.value.name = input.value.trim().slice(0, 40) || selected.value.name
  input.value = selected.value.name
}
function deleteFilter() {
  if (!globalThis.confirm?.(`delete filter “${selected.value.name}” from profile “${props.activeName}”? this cannot be undone.`)) return
  const filters = props.profile.filters
  filters.splice(active.value, 1)
  const next = Math.min(active.value, filters.length - 1)
  active.value = null
  focusControl(root, `[data-category="${next}"]`, '.add-filter')
}
function moveFilter(index, to, boundary = false) {
  const filter = selected.value
  const filters = props.profile.filters
  if (!move(filters, index, to, boundary)) return
  const dest = boundary && index < to ? to - 1 : to
  if (filter) active.value = filters.indexOf(filter)
  focusControl(root, `[data-category="${dest}"]`)
}
function categoryOver(event, index) {
  const item = props.drag.item
  if (item?.from === 'category') props.drag.over(event, 'move', index)
  else if (item?.code && item.from !== 'filter' && !props.profile.filters[index].codes.includes(item.code)) {
    props.drag.over(event, 'copy')
    event.currentTarget.classList.add('receiving')
  }
}
function categoryDrop(event, index) {
  event.currentTarget.classList.remove('receiving')
  const item = props.drag.finish(event)
  if (!item) return
  if (item.from === 'category') moveFilter(item.index, dropPosition(event, index), true)
  else if (item.code && item.from !== 'filter') {
    active.value = index
    addMember(item.code)
  }
}
function addMember(code, boundary = selected.value.codes.length) {
  const list = selected.value.codes
  if (!catalog.midline.includes(code) || list.includes(code)) return
  list.splice(boundary, 0, code)
  candidate.value = ''
}
function accepts(item) {
  return item?.code && (item.from === 'filter' ? item.filter === selected.value : !selected.value.codes.includes(item.code))
}
function memberOver(event, index) {
  const item = props.drag.item
  if (accepts(item)) props.drag.over(event, item.from === 'filter' ? 'move' : 'copy', index)
}
function memberDrop(event, index) {
  const item = props.drag.finish(event)
  if (!accepts(item)) return
  const list = selected.value.codes
  const boundary = index === undefined ? list.length : dropPosition(event, index)
  if (item.from === 'filter') move(list, list.indexOf(item.code), boundary, true)
  else addMember(item.code, boundary)
}
function focusMember(index, action = '') {
  focusControl(root, `[data-filter-index="${index}"]${action}`, picker)
}
function moveMember(index, to) {
  if (move(selected.value.codes, index, to)) focusMember(to)
}
function removeMember(index, before, after) {
  selected.value.codes.splice(index, 1)
  focusMember(after === undefined ? before : after - 1, ' .remove-member')
}
</script>

<template>
  <div ref="root" class="filter-editor">
    <Filter class="stockpile-filter" text="everything" :editing="true" inert :items="categoryItems(profile.order.filter(Boolean))" />
    <template v-for="(filter, index) in profile.filters" :key="index">
      <Filter class="stockpile-filter" :text="filter.name" :items="categoryItems(filter.codes)" :editing="true" draggable="true"
        :data-category="index" :aria-label="`edit filter ${filter.name}`" :aria-expanded="active === index"
        @click="active = active === index ? null : index" @keydown.alt.up.prevent="moveFilter(index, index - 1)" @keydown.alt.down.prevent="moveFilter(index, index + 1)"
        @dragstart="drag.start($event, { from:'category', index })" @dragend="drag.end" @dragover="categoryOver($event, index)"
        @dragleave="drag.leave($event); $event.currentTarget.classList.remove('receiving')" @drop="categoryDrop($event, index)" />
      <div v-if="active === index" class="filter-edit" @keydown.esc.stop="closeFilter">
        <div class="filter-actions">
          <input :value="filter.name" maxlength="40" aria-label="filter name" @change="rename($event.target)"
            @keydown.enter.prevent="$event.target.blur()" @keydown.esc.stop.prevent="$event.target.value = filter.name; $event.target.blur()">
          <button type="button" aria-label="delete filter" title="delete filter" @click="deleteFilter"><TrashIcon /></button>
        </div>
        <div class="filter-actions">
          <select v-model="candidate" aria-label="crate to add to filter">
            <option value="">{{ available.length ? 'add crate…' : 'no matches' }}</option>
            <option v-for="code in available" :key="code" :value="code">{{ metadata[code].displayName }}</option>
          </select>
          <button type="button" :disabled="!candidate" aria-label="add to filter" @click="addCandidate">+</button>
        </div>
        <div class="filter-items" @dragover="memberOver($event)" @drop="memberDrop($event)">
          <div v-for="{ code, index: i, before, after } in members" :key="code" :data-filter-index="i" class="filter-item" draggable="true" tabindex="0"
            @dragstart="drag.start($event, { from:'filter', code, filter })" @dragend="drag.end" @dragover="memberOver($event, i)" @dragleave="drag.leave" @drop="memberDrop($event, i)"
            @keydown.alt.up.prevent="moveMember(i, before)" @keydown.alt.down.prevent="moveMember(i, after)">
            <img :src="gameIconUrl(code)" alt="" width="22" height="22" draggable="false">
            <span class="filter-name" :title="metadata[code].displayName">{{ metadata[code].displayName }}</span>
            <button type="button" class="remove-member" :aria-label="`remove ${code} from filter`" @click="removeMember(i, before, after)"><TrashIcon /></button>
          </div>
          <small v-if="!members.length">drop crates here</small>
        </div>
      </div>
    </template>
    <div class="add-actions">
      <button type="button" class="add-filter" :disabled="profile.filters.length >= 32" @click="addFilter">+ filter</button>
      <slot />
    </div>
  </div>
</template>

<style scoped>
.filter-editor { width: 100%; }
.stockpile-filter[draggable] { cursor: grab; width: 100%; }
.stockpile-filter[aria-expanded=true], .stockpile-filter.receiving { color: #fff; background: #333; opacity: 1; }
[data-drop-edge=y-before] { box-shadow: inset 0 2px #aaa; }
[data-drop-edge=y-after] { box-shadow: inset 0 -2px #aaa; }
.filter-edit { display: grid; gap: 4px; background: #191919; padding: 5px 3px; font-size: 13px; }
.filter-actions, .filter-item { display: flex; align-items: center; gap: 3px; min-width: 0; }
input, select { font: inherit; background: #222; color: #ddd; border: 1px solid #444; padding: 3px; width: 100%; box-sizing: border-box; min-width: 0; }
.filter-edit button, .add-filter { color: #bbb; font: inherit; background: none; padding: 0; border: 0; cursor: pointer; }
.filter-actions button, .filter-item .remove-member { font-size: 18px; min-width: 24px; min-height: 26px; }
.filter-editor button:disabled { opacity: .4; }
.filter-items { display: grid; max-height: min(32vh, 16rem); overflow-y: auto; }
.filter-item { cursor: grab; background: #111; }
.filter-item:is(:hover, :focus-within) { background: #333; color: white; }
.filter-name { flex: 1; overflow-wrap: anywhere; font-size: 12px; }
.add-actions { display: flex; flex-direction: column; align-items: flex-start; gap: 5px; width: 100%; margin-top: 12px; }
.add-filter { font-size: 15px; }
@container report (width < 560px) {
  .filter-editor { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
  .filter-editor .stockpile-filter { width: auto; min-height: 40px; padding-inline: 5px; }
  .filter-editor .stockpile-filter:not([aria-expanded=true]) { background: #2e2e2e; border-radius: 4px; }
  .filter-edit { width: 100%; }
  .filter-items { max-height: 30dvh; }
  .filter-edit :is(input, select, button), .add-filter { min-height: 40px; font-size: 16px; }
  .filter-edit button, .filter-edit .remove-member { min-width: 40px; min-height: 40px; }
}
</style>
