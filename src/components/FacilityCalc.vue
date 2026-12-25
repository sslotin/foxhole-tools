<script setup>
import { computed, inject, nextTick, ref, watch } from 'vue'
import { gameIconUrl } from '../game-icon.mjs'
import { calc as sharedCalc, calculatorKey, toggleSkipAutoImport, chooseRecipe, toggleEnergy } from '../facility-calc/store.mjs'
import { DEFAULT_IMPORTED, resolveCalculator } from '../facility-calc/state.mjs'
import {
  displayName, modLabel, energyMWh, recipeTechTier,
  shippable,
} from '../facility-calc/recipes.mjs'
import { powerByFacility as computePowerByFacility, peakPowerMW as computePeakPowerMW } from '../facility-calc/power.mjs'
import { buildingCosts, sortedBuildingCostEntries } from '../facility-calc/mod-costs.mjs'
import { defaultProduction, focusItems, recipeOptions, isActiveFor } from '../facility-calc/activation.mjs'
import FacItem from './FacItem.vue'
import PowerChip from './PowerChip.vue'
import { facilityTimingHelp, fmtDuration, fmtMW, recipeTimingHelp } from './powerFormat.mjs'
import { recipeStationIconUrl } from './recipe-station-icon.mjs'

const props = defineProps({ readonly: Boolean })
const fmt = n => String(Math.ceil(n - 1e-6))
const fmtEnergyMWh = v => v < 0.1 ? '<0.1' : Math.ceil(v * 10 - 1e-9) / 10
const calc = inject(calculatorKey, sharedCalc)

const plan = computed(() => resolveCalculator(calc))

const timeByRecipe = computed(() => {
  const m = new Map()
  for (const p of plan.value.processes) m.set(p.recipe, (m.get(p.recipe) ?? 0) + p.time)
  return m
})

const focused = ref(null)
const totalsPanel = ref(null)
const recipesPanel = ref(null)

// Resume the long list after a temporary ingredient focus.
let targetScroll = 0
watch(focused, async (code, previous) => {
  const panel = recipesPanel.value
  if (!panel) return
  if (!previous) targetScroll = panel.scrollTop
  await nextTick()
  panel.scrollTop = code ? 0 : targetScroll
})

// Hover-highlight: hovering any resource representation (a left-panel row or a
// recipe-input/output/annotation icon) marks that resource so EVERY icon where
// it appears on the page is outlined — left rows, recipe inputs/outputs,
// annotation icons, and the icon under the cursor all highlight identically.
// data-res attributes on the relevant elements drive this via a single root
// mouseover handler.
const hoverResource = ref(null)
const isHighlighted = code => hoverResource.value === code
function onHover (e) {
  const el = e.target && e.target.closest ? e.target.closest('[data-res]') : null
  hoverResource.value = el ? el.dataset.res : null
}
function onLeave () {
  focused.value = null
  hoverResource.value = null
}

function onEscape (event) {
  const code = focused.value
  if (code && recipesPanel.value?.contains(event.target) && !calc.desired.some(item => item.codeName === code)) {
    // Return before clearing the filter: focusing a totals button sets it again.
    const row = totalsPanel.value?.querySelector(`button[data-res="${code}"]`)
    const destination = row ?? recipesPanel.value
    destination.focus()
  }
  onLeave()
}

// Options are fixed per resource and mode. Chips track hover themselves, so
// only the assignment and its displayed time can change within a group.
function recipeGroup (codeName, options) {
  const assigned = plan.value.assigned
  const active = assigned[codeName]
  const def = active ? null : defaultProduction(codeName)
  // The index distinguishes variants with the same facility and modification.
  const recipes = options.map((r, index) => ({
    r, index, active: isActiveFor(assigned, codeName, r), showDefault: r === def,
  }))
  return { codeName, recipes, active, time: active && planRecipeTime(active) }
}

