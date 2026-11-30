<script setup>
import { computed, ref, watch } from 'vue'
import { gameIconUrl } from '../game-icon.mjs'
import { hitCounts, linearBlastImpact } from '../../parser/hit-counts.mjs'
import { metadata, recipes as recipeIndex, damageModel } from '../game-data.mjs'
const { blastPayloads } = damageModel
const hasContactModel = Object.values(blastPayloads).some(p => p.impact)
import { formatEntry, unformattedFields } from './metadata-format.js'
import ProductionBox from './ProductionBox.vue'
import { productionRecipes, buildingRecipes } from './production-recipes.js'

const props = defineProps({
  codeName: { type: String, default: undefined },
})
const emit = defineEmits(['select'])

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
const RAW_EXCLUDE = new Set(['resistances', 'destruction'])
const rawEntry = computed(() => {
  const s = metadata[detailCode.value]
  if (!s) return null
  const out = {}
  for (const k of Object.keys(s)) if (!RAW_EXCLUDE.has(k)) out[k] = s[k]
  return out
})

// Resolve a linked row (e.g. the Ammo code) to its display name.
function rowDisplay(r) {
  if (r.code) return metadata[r.code]?.displayName || r.code
  return r.value
}

function hideIcon(e) {
  e.target.style.visibility = 'hidden'
}

const isFamily = computed(() => !!selected.value?.isFamily)

