<script setup>
// "Production" infobox for the Search detail page. Lists every way the item is
// made or consumed as facility-calculator-style recipe rows (no active
// highlighting). Items link back to their own catalog pages.
import { computed } from 'vue'
import { recipeStationIconUrl } from './recipe-station-icon.mjs'
import FacItem from './FacItem.vue'
import PowerChip from './PowerChip.vue'
import { fmtDuration } from './powerFormat.mjs'

const props = defineProps({
  recipes: { type: Array, default: () => [] },
  title: { type: String, default: 'Production' },
  expanded: { type: Boolean, default: false },
})
const emit = defineEmits(['select'])

const groups = computed(() => [
  { id: 'made', title: props.title, rows: props.recipes.filter(r => r.kind !== 'facility-in') },
  { id: 'used', title: 'Used in facility recipes', rows: props.recipes.filter(r => r.kind === 'facility-in') },
].filter(g => g.rows.length))
const amount = new Intl.NumberFormat('en', { maximumFractionDigits: 2 })
const isMpf = row => row.kind.startsWith('mpf-')
</script>

<template>
  <component v-for="g in groups" :key="g.id" :is="!expanded && g.rows.length > 10 ? 'details' : 'section'" class="infobox">
    <component :is="!expanded && g.rows.length > 10 ? 'summary' : 'h3'" class="infoclass">
      {{ g.title }}<template v-if="g.rows.length > 10"> ({{ g.rows.length }})</template>
    </component>
    <div v-for="(row, i) in g.rows" :key="i" class="recipe-row">
      <span class="fac-info">
        <img v-if="row.iconKey" :src="recipeStationIconUrl(row.iconKey)" class="fac-icon" loading="lazy" alt=""
             @error="$event.target.style.visibility = 'hidden'" />
        <span class="fac-label">{{ row.label }}</span>
        <span v-if="!row.powerDelta" class="fac-label" :title="row.timing">
          {{ row.duration > 0 ? `${fmtDuration(row.duration)} ${isMpf(row) ? 'nominal' : 'base'}` : 'timing unavailable' }}
        </span>
      </span>
      <div class="io-inputs">
        <template v-if="row.baseInputs">
          <small>before discount</small>
          <FacItem v-for="(inp, k) in row.baseInputs" :key="k" :code-name="inp.codeName" :qty="amount.format(inp.quantity)" plain link @select="emit('select', $event)" />
          <small>after discount</small>
        </template>
        <FacItem v-for="(inp, k) in row.inputs" :key="k" :code-name="inp.codeName" :qty="amount.format(inp.quantity)"
                 :channel="inp.channel" :plain="!row.facilityKey" link @select="emit('select', $event)" />
        <small v-if="!row.inputs.length && row.kind === 'build'">cost not verified</small>
        <PowerChip v-if="row.powerDelta < 0" :recipe="row" />
      </div>
      <span class="arrow-col">→</span>
      <div class="io-outputs">
        <template v-for="(out, k) in row.outputs" :key="k">
          <FacItem :code-name="out.codeName" :qty="amount.format(out.quantity)" :disp="out.disp"
                   :channel="out.channel" :plain="!row.facilityKey" link @select="emit('select', $event)" />
          <small v-if="out.disp">{{ amount.format(out.quantity) }} units total</small>
        </template>
        <PowerChip v-if="row.powerDelta > 0" :recipe="row" />
      </div>
    </div>
  </component>
</template>

<style scoped lang="sass">
.infobox
  box-sizing: border-box
  border: 1px solid #2a2a2a
  border-radius: 8px
  padding: 4px 0
  margin-bottom: 14px
  width: 100%
  background: #141414

  summary
    cursor: pointer

  .infoclass
    margin: 0
    padding: 8px 14px
    font-size: 14px
    font-weight: 600
    letter-spacing: 0.02em
    color: #b7c8dd
    border-bottom: 1px solid #2a2a2a

.recipe-row
  display: grid
  grid-template-columns: 64px minmax(0, 1fr) auto minmax(0, 1fr)
  gap: 6px 8px
  padding: 6px 14px
  align-items: start

  & + &
    border-top: 1px solid #2a2a2a

  .fac-info
    display: flex
    flex-direction: column
    align-items: center
    gap: 2px
    min-width: 0

    .fac-icon
      width: 40px
      height: 40px
      object-fit: contain
      display: block

    .fac-label
      font-size: 10px
      color: #aaa
      text-align: center
      line-height: 1.2
      overflow-wrap: break-word

  .io-inputs,
  .io-outputs
    display: flex
    flex-direction: column
    gap: 2px
    min-width: 0

  .arrow-col
    color: #888
    align-self: center
    margin-right: 4px

  // Article readers need the full names, unlike the calculator's compact chips.
  :deep(.fac-item), :deep(.fac-item .nm), small
    white-space: normal
    overflow-wrap: anywhere

  :deep(.power-chip .qty)
    flex-shrink: 1
    min-width: 0

@container item-article (max-width: 560px)
  .recipe-row
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr)
    gap: 5px 6px
    padding: 8px 10px

    .fac-info
      grid-column: 1 / -1
      flex-direction: row
      flex-wrap: wrap
      gap: 2px 6px

      .fac-icon
        width: 28px
        height: 28px
        flex-shrink: 0

      .fac-label
        font-size: 13px
        text-align: left

    .arrow-col
      align-self: start
      margin: 4px 0 0
      font-size: 14px

    :deep(.fac-item)
      gap: 3px
      margin: 0
      min-height: 28px
      font-size: 14px
      line-height: 1.25

    :deep(.fac-item img)
      width: 20px
      height: 20px
</style>