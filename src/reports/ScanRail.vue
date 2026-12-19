<script setup>
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, useId, watch } from 'vue'
import { groupScans, scopeLabel } from './selection.mjs'
import DayClock from './DayClock.vue'
import { timestamp } from '../war-replay/model.mjs'
import { metadata } from '../game-data.mjs'
import { isCrateCounted, matchesFaction } from '../components/items.js'
import { localStamp } from '../local-time.mjs'

const props = defineProps({ mode: String, scans: Array, profile: Object, targetIds: Array, sourceIds: Array, shared: Boolean, focusedId: String, pasteRevision: Number, repeat: Object })
const emit = defineEmits(['select', 'remove', 'height'])
const frontline = computed(() => props.mode === 'frontline')
const groups = computed(() => groupScans(props.scans))
// Deletion covers the entire location, even when search hides some reserves.
const locations = computed(() => {
  const scans = new Map()
  for (const group of groups.value) {
    if (!scans.has(group.locationKey)) scans.set(group.locationKey, [])
    scans.get(group.locationKey).push(...group.scans)
  }
  return scans
})
const placeholder = computed(() => {
  const scans = props.scans.length, n = locations.value.size
  const kind = frontline.value ? 'base' : 'depot'
  return `${scans} scan${scans === 1 ? '' : 's'} in ${n} ${kind}${n === 1 ? '' : 's'}`
})
const canManage = scan => !props.shared && scan.shared !== true
// Keep local groups as direct children of the history list.
const UnwrappedGroups = (_, { slots }) => slots.default()
// Like the original scan cards, count only the equipment included in this report.
const crateRows = computed(previous => {
  const profile = props.profile
  const codes = profile?.order.filter(code => code && (props.mode === 'midline'
    ? isCrateCounted(code, profile)
    : metadata[code]?.quantityPerCrate && (matchesFaction(code, profile) || !code.includes('Uniform') || profile.zero[code]))) ?? []
  // The default profile is also replaced by unrelated view/slider changes.
  return previous?.length === codes.length && codes.every((code, i) => previous[i] === code) ? previous : codes
})
function countCrates({ items }) {
  const midline = props.mode === 'midline'
  return Math.round(crateRows.value.reduce((sum, code) => sum + (midline
    ? items[code + '-crated']?.count ?? 0
    : (items[code]?.count ?? 0) / metadata[code].quantityPerCrate), 0))
}
// Count only visible reports, independently of selection, flashing and search.
// A storage refresh can replace an inventory while retaining its scan ID.
const crateCounts = new WeakMap()
function crates(report) {
  if (!crateCounts.has(report)) crateCounts.set(report, computed(() => countCrates(report)))
  return crateCounts.get(report).value
}
const expanded = reactive(new Map())
const aside = ref(null)
const groupList = ref(null)
const listId = useId()
const width = ref(0)
const mobile = ref(false)
const selectedOnly = ref(false)
const search = ref('')
const query = computed(() => search.value.trim().toLowerCase())
watch(query, () => { if (groupList.value) groupList.value.scrollTop = 0 })
watch(() => props.pasteRevision, () => { search.value = '' })
const roles = computed(() => new Map([
  ...props.sourceIds.map(id => [id, props.mode === 'frontline' ? 'reference' : 'source']),
  ...props.targetIds.map(id => [id, 'target']),
]))
const hasSelection = computed(() => groups.value.some(group => group.scans.some(scan => roles.value.has(scan.id))))
watch(hasSelection, value => { if (!value) selectedOnly.value = false })

let observer, media, coarse
function updateMobile() {
  mobile.value = !!media?.matches
  if (!mobile.value) selectedOnly.value = false
}
onMounted(() => {
  media = globalThis.matchMedia?.('(max-width: 675px)')
  media?.addEventListener('change', updateMobile)
  // The touch delete target can narrow a heading without changing rail width.
  coarse = globalThis.matchMedia?.('(pointer: coarse)')
  coarse?.addEventListener('change', fitLocations)
  updateMobile()
  if (repeatId.value) revealSelection()
  document.fonts?.ready?.then(fitLocations)
  if (!globalThis.ResizeObserver) return
  observer = new ResizeObserver(entries => {
    for (const entry of entries) {
      if (entry.target === aside.value) emit('height', entry.borderBoxSize[0].blockSize)
      else width.value = entry.contentRect.width
    }
  })
  if (!frontline.value) observer.observe(aside.value)
  if (groupList.value) observer.observe(groupList.value)
})
onUnmounted(() => {
  media?.removeEventListener('change', updateMobile)
  coarse?.removeEventListener('change', fitLocations)
  observer?.disconnect()
})
watch(groupList, (node, previous) => {
  if (previous) observer?.unobserve(previous)
  if (node) observer?.observe(node)
})

