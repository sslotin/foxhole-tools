<script>
import { damageModel } from '../game-data.mjs'
const { blastPayloads } = damageModel
const hasContactModel = Object.values(blastPayloads).some(p => p.impact)

// Factory ingredients, construction materials and aircraft fits are static
// across articles. Build the reverse index only on the first detail visit.
let uses
</script>

<script setup>
import { computed, ref, useId, watch } from 'vue'
import { gameIconUrl } from '../game-icon.mjs'
import { catalogWikiUrl } from './catalog-wiki.mjs'
import { followCatalogLink, itemPath } from './catalog-comparison.mjs'
import { linearBlastImpact } from '../../parser/hit-counts.mjs'
import { articleDamage } from './article-damage.mjs'
import { metadata, recipes as recipeIndex, factoryOperations, facilityStandaloneMods, mpfPacks } from '../game-data.mjs'
import { formatEntry } from './metadata-format.js'
import { articleType, detailLayout, otherUses } from './detail-layout.mjs'
import { catalogAmmo } from './item-tooltip-ammo.mjs'
import { articleRows } from './article-rows.mjs'
import { catalogPresentation, normalizeCatalogDesign } from './catalog-presentation.mjs'
import CatalogFacts from './CatalogFacts.vue'
import DetailRows from './DetailRows.vue'
import VehicleComponents from './VehicleComponents.vue'
import ResourceGathering from './ResourceGathering.vue'
import resourceFields from '../../parser/data/resource-fields.json'
import ProductionBox from './ProductionBox.vue'
import { productionRecipes, buildingRecipes } from './production-recipes.js'

const { users: compatible } = catalogAmmo()
uses ??= otherUses(metadata, recipeIndex.factory)

const props = defineProps({
  codeName: { type: String, default: undefined },
  design: { type: String, default: 'compact' },
})
const emit = defineEmits(['select'])
const design = computed(() => normalizeCatalogDesign(props.design))
const expanded = computed(() => design.value === 'technical')
const wikiUrl = computed(() => catalogWikiUrl(detailCode.value) ?? catalogWikiUrl(props.codeName))
const articleId = useId()
const article = ref(null)
const sectionAnchor = id => `${articleId}-${id}`
function jumpTo(event, id) {
  // Preserve the address bar (including the selected catalog URL) in split view.
  const target = article.value?.querySelector(`[id="${sectionAnchor(id)}"]`)
  if (!target) return
  event.preventDefault()
  target.focus()
  target.scrollIntoView?.({ block: 'start' })
}
const sectionNames = {
  vehicleComponents: 'Vehicle components', gathering: 'Gathering', refining: 'Refinery queues',
  buildingRecipes: 'Production at this building', resistances: 'Resistances',
}

const selected = computed(() =>
  props.codeName ? metadata[props.codeName] : undefined
)

const tierChoice = ref('')
const detailCode = computed(() => {
  const members = selected.value?.familyMembers
  return members?.includes(tierChoice.value) ? tierChoice.value : members?.[0] ?? props.codeName
})
const detailEntry = computed(() => metadata[detailCode.value])

function hideIcon(e) {
  e.target.style.visibility = 'hidden'
}

const isFamily = computed(() => !!selected.value?.isFamily)
// Editing a projectile scenario must not reformat the rest of the article.
const hasResistances = computed(() => !!(isFamily.value || selected.value?.resistances || selected.value?.destruction))

