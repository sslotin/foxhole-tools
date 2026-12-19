<script setup>
import { computed, provide, inject } from 'vue'
import Item from './Item.vue'
import { getTarget, relevantItems } from './items.js'
import { eligibleCodes, rowPreference } from './report-settings.mjs'
import { frontlineOrder } from '../reports/layout.mjs'
import { defaultFormula, rowGroups } from '../reports/profiles.mjs'
import { parseFormula, formulaTarget } from '../reports/formula.mjs'
import { columnStats } from '../reports/frontline-stats.mjs'
import FrontlineStat from '../reports/FrontlineStat.vue'

const props = defineProps(['activeReport', 'referenceReport', 'profile'])
provide('activeReport', props.activeReport)
provide('referenceReport', props.referenceReport)
const settings = inject('settings')
const addedItems = computed(() => eligibleCodes.frontline.filter(name =>
  !Object.hasOwn(relevantItems, name) && rowPreference(settings, 'frontline', name) === 'show'
))
const stats = computed(() => props.profile?.stats ?? columnStats())
// Empty columns still own their stat when all of their items have been moved.
const groups = computed(() => {
  const order = props.profile?.order ?? (addedItems.value.length ? [...frontlineOrder, null, ...addedItems.value] : frontlineOrder)
  return rowGroups(order, true)
})
const counts = Object.fromEntries(Object.entries(props.activeReport.items).map(([code, value]) => [code, value.count]))
const context = computed(() => ({ targetShirts: settings.targetShirts, counts }))
// Compile once per distinct expression in this layout. A shirt slider change
// only needs to evaluate it against the new context, not tokenize it again.
const formulas = computed(() => {
  if (!props.profile) return []
  const compiled = new Map()
  return props.profile.order.filter(Boolean).map(code => {
    const text = props.profile.formulas[code] || defaultFormula(code, settings.warden)
    if (!compiled.has(text)) {
      try { compiled.set(text, parseFormula(text)) }
      catch { compiled.set(text, null) }
    }
    return [code, compiled.get(text)]
  })
})
const configuredTargets = computed(() => Object.fromEntries(formulas.value.map(([code, calculate]) =>
  [code, calculate ? formulaTarget(calculate, context.value) ?? 0 : 0]
)))
</script>

<template>
  <div class="inventory-report" :class="{ compact: profile }">
    <slot :stats="stats" :context="context">
      <div v-for="(group, index) in groups" :key="index" class="section">
        <FrontlineStat v-if="stats[index]" :stat="stats[index]" :column="index" :context="context" />
        <Item v-for="name in group" :key="name" :name="name" :workspace="!!profile" :short-name="profile?.shortNames?.[name]"
          :display-at-zero="profile?.zero[name] ?? (getTarget(name, settings) > 0)" :formula-target="configuredTargets[name]" />
      </div>
    </slot>
  </div>
</template>

<style scoped lang="sass">
.inventory-report
  display: flex
  flex-wrap: wrap
  justify-content: center
  width: 944px
  margin: 0 auto

.section, :slotted(.section)
  width: 118px // 112px card + 6px between columns

@media (prefers-reduced-motion: no-preference)
  .inventory-report
    :deep(.expand-enter-active), :deep(.expand-leave-active)
      transition: grid-template-rows 180ms ease-out
    :deep(.expand-enter-from), :deep(.expand-leave-to)
      grid-template-rows: 0fr

// Keep the two original rows of eight groups beside the scan rail at half HD.
@for $step from 28 through 39
  @container report (#{944px * $step * .025} <= width < 944px)
    .compact
      zoom: $step * .025

// Use every available pixel where CSS length division is supported. Older
// browsers fall back to the stepped zoom above.
@supports (zoom: calc(100cqw / 944px))
  @container report (660.8px <= width < 944px)
    .compact
      zoom: calc(100cqw / 944px)

@container report (660.8px <= width < 849.6px)
  .compact
    :deep(.count)
      font-size: 20px
    :deep(.name)
      font-size: 13px
      letter-spacing: -.3px

// Tall, narrow windows have space for full-height tiles even after zooming
// the eight columns down to fit. Keep the shirt slider over the entire tile.
@media (min-height: 905px)
  @container report (740px <= width < 849.6px)
    .compact
      :deep(.item)
        padding-block: 6px
      :deep(.item :is(input[type=range], .bar))
        height: 58px
        margin-top: -6px
      :deep(.name)
        margin-top: 29px
      :deep(.change)
        margin-top: -5px

@container report (width < 660.8px)
  .compact
    width: 100%

    .section:not(:has(.item, .column-stat:not(:empty)))
      display: none

@container report (301px <= width < 354px)
  .compact
    zoom: .85
</style>