// Use one size for the whole timeline. Measure the actual typeface, not the
// number of characters: the widest hex/subhex isn't necessarily the longest.
function fitLocations() {
  const list = groupList.value
  if (!list) return
  list.style.removeProperty('--location-size')
  const types = list.querySelectorAll('.site-type')
  for (const type of types) type.style.removeProperty('font-size')
  const sizes = Array.from(types, type => type.clientWidth && type.scrollWidth > type.clientWidth
    ? (type.clientWidth - 1) / type.scrollWidth : null)
  let size = 12
  for (const location of list.querySelectorAll('.site-meta')) {
    const room = location.parentElement.clientWidth
    if (room && location.scrollWidth > room) size = Math.min(size, 12 * (room - 1) / location.scrollWidth)
  }
  if (size < 12) list.style.setProperty('--location-size', `${size}px`)
  sizes.forEach((scale, i) => { if (scale) types[i].style.fontSize = `${scale}em` })
}
const disclosure = Symbol('scan disclosure')
function toggleGroup(group, entry, event) {
  const button = event.currentTarget
  const focused = document.activeElement === button
  if (entry.open) expanded.delete(group.key)
  else expanded.set(group.key, new Set(group.entries.filter(item => item.scan).map(item => item.key)))
  // Re-pinning on collapse can move the focused toggle in the DOM.
  if (focused) nextTick(() => {
    if (button.isConnected && document.activeElement === document.body) button.focus()
  })
}
function stampOf(scan) {
  if (scan.exportedAt) {
    const [day, clock] = scan.exportedAt.split('-')
    const date = day.replaceAll('.', '-'), time = clock.replaceAll('.', ':')
    return { date, time, label: `exported ${date} ${time} (timezone unknown)` }
  }
  const [date, time] = localStamp(scan.savedAt).split(' ')
  return { date, time, label: `${scan.temporary ? 'pasted' : 'saved'} ${date} ${time}` }
}
// Only borrow the local zone to compare CSV wall times and format their day.
// Keep the literal CSV clock even during a skipped daylight-saving hour.
const today = ref('')
const captures = computed(() => new Map(props.scans.map(scan => {
  const stamp = stampOf(scan)
  const at = scan.exportedAt ? Date.parse(`${stamp.date}T${stamp.time}`) : scan.savedAt
  const date = stamp.date !== today.value ? timestamp(Math.floor(at / 1000)).replace(/ \d\d:\d\d:\d\d$/, '') : ''
  return [scan.id, { ...stamp, date }]
})))
watch(groups, (currentGroups, _, cleanup) => {
  const keys = new Set(currentGroups.map(group => group.key))
  for (const key of expanded.keys()) if (!keys.has(key)) expanded.delete(key)
  if (!currentGroups.length) {
    search.value = ''
    return
  }
  let timer
  function refresh() {
    const current = Date.now()
    today.value = localStamp(current).split(' ')[0]
    const midnight = new Date(current).setHours(24, 0, 0, 0)
    timer = setTimeout(refresh, midnight - current)
  }
  refresh()
  cleanup(() => clearTimeout(timer))
}, { immediate: true })
// Once the flash is over, remember the user's next selection, not the last paste.
const flashed = ref(null)
const repeatId = computed(() => props.repeat?.revision !== flashed.value && props.repeat?.id)
function scanEntry(scan) {
  const { label, time, date } = captures.value.get(scan.id)
  const role = roles.value.get(scan.id)
  return { key: scan.id, scan, role, time, date, label: `${label}${role ? `, ${role}` : ''}` }
}
const filtersHistory = computed(() => !frontline.value && selectedOnly.value && hasSelection.value)
const sites = computed(() => groups.value.flatMap(group => {
  const scans = filtersHistory.value ? group.scans.filter(scan => roles.value.has(scan.id) || scan.id === repeatId.value) : group.scans
  if (!scans.length) return []
  const { hex, subhex, stockpileType, stockpileName, coords } = group.scans[0].report
  const location = [subhex, hex].filter(Boolean)
  const name = frontline.value ? '' : stockpileName
  if (query.value && ![...location, name].some(field => field?.toLowerCase().includes(query.value))) return []
  const type = `${stockpileType || (frontline.value ? 'base' : 'stockpile')}${group.number ? ` #${group.number}` : ''}`
  const allScans = locations.value.get(group.locationKey)
  return [{
    ...group, type, allScans, visible: scans,
    removeLabel: `delete all ${allScans.length} scan${allScans.length === 1 ? '' : 's'} at ${type}, ${location.join(', ')}`,
    location: location.length ? location : ['unknown location'],
    name, coords, scope: frontline.value ? '' : scopeLabel(group.scans[0]),
  }]
}))
const rows = computed(() => sites.value.map(site => {
  const target = frontline.value && site.visible.find(scan => roles.value.get(scan.id) === 'target')
  // Groups are newest-first. Selecting an older scan doesn't reset this base's timer.
  const lastScan = target ? target.latestAt ?? site.latestAt : null
  return { ...site, lastScan, entries: timeline(site) }
}))
function timeline(group) {
  const entries = group.visible.map(scanEntry)
  if (filtersHistory.value) return entries
  // Preserve the preview while open so role changes do not move a scan out
  // from under the pointer or shift the disclosure in the tab order.
  const previous = expanded.get(group.key)
  const count = 5
  if (!previous && entries.length <= count) return entries
  const pinned = previous ?? new Set(entries.filter(entry => entry.role || entry.key === repeatId.value).map(entry => entry.key))
  if (!previous) for (const entry of entries) {
    if (pinned.size >= count) break
    pinned.add(entry.key)
  }
  const first = entries.filter(entry => pinned.has(entry.key))
  const rest = entries.filter(entry => !pinned.has(entry.key))
  if (!rest.length) return first
  const action = first.every((entry, i) => entry === entries[i]) ? 'show older scans' : 'show more scans'
  const more = { key: disclosure, date: first.at(-1)?.date, open: !!previous, count: rest.length, label: previous ? 'collapse scan history'
    : mobile.value ? `${action} (${rest.length})` : action }
  return [...first, more, ...(previous ? rest : [])]
}
const sections = computed(() => [true, false].map(shared => ({ shared, groups: rows.value.filter(group => group.shared === shared) }))
  .filter(section => section.groups.length))