// Shared links show every running step, never alternate recipes or dormant pins.
const pickerGroups = computed(() => {
  if (props.readonly) return plan.value.processes.map(({ item, recipe }) => recipeGroup(item, [recipe]))
  return focusItems(focused.value, calc.desired).flatMap(codeName => {
    const options = recipeOptions(codeName)
    return options.length ? [recipeGroup(codeName, options)] : []
  })
})

// Net energy across the plan (MWh, signed). Producers positive, consumers
// negative. Deficit (what must be imported) and produced are derived from it.
const energyNetMWh = computed(() => {
  let mwh = 0
  for (const p of plan.value.processes) mwh += energyMWh(p.recipe) * p.runs
  return mwh
})
const energyDeficitMWh = computed(() => Math.max(0, -energyNetMWh.value))
const energyProducedMWh = computed(() => {
  // Gross energy PRODUCED by power facilities (positive contributions
  // only), NOT the net — in 'produced' mode the resolver covers the
  // deficit with a power plant, so net ~0 while real production scales
  // with the requested target.
  let mwh = 0
  for (const p of plan.value.processes) mwh += Math.max(0, energyMWh(p.recipe) * p.runs)
  return mwh
})
// Show imported energy only if the plan has a deficit.
const energyInImports = computed(() => calc.energyImported && energyDeficitMWh.value > 1e-6)

// Per-building power aggregation + peak are pure (src/facility-calc/power.mjs,
// unit-tested): one row per facility and modification. Power-
// producing buildings sort LAST and contribute 0 to peak (they supply power,
// they don't demand it). See power.mjs for details.
const powerByFacility = computed(() => computePowerByFacility(plan.value))
const peakPowerMW = computed(() => computePeakPowerMW(powerByFacility.value))

// Build cost (base + modifications) of every facility the current plan uses,
// aggregated by resource. Empty only if no used facility has a known cost.
const buildingCostsValue = computed(() => buildingCosts(plan.value))
const buildingCostEntries = computed(() => sortedBuildingCostEntries(buildingCostsValue.value))

// Drop any override as well as restoring the import flag; a pin otherwise wins.
function importResource (codeName) {
  if (codeName === 'Energy') { toggleEnergy(calc); return }
  chooseRecipe(codeName, null, calc)
  if (DEFAULT_IMPORTED.includes(codeName)) {
    if (calc.skipAutoImport.includes(codeName)) toggleSkipAutoImport(codeName, calc)
  } else if (!calc.imported.includes(codeName)) {
    calc.imported.push(codeName)
  }
}

async function switchResource (event, codeName) {
  if (props.readonly) return
  const restoreFocus = event.detail === 0 && event.currentTarget === document.activeElement
  handleInputClick(codeName)
  // The button moves between imports and intermediates. Keep a keyboard
  // user's place without scrolling a pointer user away from nearby rows.
  if (restoreFocus) {
    await nextTick()
    const row = totalsPanel.value?.querySelector(`button[data-res="${codeName}"]`)
    row?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: 'nearest' })
  }
}

function handleInputClick (codeName) {
  if (codeName === 'Energy') { toggleEnergy(calc); return }
  if (plan.value.assigned[codeName]) { importResource(codeName); return }

  const def = defaultProduction(codeName)
  if (!def) return
  calc.imported = calc.imported.filter(c => c !== codeName)
  if (DEFAULT_IMPORTED.includes(codeName)) {
    if (!calc.skipAutoImport.includes(codeName)) toggleSkipAutoImport(codeName, calc)
  } else {
    chooseRecipe(codeName, def, calc)
  }
}

async function handleRecipePick (button, codeName, entry) {
  if (props.readonly) return
  // On phones, adding fuel or new facilities can grow totals by a screenful
  // above the recipe. Compensate only for movement the browser didn't anchor.
  const top = button.getBoundingClientRect().top
  if (entry.active) importResource(codeName)
  else chooseRecipe(codeName, entry.r, calc)
  await nextTick()
  if (button.isConnected && getComputedStyle(recipesPanel.value).overflowY === 'visible') {
    window.scrollBy(0, button.getBoundingClientRect().top - top)
  }
}

