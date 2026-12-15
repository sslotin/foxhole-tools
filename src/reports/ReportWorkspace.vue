<script setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, provide, reactive, ref, watch } from 'vue'
import InventoryReport from '../components/InventoryReport.vue'
import FactionLogo from '../site/FactionLogo.vue'
import { metadata } from '../game-data.mjs'
import { browserStorage, MAX_SCANS } from '../components/scan-history.mjs'
import { openSnapshot, reportSnapshot } from './shared-view.mjs'
import StockpileReport from '../components/StockpileReport.vue'
import ScanRail from './ScanRail.vue'
import ReportSettings from './ReportSettings.vue'
import { catalog, loadProfiles, normalizeProfile, saveProfiles } from './profiles.mjs'
import { knownScope, previousScan, stockpileReplacements } from './selection.mjs'
import { DEFAULT_AUTOFILL, planQuantities } from './quantities.mjs'

const props = defineProps({ mode: { type: String, required: true }, scans: { type: Array, default: () => [] }, currentId: String, replacedId: String, pasteRevision: Number, repeat: Object, draft: Object, sharedState: Object, snapshot: Object })
const emit = defineEmits(['delete', 'suspend'])
const legacy = inject('settings', undefined)
const shared = computed(() => !!props.sharedState || !!props.snapshot)
const unsaved = !shared.value && props.draft?.unsavedProfiles
const profileUnsaved = ref(!!unsaved)
const frontline = computed(() => props.mode === 'frontline')
const store = reactive(unsaved || (shared.value ? loadProfiles(props.mode) : loadProfiles(props.mode, browserStorage(), legacy)))
// App keys each public workspace by link ID, keeping its entire lifetime isolated.
const opened = props.snapshot && openSnapshot(props.mode, props.snapshot, store)
const profiles = computed(() => store[store.faction])
let profileBaseline = unsaved ? props.draft.profileBaseline : JSON.stringify(store)
const profileConflict = ref(false)
const restored = computed(() => props.sharedState?.state ?? {})
const temporary = ref(normalizeProfile(props.mode, restored.value.profile))
const activeEntry = computed(() => profiles.value.entries.find(entry => entry.id === profiles.value.active) ?? profiles.value.entries[0])
const locked = computed(() => !props.sharedState && activeEntry.value.id === 'default')
// Dimming, filtering and shirt sliders are view preferences, not layout edits.
const reportView = computed(() => props.sharedState ? temporary.value : activeEntry.value.view ?? activeEntry.value.profile)
const profile = computed(() => {
  if (props.sharedState) return temporary.value
  const { profile, view } = activeEntry.value
  return view ? { ...profile, ...view } : profile
})
function persistProfiles() {
  if (shared.value) return
  const result = profileBaseline ? saveProfiles(props.mode, browserStorage(), store, profileBaseline, legacy) : 'conflict'
  profileConflict.value = result === 'conflict'
  profileUnsaved.value = result !== true
  if (!profileUnsaved.value) profileBaseline = JSON.stringify(store)
}
watch(store, persistProfiles)
const factionHint = ref(false)
let hintTimer
function clearHint() {
  clearTimeout(hintTimer)
  factionHint.value = false
}
function suggestFaction({ items, isStockpile }) {
  clearHint()
  // Count the entire export, not just listed items. Base scans contain loose
  // units; stockpile crate rows are already denominated in crates.
  const totals = [0, 0]
  for (const [key, { count }] of Object.entries(items)) {
    if (!count || (isStockpile && !key.endsWith('-crated'))) continue
    const item = metadata[isStockpile ? key.slice(0, -7) : key]
    if (typeof item?.warden !== 'boolean') continue
    if (isStockpile || item.quantityPerCrate > 0) totals[+item.warden] += isStockpile ? count : count / item.quantityPerCrate
  }
  const selected = +profile.value.warden
  // Equal fractional totals may differ in their final rounding bits.
  if (totals[1 - selected] - totals[selected] <= 1e-9) return
  factionHint.value = true
  hintTimer = setTimeout(clearHint, 5000)
}
onBeforeUnmount(clearHint)
function switchFaction() {
  clearHint()
  if (!props.sharedState) store.faction = profile.value.warden ? 'colonial' : 'warden'
  else profile.value.warden = !profile.value.warden
}

