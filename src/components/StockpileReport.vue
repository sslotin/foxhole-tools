<script setup>
import { ref, provide, inject, reactive, computed, useId, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { useDisclosure } from '../site/use-disclosure.mjs'
import Crate from './Crate.vue'
import Filter from './Filter.vue'
import Shippable from './Shippable.vue'
import { metadata } from '../game-data.mjs'
import { relevantCrates, getTarget, stockpileCrateCodes, matchesFaction, isCrateCounted } from './items.js'
import { eligibleCodes, rowPreference } from './report-settings.mjs'
import { midlineOrder, crateTypes, defaultFilters } from '../reports/layout.mjs'
import { rowGroups } from '../reports/profiles.mjs'
import { DEFAULT_AUTOFILL, MAX_CRATES } from '../reports/quantities.mjs'
import { planCrateAutofill } from './stockpile-autofill.mjs'

const props = defineProps({ profile: Object, configuring: Boolean });
const emit = defineEmits(['toggle-empty', 'toggle-filtered'])
const { panel, toggle, open:showTools, escape } = useDisclosure()
const toolsId = useId()
const totals = ref(null)
const headerHeight = inject('stockpileHeaderHeight', null)
let headerObserver
onMounted(() => {
  if (!headerHeight || !globalThis.ResizeObserver) return
  // Paused lines can make the counts taller. In a narrow report the filter
  // controls also move above them, even with the scan rail alongside.
  headerObserver = new ResizeObserver(() => {
    headerHeight.value = totals.value.getBoundingClientRect().height +
      (toggle.value?.offsetHeight ? panel.value.getBoundingClientRect().height : 0)
  })
  headerObserver.observe(totals.value, { box: 'border-box' })
  headerObserver.observe(panel.value, { box: 'border-box' })
})
onBeforeUnmount(() => headerObserver?.disconnect())

async function toggleTools() {
  showTools.value = !showTools.value
  if (!showTools.value) return
  await nextTick()
  // The scan rail may occupy most of the first screen on a short phone.
  const tools = panel.value?.querySelector('.filters')
  if (tools?.getBoundingClientRect().bottom > window.innerHeight) toggle.value.scrollIntoView({block:'start'})
}

const settings = inject('settings');
const submissions = inject('submissions', ref([]));
const targetStockpiles = inject('targetStockpiles', ref([]));
const sourceStockpiles = inject('sourceStockpiles', ref([]));

function mergeStockpiles(indices) {
  const stock = {}
  const inventories = indices.map(index => submissions.value[index].report.items)
  if (!inventories.length) return stock
  // Shared inventories omit zero rows; local CSVs normally include them.
  const total = code => inventories.reduce((sum, items) => sum + (items[code]?.count ?? 0), 0)
  for (const [name, data] of Object.entries(metadata)) {
    // Some vehicle/structure entries are item crates, not shippables.
    if (data.quantityPerCrate > 0) {
      const countTotal = total(`${name}-crated`)
      if (countTotal) stock[name] = { countTotal }
    } else if (data.itemType === 'vehicle' || data.itemType === 'structure') {
      const countSingular = total(name), countCrated = total(`${name}-crated`)
      if (countSingular || countCrated) stock[name] = { countSingular, countCrated }
    }
  }
  return stock
}

const crateCodes = computed(() => props.profile ? props.profile.order.filter(Boolean) : stockpileCrateCodes(settings));
const addedCrates = computed(() => crateCodes.value.slice(relevantCrates.length));
const countedCrates = computed(() => crateCodes.value.filter(name => isCrateCounted(name, settings)));

function countCrates(stockpile) {
  return countedCrates.value.reduce((sum, name) => sum + (stockpile[name]?.countTotal ?? 0), 0);
}

const targetStockpile = mergeStockpiles(targetStockpiles.value);
const sourceStockpile = mergeStockpiles(sourceStockpiles.value);
const shoppingList = inject('workspaceShoppingList', reactive({}));

const autofillCount = inject('workspaceAutofillCount', ref(DEFAULT_AUTOFILL));

// Each editor row tracks only its own override; blank scales automatically,
// while an explicit zero disables that target.
function crateTarget(name) {
  const override = props.profile?.targets[name]
  if (override != null) return override
  const shirts = settings.targetShirts
  if (!(shirts > 0)) return 0
  const crates = getTarget(name, settings, 'midline') / metadata[name].quantityPerCrate
  return Math.ceil(crates / shirts * settings.targetShirtCrates * 10 - 0.001)
}

provide('crateTarget', crateTarget);
provide('targetStockpile', targetStockpile);
provide('sourceStockpile', sourceStockpile);
provide('shoppingList', shoppingList);

// Display preferences suspend a line without destroying its manually planned quantity.
const activeShopping = computed(() => countedCrates.value
  .filter(name => shoppingList[name] > 0)
  .map(name => [name, shoppingList[name]]));
const needed = computed(() => activeShopping.value.reduce((sum, [, value]) => sum + value, 0));
const paused = computed(() => Object.values(shoppingList)
  .reduce((sum, quantity) => sum + (quantity > 0 ? quantity : 0), 0) - needed.value);

const filteredCrates = computed(() => countedCrates.value.filter(name => matchesFaction(name, settings)));

const plannerCrates = computed(() => filteredCrates.value.map(name => ({
  name,
  target: crateTarget(name),
  onHand: targetStockpile[name]?.countTotal ?? 0,
  inSource: sourceStockpile[name]?.countTotal ?? 0,
})));
const autofillIssue = computed(() => {
  const targeted = plannerCrates.value.filter(row => row.target > 0)
  if (!targeted.length) return 'set a target in the shirts row or in settings'
  if (sourceStockpiles.value.length && !targeted.some(row => row.inSource)) return 'no targeted crates in the selected sources'
  return ''
})

function autofill(input, requested = autofillCount.value) {
  // An incomplete number also reads as empty, but only a real blank means zero.
  if (autofillIssue.value || input?.validity.badInput) return
  const { count, plan } = planCrateAutofill(plannerCrates.value, requested, sourceStockpiles.value.length > 0);
  if (input) input.value = count
  autofillCount.value = count
  // Replace the counted plan, leaving paused lines alone.
  for (const name of countedCrates.value) {
    const quantity = plan.get(name) ?? 0;
    if ((shoppingList[name] ?? 0) !== quantity) shoppingList[name] = quantity;
  }
}

const planOnly = defineModel('transfer', { default: false })
const editing = ref(null)
const plannedCodes = computed(() => new Set(activeShopping.value.map(([name]) => name)))
const groups = computed(() => rowGroups(props.profile?.order ?? [...midlineOrder, null, ...addedCrates.value])
  .map(group => group.filter(name => {
    if (!props.profile) return true;
    // Clearing the field to type a replacement must not unmount the editor.
    if (name === editing.value) return true
    if (planOnly.value) return plannedCodes.value.has(name)
    const filtered = settings.hiddenCrates.includes(name);
    if (props.profile.hideFiltered && filtered) return false;
    return !props.profile.hideZero || sourceStockpile[name] || targetStockpile[name] ||
      (!filtered && shoppingList[name] > 0);
  })).filter(group => group.length));
const categoryCodes = computed(() => new Set(crateCodes.value.filter(name => rowPreference(settings, 'stockpile', name) !== 'hide')))
function categoryItems(items) {
  return items.filter(name => categoryCodes.value.has(name))
}
const filters = computed(() => [{ name: 'everything', codes: crateCodes.value }, ...(props.profile?.filters ?? defaultFilters)]
  .map(({ name, codes }) => ({ name, items: categoryItems(codes) })))
const sourceTotal = computed(() => countCrates(sourceStockpile))
const targetTotal = computed(() => countCrates(targetStockpile))

const eligibleShippables = new Set(eligibleCodes.stockpile);
const shippables = computed(() => {
  const groups = { vehicle: [], structure: [] };
  if (planOnly.value) return groups
  for (const [name, data] of Object.entries(metadata)) {
    if (data.quantityPerCrate > 0 || !groups[data.itemType]) continue;
    if (sourceStockpile[name] || targetStockpile[name] || (
      eligibleShippables.has(name) && rowPreference(settings, 'stockpile', name) === 'show'
    )) {
      groups[data.itemType].push(name);
    }
  }
  return groups;
});

function toggleView(view) {
  showTools.value = false
  if (view === 'transfer') planOnly.value = !planOnly.value
  else emit(view === 'empty' ? 'toggle-empty' : 'toggle-filtered')
}
</script>

<template>
  <div class='stockpile-report' :class='{ compact: profile }'>
    <div class='wrapper' ref="panel" @keydown.esc="escape">
      <button v-if="profile" ref="toggle" type="button" class="planner-toggle" :aria-controls="toolsId" :aria-expanded="showTools" @click="toggleTools">
        {{ showTools ? '▾' : '▸' }} {{ configuring ? 'filters & order' : 'filters' }}
      </button>
      <div :id="toolsId" class='filters' :class="{ expanded:showTools }">
        <slot v-if="configuring" name="tools" :category-items="categoryItems" />
        <template v-else>
        <div class="filter-list">
          <Filter v-for="(filter, index) in filters" :key="index" class="stockpile-filter" :text="filter.name" :items="filter.items" />
        </div>
        <div class="autofill">
          <div class="autofill-button">
            <button type="button" class="button" :disabled="!!autofillIssue" @click="autofill()">autofill</button>
            <input type="number" inputmode="numeric" min="0" :max="MAX_CRATES" aria-label="Crates to autofill" :value="autofillCount" :disabled="!!autofillIssue"
              @wheel.passive="$event.currentTarget.blur()" @blur="$event.target.value = autofillCount"
              @input="autofill($event.target, $event.target.valueAsNumber)" @click="!needed && autofill($event.target)" @keydown.enter.prevent="autofill($event.target)">
            crates
            <span v-if="autofillIssue" class="fill-hint">{{ autofillIssue }}</span>
          </div>
        </div>

        </template>
      </div>
      <div v-if="profile && !configuring" class="report-options">
        <button type="button" :aria-pressed="!profile.hideZero" title="show empty rows" @click="toggleView('empty')">empty</button>
        <button type="button" :aria-pressed="!profile.hideFiltered" title="show filtered rows" @click="toggleView('filtered')">filtered</button>
        <button type="button" :aria-pressed="planOnly" title="show only planned transfers" @click="toggleView('transfer')">transfer</button>
      </div>
    </div>
    <div class='wrapper2'>
      <div ref="totals" class='totals'>
        <span class='source-count'>{{ sourceTotal }}<br><i>source</i></span>
        <span class='needed'>{{ needed }}<br>
          <i v-if="needed > 60">
            {{ Math.floor(needed / 60) }}×60
            <template v-if="needed % 60 != 0"> + {{ needed % 60 }}</template>
          </i>
          <i v-else>→</i>
        </span>
        <span class='target-count'>{{ targetTotal }}<br><i>target</i></span>
        <div v-if="paused > 0" class="paused-plan" role="status">
          {{ paused }} paused {{ paused === 1 ? 'crate' : 'crates' }} · not counted
        </div>
      </div>
      <div class='crate-list'>
        <slot name="crates">
          <p v-if="planOnly && !groups.length" class="empty-plan">no active crates. turn off “transfer” to add items.</p>
          <div v-for="(group, index) in groups" :key="index" class="section">
            <Crate v-for="name in group" :key="name" :name="name" :type="crateTypes[name]" @editing="editing = $event" />
          </div>
        </slot>

        <h2 v-if="!profile || shippables.vehicle.length">{{ profile ? 'vehicles' : 'Vehicles' }}</h2>
        <Shippable v-for="name in shippables.vehicle" :key="name" :name="name" />

        <h2 v-if="!profile || shippables.structure.length">{{ profile ? 'structures' : 'Structures' }}</h2>
        <Shippable v-for="name in shippables.structure" :key="name" :name="name" />
      </div>
    </div>
  </div>
</template>

<style scoped lang="sass">
h2
  font-size: 22px

.section
  margin-bottom: 20px

.stockpile-report
  display: grid
  grid-template-columns: minmax(0, 1fr) 190px

  > .wrapper2
    order: -1

  .totals
    position: sticky
    z-index: 2
    top: 0
  
    background: #222
    border-bottom: 1px solid #555

    text-align: right

    span
      display: inline-block
      text-align: center

    .source-count
      width: 75px
      //background: green
      i
        color: orange

    .target-count
      width: 80px
      //background: red
      i
        color: #090

    .needed
      width: 90px
      //background: blue
      i
        color: #999

    i
      font-size: 12px
      position: relative
      top: -6px

    .paused-plan
      color: #bbb
      font-size: 12px
      padding: 0 6px 4px

  .planner-toggle
    display: none

  > .wrapper
    display: flex
    flex-direction: column
    position: sticky
    align-self: start
    top: calc(var(--report-sticky-top, var(--bar-height, 0px)) + 50px)
    margin-top: 50px
    max-height: calc(100dvh - var(--report-sticky-top, var(--bar-height, 0px)) - 56px)
    overflow-y: auto

  .filters
    margin-left: 16px
    overflow-wrap: anywhere

    user-select: none

    //background: #000
    padding: 2px 8px

  .filter-list
    display: contents

  // On phones both groups remain inside the single filters disclosure.
  @container report (min-width: 560px)
    .filters:has(.autofill)
      display: contents
      .filter-list
        display: block
        margin-left: 16px
        padding: 2px 8px
      .autofill
        order: 1
        margin-left: 16px

  .autofill
    margin-top: 10px
    font-size: 15px
    text-align: center

    .autofill-button
      display: flex
      justify-content: center
      align-items: center
      flex-wrap: wrap
      opacity: .75
      gap: 4px
      padding: 8px 0
      border-top: 1px solid #444
      border-bottom: 1px solid #444

      input
        background: #444
        font-size: 14px
        border-radius: 4px
        padding: 2px 2px
        color: #ddd
        border: none
        text-align: center
        width: 39px
        box-sizing: border-box
        font-weight: bold
        position: relative
        top: -1px
        -moz-appearance: textfield
        
        &::-webkit-outer-spin-button,
        &::-webkit-inner-spin-button
          -webkit-appearance: none
        
        &:hover
          background: #555

        &:focus
          outline: 1px solid #bf9e5e
          background: #555
      .button
        background: none
        padding: 0
        &:enabled:hover
          text-decoration: underline
      .fill-hint
        font-size: .79rem
        flex-basis: 100%
    @container report (min-width: 560px)
      &:not(:hover, :focus-within) .fill-hint
        display: none
  
  .button
    background: #444
    border: none
    border-radius: 4px
    padding: 0 4px
    color: inherit
    font: inherit
    &:enabled
      cursor: pointer
    &:hover:enabled
      background: #555

  .report-options
    display: flex
    gap: 3px
    margin: 6px 0 0 16px
    button
      flex: 1 0 auto
      font: inherit
      font-size: 13px
      color: #aaa
      cursor: pointer
      border: 0
      padding: 3px 0
      border-radius: 3px
      background: #191919
      &:hover
        color: white
      &[aria-pressed=true]
        background: #424242
        color: #eee

  @media (pointer: coarse)
    .report-options button
      min-height: 40px

  .empty-plan
    font-size: .92rem
    color: #bbb

.stockpile-report.compact .totals
  top: var(--report-sticky-top, var(--bar-height, 50px))
  box-shadow: 0 -6px #222

// Preserve the original count columns and expand only rows needing more space.
.stockpile-report .crate-list :deep(.line)
  display: flex
  align-items: center
  min-height: 41px

  .name
    width: auto
    flex: 1 1 0
    min-width: 0
    overflow-wrap: anywhere

  > span, > input
    position: static

  > .target-count
    position: relative
    top: auto

  input, button
    flex-shrink: 0
    scroll-margin-top: 3.5rem

  .source-count, .target-count
    flex-shrink: 0
    display: flex
    flex-wrap: wrap
    align-items: baseline
    line-height: 1.15
    white-space: normal
    overflow-wrap: anywhere

    > span
      position: static
      max-width: 100%

    .total
      width: auto
      min-width: 34px
      box-sizing: border-box

    .resources
      flex-basis: 100%
      br
        display: none

  .target-count:last-child
    margin-right: 3px

  &:not(:has(input)) .source-count
    justify-content: flex-end

@container report (width < 700px)
  .stockpile-report.compact
    grid-template-columns: minmax(0, 1fr) 166px
    .filters
      margin: 0
    .report-options, .filters:has(.autofill) :is(.autofill, .filter-list)
      margin-left: 0

// The scan rail reappears at tablet widths. Size the planner to the space
// remaining beside it, not to the full window.
@container report (width < 560px)
  .stockpile-report.compact
    display: block

    // Keep the view toggles in reach at the bottom of a long resupply list.
    > .wrapper
      display: flex
      flex-direction: row
      margin-top: 0
      align-items: center
      gap: .5rem
      overflow: visible
      z-index: 3
      top: var(--report-sticky-top, var(--bar-height))
      box-shadow: 0 -14px #222
      padding-block: 2px
      background: #222

    .report-options
      margin: 0
      flex: 2 1 auto
      button
        min-height: 40px
        font-size: 14px

    .planner-toggle
      flex: 1 0 auto
      white-space: nowrap
      display: block
      height: 40px
      background: #222
      border: 1px solid #555
      color: inherit
      font: inherit
      text-align: left
      font-size: .92rem
      &[aria-expanded=true]
        border-color: #bf9e5e

    .filters
      display: none
      position: absolute
      overscroll-behavior: contain
      inset: 100% 0 auto
      margin: 0
      padding: .5rem
      border: 1px solid #494949
      background: #222
      box-shadow: 0 .45rem 1rem #0008
      max-height: calc(100dvh - var(--report-sticky-top, var(--bar-height)) - 5rem)
      overflow-y: auto
      flex-wrap: wrap
      align-items: flex-start
      gap: .25rem .4rem
      &.expanded
        display: flex
      .stockpile-filter
        min-height: 40px
        padding-inline: .35rem
        background: #2e2e2e
        border-radius: .25rem
      .autofill
        flex: 1 1 100%
        margin: .25rem 0 0
        font-size: .9rem
      .autofill-button
        opacity: 1
      .button, input
        min-height: 40px
        font-size: 1rem
      .button
        min-width: 44px

    .totals
      top: calc(var(--report-sticky-top, var(--bar-height)) + 44px)
      box-shadow: none
      display: grid
      grid-template-columns: minmax(0, 1fr) 50px 146px 53px
      font-variant-numeric: tabular-nums
      > span
        width: auto
        overflow-wrap: anywhere
      .source-count
        grid-column: 2
      .paused-plan
        grid-column: 1 / -1

    .crate-list :deep(.line)
      gap: 3px
      .name
        margin: 0
      .source-count, .target-count
        margin: 0
        justify-content: center
        width: 48px
        font-size: .79rem
      > input
        width: 56px
      button, input
        min-height: 40px
        scroll-margin-top: calc(var(--report-sticky-top, var(--bar-height)) - var(--bar-height) + 7rem)
      > button
        width: 40px
        color: #ddd
        font-size: 1.35rem
      .name
        font-size: .875rem

// Keep the full name above its controls, rather than wrapping every few letters.
@container report (width < 365px)
  .stockpile-report.compact
    .totals
      grid-template-columns: 39px minmax(0,1fr) 146px minmax(0,1fr)
    .crate-list :deep(.line:has(> input[type=number]))
      display: grid
      grid-template-columns: 36px 1fr 40px 56px 40px 1fr
      row-gap: 0
      justify-items: center
      padding-block: 3px
      img
        grid-row: 1 / 3
      .name
        grid-column: 2 / -1
        justify-self: start
      .source-count
        justify-self: center
      > button
        width: 100%
</style>