// Hide transport equivalents below half a container.
function ship (c, q) {
  const s = shippable(c, q)
  if (!s || s.count < 0.5) return null
  const v = Math.round(s.count * 10) / 10
  const num = Number.isInteger(v) ? String(v) : v.toFixed(1)
  return { num, unit: s.unit }
}

// Facilities list power label: consumers show "<MW>MW × <time>" (red, counted
// in Peak power); producers show their output (green, excluded from Peak);
// power-neutral buildings show just the time.
function facPowerText (f) {
  const time = fmtDuration(f.timeActive)
  const power = Math.max(f.consumptionKw, f.productionKw)
  const workload = f.timingIncomplete ? (time ? `${time} + unknown` : 'timing unavailable') : time
  if (!power) return workload
  const mw = fmtMW(power / 1000) + 'MW'
  if (!time || f.secondsByKw.size > 1 || f.timingIncomplete) return `${mw} · ${workload}`
  return `${mw} × ${time}`
}

function planRecipeTime(recipe) {
  if (!(recipe.duration > 0)) return 'timing unavailable'
  return fmtDuration(timeByRecipe.value.get(recipe)) || 'not running'
}

const sortBy = (a, b) => displayName(a[0]).localeCompare(displayName(b[0]))

const transportRow = ([codeName, quantity]) => ({ codeName, quantity, shipping: ship(codeName, quantity) })
const imports = computed(() => {
  const totals = { ...plan.value.raw }
  for (const [c, q] of Object.entries(plan.value.inputs)) totals[c] = (totals[c] || 0) + q
  // Show irreducible imports first, sorted by name within each group.
  const rows = Object.entries(totals).filter(([c]) => c !== 'Energy').sort(sortBy)
    .map(entry => ({ ...transportRow(entry), canProduce: recipeOptions(entry[0]).length > 0 }))
  return [...rows.filter(row => !row.canProduce), ...rows.filter(row => row.canProduce)]
})

// Show intermediates with no alternatives first. Energy uses gross production
// in MWh rather than the planner's intermediate item quantity.
const intermediates = computed(() => {
  const entries = Object.entries(plan.value.intermediate).filter(([c]) => c !== 'Energy').sort(sortBy)
  if (energyProducedMWh.value > 1e-6) entries.push(['Energy', energyProducedMWh.value])
  const rows = entries.map(([codeName, quantity]) => ({
    codeName,
    isEnergy: codeName === 'Energy',
    quantity,
    alternatives: recipeOptions(codeName).length > 1,
    inputs: plan.value.assigned[codeName]?.inputs.filter(i => i.codeName !== 'Energy') ?? [],
  }))
  return [...rows.filter(row => !row.alternatives), ...rows.filter(row => row.alternatives)]
})

const byDisplay = computed(() => Object.entries(plan.value.byproducts || {}).sort(sortBy).map(transportRow))
watch(plan, () => {
  const code = focused.value
  if (!code || (code === 'Energy' && energyInImports.value)) return
  const visible = [...imports.value, ...intermediates.value, ...byDisplay.value]
  if (!visible.some(row => row.codeName === code)) focused.value = null
})

function focusResource (code) {
  if (props.readonly) return
  if (recipeOptions(code).length) focused.value = code
}
</script>