const settings = reactive({
  configure: false,
  get warden() { return profile.value.warden },
  // Use the deployed scan-based starting target without saving a preference on paste.
  get targetShirts() {
    const base = profile.value.targetShirts
    return frontline.value && locked.value ? activeEntry.value.shirts ?? Math.max(base, Math.min(10000, target.value?.report.items.SoldierSupplies?.count ?? 0)) : base
  },
  set targetShirts(value) {
    // The per-report slider is still usable without editing the built-in profile.
    if (frontline.value && locked.value) activeEntry.value.shirts = value
    else profile.value.targetShirts = value
  },
  get targetShirtCrates() { return profile.value.targetShirtCrates },
  set targetShirtCrates(value) { reportView.value.targetShirtCrates = value },
  get hiddenItems() { return profile.value.hiddenItems },
  set hiddenItems(value) { reportView.value.hiddenItems = value },
  get hiddenCrates() { return profile.value.hiddenCrates },
  set hiddenCrates(value) { reportView.value.hiddenCrates = value },
})
provide('settings', settings)

const editing = ref(!!props.snapshot?.editing && !locked.value)
let reportScroll = 0
watch(locked, value => { if (value && editing.value) toggleSettings() })
async function toggleSettings() {
  if (locked.value && !editing.value) return
  // Return to the scan after scrolling through the full unfiltered catalog.
  if (!editing.value) reportScroll = window.scrollY
  editing.value = !editing.value
  await nextTick()
  if (!editing.value) window.scrollTo(0, reportScroll)
}
const railHeight = ref(0)
const stockpileHeaderHeight = ref(0)
provide('stockpileHeaderHeight', stockpileHeaderHeight)
const toolbar = ref(null)
const factionTarget = ref(null)
onMounted(() => {
  toolbar.value = document.querySelector('#report-toolbar')
  factionTarget.value = document.querySelector('#report-faction')
})
const profileNames = computed(() => new Set(profiles.value.entries.map(entry => entry.name.toLowerCase())))
const nextNumber = computed(() => {
  let n = profiles.value.next
  while (profileNames.value.has(`custom #${n}`)) n++
  return n
})
const canCreate = computed(() => profiles.value.entries.length < 25 && nextNumber.value <= 9999999)
function newProfile() {
  if (!canCreate.value) return
  const n = nextNumber.value
  profiles.value.next = n + 1
  const id = `custom-${n}`
  profiles.value.entries.push({ id, name: `custom #${n}`, profile: renderedProfile() })
  profiles.value.active = id
  if (!editing.value) toggleSettings()
}
function rename(name) {
  name = name.trim().slice(0, 40)
  if (profiles.value.active === 'default' || !name) return
  if (name.toLowerCase() !== activeEntry.value.name.toLowerCase() && profileNames.value.has(name.toLowerCase())) return
  activeEntry.value.name = name
}
function finishName(input, cancel = false) {
  if (!cancel) rename(input.value)
  input.value = activeEntry.value.name
  input.blur()
}
function deleteProfile() {
  if (profiles.value.active === 'default' || !globalThis.confirm?.(`delete the ${props.mode} profile “${activeEntry.value.name}” and all its settings? this cannot be undone.`)) return
  profiles.value.entries.splice(profiles.value.entries.indexOf(activeEntry.value), 1)
  profiles.value.active = 'default'
}
const scansHere = computed(() => {
  const scans = props.sharedState?.scans ?? props.scans
  const rows = scans.filter(scan => scan?.report && scan.report.isStockpile === !frontline.value)
  if (!opened) return rows
  return [...opened.scans, ...rows.map(scan => ({ ...scan, id: `local:${scan.id}` }))]
})
const scansById = computed(() => new Map(scansHere.value.map(scan => [scan.id, scan])))
const targetIds = ref([])
const sourceIds = ref([])
let automaticReference = false
const target = computed(() => scansById.value.get(targetIds.value[0]))
const reference = computed(() => scansById.value.get(sourceIds.value[0]))
const selectedIds = computed(() => [...targetIds.value, ...sourceIds.value])
const selected = computed(() => selectedIds.value.map(id => scansById.value.get(id)).filter(Boolean))
const notice = ref('')
const unverified = computed(() => !frontline.value && selected.value.length > 1 && selected.value.some(scan => !knownScope(scan)))
const focusedId = ref(null)
function removeScan(scan) {
  if (!scan || shared.value) return
  const group = Array.isArray(scan)
  const site = group && scan[0].report
  const message = group ? `delete all ${scan.length} scans of ${[site.stockpileType, site.stockpileName].filter(Boolean).join(' · ')} at ${site.subhex} from local history?`
    : 'delete this scan from local history?'
  if (!globalThis.confirm?.(message)) return
  emit('delete', group ? scan.map(s => s.id) : scan.id)
}
const shoppingList = reactive({})
const autofillCount = ref(DEFAULT_AUTOFILL)
const transfer = ref(false)
provide('workspaceShoppingList', shoppingList)
provide('workspaceAutofillCount', autofillCount)
const submissions = computed(() => selected.value.map(scan => ({ report: scan.report, time: new Date(scan.savedAt), scan })))
const targetStockpiles = computed(() => targetIds.value.map((_, i) => i))
const sourceStockpiles = computed(() => sourceIds.value.map((_, i) => targetIds.value.length + i))
provide('submissions', submissions)
provide('targetStockpiles', targetStockpiles)
provide('sourceStockpiles', sourceStockpiles)