const formatted = computed(() => {
  const code = detailCode.value, entry = detailEntry.value
  if (!entry) return null
  const { rows } = formatEntry(code, entry)
  const type = articleType(entry, recipeIndex.facilities[code])
  rows.push(...articleRows(entry), ...(uses.get(code) ?? []))
  const overview = catalogPresentation(code, metadata, recipeIndex.facilities, { formatted: rows })
  if (compatible.has(code)) rows.push({ label: 'Used by', section: 'usage', items: compatible.get(code) })
  const pack = mpfPacks[code]
  if (pack) rows.push({ section: 'storage', label: 'Base MPF pack size', value: pack.basePackSize },
    { section: 'storage', label: 'Base cost per pack (before discounts)', items: pack.baseInputs.map(c => ({ code: c.codeName, qty: c.quantity })) })
  const queues = factoryOperations[code]
  for (const [field, label] of [['maxOrderSize','Configured maximum item order size'], ['maxQueueSize','Maximum queue size'], ['maxCompletedOrders','Completed order capacity']]) {
    if (queues?.[field] != null) rows.push({ section: 'operation', label, value: queues[field] })
  }
  for (const [key, mod] of Object.entries({ ...recipeIndex.facilities[code]?.modifications, ...facilityStandaloneMods[code] })) {
    for (const [tier, materials] of Object.entries(mod.buildCostsByTier ?? {})) {
      rows.push({ path: 'modificationCosts', label: `Build ${mod.displayName ?? key} (${tier})`, items: Object.entries(materials).map(([code, qty]) => ({ code, qty })) })
    }
  }
  return { overview, ...detailLayout(entry, type, rows, {
    production: prodRecipes.value.length, buildingRecipes: buildingRecipesList.value.length, resistances: hasResistances.value,
    vehicleComponents: entry.shipRooms?.length || entry.aircraftComponents, gathering: entry.resourceField || resourceFields.byCode[code], refining: refining.value.length,
  }) }
})

// ── Resistances / destruction helpers ──────────────────────────
// Armour (HP + type) — shown in the merged Resistances pane.
const armourLabel = computed(() => {
  const v = selected.value
  if (!v) return ''
  const tankArmour = v.vehicleData?.tankArmour
  const armourType = v.armourType ?? v.resistances?.armourType
  if (tankArmour == null && !armourType) return ''
  const hpPart = tankArmour === 0 ? 'Unarmored' : (tankArmour != null ? `${tankArmour} armour` : '')
  return armourType ? (hpPart ? `${hpPart} (${armourType})` : `(${armourType})`) : hpPart
})

const targets = computed(() => isFamily.value
  ? selected.value.familyMembers.map(code => metadata[code]).filter(Boolean)
  : [selected.value])
const damage = computed(() => articleDamage(targets.value, hasContactModel ? blastPayloads : null))

// Geometry is supplied per scenario, not guessed from the ammo code or damage type.
const blastCode = ref(''), blastDistance = ref('')
watch(() => props.codeName, () => { blastCode.value = ''; blastDistance.value = '' })
watch(blastCode, code => { blastDistance.value = blastPayloads[code]?.impact?.bumpCm ?? '' })
const blastOptions = computed(() => damage.value.options)
const blastImpact = computed(() => {
  const a = blastOptions.value.find(o => o.code === blastCode.value)
  return a ? linearBlastImpact(a.baseDamage, blastPayloads[a.code].radiusCm, blastDistance.value) : null
})

const merged = computed(() => {
  if (!hasResistances.value) return null
  const dtRows = damage.value.rowsFor(blastCode.value, blastImpact.value)
  if (isFamily.value) {
    const tiers = targets.value.map((_, i) => `T${i + 1}`)
    const health = targets.value.map(m => m.resistances?.health ?? m.maxHealth ?? null)
    return { isFamily: true, isVehicle: false, tiers, health, armour: null, dtRows }
  }
  const { resistances, destruction } = selected.value
  const health = resistances?.health ?? destruction?.health ?? null
  return { isFamily: false, isVehicle: !!destruction?.isVehicle, health, armour: armourLabel.value, tiers: [''], dtRows }
})

const mergedHeader = computed(() => {
  const m = merged.value
  if (!m) return 'Resistances'
  let h = 'Resistances'
  // Families show each tier's health in the column header (T1 (x) …);
  // single items keep the health here.
  if (m.health != null && !Array.isArray(m.health)) h += ` | ${m.health} hp`
  return h
})