// Roles and timeline disclosure don't change the headings' available width.
watch([width, sites, mobile, () => props.shared], fitLocations, { flush: 'post' })

let historyScroll = 0
function toggleSelectedOnly() {
  if (!selectedOnly.value) historyScroll = groupList.value.scrollTop
  selectedOnly.value = !selectedOnly.value
}
watch(selectedOnly, filtered => {
  if (!mobile.value || !groupList.value) return
  groupList.value.scrollTop = filtered ? 0 : historyScroll
  if (filtered) revealSelection()
}, { flush: 'post' })

// Keep the active timestamp in the phone's history window after a paste,
// regrouping or draft restore, without scrolling the report or moving focus.
function revealSelection() {
  const list = groupList.value
  if (!list || (!repeatId.value && (!mobile.value || !hasSelection.value))) return
  const buttons = [...list.querySelectorAll('.time-box')]
  // On deselection leave the still-focused timestamp in view, not another site.
  const active = buttons.find(button => button.dataset.scanId === (repeatId.value || props.focusedId))
    ?? buttons.find(button => button.getAttribute('aria-pressed') === 'true')
  if (!active) return
  const bounds = list.getBoundingClientRect()
  const group = active.closest('.scan-group').getBoundingClientRect()
  const stamp = active.getBoundingClientRect()
  const top = stamp.bottom - group.top <= bounds.height ? group.top : stamp.top
  if (top < bounds.top) list.scrollTop += top - bounds.top
  else if (stamp.bottom > bounds.bottom) list.scrollTop += stamp.bottom - bounds.bottom + 4
}
watch([mobile, width, groups, roles, repeatId, () => props.repeat?.revision], revealSelection, { flush: 'post' })
function selectScan(event, scan, alternate) {
  const button = event.currentTarget
  const focused = document.activeElement === button
  const more = button.closest('.scan-times').querySelector('.more-scans')
  emit('select', scan, alternate)
  if (focused) nextTick(() => {
    if (button.isConnected || document.activeElement !== document.body) return
    const fallback = more?.isConnected ? more : aside.value?.querySelector('.selected-only') ?? aside.value
    fallback?.focus()
  })
}
// A long press on a button need not dispatch contextmenu. Handle the release
// and cancel its synthetic click so it cannot also replace the target.
let press
function startPress(event) {
  press = event.touches.length === 1 && { at:event.timeStamp, point:event.touches[0] }
}
function endPress(event, scan) {
  const start = press
  press = null
  if (!start || event.touches.length) return
  const point = event.changedTouches[0]
  if (Math.hypot(point.clientX - start.point.clientX, point.clientY - start.point.clientY) > 10) return
  if (event.timeStamp - start.at >= 450) {
    event.preventDefault()
    selectScan(event, scan, true)
  }
}
function suppressTouchMenu(event) {
  if (press || event.pointerType === 'touch') event.preventDefault()
}
function modifiedKey(event, scan) {
  if (!(event.shiftKey || event.altKey) || !['Enter', ' '].includes(event.key)) return
  event.preventDefault()
  if (!event.repeat) selectScan(event, scan, true)
}
</script>

