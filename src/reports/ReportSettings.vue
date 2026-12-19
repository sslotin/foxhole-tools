<script setup>
import { computed, provide, ref, watch } from 'vue'
import InventoryReport from '../components/InventoryReport.vue'
import StockpileReport from '../components/StockpileReport.vue'
import { catalog } from './profiles.mjs'
import FrontlineSettingsItem from './FrontlineSettingsItem.vue'
import FrontlineStat from './FrontlineStat.vue'
import MidlineSettingsRow from './MidlineSettingsRow.vue'
import MidlineFilters from './MidlineFilters.vue'
import TrashIcon from './TrashIcon.vue'
import { dropPosition, focusControl, move, settingsDrag, settleRows, sorted, visibleRows } from './settings-order.mjs'

const props = defineProps({ mode: String, profile: Object, activeName: String, counts: Object, targetShirts: Number, activeReport: Object, referenceReport: Object })
const frontline = computed(() => props.mode === 'frontline')
const editor = ref(null)
const drag = settingsDrag(editor)
const expanded = ref(null)
// Each row tracks its own boolean. Reading the active key in these slots would
// redraw both the listed and unlisted catalog on every hover or focus change.
const isExpanded = key => expanded.value === key
function expand(code) {
  if (!drag.item) expanded.value = code
}
function close(code) {
  if (isExpanded(code)) expanded.value = null
}
const inventory = computed(() => props.activeReport ?? {
  items: Object.fromEntries(Object.entries(props.counts ?? {}).map(([code, count]) => [code, { count }]))
})
// Reports take a snapshot of the scans on mount, not on profile edits.
const scanKey = computed(() => [inventory.value, props.referenceReport])
provide('settings', {
  get warden() { return props.profile.warden },
  get hiddenItems() { return props.profile.hiddenItems },
  get hiddenCrates() { return props.profile.hiddenCrates },
  get targetShirts() { return props.targetShirts ?? props.profile.targetShirts },
  get targetShirtCrates() { return props.profile.targetShirtCrates },
})
// Keep the native drag source mounted (but hidden) until dragend. Only the
// destination gets a preview row; existing drop indices stay in profile space.
const unlisting = computed(() => drag.preview?.from === 'order' ? drag.preview.code : undefined)
const listing = computed(() => drag.preview?.from === 'unlisted' ? drag.preview.code : undefined)
const unlisted = computed(() => sorted(catalog[props.mode].filter(code => code === unlisting.value || !props.profile.order.includes(code))))
const visibleOrder = computed(() => {
  const rows = visibleRows(props.profile.order)
  if (listing.value) {
    const index = drag.preview.boundary
    rows.splice(index, 0, { code: listing.value, index, preview: true })
  }
  return rows
})
// Empty frontline columns keep their stat slot and remain available as drop targets.
const frontlineGroups = computed(() => {
  const groups = [{ column: 0, items: [] }]
  for (const row of visibleOrder.value) {
    if (row.code === null) {
      groups.at(-1).end = row.index
      groups.push({ column: groups.length, items: [] })
    } else groups.at(-1).items.push(row)
  }
  groups.at(-1).end = props.profile.order.length
  return groups
})
watch(() => props.profile, () => {
  expanded.value = null
  drag.end()
  if (editor.value?.getBoundingClientRect().top < 0) editor.value.scrollIntoView()
}, { flush:'post' })