<template>
  <div class="fac-calc" :class="{ readonly }" @keydown.esc="onEscape" @mouseover="onHover" @mouseleave="onLeave">
    <div v-if="!calc.desired.length && readonly" class="text-page">no products selected.</div>
    <div v-else-if="!calc.desired.length" class="text-page">
      <h1>Facility calculator</h1>
      <p>Search and select one or more items to produce and explore their supply chain.</p>
      <p><strong>Imports</strong> are input materials you bring in, and <strong>intermediates</strong> are materials you make on site; click a material to move it between the two. Hover on a material to select an alternative recipe.</p>
      <p>Power and time calculations assume full utilization of a single building.</p>
      <p>Works for more than just facilities.</p>
    </div>

    <div v-else class="fc-layout">
      <section ref="totalsPanel" class="fc-left" aria-label="Plan totals" tabindex="-1">
        <section v-if="readonly" class="fc-block products">
          <h3>products</h3>
          <div v-for="item in calc.desired" :key="item.codeName">
            <FacItem :code-name="item.codeName" :qty="item.qty" wrap :data-res="item.codeName" :highlight="isHighlighted"
                     :channel="item.inCrates === undefined ? null : item.inCrates ? 'crate' : 'item'" />
          </div>
        </section>
        <section v-if="imports.length || energyInImports" class="fc-block">
          <h3>imports</h3>
          <div class="io-list">
            <template v-for="({ codeName: c, quantity: q, shipping, canProduce }, index) in imports" :key="c">
              <div v-if="canProduce && index > 0 && !imports[index - 1].canProduce" class="input-separator"></div>
              <component :is="canProduce && !readonly ? 'button' : 'div'" class="input-row" :class="{ clickable: canProduce && !readonly }"
                   :type="canProduce && !readonly ? 'button' : undefined" :data-res="c" :data-kind="canProduce ? undefined : 'self'"
                   @mouseenter="focusResource(c)" @focus="focusResource(c)" @click="canProduce && switchResource($event, c)">
                <FacItem :codeName="c" :qty="fmt(q)" :title="displayName(c)" :highlight="isHighlighted" />
                <span v-if="shipping" class="ship"><span class="n">{{ shipping.num }}</span><span class="u">{{ shipping.unit }}</span></span>
              </component>
            </template>
            <component v-if="energyInImports" :is="readonly ? 'div' : 'button'" :class="{ clickable: !readonly }" class="input-row" :type="readonly ? undefined : 'button'" data-res="Energy"
                 @click="switchResource($event, 'Energy')" :title="readonly ? undefined : 'toggle energy: import / produce'"
                 @mouseenter="focusResource('Energy')" @focus="focusResource('Energy')">
              <FacItem codeName="Energy" :qty="fmtEnergyMWh(energyDeficitMWh)" label="MWh" :highlight="isHighlighted" />
            </component>
          </div>
        </section>

        <section v-if="intermediates.length" class="fc-block">
          <h3>intermediates</h3>
          <div class="io-list">
            <template v-for="({ codeName: c, quantity: q, isEnergy, alternatives, inputs }, index) in intermediates" :key="c">
              <div v-if="alternatives && index > 0 && !intermediates[index - 1].alternatives" class="input-separator"></div>
              <component :is="readonly ? 'div' : 'button'" class="inter-row" :type="readonly ? undefined : 'button'" :data-res="c"
                   :title="isEnergy && !readonly ? 'toggle energy: import / produce' : undefined"
                   @click="switchResource($event, c)" @focus="focusResource(c)" @mouseenter="focusResource(c)">
                <FacItem :codeName="c" :qty="isEnergy ? fmtEnergyMWh(q) : fmt(q)" :label="isEnergy ? 'MWh' : null"
                         :title="displayName(c)" :highlight="isHighlighted" />
                <span class="recipe-anno" v-if="inputs.length">
                  <span v-for="(inp, k) in inputs" :key="k" class="ingredient" :data-res="inp.codeName" data-kind="input">
                    <img :src="gameIconUrl(inp.codeName)" class="anno-icon" :alt="displayName(inp.codeName)"
                         :class="{ 'hl-input': isHighlighted(inp.codeName) }"
                         @error="$event.target.style.visibility = 'hidden'" />
                  </span>
                </span>
              </component>
            </template>
          </div>
        </section>

        <section v-if="byDisplay.length" class="fc-block">
          <h3>by-products</h3>
          <div class="io-list">
            <div v-for="{ codeName: c, quantity: q, shipping } in byDisplay" :key="c" class="by-row input-row"
                 :data-res="c" data-kind="self" @mouseenter="focusResource(c)">
              <FacItem :codeName="c" :qty="fmt(q)" :title="displayName(c)" :highlight="isHighlighted" />
              <span v-if="shipping" class="ship"><span class="n">{{ shipping.num }}</span><span class="u">{{ shipping.unit }}</span></span>
            </div>
          </div>
        </section>

        <section v-if="powerByFacility.length" class="fc-block">
          <h3>facilities</h3>
          <div class="power-list">
            <div v-for="f in powerByFacility" :key="f.facilityKey + '|' + (f.mod || '')" class="power-row">
              <img :src="recipeStationIconUrl(f.facilityKey)" :data-item-code="f.facilityKey"
                   class="fac-icon" alt=""
                   @error="$event.target.style.visibility = 'hidden'" />
              <span class="nm" :data-item-code="f.facilityKey" :title="f.label">{{ f.label }}</span>
              <span class="pw" :title="facilityTimingHelp(f)" :class="{ neg: f.consumptionKw > 0, pos: f.productionKw > 0 }">{{ facPowerText(f) }}</span>
            </div>
          </div>
          <div v-if="peakPowerMW || buildingCostEntries.length" class="summary">
            <span class="sum-cell peak" title="Peak draw with distinct upgrades running in parallel"><span class="peak-val">{{ fmtMW(peakPowerMW) }}</span>MW</span>
            <span class="sum-cell mod-cost" v-for="[code, q] in buildingCostEntries" :key="code" :data-item-code="code" :title="displayName(code)">
              <span class="mc-qty">{{ q }}</span><span class="mc-x">x</span>
              <img :src="gameIconUrl(code)" class="mc-icon" :alt="displayName(code)"
                   @error="$event.target.style.visibility = 'hidden'" />
            </span>
            <span class="sum-cell muted" v-if="!buildingCostEntries.length">no build cost data</span>
          </div>
        </section>
      </section>

      <section ref="recipesPanel" class="fc-right" aria-label="Recipes" tabindex="-1">
        <div v-for="g in pickerGroups" :key="g.codeName" v-memo="[readonly, g.active, g.time]" class="group">
          <h3 class="group-label">{{ displayName(g.codeName) }}</h3>
          <component :is="readonly ? 'div' : 'button'"
            v-for="entry in g.recipes"
            :key="entry.index"
            class="recipe-row"
            :type="readonly ? undefined : 'button'"
            :class="{ active: entry.active }"
            :aria-pressed="readonly ? undefined : entry.active"
            :title="entry.r.order?.timing ?? (!readonly && entry.active ? 'click to deactivate' : '')"
            @click="handleRecipePick($event.currentTarget, g.codeName, entry)"
          >
            <span class="fac-info">
              <img :src="recipeStationIconUrl(entry.r.facilityKey)" class="fac-icon" :data-item-code="entry.r.facilityKey" alt=""
                   @error="$event.target.style.visibility = 'hidden'" />
              <span class="fac-label" :data-item-code="entry.r.facilityKey">{{ modLabel(entry.r) }}</span><sup v-if="recipeTechTier(entry.r) >= 2"
                         class="tier-badge"
                         :title="`Tech tier ${recipeTechTier(entry.r)} — not available from the start; requires advancing the tech tree`">T{{ recipeTechTier(entry.r) }}</sup>
            </span>
            <span class="io-inputs">
              <FacItem v-for="(inp, k) in entry.r.inputs" :key="k" :codeName="inp.codeName" :qty="entry.r.order ? Number(inp.quantity.toFixed(2)) : inp.quantity" :channel="inp.channel" :title="displayName(inp.codeName)"
                       :data-res="inp.codeName"
                       data-kind="input" :highlight="isHighlighted" />
              <PowerChip v-if="entry.r.powerDelta < 0" :recipe="entry.r" />
            </span>
            <span class="arrow-col">→</span>
            <span class="io-outputs">
              <FacItem v-for="(out, k) in entry.r.outputs.filter(o => o.codeName !== 'Energy')" :key="k" :codeName="out.codeName" :qty="out.quantity" :channel="out.channel" :title="displayName(out.codeName)"
                       :data-res="out.codeName"
                       data-kind="output" :highlight="isHighlighted" />
              <small v-if="entry.r.order?.crates">{{ entry.r.order.crates }} {{ entry.r.order.crates === 1 ? 'crate' : 'crates' }}</small>
              <PowerChip v-if="entry.r.powerDelta > 0" :recipe="entry.r" />
            </span>
            <span class="io-time" :title="entry.active ? entry.r.order?.timing ?? recipeTimingHelp(entry.r) : undefined" :class="{ visible: entry.active || entry.showDefault, default: entry.showDefault }">{{ entry.active ? g.time : (entry.showDefault ? '(default)' : '') }}</span>
          </component>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped lang="sass">