// Production and building outputs follow the selected family tier.
const prodRecipes = computed(() => detailEntry.value ? productionRecipes(detailCode.value, detailEntry.value) : [])
const buildingRecipesList = computed(() => detailEntry.value ? buildingRecipes(detailCode.value) : [])
const refining = computed(() => (metadata.Refinery?.refineryQueues ?? []).filter(r =>
  detailCode.value === 'Refinery' || r.sourceCodeName === detailCode.value || r.outputCodeName === detailCode.value))
</script>

<template>
  <article v-if="selected" ref="article" class="content" :data-design="design">
    <header class="masthead">
      <div class="intro">
        <div class="heading">
          <img :key="codeName" class="title-icon" :src="gameIconUrl(codeName)" @error="hideIcon" alt="" />
          <div>
            <a v-if="wikiUrl" class="wiki-link" :href="wikiUrl" target="_blank" rel="noopener noreferrer" aria-label="Foxhole Wiki"><span>Foxhole </span>Wiki ↗</a>
            <p v-if="formatted?.overview" class="page-kind">
              {{ formatted.overview.type }}<template v-if="formatted.overview.subtype"> · {{ formatted.overview.subtype }}</template><template v-if="formatted.overview.faction"> · {{ formatted.overview.faction }}</template>
            </p>
            <h2>{{ selected.displayName || codeName }}</h2>
            <code>{{ codeName }}</code>
          </div>
        </div>
        <p v-if="formatted?.overview.description || selected.description" class="desc">{{ formatted?.overview.description || selected.description }}</p>
        <label v-if="isFamily" class="tier-choice">Details for
          <select :value="detailCode" @change="tierChoice = $event.target.value">
            <option v-for="member in selected.familyMembers" :key="member" :value="member">{{ member }} · {{ metadata[member]?.displayName }}</option>
          </select>
        </label>
      </div>
      <div v-if="formatted?.overview.facts.length" class="overview">
        <p class="eyebrow">{{ design === 'editorial' ? 'At a glance' : 'Quick facts' }}</p>
        <CatalogFacts :design="design" :facts="formatted.overview.facts" />
      </div>
    </header>
    <div class="article-layout">
      <nav v-if="!expanded && formatted?.sections.length" class="section-nav" aria-label="On this page">
        <p class="eyebrow">On this page</p>
        <ul>
          <li v-for="section in formatted.sections" :key="section.id">
            <a :href="`#${sectionAnchor(section.id)}`" @click="jumpTo($event, section.id)">{{ section.title || sectionNames[section.id] }}</a>
          </li>
        </ul>
      </nav>
      <div class="article-sections">
        <div v-for="section in formatted?.sections" :id="sectionAnchor(section.id)" :key="detailCode + section.id" class="section-target" tabindex="-1">
          <details v-if="!expanded && (section.id === 'technical' || section.id === 'modifications' && section.rows.length > 8)" class="infobox" :data-section="section.id">
            <summary class="infoclass">{{ section.title }}<template v-if="section.id === 'modifications'"> · costs by tier</template></summary>
            <DetailRows :rows="section.rows" :expanded="expanded" @select="emit('select', $event)" />
          </details>
          <section v-else-if="section.rows.length" class="infobox" :data-section="section.id">
            <h3 class="infoclass">{{ section.title }}</h3>
            <DetailRows :rows="section.rows" :expanded="expanded" @select="emit('select', $event)" />
          </section>
          <ProductionBox v-else-if="section.id === 'production'" :title="section.title" :recipes="prodRecipes" :expanded="expanded" @select="emit('select', $event)" />
          <ProductionBox v-else-if="section.id === 'buildingRecipes'" :recipes="buildingRecipesList" :expanded="expanded" title="Production at this building" @select="emit('select', $event)" />
          <VehicleComponents v-else-if="section.id === 'vehicleComponents'" :ship-rooms="detailEntry.shipRooms" :aircraft-components="detailEntry.aircraftComponents" @select="emit('select', $event)" />
          <ResourceGathering v-else-if="section.id === 'gathering'" :resource-fields="resourceFields" :metadata="metadata" :code-name="detailCode" />
          <section v-else-if="section.id === 'refining'" class="infobox" data-section="refining">
            <h3 class="infoclass">Refinery queues</h3>
            <ul><li v-for="r in refining" :key="r.sourceCodeName + ':' + r.outputCodeName">
              <a v-for="(code, i) in [r.sourceCodeName, r.outputCodeName]" :key="i" :href="itemPath(code)" class="link" @click="followCatalogLink($event, () => emit('select', code))">{{ i ? ' → ' : '' }}{{ metadata[code]?.displayName || code }}</a>
              <small>
                <template v-if="r.yieldModifier != null"> · yield modifier {{ r.yieldModifier }}</template>
                <template v-if="r.speedModifier != null"> · speed modifier {{ r.speedModifier }} (not seconds)</template>
                <template v-if="r.maxRefinedItemCount != null"> · output limit {{ r.maxRefinedItemCount.toLocaleString('en-US') }}</template>
                <template v-if="r.transferStackSize != null"> · transfer stack {{ r.transferStackSize }}</template>
              </small>
            </li></ul>
            <p class="dnote">Refining duration is not verified.</p>
          </section>
          <component :is="expanded ? 'section' : 'details'" v-else-if="section.id === 'resistances'" class="infobox" data-section="resistances">
          <component :is="expanded ? 'h3' : 'summary'" class="infoclass">{{ mergedHeader }}<template v-if="merged.armour"> · <span class="sub">{{ merged.armour }}</span></template></component>
          <p v-if="merged.dtRows.length" class="dnote">Whole hits to zero HP, assuming penetration and standard velocity. <template v-if="hasContactModel">≈ marks a flat, direct projectile impact: the blast origin is displaced from the collision point. Unmarked rows use nominal damage,</template><template v-else>this build uses nominal damage,</template> including sticky bombs, timed grenades and underwater blasts; kinetic rows use a representative roll. A preceding vehicle count is the hull HP threshold, not a subsystem disable or sinking.</p>
          <component :is="expanded ? 'div' : 'details'" v-if="blastOptions.length" class="blast-model">
            <component :is="expanded ? 'h4' : 'summary'">Model a projectile impact</component>
            <label>Payload <select v-model="blastCode"><option value="">Choose ammo</option><option v-for="a in blastOptions" :key="a.code" :value="a.code">{{ a.label }}</option></select></label>
            <label>Blast origin to hit point (cm) <input v-model.number="blastDistance" type="number" min="0" step="any" placeholder="distance" /></label>
            <p class="dnote">What-if for the linear radial damage path, not firing range. Where known, the native projectile offset is prefilled. Actual separation depends on the collision. Only the selected row changes; enter 0 for the nominal blast center, or clear the distance to restore the table default.</p>
            <p v-if="blastImpact != null" class="dnote">Scenario impact: {{ Number(blastImpact.toFixed(3)) }} HP before resistance.</p>
          </component>
          <table class="ktab" :class="{ 'multi-tier': merged.tiers.length > 1 }" aria-label="Resistances and hit counts">
            <colgroup><col class="damage-col" /><col v-for="t in merged.tiers" :key="t" /></colgroup>
            <thead v-if="merged.tiers.length > 1">
              <tr><td class="klabel"></td><th v-for="(t, i) in merged.tiers" :key="t" scope="col">{{ t }} ({{ merged.health[i] }})</th></tr>
            </thead>
            <tbody v-for="row in merged.dtRows" :key="row.dt" v-memo="[row, detailCode, expanded]">
              <tr class="resist-row">
                <th scope="rowgroup" class="klabel" :colspan="1 + merged.tiers.length">{{ row.label }} ({{ row.resist.map((r, i) => i === row.resist.length - 1 ? r + '%' : r).join('-') }})</th>
              </tr>
              <tr class="ammo-row" v-for="a in row.ammo" :key="a.code" :class="{ modeled: a.code === blastCode && blastImpact != null }">
                <th scope="row" class="klabel">
                  <component :is="metadata[a.code] ? 'a' : 'span'" :href="metadata[a.code] ? itemPath(a.code) : undefined" :class="{ link: metadata[a.code] }" @click="metadata[a.code] && followCatalogLink($event, () => emit('select', a.code))"><img v-if="a.hasIcon" class="row-icon" :src="gameIconUrl(a.code)" @error="hideIcon" alt="" /><span class="alabel">{{ a.label }}</span></component>
                  <abbr v-if="blastPayloads[a.code]?.impact?.automatic && !(a.code === blastCode && blastImpact != null)" :title="`Flat direct impact, ${blastPayloads[a.code].impact.bumpCm} cm origin offset`">≈</abbr>
                </th>
                <td v-for="(c, i) in a.counts" :key="i" class="kval">
                  <template v-if="merged.isVehicle && c && c.toDisable != null"><span class="dim dis">{{ c.toDisable }}|</span>{{ c.toKill }}</template>
                  <template v-else>{{ c?.toKill ?? '–' }}</template>
                </td>
              </tr>
            </tbody>
            <tbody v-if="!merged.dtRows.length">
              <tr>
                <td class="klabel" :colspan="1 + merged.tiers.length">No damage-resistance profile available.</td>
              </tr>
            </tbody>
          </table>
          </component>
        </div>
      </div>
    </div>
  </article>