function begin(event, value) {
  expanded.value = null
  drag.start(event, value)
}
function orderOver(event, index, row = false) {
  const item = drag.item
  if (!item || item.from === 'filter' || item.from === 'category') return
  const boundary = row ? dropPosition(event, index) : index
  if (item.from === 'unlisted') {
    drag.over(event, 'move')
    drag.previewAt(event.currentTarget.closest('.frontline-group, .listed-rows, .divider'), boundary)
    return
  }
  const same = item.from === 'order' && (boundary === item.index || boundary === item.index + 1)
  drag.over(event, item.from === 'separator' ? 'copy' : 'move', same || !row ? undefined : index, boundary)
  if (same) drag.clearEdge()
}
function orderSource({ code, index }) {
  return code === null ? (props.profile.order[index] === null ? index : -1) : props.profile.order.indexOf(code)
}
function addToOrder(code, index) {
  if (code !== null && props.profile.order.includes(code)) return false
  props.profile.order.splice(index, 0, code)
  return true
}
function orderDrop(event, index, row = false) {
  if (!drag.item) return
  // Read the pointer before removing the preview gap from the target.
  const boundary = row ? dropPosition(event, index) : index
  settleRows(editor.value, drag.item.code)
  const item = drag.finish(event)
  if (item.from === 'order') move(props.profile.order, orderSource(item), boundary, true)
  if (item.from === 'unlisted') addToOrder(item.code, boundary)
  if (item.from === 'separator') addToOrder(null, boundary)
}
function unlistOver(event) {
  if (drag.item?.from !== 'order') return
  drag.over(event, 'move')
  if (drag.item.code) drag.previewAt(event.currentTarget)
}
function unlistDrop(event) {
  if (drag.item?.from !== 'order') return
  settleRows(editor.value, drag.item.code)
  const index = orderSource(drag.finish(event))
  if (index !== -1) props.profile.order.splice(index, 1)
}
function focusOrder(index) {
  expanded.value = props.profile.order[index] ?? null
  focusControl(editor, `[data-order-index="${index}"] :is(.item,.line,.grip)`, '.unlisted-rows :is(.item,.line)')
}
function moveOrder(index, to) {
  if (move(props.profile.order, index, to)) focusOrder(to)
}
function appendOrder(code) {
  const index = props.profile.order.length
  if (addToOrder(code, index)) focusOrder(index)
}
function unlist(index, before, after) {
  const order = props.profile.order
  order.splice(index, 1)
  if (frontline.value) {
    const next = order.findIndex((code, i) => i >= index && code !== null)
    focusOrder(next === -1 ? order.findLastIndex(Boolean) : next)
  } else focusOrder(after === undefined ? before : after - 1)
}
</script>

<template>
  <div ref="editor" class="report-settings" :class="{ frontline }">
    <InventoryReport v-if="frontline" :key="scanKey" :active-report="inventory" :reference-report="referenceReport"
      :profile="profile" class="frontline-grid" v-slot="{ stats, context }">
      <div v-for="{ column, end, items } in frontlineGroups" :key="column" class="section frontline-group"
        @dragover="orderOver($event, end)" @drop="orderDrop($event, end)">
        <FrontlineStat v-if="stats[column]" :stat="stats[column]" :column="column" :context="context" editing
          :is-expanded="isExpanded" @expand="expand(column)" @close="close(column)" />
        <FrontlineSettingsItem v-for="{ code, index, before, after, preview } in items" :key="code" :code="code" :profile="profile" :context="context"
          :is-expanded="isExpanded" @expand="expand(code)" @close="close(code)" @remove="unlist(index, before, after)"
          v-show="code !== unlisting" :class="{ preview }" :data-order-index="preview ? undefined : index"
          @drag-item="begin($event, { from:'order', code, index })" @dragend="drag.end"
          @keydown.alt.up.prevent="moveOrder(index, before)" @keydown.alt.down.prevent="moveOrder(index, after)"
          @dragover="orderOver($event, index, !preview)" @dragleave="drag.leave" @drop="orderDrop($event, index, !preview)" />
        <div v-if="items.every(item => item.code === unlisting)" class="empty-group">empty column</div>
      </div>
      <div class="divider" @dragover="orderOver($event, profile.order.length)" @drop="orderDrop($event, profile.order.length)"></div>
      <div class="unlisted-rows" @dragover="unlistOver" @drop="unlistDrop">
        <h3 class="unlisted-heading">unlisted items</h3>
        <FrontlineSettingsItem v-for="code in unlisted" :key="code" :code="code" :profile="profile" :context="context"
          v-show="code !== listing" :class="{ preview: code === unlisting }" unlisted @list="appendOrder(code)" @drag-item="begin($event, { from:'unlisted', code })" @dragend="drag.end" />
        <small v-if="!unlisted.length">no unlisted items</small>
      </div>
    </InventoryReport>
    <StockpileReport v-else :profile="profile" configuring>
      <template #tools="{ categoryItems }">
        <MidlineFilters :profile="profile" :active-name="activeName" :drag="drag" :category-items="categoryItems">
          <button type="button" class="add-separator" draggable="true" @dragstart="begin($event, { from:'separator' })" @dragend="drag.end" @click="appendOrder(null)">+ separator</button>
        </MidlineFilters>
      </template>
      <template #crates>
        <div class="listed-rows">
          <template v-for="{ code, index, before, after, preview } in visibleOrder" :key="code ?? `separator-${index}`">
            <MidlineSettingsRow v-if="code" :code="code" :profile="profile"
              v-show="code !== unlisting" :class="{ preview }" :data-order-index="preview ? undefined : index"
              :is-expanded="isExpanded" @expand="expand(code)" @close="close(code)" @remove="unlist(index, before, after)"
              @drag-item="begin($event, { from:'order', code, index })" @dragend="drag.end"
              @keydown.alt.up.prevent="moveOrder(index, before)" @keydown.alt.down.prevent="moveOrder(index, after)"
              @dragover="orderOver($event, index, !preview)" @dragleave="drag.leave" @drop="orderDrop($event, index, !preview)" />
            <div v-else class="editor-row separator" :data-order-index="index" @dragover="orderOver($event, index, !preview)" @dragleave="drag.leave" @drop="orderDrop($event, index, !preview)"
              @keydown.alt.up.prevent="moveOrder(index, before)" @keydown.alt.down.prevent="moveOrder(index, after)">
              <span class="grip" draggable="true" tabindex="0" @dragstart="begin($event, { from:'order', code, index })" @dragend="drag.end">separator</span>
              <button type="button" aria-label="remove separator" @click="unlist(index, before, after)"><TrashIcon /></button>
            </div>
          </template>
          <div class="drop-zone" @dragover="orderOver($event, profile.order.length)" @drop="orderDrop($event, profile.order.length)">{{ !visibleOrder.length ? 'no listed crates' : '' }}</div>
        </div>
        <div class="unlisted-rows" @dragover="unlistOver" @drop="unlistDrop">
          <h3 class="unlisted-heading">unlisted items</h3>
          <MidlineSettingsRow v-for="code in unlisted" :key="code" :code="code" :profile="profile" unlisted
            v-show="code !== listing" :class="{ preview: code === unlisting }" @list="appendOrder(code)" @drag-item="begin($event, { from:'unlisted', code })" @dragend="drag.end" />
          <small v-if="!unlisted.length">no unlisted items</small>
        </div>
      </template>
    </StockpileReport>
  </div>