const formatted = computed(() => {
  const code = detailCode.value, entry = metadata[code]
  if (!entry) return null
  const { class: cls, rows, used, missing } = formatEntry(code, entry)
  for (const [key, mod] of Object.entries(recipeIndex.facilities[code]?.modifications ?? {})) {
    for (const [tier, materials] of Object.entries(mod.buildCostsByTier ?? {})) {
      rows.push({ label: `Build ${mod.displayName ?? key} (${tier})`, items: Object.entries(materials).map(([code, qty]) => ({ code, qty })) })
    }
  }
  return { cls, rows, missing, unformatted: unformattedFields(code, entry, used) }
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
  selected.value ? buildingRecipes(props.codeName, selected.value) : [])
</script>

<template>
  <div class="content" v-if="selected">
    <div class="header">
      <h2>
        <img class="title-icon" :src="gameIconUrl(codeName)" @error="hideIcon" alt="" />
        <span class="fact" :class="{ warden: selected.warden === true, collie: selected.warden === false }"></span><span class="title-name">{{ selected.displayName }}</span>
      </h2>
      <code>{{ codeName }}</code>
    </div>
    <label v-if="isFamily">Details for
      <select :value="detailCode" @change="tierChoice = $event.target.value">
        <option v-for="member in selected.familyMembers" :key="member" :value="member">{{ member }} · {{ metadata[member]?.displayName }}</option>
      </select>
    </label>
    <div class="infobox" v-if="formatted">
      <div class="infoclass">{{ formatted.cls }}</div>
      <div
        v-for="(r, i) in formatted.rows"
        :key="`${r.label}:${i}`"
        class="irow"
      >
        <span class="ilabel">{{ r.label }}</span>
        <span class="ivalue">
          <!-- Crate cost: list of ingredients, each with an icon -->
          <span v-if="r.items" class="items">
            <span v-for="(it, i) in r.items" :key="i" class="item">
              <a v-if="metadata[it.code]" class="link" @click.prevent="emit('select', it.code)">
                <span v-if="it.qty != null" class="qty">{{ it.qty }} ×</span><img class="row-icon" :src="gameIconUrl(it.code)" @error="hideIcon" alt="" />
                <span v-if="it.qty == null">{{ metadata[it.code]?.displayName || it.name || it.code }}</span>
              </a>
              <span v-else>
                <span v-if="it.qty != null" class="qty">{{ it.qty }} × </span>{{ it.name || it.code }}
              </span>
            </span>
          </span>
          <!-- Single linked code (e.g. Ammo) with an icon -->
          <a v-else-if="r.code && metadata[r.code]" class="link" @click.prevent="emit('select', r.code)">
            <img class="row-icon" :src="gameIconUrl(r.code)" @error="hideIcon" alt="" />{{ rowDisplay(r) }}
          </a>
          <template v-else>{{ r.value }}</template>
        </span>
      </div>
    </div>

    <ProductionBox :recipes="prodRecipes" @select="emit('select', $event)" />

    <ProductionBox v-if="buildingRecipesList.length" :recipes="buildingRecipesList" title="RECIPES" @select="emit('select', $event)" />

    <div class="infobox" v-if="merged">
      <div class="infoclass">{{ mergedHeader }}<template v-if="merged.armour"> · <span class="sub">{{ merged.armour }}</span></template></div>
      <p v-if="merged.dtRows.length" class="dnote">Whole hits to zero HP, assuming penetration and standard velocity. <template v-if="hasContactModel">≈ marks a flat, direct projectile impact: the blast origin is displaced from the collision point. Unmarked rows use nominal damage,</template><template v-else>this build uses nominal damage,</template> including sticky bombs, timed grenades and underwater blasts; kinetic rows use a representative roll. A preceding vehicle count is the hull HP threshold, not a subsystem disable or sinking.</p>
      <details v-if="blastOptions.length" class="blast-model">
        <summary>Model a projectile impact</summary>
        <label>Payload <select v-model="blastCode"><option value="">Choose ammo</option><option v-for="a in blastOptions" :key="a.code" :value="a.code">{{ a.label }}</option></select></label>
        <label>Blast origin to hit point (cm) <input v-model.number="blastDistance" type="number" min="0" step="any" placeholder="distance" /></label>
        <p class="dnote">What-if for the linear radial damage path, not firing range. Where known, the native projectile offset is prefilled. Actual separation depends on the collision. Only the selected row changes; enter 0 for the nominal blast center, or clear the distance to restore the table default.</p>
        <p v-if="blastImpact != null" class="dnote">Scenario impact: {{ Number(blastImpact.toFixed(3)) }} HP before resistance.</p>
      </details>
      <table class="ktab">
        <thead v-if="merged.tiers.length > 1">
          <tr><th class="klabel"></th><th v-for="(t, i) in merged.tiers" :key="t">{{ t }} ({{ merged.health[i] }})</th></tr>
        </thead>
        <tbody>
          <template v-for="row in merged.dtRows" :key="row.dt">
            <tr class="resist-row">
              <td class="klabel">{{ row.label }} ({{ row.resist.map((r, i) => i === row.resist.length - 1 ? r + '%' : r).join('-') }})</td>
              <td v-for="(r, i) in row.resist" :key="'e' + i" class="kval"></td>
            </tr>
            <tr class="ammo-row" v-for="a in row.ammo" :key="a.code" :class="{ modeled: a.code === blastCode && blastImpact != null }">
              <td class="klabel">
                <component :is="metadata[a.code] ? 'a' : 'span'" :class="{ link: metadata[a.code] }" @click.prevent="metadata[a.code] && emit('select', a.code)"><img v-if="a.hasIcon" class="row-icon" :src="gameIconUrl(a.code)" @error="hideIcon" alt="" /><span class="alabel">{{ a.label }}</span></component>
                <abbr v-if="blastPayloads[a.code]?.impact?.automatic && !(a.code === blastCode && blastImpact != null)" :title="`Flat direct impact, ${blastPayloads[a.code].impact.bumpCm} cm origin offset`">≈</abbr>
              </td>
              <td v-for="(c, i) in a.counts" :key="i" class="kval">
                <template v-if="merged.isVehicle && c && c.toDisable != null"><span class="dim dis">{{ c.toDisable }}|</span>{{ c.toKill }}</template>
                <template v-else>{{ c?.toKill ?? '–' }}</template>
              </td>
            </tr>
          </template>
          <tr v-if="!merged.dtRows.length">
            <td class="klabel" :colspan="1 + merged.tiers.length">Unarmored — no damage-resistance profile.</td>
          </tr>
        </tbody>
      </table>
    </div>

    <p class="desc" v-if="selected.description">{{ selected.description }}</p>

    <details class="raw" v-if="formatted">
      <summary>unformatted fields ({{ formatted?.unformatted.length }})</summary>
      <div class="unf">
        <div v-for="f in formatted.unformatted" :key="f.k" class="unf-row">{{ f.k }}: {{ f.v }}</div>
      </div>
    </details>
    <details class="raw" v-if="formatted">
      <summary>missing fields ({{ formatted?.missing.length }})</summary>
      <div class="unf">
        <div v-for="m in formatted.missing" :key="m" class="unf-row">{{ m }}</div>
      </div>
    </details>

    <details class="raw" open>
      <summary>raw metadata</summary>
      <pre>{{ JSON.stringify(rawEntry, null, 2) }}</pre>
    </details>
  </div>
</template>

<style scoped lang="sass">
.content
  width: 100%
  max-width: 800px
  margin: 0 auto

.header
  display: flex
  align-items: center
  gap: 12px
  margin-bottom: 12px

  h2
    margin: 0
    font-size: 22px
    display: flex
    align-items: center

    .title-icon
      width: 28px
      height: 28px
      object-fit: contain
      flex-shrink: 0
      margin-right: 8px

    .fact
      &.warden::before
        content: '*'
        font-weight: bold
        color: blue
        margin-right: 0

      &.collie::before
        content: '*'
        font-weight: bold
        color: green
        margin-right: 0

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
  input
    width: 7em
.ammo-row.modeled
  outline: 1px solid currentColor

.resist-row
  font-weight: 600

  td.klabel
    color: #ddd

.dnote
  margin: 6px 14px 2px
  font-size: 12px
  color: #777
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

  td.klabel, th.klabel
    text-align: left
    white-space: nowrap
    color: #888
    width: 1%
    min-width: 180px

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

.items
  display: flex
  flex-wrap: wrap
  gap: 2px 4px

  .item
    display: inline-flex
    align-items: center

    .row-icon
      margin-left: 4px

.desc
  margin: 0 0 14px 0
  font-style: italic
  color: #999
  font-size: 14px
  line-height: 1.5
  width: 100%

pre
  font-size: 13px
  line-height: 1.4
  white-space: pre-wrap
  word-break: break-word
  color: #ccc
  margin: 0

.infobox
  border: 1px solid #2a2a2a
  border-radius: 8px
  padding: 4px 0
  margin-bottom: 14px
  width: 100%
  background: #141414

  .infoclass
    padding: 8px 14px
    font-size: 13px
    letter-spacing: 0.08em
    text-transform: uppercase
    color: #777
    border-bottom: 1px solid #2a2a2a

    .sub
      text-transform: none

  .irow
    display: flex
    padding: 4px 14px
    font-size: 14px
    line-height: 1.5

    .ilabel
      width: 130px
      flex-shrink: 0
      color: #888

    .ivalue
      color: #ddd
      word-break: break-word

      .link
        color: #7488a8
        cursor: pointer
        text-decoration: none

        &:hover
          text-decoration: underline
          color: #9fb2cf

.destruction
  overflow-x: auto

  .dtab
    border-collapse: collapse
    width: 100%
    font-size: 13px

    th, td
      border: 1px solid #2a2a2a
      padding: 4px 10px
      text-align: center
      white-space: nowrap

    th
      color: #888
      font-weight: 600

    td.ammocol
      text-align: left
      color: #ddd

    th.current, td.current
      background: #243424
      color: #bdf

  .dnote
    margin: 6px 14px 2px
    font-size: 12px
    color: #777
    line-height: 1.4

  // Resistances table for merged upgrade families (1 label + T1/T2/T3 columns)
  .rtab
    border-collapse: collapse
    width: 100%
    font-size: 13px
    margin: 4px 0

    th, td
      border: 1px solid #2a2a2a
      padding: 4px 10px
      text-align: center
      white-space: nowrap

    th
      color: #888
      font-weight: 600

    td.rlabel
      text-align: left
      color: #ddd
      font-weight: 600

  // (kill-table styling moved to .irow-based .resist-row / .tcell rules)

.raw
  margin: 8px 0

  summary
    cursor: pointer
    color: #888
    font-size: 13px
    padding: 4px 0
    user-select: none

    &:hover
      color: #ddd

  .unf
    color: #666
    font-size: 12px
    line-height: 1.5
    margin: 6px 0

    .unf-row
      white-space: pre-wrap
      word-break: break-word

  pre
    font-size: 13px
    line-height: 1.4
    white-space: pre-wrap
    word-break: break-word
    color: #ccc
    margin: 0
</style>