.fac-calc
  container: facility-plan / inline-size
  &:has(.fc-layout)
    max-width: 1250px

.fc-layout
  display: grid
  grid-template-columns: min(48%, 426px) minmax(0, 1fr)
  gap: 24px
  align-items: start

// Keep both columns within the workspace, including the detail pane padding.
// A long list of target recipes must not scroll the totals off the page.
.fc-left, .fc-right
  min-width: 0
  overflow-y: auto
  overflow-x: hidden
  height: calc(100dvh - var(--bar-height, 0px) - 32px)
  display: flex
  flex-direction: column

  > *
    flex-shrink: 0

  &::-webkit-scrollbar
    width: 3px

  &::-webkit-scrollbar-thumb
    background: #444
    border-radius: 2px

.fc-left
  padding-right: 16px

.fc-block
  margin-bottom: 12px

  h3
    margin: 0 0 8px
    margin-right: 8px
    font-size: 15px
    color: #999
    text-transform: uppercase
    letter-spacing: .04em
    border-bottom: 1px solid #333
    padding-bottom: 4px

button.input-row, .inter-row, .recipe-row
  background: transparent
  border: 0
  color: inherit
  font: inherit
  text-align: left

  &:focus-visible
    outline: 2px solid #bbb
    outline-offset: -2px