</template>

<style scoped lang="sass">
.content
  width: 100%
  max-width: 1180px
  margin: 0 auto
  container: item-article / inline-size

.masthead
  --panel-border: #39434f
  display: grid
  gap: 14px
  padding: clamp(12px, 3cqw, 22px)
  margin-bottom: 14px
  border: 1px solid var(--panel-border)
  border-radius: 12px
  background: #191e25
  color: #eef2f8
  overflow-wrap: anywhere

.wiki-link
  float: right
  margin-left: 10px
  color: inherit
  font-size: 13px
  line-height: 1.25

.intro, .overview, .article-sections, .heading > div
  min-width: 0

.heading
  display: flex
  align-items: flex-start
  gap: 12px

  > div
    flex: 1

  h2
    margin: 0 0 3px
    font-size: clamp(21px, 4cqw, 31px)
    line-height: 1.15

  code
    color: #aeb9c7
    font-size: 12px

.title-icon
  width: 42px
  height: 42px
  object-fit: contain
  flex-shrink: 0

.page-kind, .eyebrow
  margin: 0 0 4px
  color: #bacadd
  font-size: 12px
  line-height: 1.4

.eyebrow
  text-transform: uppercase
  letter-spacing: .08em
  font-weight: 600

.desc
  margin: 10px 0 0
  color: #c1cad6
  font-size: 14px
  line-height: 1.55
  max-width: 90ch

