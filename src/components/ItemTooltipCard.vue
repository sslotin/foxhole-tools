<script>
// Only cache static summaries of known catalog items. Recipe rows, focus,
// placement and the selected presentation remain local to the current card.
const summaries = new Map()
const amount = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
</script>

<script setup>
import { computed } from 'vue'
import { metadata, recipes } from '../game-data.mjs'
import { gameIconUrl } from '../game-icon.mjs'
import { itemPath } from './catalog-comparison.mjs'
import { catalogPresentation, normalizeCatalogDesign } from './catalog-presentation.mjs'
import { stationRecipes } from '../facility-calc/legacy.mjs'
import { displayName, isLiquid } from '../facility-calc/recipes.mjs'
import { productionRecipes } from './production-recipes.js'
import { unitsPerCrate } from './crate-size.mjs'
import { tooltipAmmo } from './item-tooltip-ammo.mjs'
import CatalogFacts from './CatalogFacts.vue'

// Content only: its owner supplies positioning, visibility and tooltip semantics.
const props = defineProps({
  code: { type: String, required: true },
  design: { type: String, default: 'compact' },
})
const design = computed(() => normalizeCatalogDesign(props.design))
const card = computed(() => {
  const code = props.code
  if (!Object.hasOwn(metadata, code)) return null
  if (!summaries.has(code)) summaries.set(code, catalogPresentation(code, metadata, recipes.facilities, { limit: 3 }))
  return summaries.get(code)
})
const crate = computed(() => unitsPerCrate(props.code))
const rows = computed(() => {
  const code = props.code, entry = metadata[code]
  if (!entry || entry.isFamily) return []
  const made = productionRecipes(code, entry, { includeUses: false })
  // Show the material ratio per refined unit (one can for liquids), not a queue time.
  for (const recipe of stationRecipes(code)) {
    const queue = recipe.order.queue
    if (!queue) continue
    made.push({ label: recipe.facility,
      inputs: [{ codeName: queue.sourceCodeName, quantity: 1 / queue.yieldModifier }],
      outputs: [{ codeName: code, quantity: isLiquid(code) ? entry.volumeLiters : 1, channel: isLiquid(code) ? 'liquid' : 'item' }],
    })
  }
  return made
})
const ammo = computed(() => tooltipAmmo(props.code))
const wide = computed(() => ammo.value.reduce((n, group) => n + group.items.length, 0) >= 10)
const facts = computed(() => card.value.facts.filter(fact => fact.label !== 'Ammo' && fact.label !== 'Crate size' &&
  (fact.label !== 'Build cost' || !rows.value.some(row => row.kind === 'build'))))
function quantity({ quantity, channel }) {
  return amount.format(quantity) + (channel === 'liquid' ? ' L' : channel === 'crate' ? (quantity === 1 ? ' crate' : ' crates') : '')
}
</script>

<template>
  <div v-if="card" class="item-tooltip-card" :class="{ wide }" :data-design="design">
    <div class="card-heading">
      <img :key="code" class="card-icon" :src="gameIconUrl(code)" alt="" @error="$event.target.style.visibility = 'hidden'" />
      <div>
        <p class="card-kind">{{ card.type }}<template v-if="card.faction"> · {{ card.faction }}</template><span v-if="crate" class="card-crate"> · {{ crate }} per crate</span></p>
        <p class="card-title">{{ card.name }}</p>
      </div>
      <a class="card-link" :href="itemPath(code)" target="_blank" rel="noopener noreferrer" :aria-label="`Open ${card.name} in data (new tab)`">data ↗</a>
    </div>
    <p v-if="card.description" class="card-excerpt">{{ card.description }}</p>
    <div v-for="group in ammo" :key="group.label" class="card-ammo">
      <p>{{ group.label }}<template v-if="group.items.length > 1"> · {{ group.items.length }}</template></p>
      <ul>
        <li v-for="item in group.items" :key="item.code">
          <img :src="gameIconUrl(item.code)" alt="" width="20" height="20" @error="$event.target.style.visibility = 'hidden'">
          {{ item.name }}
        </li>
      </ul>
    </div>
    <div v-if="rows.length" class="card-recipes">
      <div v-for="(row, index) in rows" :key="index" class="card-recipe">
        <span class="station">{{ row.kind?.startsWith('mpf-') ? `MPF ×${row.crates}` : row.label }}</span>
        <span class="materials">
          <template v-for="(side, i) in [row.inputs, row.outputs]" :key="i">
            <span v-if="i && row.inputs.length" class="arrow">→</span>
            <span v-for="edge in side" :key="edge.codeName" class="material" :title="displayName(edge.codeName)">
              {{ quantity(edge) }}<img :src="gameIconUrl(edge.codeName)" :alt="displayName(edge.codeName)" width="21" height="21">
            </span>
          </template>
        </span>
      </div>
    </div>
    <CatalogFacts :design="design" :facts="facts" />
  </div>
</template>

<style scoped>
.item-tooltip-card {
  box-sizing: border-box;
  width: max-content;
  max-width: min(22rem, 100%);
  padding: .65rem .75rem;
  border: 1px solid #49566a;
  border-radius: .65rem;
  background: #191e25;
  color: #eef2f8;
  font-size: .9rem;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.item-tooltip-card.wide { width: 34rem; max-width: 100%; }
.card-ammo { margin-block: .5rem; font-size: .8rem; }
.card-ammo p { margin: 0 0 .2rem; color: #bdc9db; font-size: .76rem; }
.card-ammo ul {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(min(14rem, 100%), 1fr));
  gap: .15rem .6rem; list-style: none; margin: 0; padding: 0;
}
.card-ammo li { display: flex; align-items: center; gap: .35rem; }
.card-ammo img { flex: none; object-fit: contain; }
.card-heading { display: flex; gap: .65rem; align-items: center; }
.card-heading + * { margin-top: .55rem; }
.card-link { align-self: flex-start; margin-left: auto; white-space: nowrap; color: #b3cbdc; font-size: .82rem; text-decoration: none; }
.card-link:is(:hover, :focus-visible) { color: white; text-decoration: underline; }
.card-icon { flex: none; width: 2rem; height: 2rem; object-fit: contain; }
.card-kind, .card-title { margin: 0; }
.card-kind { color: #bdc9db; font-size: .76rem; }
.card-title { font-weight: 700; }
[data-design="technical"] { border-radius: .2rem; }
[data-design="technical"] .card-kind { font-family: monospace; }
[data-design="editorial"] { border-color: #675940; background: #25221e; }
[data-design="editorial"] .card-title { font: 1.25rem/1.12 Georgia, serif; }
[data-design="editorial"] .card-kind { color: #ded0ae; }
.card-excerpt {
  margin: .55rem 0;
  color: #ded8ce;
  font-size: .82rem;
}
.card-crate { white-space: nowrap; }
.card-recipes { margin-block: .5rem; font-size: .8rem; }
.card-recipes:last-child { margin-bottom: 0; }
.card-recipe {
  display: grid; grid-template-columns: 36% 1fr; gap: .4rem; align-items: center;
  border-top: 1px solid #39434f; padding: 3px 0;
}
.station, .arrow { color: #bdc9db; }
.materials, .material { display: flex; align-items: center; }
.materials { gap: 2px 6px; flex-wrap: wrap; color: #e8c674; font-variant-numeric: tabular-nums; }
.material { gap: 2px; white-space: nowrap; }
.material img { object-fit: contain; }
</style>