.inter-row
    box-sizing: border-box
    display: flex
    align-items: center
    gap: 8px
    padding: 1px 8px
    border-radius: 4px
    cursor: pointer
    width: 100%

    .recipe-anno
      margin-left: auto
      display: flex
      align-items: center
      gap: 3px
      flex-shrink: 0

      .ingredient
        display: inline-flex
        align-items: center
        gap: 3px
        overflow-wrap: anywhere

      .anno-icon
        width: 22px
        height: 22px
        object-fit: contain
        flex-shrink: 0

    &:hover
      background: #262626

    .fac-item
      overflow: hidden
      max-width: 100%

.input-row
    box-sizing: border-box
    display: flex
    align-items: center
    gap: 8px
    padding: 1px 8px
    border-radius: 4px
    width: 100%
    cursor: default
    opacity: 0.65

    &.clickable
      cursor: pointer
      opacity: 1

      &:hover
        background: #262626

    .fac-item
      overflow: hidden
      max-width: 100%

.ship
  margin-left: auto
  font-weight: 600
  white-space: nowrap
  font-size: 16px

  .n
    color: #e8c674
  .u
    color: #ddd
    margin-left: 2px

.input-separator
  height: 0
  border-top: 1px dashed #333
  margin: 2px 8px
  align-self: stretch

.muted
  color: #777
  font-size: 15px

.io-list
  display: flex
  flex-direction: column
  align-items: flex-start

// Hover-highlight: when a resource is hovered anywhere on the page, EVERY icon
// where that resource appears (left-panel rows, recipe inputs/outputs, and
// annotation icons) is outlined — hovering a row or an icon now behaves the
// same. The ring uses a NEGATIVE outline-offset so it is drawn *inside* the
// icon and can never be clipped by an ancestor's `overflow: hidden` (the rows
// and the right-panel `.io-inputs`/`.io-outputs` all clip `.fac-item`).
.fac-item.hl-input :deep(img),
.anno-icon.hl-input
  outline: 2px solid #e8c674
  outline-offset: -2px
  border-radius: 3px