function clearSelection() {
  transfer.value = false
  targetIds.value = []
  sourceIds.value = []
  automaticReference = false
  notice.value = ''
  for (const code of Object.keys(shoppingList)) delete shoppingList[code]
}
function unselect(ids) {
  targetIds.value = targetIds.value.filter(id => !ids.includes(id))
  sourceIds.value = sourceIds.value.filter(id => !ids.includes(id))
}
function setStockpileRole(scan, asSource, replacements = []) {
  unselect([scan.id, ...replacements])
  const ids = asSource ? sourceIds : targetIds
  ids.value = [...ids.value, scan.id]
}
function select(scan, asSource = false, auto = false) {
  focusedId.value = scan.id
  notice.value = ''
  const ids = asSource ? sourceIds : targetIds
  if (frontline.value && asSource && target.value?.id !== scan.id) automaticReference = false
  if (ids.value.includes(scan.id)) {
    if (!auto) {
      unselect([scan.id])
      if (!selected.value.length) clearSelection()
      else if (frontline.value && !target.value) sourceIds.value = []
    }
    return
  }
  if (frontline.value) {
    if (asSource) {
      if (!target.value) notice.value = 'choose a target first.'
      else if (target.value.id !== scan.id) sourceIds.value = [scan.id]
    } else {
      targetIds.value = [scan.id]
      const previous = previousScan(scansHere.value, scan)
      sourceIds.value = previous ? [previous.id] : []
      automaticReference = !!previous
    }
    return
  }
  const replacements = stockpileReplacements(scan, selected.value)
  if (!replacements) {
    // Never discard a shopping list on a click across known wars or shards.
    if (!auto) return
    clearSelection()
    setStockpileRole(scan, false)
  } else if (auto && replacements.length) {
    // A rescan updates the selected stockpile without changing its role or order.
    for (const group of [targetIds, sourceIds]) group.value = group.value.map(id => replacements.includes(id) ? scan.id : id)
  } else if (!auto || !sourceIds.value.includes(scan.id)) {
    setStockpileRole(scan, asSource, replacements)
  }
}