</template>

<style scoped>
.report-settings { min-width: 0; --gap: 44px; }
.report-settings.frontline { --gap: 56px; }
.preview { opacity: .6; outline: 1px dashed #aaa; }
.unlisted-heading { width: 100%; margin-block: .5rem; font-size: .95rem; }
small { color: #aaa; }
.divider { width: 100%; margin-top: 1.25rem; border-top: 2px solid #666; }
.frontline .unlisted-rows { width: 100%; display: flex; flex-wrap: wrap; justify-content: center; align-items: flex-start; }
.frontline .unlisted-rows .frontline-tile { margin: 0 3px; }
.empty-group { padding: .8rem; color: #aaa; font-size: .8rem; border: 1px dashed #555; }
.stockpile-report .unlisted-rows { margin-top: 14px; border-top: 1px solid #666; }
.add-separator, .separator button { padding: 0; background: none; border: 0; font-size: 15px; color: #bbb; }
.add-separator { display: block; cursor: grab; }
.separator { display: grid; grid-template-columns: 1fr 24px; align-items: center; min-height: 20px; font-size: 11px; color: #999; }
/* A section's 20px bottom margin already includes its last row's 3px gap. */
.crate-editor + .separator { margin-top: -3px; }
.separator .grip { display: flex; align-items: center; gap: 8px; cursor: grab; user-select: none; }
.separator .grip::before, .separator .grip::after { content: ''; flex: 1; border-top: 1px dashed #444; }
.separator button { cursor: pointer; }
.drop-zone { min-height: 18px; font-size: 14px; color: #aaa; }

/* The gap is part of the row, so moving over it won't cancel the drop. */
.dragging [data-order-index]::before, .dragging [data-order-index]::after {
  content: ''; display: block; height: 0; grid-column: 1 / -1;
}
.dragging [data-drop-edge="y-before"]::before, .dragging [data-drop-edge="y-after"]::after { height: var(--gap); }
[data-drop-edge="y-before"] { box-shadow: inset 0 2px #aaa; }
[data-drop-edge="y-after"] { box-shadow: inset 0 -2px #aaa; }
@media (prefers-reduced-motion: no-preference) {
  .dragging [data-order-index]::before, .dragging [data-order-index]::after { transition: height 160ms ease-out; }
}
@media (pointer: coarse) {
  .separator { grid-template-columns: 1fr 40px; }
  .separator button, .add-separator { min-height: 40px; }
}
@container report (max-width: 520px) {
  .report-settings :is(input:not([type="checkbox"]), textarea, select) { min-width: 0; max-width: 100%; min-height: 44px; font-size: 16px; }
  .report-settings button { min-width: 44px; min-height: 44px; }
}
</style>
