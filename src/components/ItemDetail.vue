<script setup>
import { computed, ref, useId, watch } from 'vue'
import { gameIconUrl } from '../game-icon.mjs'
import { catalogWikiUrl } from './catalog-wiki.mjs'
import { followCatalogLink, itemPath } from './catalog-comparison.mjs'
import { hitCounts, linearBlastImpact } from '../../parser/hit-counts.mjs'
import { metadata, recipes as recipeIndex, damageModel, factoryOperations, facilityStandaloneMods, mpfPacks } from '../game-data.mjs'
const { blastPayloads } = damageModel
const hasContactModel = Object.values(blastPayloads).some(p => p.impact)
import { formatEntry } from './metadata-format.js'
import { articleType, detailLayout, ammoUsers, otherUses } from './detail-layout.mjs'
import { articleRows } from './article-rows.mjs'
import { catalogPresentation, normalizeCatalogDesign } from './catalog-presentation.mjs'
import CatalogFacts from './CatalogFacts.vue'
import DetailRows from './DetailRows.vue'
import VehicleComponents from './VehicleComponents.vue'
import ResourceGathering from './ResourceGathering.vue'
import resourceFields from '../../parser/data/resource-fields.json'
const compatible = ammoUsers(metadata)
const uses = otherUses(metadata, recipeIndex.factory)
import ProductionBox from './ProductionBox.vue'
import { productionRecipes, buildingRecipes } from './production-recipes.js'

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
// Raw metadata: show the item's own entry, minus the derived analysis blobs
// (resistances / destruction) which are already presented in dedicated blocks above.
const rawOpen = ref(false)
watch(detailCode, () => { rawOpen.value = false })
const RAW_EXCLUDE = new Set(['resistances', 'destruction'])
const rawEntry = computed(() => {
  const s = metadata[detailCode.value]
  if (!s) return null
  const out = {}
  for (const k of Object.keys(s)) if (!RAW_EXCLUDE.has(k)) out[k] = s[k]
  return out
})

function hideIcon(e) {
  e.target.style.visibility = 'hidden'
}

const isFamily = computed(() => !!selected.value?.isFamily)