// A retry can adopt an identical CSV saved by another tab. Translate the ID
// before checking for evictions, both in the live plan and a suspended draft.
const savedId = id => id === props.replacedId ? props.currentId : id
function restore(state) {
  clearSelection()
  if (props.sharedState) temporary.value = normalizeProfile(props.mode, state.profile)
  let separated = false
  for (const [asSource, ids] of [[false, state.targetIds], [true, state.sourceIds]]) {
    for (const id of Array.isArray(ids) ? ids.slice(0, MAX_SCANS).map(savedId) : []) {
      const scan = scansById.value.get(id)
      if (!scan || selected.value.includes(scan)) continue
      if (frontline.value) {
        if (asSource && !reference.value && target.value) {
          automaticReference = !shared.value && !!state.automaticReference
          if (!automaticReference || previousScan(scansHere.value, target.value)?.id === id) sourceIds.value = [id]
        }
        if (!asSource && !target.value) targetIds.value = [id]
      } else {
        if (stockpileReplacements(scan, selected.value)?.length === 0) setStockpileRole(scan, asSource)
        else if (!shared.value) separated = true
      }
    }
  }
  if (frontline.value) return
  const plan = planQuantities(state, catalog.midline)
  if (separated) notice.value = 'updated scan labels separated this selection. the previous shopping list was cleared.'
  else if (selected.value.length) Object.assign(shoppingList, plan.shoppingList)
  autofillCount.value = plan.autofillCount
  // A draft whose last scan has disappeared must not hide every row of the next plan.
  transfer.value = !separated && selected.value.length > 0 && !!state.transfer
}
watch(() => props.sharedState, state => { if (state) restore(restored.value) }, { immediate: true })
if (opened) restore(opened.state)
else if (!shared.value && props.draft) restore(props.draft)
onBeforeUnmount(() => {
  // Keep failed writes in this tab only, never in the exported selection.
  if (!shared.value) emit('suspend', { mode:props.mode, pasteRevision:props.pasteRevision, ...selectionState(),
    ...(automaticReference && { automaticReference }),
    ...(profileUnsaved.value && { unsavedProfiles:store, profileBaseline }) })
})
function revalidateSelection(byId) {
  const missing = selectedIds.value.filter(id => !byId.has(id))
  if (missing.length) {
    unselect(missing)
    if (!selected.value.length) { clearSelection(); return }
  }
  if (frontline.value) {
    if (!target.value || (automaticReference && previousScan(scansHere.value, target.value)?.id !== reference.value?.id)) sourceIds.value = []
  } else if (selected.value.some(scan => stockpileReplacements(scan, selected.value)?.length !== 0)) {
    const keep = selected.value.find(scan => scan.id === focusedId.value) ?? selected.value[0]
    clearSelection()
    if (keep) setStockpileRole(keep, false)
    notice.value = 'updated scan labels separated this selection. the previous shopping list was cleared.'
  }
}
watch([scansById, () => props.currentId, () => props.pasteRevision], ([byId, id, revision], [previousScans, previousId, previousRevision]) => {
  // A single paste can evict a selected scan; revalidate before opening the new scan.
  if (previousScans && byId !== previousScans) {
    if (props.replacedId && revision !== previousRevision && byId.has(id)) {
      for (const ids of [targetIds, sourceIds]) ids.value = ids.value.map(savedId)
    }
    revalidateSelection(byId)
  }
  if (!previousScans && props.draft && props.draft.pasteRevision === revision) return
  if (shared.value || (previousScans && id === previousId && revision === previousRevision)) return
  const scan = byId.get(id)
  if (scan) {
    editing.value = false
    select(scan, false, true)
    if (revision && revision !== previousRevision) suggestFaction(scan.report)
  }
}, { immediate: true })

function renderedProfile() {
  return normalizeProfile(props.mode, { ...profile.value, targetShirts: settings.targetShirts })
}
function shareState() {
  const scans = selected.value.map(({ id, savedAt, exportedAt, report, war, shard }) => ({
    id, savedAt, exportedAt: exportedAt ?? null,
    report: { hex: report.hex, subhex: report.subhex, stockpileType: report.stockpileType, stockpileName: report.stockpileName,
      coords: report.coords, isStockpile: report.isStockpile,
      items: Object.fromEntries(Object.entries(report.items).map(([code, {count}]) => [code, { count }])) },
    ...(war && { war }), ...(shard && { shard }),
  }))
  return { scans, state: { ...selectionState(), profile: renderedProfile() } }
}
function selectionState() {
  return {
    targetIds: [...targetIds.value], sourceIds: [...sourceIds.value],
    ...(unverified.value && { unverified: true }),
    ...(!frontline.value && { ...planQuantities({shoppingList, autofillCount:autofillCount.value}, catalog.midline), transfer: transfer.value }),
  }
}
function shareView() {
  return reportSnapshot(props.mode, scansHere.value, selectionState(), renderedProfile(), activeEntry.value.name, editing.value)
}
defineExpose({ selectedIds, shareState, shareView })
</script>