<template>
  <aside class="scan-rail" :class="{ frontline }" ref="aside" :aria-label="shared ? 'shared scans' : 'scans'" tabindex="-1">
    <div v-if="groups.length" class="scan-filter">
      <input v-model="search" type="search" :placeholder="placeholder"
        :aria-label="frontline ? 'search bases by hex or subhex' : 'search stockpiles by name, hex or subhex'"
        :aria-controls="listId" @keydown.esc="search = ''" />
      <button v-if="!frontline && mobile && hasSelection" type="button" class="selected-only" :aria-controls="listId"
        :aria-pressed="selectedOnly" @click="toggleSelectedOnly">selected only ({{ roles.size }})</button>
    </div>
    <div v-if="groups.length" class="scan-groups" ref="groupList" :id="listId">
      <div v-if="!rows.length" class="no-matches" role="status">no matching scans</div>
      <component v-for="section in sections" :key="section.shared ? 'shared' : 'local'" :is="section.shared ? 'section' : UnwrappedGroups"
        v-bind="section.shared ? { class: 'shared-scans', 'aria-label': 'shared' } : {}">
        <div v-if="section.shared" class="shared-label" aria-hidden="true">shared</div>
        <section v-for="group in section.groups" :key="group.key" class="scan-group">
          <div class="base">
            <strong><span class="site-type">{{ group.type }}</span><span v-if="group.name" class="stockpile-name">{{ group.name }}</span></strong>
            <button v-if="canManage(group.scans[0])" type="button" class="remove remove-base"
              :aria-label="group.removeLabel" :title="group.removeLabel" @click="emit('remove', group.allScans)">×</button>
            <button v-if="canManage(group.scans[0]) && group.scans.length > 1 && group.allScans.length > group.scans.length"
              type="button" class="remove remove-stockpile" :title="`delete only ${group.name}`" :aria-label="`delete only ${group.name}`"
              @click="emit('remove', group.scans)">×</button>
            <div class="site-meta"><div v-for="(line, i) in group.location" :key="i">{{ line }}</div></div>
            <DayClock v-if="group.lastScan != null" :at="group.lastScan" />
            <div v-if="group.scope" class="scope" :title="group.coords">{{ group.scope }}</div>
          </div>
          <div class="scan-times">
            <template v-for="(entry, index) in group.entries" :key="entry.key">
              <div v-if="entry.scan" class="scan-entry">
                <button class="time-box" type="button" :title="entry.label" :aria-label="entry.label"
                  :aria-pressed="!!entry.role" :data-scan-id="entry.scan.id"
                  :class="{ target: entry.role === 'target', source: entry.role && entry.role !== 'target' }"
                  @click="selectScan($event, entry.scan, $event.shiftKey || $event.altKey)" @keydown="modifiedKey($event, entry.scan)"
                  @touchstart.passive="startPress" @touchend="endPress($event, entry.scan)" @touchcancel="press = null" @contextmenu="suppressTouchMenu">
                  <small v-if="entry.date && entry.date !== group.entries[index - 1]?.date" class="scan-date">{{ entry.date }}</small>
                  <span class="scan-time">{{ entry.time }}</span>
                  <small v-if="profile" class="scan-crates">{{ crates(entry.scan.report) }}c</small>
                  <span v-if="entry.key === repeatId" :key="repeat.revision" class="repeat-flash" aria-hidden="true" @animationend="flashed = repeat.revision"></span>
                </button>
                <button v-if="canManage(entry.scan)" type="button" class="remove remove-scan" :aria-label="`delete scan ${entry.label}`" @click="emit('remove', entry.scan)">×</button>
              </div>
              <button v-else type="button" class="more-scans" :aria-expanded="entry.open" :aria-label="entry.label" :title="entry.label"
                @click="toggleGroup(group, entry, $event)">
                <span class="more-desktop">{{ entry.open ? '−' : '…' }}</span><span class="more-mobile">{{ entry.open ? '−' : `+${entry.count}` }}</span>
              </button>
            </template>
          </div>
        </section>
      </component>
    </div>
  </aside>