// Raise the highlighted chip above its siblings so the ring is never painted
// over by a later-in-DOM icon or row (z-index only takes effect on a positioned
// element).
.fac-item.hl-input
  position: relative
  z-index: 5

.anno-icon.hl-input
  position: relative
  z-index: 5

// The rows clip `.fac-item` with `overflow: hidden`, which would chop the
// left side of the icon's outline ring. Flip it to visible on the highlighted
// state so the ring draws fully — the name still truncates via its own `.nm`
// overflow, so layout is unaffected. (The negative outline-offset above makes
// this belt-and-suspenders; the ring is already drawn inside the icon.)
.input-row .fac-item.hl-input,
.inter-row .fac-item.hl-input,
.by-row .fac-item.hl-input,
.io-inputs .fac-item.hl-input,
.io-outputs .fac-item.hl-input
  overflow: visible

.by-row
  opacity: 1

.power-list
  display: flex
  flex-direction: column
  align-items: flex-start

.power-row
  flex-wrap: wrap
  row-gap: 0
  box-sizing: border-box
  display: flex
  align-items: center
  column-gap: 8px
  padding: 1px 8px
  border-radius: 4px
  width: 100%

  .fac-icon
    width: 28px
    height: 28px
    object-fit: contain
    flex-shrink: 0

  .nm
    color: #ddd
    font-size: 15px
    flex: 1 1 auto
    min-width: 0
    overflow-wrap: anywhere

  .pw
    color: #9ad
    font-size: 14px
    white-space: nowrap
    font-variant-numeric: tabular-nums
    flex-shrink: 0
    margin-left: auto
    text-align: right

    &.neg
      color: #e07a7a

    &.pos
      color: #7ecc7e

.summary
  margin-top: 6px
  display: flex
  flex-wrap: wrap
  justify-content: center
  align-items: center
  gap: 12px
  overflow-wrap: anywhere
  font-size: 14px
  color: #ddd

  .sum-cell
    display: inline-flex
    align-items: center
    gap: 3px

    &.muted
      color: #777

    // Peak power: number glued to 'MW' (no space); only the number is orange.
    &.peak
      gap: 0
      font-weight: 600
      font-variant-numeric: tabular-nums

      .peak-val
        color: #e8c674

  .mod-cost
    // Let long material names wrap, not the digits in their quantities.
    .mc-qty, .mc-x
      flex-shrink: 0
      white-space: nowrap
    .mc-qty
      font-weight: 600
      font-variant-numeric: tabular-nums
      color: #e8c674

    .mc-x
      color: #999

    .mc-icon
      flex-shrink: 0
      width: 20px
      height: 20px
      object-fit: contain

// Each target or resource has its own recipe group.
.group
  margin-bottom: 12px
  border-right: 1px solid #555
  padding-right: 12px

.group-label
  position: absolute
  clip-path: inset(50%)
  width: 1px
  height: 1px
  overflow: hidden
  margin: 0

.readonly
  .inter-row, .recipe-row
    cursor: default
  .recipe-row.active:hover
    background: var(--green-active)