<template>
  <div class="report-workspace" :data-mode="mode" :class="{ editing }" :style="{ '--counts-height': `${stockpileHeaderHeight}px` }">
    <Teleport :to="toolbar ?? 'body'" :disabled="!toolbar">
      <div class="report-toolbar" :class="{ frontline }" aria-label="report toolbar">
        <template v-if="!sharedState">
          <div class="profile-picker" :class="{ renaming: editing }">
            <select v-model="profiles.active" aria-label="report profile" :title="activeEntry.name">
              <option v-for="entry in profiles.entries" :key="entry.id" :value="entry.id">{{ entry.name }}</option>
            </select>
            <input v-if="editing && !locked" :key="`${store.faction}:${activeEntry.id}`" :value="activeEntry.name" maxlength="40"
              aria-label="profile name" autocomplete="off" spellcheck="false" @focus="$event.target.select()" @change="finishName($event.target)"
              @keydown.enter.prevent="finishName($event.target)" @keydown.esc.prevent="finishName($event.target, true)">
          </div>
          <button type="button" class="profile-icon fork" aria-label="fork profile" :title="`fork ${activeEntry.name}`" :disabled="!canCreate" @click="newProfile">+</button>
            <button v-if="editing && !locked" type="button" class="profile-icon delete-profile" aria-label="delete profile" :title="`delete ${activeEntry.name}`" @click="deleteProfile">×</button>
            <button type="button" class="profile-icon gear" :disabled="locked" :aria-pressed="editing" :aria-label="editing ? 'done' : 'settings'"
              :title="locked ? 'default is read-only. use + to make an editable copy' : editing ? 'done' : `edit ${activeEntry.name}`" @click="toggleSettings">
              <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">
                <path v-if="editing" d="m4 12 5 5L20 6" />
                <g v-else><path d="M10 2h4l.6 2.5 2 .9 2.3-1.3 2.8 3-1.4 2.2.7 1.8 2 .6v3.5l-2.6.6-1 1.7 1 2.1-3 2.2-2-1.5-2 .5-.8 2.2H9l-.6-2.6-1.8-.9-2.4 1-2.3-3 1.6-2.1-.6-1.9-2-.6V9.5L3.5 9l1-1.7-1-2 3-2.4 2.1 1.4Z" /><circle cx="12" cy="12" r="3.5" /></g>
              </svg>
            </button>
        </template>
        <Teleport :to="factionTarget ?? 'body'" :disabled="!factionTarget">
          <button type="button" class="faction" :aria-label="`report faction: ${profile.warden ? 'warden' : 'colonial'}`" :title="`report faction: ${profile.warden ? 'warden' : 'colonial'}`" @click="switchFaction">
            <FactionLogo :faction="profile.warden ? 'warden' : 'colonial'" />
            <span v-if="factionHint" class="faction-hint" role="status"><span>^</span> click to switch faction</span>
          </button>
        </Teleport>
      </div>
    </Teleport>
    <ScanRail :mode="mode" @height="railHeight = $event" :repeat="repeat" :scans="scansHere" :profile="profile" :target-ids="targetIds" :source-ids="sourceIds" :shared="shared"
      :focused-id="scansById.has(focusedId) ? focusedId : selectedIds[0]" @select="select" @remove="removeScan" />
    <section class="report-content" :style="{ '--rail-height': `${railHeight}px` }" :aria-label="`${mode} report`">
      <div v-if="profileUnsaved" role="status" class="report-notice profile-notice">
        <template v-if="profileConflict">profiles changed in another tab. couldn’t save without overwriting them.</template>
        <template v-else>couldn’t save profiles.</template>
        changes are only in this tab until reload.
        <button type="button" @click="persistProfiles">retry saving</button>
      </div>
      <p v-if="notice" class="report-notice" role="status">{{ notice }}</p>
      <ReportSettings v-if="editing && !sharedState && !locked" :key="frontline ? mode : submissions" :mode="mode" :profile="profile" :target-shirts="settings.targetShirts"
        :active-report="target?.report" :reference-report="reference?.report" :active-name="activeEntry.name" />
      <template v-else-if="selected.length">
        <InventoryReport v-if="frontline && target" :key="[target, reference]" :active-report="target.report" :reference-report="reference?.report" :profile="profile" />
        <StockpileReport v-if="!frontline" :key="submissions" :profile="profile" v-model:transfer="transfer"
          @toggle-empty="reportView.hideZero = !reportView.hideZero" @toggle-filtered="reportView.hideFiltered = !reportView.hideFiltered" />
      </template>
      <div v-else class="text-page report-tutorial">
        <h1>{{ frontline ? 'Frontline logistics' : 'Midline logistics' }}</h1>
        <p>{{ frontline ? 'Deliver what the frontline needs.' : 'Produce and deliver what is missing and most needed.' }}</p>
        <p v-if="shared">select a scan time to reopen the report. changes here won’t overwrite your saved scans or profiles.</p>
        <p v-else-if="frontline">Pin any base, press update, copy its contents to clipboard, ctrl+v anywhere on any page.</p>
        <p v-else>Copy the stockpile contents of a seaport or a storage depot to clipboard, ctrl+v anywhere on any page.</p>
        <template v-if="frontline">
          <p>The counts are automatically compared with the previous snapshot to better track burn rates. Shift-click to compare against a specific snapshot.</p>
          <p>Set shirts target with a slider, other color-coded targets are proportional.</p>
          <p>The left panel helps you track delivery times and the day/night cycle.</p>
          <p>Click to dim tech-locked or irrelevant items.</p>
          <p>Lists of items and targets are customizable (+ to add a new profile, ⚙ to edit it).</p>
        </template>
        <template v-else>
          <p>Stockpiles are combined. Shift-click another stockpile to add it to source, click to add to target.</p>
          <p>Auto-fill a "shopping list" in proportion to target recommendations and edit it manually with arrows. Ctrl-click to increment in steps of 10, shift-click to add all available.</p>
          <p>Lists of items, filters and targets are customizable (+ to add a new profile, ⚙ to edit it).</p>
        </template>
      </div>
    </section>
  </div>