</template>

<style scoped>
.scan-rail { display: flex; flex-direction: column; min-width: 0; box-sizing: border-box; }
.scan-filter { display: flex; align-items: center; gap: 6px; flex: none; height: var(--scan-offset, 36px); min-height: 28px; }
.scan-filter input { flex: 1; min-width: 0; height: 28px; padding: 0 3px; font-size: 13px; }
.scan-filter input::placeholder { font-size: 11px; letter-spacing: -.2px; }
.scan-filter input:placeholder-shown::-webkit-search-cancel-button { display: none; }
.scan-groups { overflow-y: auto; scrollbar-gutter: stable; padding-right: 3px; }
.scan-groups::-webkit-scrollbar { width: 3px; }
.scan-groups::-webkit-scrollbar-thumb { background: #444; border-radius: 2px; }
@supports not selector(::-webkit-scrollbar) {
  .scan-groups { scrollbar-width: thin; scrollbar-color: #444 transparent; }
}
.no-matches { padding-top: 6px; color: #aaa; font-size: 13px; }
.scan-group { padding: 5px 0; }
.shared-scans { border: 1px solid #444; border-radius: 4px; padding: 3px 3px 0; }
.shared-label { color: #aaa; font-size: 11px; line-height: 1.2; }
.shared-scans > .scan-group { padding-block: 4px; }
.base { position: relative; line-height: 1.18; min-width: 0; }
.base strong { display: block; font-size: 12px; font-weight: 600; overflow-wrap: anywhere; }
.site-type { display: block; white-space: nowrap; }
.site-meta { margin-top: 1px; color: #aaa; white-space: nowrap; font-size: var(--location-size, 12px); }
.stockpile-name { display: block; font-weight: 400; }
.scope { color: #aaa; font-size: 11px; overflow-wrap: anywhere; }
.scan-entry { position: relative; }
.scan-times { margin: 3px 0 0 5px; border-left: 1px solid #505050; }
.scan-rail .scan-times button {
  width: 100%; padding: 1px 0; border: 0; background: transparent; color: #eee;
  box-sizing: border-box; font-variant-numeric: tabular-nums; min-height: 21px; line-height: 1.1;
}
.scan-rail .scan-times .scan-entry:hover .time-box,
.scan-rail .scan-times button:hover { background: #303030; }
.scan-rail .scan-times .time-box {
  position: relative; display: flex; align-items: center; justify-content: space-between;
  flex-wrap: wrap; column-gap: 3px; padding: 2px 1px 2px 9px; min-width: 0;
  font-size: 13px; white-space: nowrap;
}
.scan-time { position: relative; }
.scan-time::before {
  content: ''; position: absolute; left: -13px; top: calc(50% - 3.5px);
  width: 7px; height: 7px; box-sizing: border-box; border-radius: 50%; border: 1px solid #888; background: #222;
}
.scan-rail .scan-times .target { color: #89d4a0; }
.scan-rail .scan-times .source { color: #e8b871; }
[aria-pressed=true] .scan-time::before { background: currentColor; border-color: currentColor; box-shadow: 0 0 0 2px #222; }
.scan-date { width: 100%; text-align: left; font-size: 11px; color: #aaa; white-space: normal; margin-bottom: 2px; }
.scan-crates { color: #bbb; font-size: 11px; white-space: normal; overflow-wrap: anywhere; }
.shared-scans .scan-times .time-box { font-size: 12px; }
[aria-pressed=true] .scan-crates { color: inherit; }
.scan-rail button.remove {
  position: absolute; right: 0; padding: 0; background: transparent; border: 0;
  width: 26px; height: 24px; min-height: 0; font-size: 18px; line-height: 1;
  color: #aaa; opacity: 0; pointer-events: none;
}
.scan-rail .base button.remove { top: -2px; width: 18px; height: 18px; text-shadow: 0 0 3px #222, 0 0 4px #222; }
.scan-rail .base button.remove-stockpile { top: 16px; }
.scan-rail .scan-times button.remove-scan { bottom: 0; width: 34px; height: 21px; padding: 0; font-size: 18px; }
:is(.scan-entry,.base):is(:hover,:has(.remove:focus-visible)) > .remove { opacity: 1; pointer-events: auto; }
.scan-entry:has(.remove):is(:hover,:has(.remove:focus-visible)) .scan-crates { visibility: hidden; }
.scan-rail button.remove:is(:hover,:focus-visible) { color: #f39989; }
.scan-times button:focus-visible, .selected-only:focus-visible { outline: 2px solid #ddd; outline-offset: -2px; }
.scan-rail .selected-only[aria-pressed=true] { border-color: #090; }
.more-mobile { display: none; }
@media (pointer: coarse) {
  .scan-rail .base button.remove { opacity: 1; pointer-events: auto; width: 40px; height: 40px; top: -7px; text-align: right; }
  .scan-rail .base button.remove-stockpile { top: 33px; }
  .base:has(.remove) strong { padding-right: 16px; }
  .base:has(.remove-stockpile) .site-type { min-height: 40px; }
  .base:has(.remove-stockpile) .stockpile-name { min-height: 32px; }
  /* Touch has no hover: keep deletion separate from taps and long presses. */
  .scan-entry { display: flex; }
  .scan-rail .scan-times button.remove-scan { position: static; flex: 0 0 40px; height: auto; min-height: 40px; opacity: 1; pointer-events: auto; }
  .scan-entry:has(.remove):is(:hover,:has(.remove:focus-visible)) .scan-crates { visibility: visible; }
}
.repeat-flash { position: absolute; inset: 0; pointer-events: none; animation: flash 950ms ease-out; }
@keyframes flash { from { background: rgb(255 210 95 / 55%); } to { background: transparent; } }
@media (prefers-reduced-motion: reduce) {
  .repeat-flash { animation-timing-function: step-end; }
}
@media (max-width: 675px) {
  .scan-group { display: grid; grid-template-columns: minmax(0, 1fr) minmax(136px, 42%); gap: 6px; align-items: start; }
  .scan-times { margin-top: 0; }
  .base { padding-top: 4px; }
  .scan-crates { font-size: 12px; }
  .scan-rail { padding: 2px 0 4px; }
  .scan-groups { max-height: max(112px, 35svh - 110px); }
  .scan-filter { min-height: 44px; }
  .scan-filter input { height: 40px; font-size: 16px; }
  .scan-rail .scan-times .time-box { font-size: .9rem; }
  .scan-rail .scan-times button, .scan-rail .selected-only[type='button'] { min-height: 44px; }
  .more-mobile { display: block; }
  .more-desktop { display: none; }
}
@media (width < 500px), (width <= 675px) and (height >= 500px) {
  .base strong { font-size: 14px; }
  .scan-rail .scan-filter input::placeholder { font-size: 13px; letter-spacing: normal; }
}
/* Leave room for HH:MM:SS beside the separate touch delete button. */
@media (pointer: coarse) and (min-width: 676px), (pointer: coarse) and (min-width: 500px) and (height < 500px) {
  .scan-rail .scan-times .scan-entry:has(.remove) .time-box { font-size: 12px; padding-left: 7px; }
  .scan-entry:has(.remove) .scan-time::before { left: -11px; }
}
/* A side rail beside stacked tools needs two rows. A single line here left
   only 32px for the search field in landscape with “selected only” visible. */
@container report-shell (width < 684px) {
  .scan-filter { display: grid; grid-template: var(--tools-height) 1fr / minmax(0, 1fr); gap: 0; }
  .scan-filter input { grid-row: 2; }
  .scan-filter .selected-only { grid-row: 1; }
}
/* The sticky rail already limits its height on short landscape screens. */
@media (500px <= width <= 675px) and (height < 500px) {
  .scan-group { display: block; }
  .scan-groups { max-height: none; }
}
</style>