.recipe-row
  box-sizing: border-box
  position: relative
  display: grid
  width: 100%
  grid-template-columns: 68px minmax(0, 1fr) auto minmax(0, 1fr) minmax(80px, max-content)
  gap: 6px 8px
  padding: 6px 8px
  border-radius: 4px
  cursor: pointer

  // Thin separator between recipes (same rule as the group header).
  & + &
    border-top: 1px solid #2a2a2a

  &:hover
    background: #262626

  .fac-info
    display: flex
    flex-direction: column
    align-items: center
    gap: 2px
    align-self: stretch
    min-width: 0

    .fac-icon
      width: 48px
      height: 48px
      object-fit: contain
      display: block

    .fac-label
      font-size: 9px
      color: #aaa
      text-align: center
      line-height: 1.2
      width: 100%
      overflow-wrap: break-word

    // Tech-tier superscript (T2/T3) for facilities not available from the
    // start — see FACILITY_TIER in recipes.mjs (sourced from the wiki).
    .tier-badge
      font-size: 9px
      font-weight: 700
      line-height: 1
      color: #e8c674
      cursor: help

  .io-inputs, .io-outputs
    display: flex
    flex-direction: column
    gap: 2px
    min-width: 0

    small
      color: #aaa

    .power-chip
      white-space: normal

      :deep(.qty)
        min-width: 0
        flex-shrink: 1

  .arrow-col
    color: #888
    align-self: center
    margin-right: 4px

  // Energy pseudo-resource now renders via <FacItem> (codeName="Energy"),
  // so it shares FacItem's exact styling. No bespoke .energy-row styles.

  .io-time
    color: #9ad
    font-size: 13px
    white-space: nowrap
    font-variant-numeric: tabular-nums
    justify-self: end
    align-self: start
    visibility: hidden

    &.visible
      visibility: visible

    &.default
      color: #8a8a8a

  &.active
    background: var(--green-active)

    // Hover on the active recipe: slightly lighter than --green-active so the
    // user gets feedback that it is clickable to deactivate (unassign).
    &:hover
      background: #244824

// Keep full names readable when the two columns are compressed or stacked.
@container facility-plan (width > 580px)
  .input-row, .inter-row, .power-row
    padding-block: 0

  .inter-row .fac-item
    flex: 1 1 0

@container facility-plan (max-width: 1050px)
  .recipe-row .fac-item :deep(.nm)
    white-space: normal
    overflow-wrap: anywhere

@container facility-plan (max-width: 580px)
  .fac-item :deep(.nm)
    white-space: normal
    overflow-wrap: anywhere

@container facility-plan (max-width: 850px)
  .fc-layout
    gap: 14px

  .fc-left
    padding-right: 0

  .summary
    gap: 5px
    font-size: 13px

  .input-row, .inter-row, .power-row
    flex-wrap: wrap
    gap: 0 6px
    padding-inline: 4px

  .input-row .fac-item, .inter-row .fac-item
    flex: 1 1 min-content

    :deep(.nm)
      overflow-wrap: break-word

  .power-row
    .nm
      flex: 1 1 8rem
    .pw
      font-size: 13px

// Longer station names and unknown durations need the extra row at half HD.
@container facility-plan (max-width: 1050px)
  .group
    border: 0
    padding-right: 0

  // Move station and workload above the inputs/outputs before the columns
  // become too narrow to fit the names, power and quantities side by side.
  .recipe-row
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr)
    gap: 3px 5px

    .fac-info
      grid-area: 1 / 1 / 2 / 3
      flex-direction: row
      gap: 4px
      .fac-icon
        width: 28px
        height: 28px
      .fac-label
        text-align: left
        width: auto
        font-size: 13px
    .io-inputs
      grid-area: 2 / 1
    .arrow-col
      grid-area: 2 / 2
      margin: 0
    .io-outputs
      grid-area: 2 / 3
    .io-time
      grid-area: 1 / 3
      align-self: center

@container facility-plan (max-width: 580px)
  .fc-layout
    grid-template-columns: minmax(0, 1fr)

  .fc-left, .fc-right
    height: auto
    overflow: visible

@container facility-plan (max-width: 430px) or (580px < width <= 850px)
  // If a word cannot fit beside the icon and count, let the name use the
  // full column rather than splitting the word across short lines.
  .recipe-row .fac-item
    flex-wrap: wrap
    row-gap: 0

    :deep(.nm)
      flex: 1 0 min-content
      max-width: 100%
      overflow-wrap: break-word

@media (pointer: coarse), (max-width: 600px)
  button.input-row, button.inter-row
    min-height: 44px
</style>