.tier-choice
  display: flex
  flex-wrap: wrap
  align-items: center
  gap: 6px
  margin-top: 12px
  font-size: 13px

  select
    max-width: 100%
    min-width: 0

.section-nav
  margin-bottom: 14px

  ul
    display: flex
    flex-wrap: wrap
    gap: 2px 6px
    list-style: none
    padding: 0
    margin: 0

  a
    display: block
    color: #c8d8eb
    font-size: 12px
    line-height: 1.3
    padding: 6px 8px
    background: #202630
    border-radius: 6px
    text-decoration: none
    &:hover, &:focus-visible
      text-decoration: underline
      background: #303e50

.section-target
  scroll-margin-top: 12px
  &:focus
    outline: 1px solid #718aab
    outline-offset: 3px
    border-radius: 8px

[data-design="technical"]
  filter: grayscale(1)

  .masthead
    border-radius: 2px

  .page-kind, .eyebrow
    font-family: monospace

  .heading h2
    font-size: clamp(20px, 3.3cqw, 27px)

[data-design="editorial"]
  .masthead
    --panel-border: #675940
    background: #25221e
    border-radius: 4px
    border-top: 3px solid #a48b56

  .page-kind, .eyebrow
    color: #dfcda8

  .heading h2
    font: clamp(24px, 5cqw, 40px)/1.07 Georgia, serif

  .desc
    color: #ded8ce
    font: 16px/1.5 Georgia, serif

  .section-nav a
    color: #e2d3b9
    background: transparent
    border-bottom: 1px solid #675940
    border-radius: 0