</template>

<style scoped>
/* Both modes share the inventory grid's width and center it whenever the rail fits in the left margin. */
.report-workspace { --rail: clamp(145px, 15vw, 165px); --report: 944px; display: grid; grid-template-columns: var(--rail) minmax(0, var(--report)); align-items: start; gap: 12px; max-width: calc(var(--report) + 2 * (var(--rail) + 24px)); box-sizing: border-box; margin: auto; padding: 6px 12px; }
/* Inventory tiles already leave 6px below the last row. */
@media (min-width: 676px) {
  .report-workspace[data-mode=frontline] { padding-bottom: 0; }
}
@media (min-width: 1360px) {
  /* Center against the viewport even when opening settings adds a scrollbar. */
  .report-workspace { position: relative; left: calc((100vw - 100%) / 2); }
}
/* Include the initial gaps in the sticky offsets so neither panel jumps on scroll. */
@media (min-width: 676px), (min-width: 500px) and (height < 500px) {
  .report-workspace { container: report-shell / inline-size; --report-sticky-top: calc(var(--bar-height) + 6px); --scan-offset: 0px; }
  /* Reserve the tile offset even before selection: 20px stats + 6px gap
     less the group's 7px padding. The inventory shrinks on smaller screens. */
  .report-workspace[data-mode=frontline] { --scan-offset: 19px; }
  /* Reserve the two count lines and divider even before a stockpile is selected. */
  .report-workspace[data-mode=midline]:not(:has(.stockpile-report)) :deep(.scan-rail) { --scan-offset: calc(2lh + 1px + var(--tools-height, 0px)); }
  /* Below 560px of report space, tools sit above the counts (145px rail + 12px gap). */
  @container report-shell (width < 717px) {
    .report-workspace :deep(.scan-rail) { --tools-height: 44px; }
  }
  .report-workspace:has(.stockpile-report) { --scan-offset: var(--counts-height); }
  .report-workspace :deep(.scan-rail) {
    position: sticky; margin-top: var(--scan-offset); top: calc(var(--report-sticky-top) + var(--scan-offset));
    /* Allow for rounding at the end of the page, beyond the 6px bottom padding. */
    max-height: calc(100dvh - var(--report-sticky-top) - var(--scan-offset) - 7px);
  }
}
/* Only the eight-column layout scales down; narrower grids reflow at full size. */
@media (856px <= width < 1160px) {
  .report-workspace[data-mode=frontline] { --scan-offset: clamp(11px, 2.75vw - 12.5px, 19px); }
}
/* When stacked, the history height varies with the selected stockpiles. */
@media (max-width: 675px) and (min-height: 500px) {
  .report-workspace[data-mode=midline] .report-content { --report-sticky-top: calc(var(--bar-height) + var(--rail-height) + 12px); }
  .report-workspace[data-mode=midline] :deep(.scan-rail) { position: sticky; top: calc(var(--bar-height) + 4px); z-index: 4; background: #222; box-shadow: 0 -4px #222; }
}
.report-workspace > .report-toolbar { grid-column: 1 / -1; justify-self: end; }
.report-content { container: report / inline-size; min-width: 0; }
.report-toolbar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; justify-content: flex-end; white-space: nowrap; }
.report-toolbar select { max-width: 104px; }
.report-toolbar button, .report-toolbar select, .report-workspace :deep(:where(button, input:not([type='checkbox']):not([type='range']), select):not(:where(.stockpile-report *, .inventory-report *))) { color: #ddd; background-color: #1c1c1c; border: 1px solid #505050; border-radius: 4px; box-sizing: border-box; }
.report-toolbar button, .report-toolbar select, .report-workspace :deep(:where(button, select):not(:where(.stockpile-report *, .inventory-report *))) { padding: .25rem .4rem; font-size: .79rem; }
.report-toolbar button, .report-workspace :deep(button:not(:disabled)) { cursor: pointer; }
.report-toolbar button:hover, .report-workspace :deep(button:not(:disabled):not(:where(.stockpile-report *, .inventory-report *)):hover) { border-color: #aaa; }
button.faction { position: relative; width: 40px; height: 40px; border: 0; background: transparent; padding: 0; }
.faction-hint { position: absolute; top: calc(100% + 4px); right: 0; background: #171717; color: #ddd; border: 1px solid #555; border-radius: 4px; padding: 3px 9px 6px; white-space: nowrap; font-size: 13px; pointer-events: none; }
.faction-hint span { display: block; margin-left: auto; width: 20px; font-size: 16px; height: 11px; line-height: 1; }
.report-toolbar .profile-picker select { font: inherit; font-size: .9rem; color: #aaa; background: transparent; border: 0; padding: .25rem 0; field-sizing: content; min-width: 0; cursor: pointer; text-overflow: ellipsis; }
.report-toolbar option { color: #ddd; background: #222; }
.profile-picker { display: contents; }
/* Cover the selected name, leaving the native menu arrow and options intact. */
.profile-picker.renaming { position: relative; display: grid; min-width: 0; }
.profile-picker.renaming input { position: absolute; inset: 0 16px 0 0; box-sizing: border-box; width: calc(100% - 16px); min-width: 0; border: 0; border-bottom: 1px solid #777; background: #222; color: #ddd; font: inherit; font-size: .9rem; padding: 0; }
.report-toolbar button.profile-icon { display: grid; place-items: center; padding: 0; width: 26px; height: 32px; border: 0; background: none; color: #bbb; }
.report-toolbar button:is(.fork,.delete-profile) { font-size: 1.6rem; line-height: 1; }
.report-toolbar button.profile-icon.delete-profile:hover { color: #f39989; }
@media (941px <= width <= 1024px) {
  .report-toolbar { gap: 2px; }
  .report-toolbar .profile-picker select { max-width: 92px; }
}
.report-toolbar button.profile-icon:disabled { color: #656565; cursor: default; }
.report-toolbar button.profile-icon:enabled:hover { color: #fff; }
.report-toolbar button.gear[aria-pressed=true] { color: #badca1; }
.report-toolbar select:is(:hover,:focus-visible) { color: #eee; }
.report-notice { font-size: .81rem; color: #e6cf9e; padding: .45rem .55rem; margin: .25rem 0 .55rem; border-left: 2px solid #b49257; background-color: #221e17; }
.report-tutorial { padding: 10px 0; }
@media (max-width: 675px) {
  @media (width < 500px), (min-height: 500px) {
    .report-workspace { display: block; padding: 4px 9px 16px; }
    .report-content { border-left: 0; border-top: 1px solid #444; padding: 7px 0 0; }
  }
  .report-toolbar { flex: 1; min-width: 0; flex-wrap: nowrap; }
  .report-toolbar select { flex: 1; min-width: 0; max-width: none; font-size: 1rem; }
  .report-toolbar button, .report-toolbar select { min-height: 40px; }
  .report-toolbar button { font-size: .88rem; padding-inline: .55rem; }
  .report-toolbar button.profile-icon { width: 40px; flex-shrink: 0; }
  .report-toolbar { gap: 1px; }
  .report-toolbar .profile-picker select, .profile-picker.renaming input { font-size: .8rem; }
  .profile-picker.renaming { flex: 1; }
  .profile-picker.renaming select { width: 100%; }
}
</style>