const formatted = computed(() => {
  const code = detailCode.value, entry = metadata[code]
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
    production: prodRecipes.value.length, buildingRecipes: buildingRecipesList.value.length, resistances: merged.value,
    vehicleComponents: entry.shipRooms?.length || entry.aircraftComponents, gathering: resourceFields.byCode[code], refining: refining.value.length,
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

function prettyDamageType(dt) {
  return dt
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, c => c.toUpperCase())
}

// Sort key: "amount needed to kill" — fewer rounds = stronger. Infinity if none.
function killKey(counts) {
  for (const c of counts) if (c && c.toKill != null) return c.toKill
  return Infinity
}
// A damage-type group's strength = its strongest ammo (lowest toKill).
function groupKey(row) {
  let m = Infinity
  for (const a of row.ammo) m = Math.min(m, killKey(a.counts))
  return m
}

// Damage types that are pure binary noise (only 0%/100%, no graded resistance)
// and carry no logistics info. Hidden from the Resistances display — including
// Incendiary and Extinguishing. IncendiaryHighExplosive is KEPT (distinct mechanic).
// Values are faithful in the data — only filtered at render.
const HIDDEN_DAMAGE_TYPES = new Set([
  'Karate', 'PoisonGas', 'GroundZero', 'Decay', 'Environment', 'Incendiary', 'Extinguishing',
])

// Geometry is supplied per scenario, not guessed from the ammo code or damage type.
const blastCode = ref(''), blastDistance = ref('')
watch(() => props.codeName, () => { blastCode.value = ''; blastDistance.value = '' })
watch(blastCode, code => { blastDistance.value = blastPayloads[code]?.impact?.bumpCm ?? '' })
const blastOptions = computed(() => {
  if (!hasContactModel) return []
  const entries = selected.value?.isFamily ? selected.value.familyMembers.map(k => metadata[k]) : [selected.value]
  const options = new Map()
  for (const entry of entries) for (const a of entry?.destruction?.ammo ?? []) {
    if (blastPayloads[a.code]?.radiusCm > 0 && !HIDDEN_DAMAGE_TYPES.has(a.damageType)) options.set(a.code, a)
  }
  return [...options.values()].sort((a, b) => a.label.localeCompare(b.label))
})
const blastImpact = computed(() => {
  const a = blastOptions.value.find(o => o.code === blastCode.value)
  return a ? linearBlastImpact(a.baseDamage, blastPayloads[a.code].radiusCm, blastDistance.value) : null
})
function countsFor(a, target) {
  if (a.code === blastCode.value && blastImpact.value != null) {
    return hitCounts(blastImpact.value, a.mult, target.health, target.disablePercent)
  }
  return { toKill: a.toKill, toDisable: a.toDisable }
}

// ── Merged Resistances pane (resistance % + kill counts, grouped by damage type) ──
// Handles both single items and upgrade families (T1/T2/T3 columns).
const merged = computed(() => {
  const s = selected.value
  if (!s) return null
  if (s.isFamily) return familyMerged(s)
  const res = s.resistances
  const destr = s.destruction
  if (!res && !destr) return null
  const isVehicle = !!destr?.isVehicle
  const health = res?.health ?? destr?.health ?? null
  const groups = {}
  const order = []
  for (const a of destr?.ammo || []) {
    if (HIDDEN_DAMAGE_TYPES.has(a.damageType)) continue
    if (!groups[a.damageType]) { groups[a.damageType] = []; order.push(a.damageType) }
    groups[a.damageType].push(a)
  }
  let dtRows = order.map((dt) => {
    const ammo = groups[dt]
      .map((a, i) => ({ code: a.code, label: a.label, hasIcon: a.hasIcon, counts: [countsFor(a, destr)], _i: i }))
      .sort((x, y) => (killKey(y.counts) - killKey(x.counts)) || (x._i - y._i))
      .map(({ _i, ...r }) => r)
    return {
      dt,
      label: prettyDamageType(dt),
      resist: [res?.byDamageType?.[dt] != null ? Math.round(res.byDamageType[dt] * 100) : 100],
      ammo,
    }
  })
  dtRows.sort((x, y) => groupKey(y) - groupKey(x))
  return { isFamily: false, isVehicle, health, armour: armourLabel.value, tiers: [''], dtRows }
})

function familyMerged(s) {
  const members = s.familyMembers.map((c) => metadata[c]).filter(Boolean)
  const tiers = members.map((_, i) => 'T' + (i + 1))
  const health = members.map((m) => m.resistances?.health ?? m.maxHealth ?? null)
  const groups = {}
  const order = []
  members.forEach((m, ti) => {
    for (const a of m.destruction?.ammo || []) {
      if (HIDDEN_DAMAGE_TYPES.has(a.damageType)) continue
      if (!groups[a.damageType]) { groups[a.damageType] = {}; order.push(a.damageType) }
      if (!groups[a.damageType][a.code]) groups[a.damageType][a.code] = { code: a.code, label: a.label, hasIcon: a.hasIcon, perTier: new Array(members.length).fill(null) }
      groups[a.damageType][a.code].perTier[ti] = countsFor(a, m.destruction)
    }
  })
  let dtRows = order.map((dt) => {
    const ammo = Object.values(groups[dt])
      .map((g, i) => ({ code: g.code, label: g.label, hasIcon: g.hasIcon, counts: g.perTier, _i: i }))
      .sort((x, y) => (killKey(y.counts) - killKey(x.counts)) || (x._i - y._i))
      .map(({ _i, ...r }) => r)
    return {
      dt,
      label: prettyDamageType(dt),
      resist: members.map((m) => m.resistances?.byDamageType?.[dt] != null ? Math.round(m.resistances.byDamageType[dt] * 100) : 100),
      ammo,
    }
  })
  dtRows.sort((x, y) => groupKey(y) - groupKey(x))
  return { isFamily: true, isVehicle: false, tiers, health, armour: null, dtRows }
}



const mergedHeader = computed(() => {
  const m = merged.value
  if (!m) return 'Resistances'
  let h = 'Resistances'
  // Families show each tier's health in the column header (T1 (x) …);
  // single items keep the health here.
  if (m.health != null && !Array.isArray(m.health)) h += ` | ${m.health} hp`
  return h
})

// "Production" infobox: every way the item is made/consumed (facility recipes,
// Garage/Construction Yard build, Factory/MPF crate production). For upgrade
// families the representative entry is the original Tier 1 member.
const prodCode = detailCode
const prodEntry = computed(() => (prodCode.value ? metadata[prodCode.value] : null))
const prodRecipes = computed(() =>
  prodEntry.value ? productionRecipes(prodCode.value, prodEntry.value) : [])

// "RECIPES" infobox for production buildings: every item the building makes.
const buildingRecipesList = computed(() =>
  prodEntry.value ? buildingRecipes(prodCode.value) : [])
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
          <li><a :href="`#${sectionAnchor('technical')}`" @click="jumpTo($event, 'technical')">Technical data</a></li>
        </ul>
      </nav>
      <div class="article-sections">
        <div v-for="section in formatted?.sections" :id="sectionAnchor(section.id)" :key="detailCode + section.id" class="section-target" tabindex="-1">
          <details v-if="!expanded && section.id === 'modifications' && section.rows.length > 8" class="infobox" data-section="modifications">
            <summary class="infoclass">{{ section.title }} · costs by tier</summary>
            <DetailRows :rows="section.rows" :expanded="expanded" @select="emit('select', $event)" />
          </details>
          <section v-else-if="section.rows.length" class="infobox" :data-section="section.id">
            <h3 class="infoclass">{{ section.title }}</h3>
            <DetailRows :rows="section.rows" :expanded="expanded" @select="emit('select', $event)" />
          </section>
          <ProductionBox v-else-if="section.id === 'production'" :title="section.title" :recipes="prodRecipes" :expanded="expanded" @select="emit('select', $event)" />
          <ProductionBox v-else-if="section.id === 'buildingRecipes'" :recipes="buildingRecipesList" :expanded="expanded" title="Production at this building" @select="emit('select', $event)" />
          <VehicleComponents v-else-if="section.id === 'vehicleComponents'" :ship-rooms="prodEntry.shipRooms" :aircraft-components="prodEntry.aircraftComponents" @select="emit('select', $event)" />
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
            <tbody v-for="row in merged.dtRows" :key="row.dt">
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
                <td class="klabel" :colspan="1 + merged.tiers.length">Unarmored — no damage-resistance profile.</td>
              </tr>
            </tbody>
          </table>
          </component>
        </div>

        <section v-if="expanded" class="raw section-target">
          <h3>Technical data</h3>
          <DetailRows v-if="formatted?.technical.length" :rows="formatted.technical" :expanded="expanded" @select="emit('select', $event)" />
          <h4>Raw metadata · {{ detailCode }}</h4>
          <pre>{{ JSON.stringify(rawEntry, null, 2) }}</pre>
        </section>
        <details v-else :id="sectionAnchor('technical')" :key="detailCode" class="raw section-target" tabindex="-1" @toggle="rawOpen = $event.target.open">
          <summary>Technical data</summary>
          <template v-if="rawOpen">
            <DetailRows v-if="formatted?.technical.length" :rows="formatted.technical" :expanded="expanded" @select="emit('select', $event)" />
            <details><summary>Raw metadata · {{ detailCode }}</summary><pre>{{ JSON.stringify(rawEntry, null, 2) }}</pre></details>
          </template>
        </details>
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

pre
  font-size: 13px
  line-height: 1.4
  white-space: pre-wrap
  word-break: break-word
  color: #ccc
  margin: 0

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

.raw
  margin: 8px 0
  overflow-wrap: anywhere

  summary
    cursor: pointer
    color: #888
    font-size: 13px
    padding: 4px 0
    user-select: none

    &:hover
      color: #ddd

  pre
    font-size: 13px
    line-height: 1.4
    white-space: pre-wrap
    word-break: break-word
    color: #ccc
    margin: 0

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