@container (min-width: 600px)
  [data-design="editorial"] .masthead:has(.overview)
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr)
    gap: 24px

    .overview
      padding-left: 18px
      border-left: 1px solid var(--panel-border)

.row-icon
  width: 18px
  height: 18px
  object-fit: contain
  vertical-align: middle
  margin-right: 4px
  flex-shrink: 0

.dim
  opacity: 0.5

.link
  color: #7488a8
  cursor: pointer
  text-decoration: none

  &:hover
    text-decoration: underline
    color: #9fb2cf

.blast-model
  margin: .4em 0
  label
    display: block
    margin: .35em 0
  select, input
    box-sizing: border-box
    max-width: 100%
  input
    width: 7em
.ammo-row.modeled
  outline: 1px solid currentColor

.dnote
  margin: 6px 14px 2px
  font-size: 12px
  color: #aaa
  line-height: 1.4

.ktab
  border-collapse: collapse
  width: 100%
  font-size: 14px
  margin: 4px 0

  th, td
    padding: 4px 12px
    white-space: nowrap

  th
    color: #888
    font-weight: 600
    text-align: left

  .klabel
    text-align: left
    color: #888

  .ammo-row .klabel, thead .klabel
    width: 1%
    min-width: 180px
    font-weight: normal

  .resist-row .klabel
    color: #ddd

  .kval
    text-align: left
    color: #ddd
    width: 6em
    white-space: nowrap

.dis
  display: inline-block
  width: 4.5em
  text-align: right
  margin-right: 3px

summary
  cursor: pointer

.infobox
  box-sizing: border-box
  border: 1px solid #2a2a2a
  border-radius: 8px
  padding: 4px 0
  margin-bottom: 14px
  width: 100%
  background: #141414

  .infoclass
    margin: 0
    padding: 8px 14px
    font-size: 14px
    font-weight: 600
    letter-spacing: 0.02em
    color: #b7c8dd
    border-bottom: 1px solid #2a2a2a

    .sub
      text-transform: none

@container item-article (max-width: 560px)
  .ktab
    table-layout: fixed
    font-size: 13px

    .damage-col
      width: 72%

    &.multi-tier .damage-col
      width: 45%

    th, td
      padding: 3px 6px
      white-space: normal
      overflow-wrap: anywhere
      vertical-align: middle

    .ammo-row .klabel, thead .klabel, .kval
      width: auto
      min-width: 0

    .kval
      white-space: normal
      font-variant-numeric: tabular-nums

    .resist-row .klabel
      padding-top: 8px
      border-top: 1px solid #2a2a2a

    .link
      display: inline-block
      min-height: 24px
      align-content: center

    .row-icon
      width: 15px
      height: 15px

  .dis
    display: inline
    margin-right: 1px

  .section-nav a, summary
    min-height: 32px
    align-content: center

  .overview :deep(.spec-table)
    font-size: 14px

    th
      width: 43%

    th, td
      padding-inline: .5em

  // Below the icon, the link cannot force the item type onto a second line.
  .heading
    position: relative
  .wiki-link
    position: absolute
    top: 32px
    left: 0
    margin: 0
    width: 42px
    line-height: 40px
    text-align: center
    text-underline-offset: .18em
    span
      display: none

  .tier-choice select, .blast-model select, .blast-model input
    min-height: 40px
    font-size: 16px

  .blast-model
    padding-inline: 10px

    label
      display: flex
      flex-wrap: wrap
      gap: 6px 10px
      align-items: center
      font-size: 14px

    .dnote
      margin-inline: 0

  [data-section='refining'] ul
    padding-inline: 26px 10px
    font-size: 14px
    overflow-wrap: anywhere
</style>