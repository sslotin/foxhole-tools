<script setup>
import { computed } from 'vue'

// Pass the generated resource-fields.json, the material catalog and the selected catalog code.
// Field articles show their own primary node; material articles use the reverse index.
const props = defineProps({
  resourceFields: { type: Object, required: true },
  metadata: { type: Object, required: true },
  codeName: { type: String, required: true },
})

const fieldLabels = {
  spawnPeriodSeconds: 'Spawn period setting (s)',
  maxConcurrentNodes: 'Max concurrent nodes setting',
  minSpawnDistanceCm: 'Min spawn distance (cm)',
  maxSpawnDistanceCm: 'Max spawn distance (cm)',
  resourcesPerReplenishment: 'Resources per replenishment setting',
  timeToReplenishSeconds: 'Replenishment time setting (s)',
  checkTechForSecondaryResource: 'Check tech for secondary pickup',
  chanceToSpawnSecondaryNormalized: 'Field secondary roll coefficient',
}
const nodeLabels = {
  baseAmount: 'Base amount',
  baseAmountPerGather: 'Base amount per gather',
  bonusAmountOnFinalGather: 'Final gather bonus',
  resourceLevel: 'Resource level',
  chanceForRareResource: 'Rare resource coefficient',
  numNextTierResourcesToSpawn: 'Next-tier spawn count setting',
  gatherXp: 'Gather XP setting',
}
const roleLabels = {
  primary: 'Primary node material',
  secondaryPickup: 'Secondary pickup candidate',
  nextTierCandidate: 'Next-tier node candidate',
}
const index = computed(() => {
  const code = props.codeName
  if (Object.hasOwn(props.resourceFields.fields, code)) {
    return { fields: [{ fieldId: code, roles: ['primary'] }], nodeIds: [props.resourceFields.fields[code].primaryNodeId] }
  }
  if (Object.hasOwn(props.resourceFields.byCode ?? {}, code)) return props.resourceFields.byCode[code]
})
const fields = computed(() => (index.value?.fields ?? []).map(({ fieldId, roles }) => {
  const field = props.resourceFields.fields[fieldId]
  const primary = roles.includes('primary')
  const secondary = roles.includes('secondaryPickup')
  const { checkTechForSecondaryResource, chanceToSpawnSecondaryNormalized, ...generalSettings } = field.settings
  const relevantSettings = primary || secondary ? field.settings : generalSettings
  const picks = (field.secondaryPickups ?? []).filter(({ pickup }) => primary || pickup.codeName === props.codeName)
  return { fieldId, field, roles, relevantSettings, picks }
}))
const nodeName = id => id.replace(/^BP/, '').replace(/_C$/, '').replace(/([a-z])([A-Z]|\d)/g, '$1 $2')
const nodeIds = computed(() => [...(index.value?.nodeIds ?? [])].sort((a, b) => nodeName(a).localeCompare(nodeName(b), 'en', { numeric: true })))
const pickupName = pickup => props.metadata[pickup.codeName]?.displayName ?? pickup.displayName
const valueLabel = value => typeof value === 'boolean' ? (value ? 'Yes' : 'No') : value
</script>

<template>
  <section v-if="index" class="gathering">
    <h3>Resource gathering</h3>
    <p>Static game settings, not live respawn times, drop odds or actual yields. Settings absent from the shipped assets are omitted.</p>
    <div v-for="{ fieldId, field, roles, relevantSettings, picks } in fields" :key="fieldId" class="record">
      <h4>{{ field.displayName }}</h4>
      <p v-if="codeName !== fieldId">{{ roles.map(role => roleLabels[role]).join(' · ') }}</p>
      <p v-if="field.settings.maxConcurrentNodes === 0 && field.settings.resourcesPerReplenishment === 0">
        This asset has zero configured concurrent nodes and replenishment resources. A linked node does not establish hand-gathering availability.
      </p>
      <dl>
        <template v-for="(value, key) in relevantSettings" :key="key">
          <dt>{{ fieldLabels[key] }}</dt><dd>{{ valueLabel(value) }}</dd>
        </template>
        <template v-for="{ pickup, weight } in picks" :key="pickup.objectPath">
          <dt>{{ pickupName(pickup) }} secondary pickup</dt><dd>{{ weight == null ? 'Candidate' : `Weight ${weight}` }}</dd>
        </template>
      </dl>
      <p v-if="relevantSettings.chanceToSpawnSecondaryNormalized != null && !field.secondaryPickups?.length">
        No secondary pickup candidates are listed in this asset.
      </p>
    </div>
    <div v-for="id in nodeIds" :key="id" class="record">
      <h4>{{ nodeName(id) }}</h4>
      <dl>
        <template v-for="(value, key) in resourceFields.nodes[id].settings" :key="key">
          <dt>{{ nodeLabels[key] }}</dt><dd>{{ valueLabel(value) }}</dd>
        </template>
        <template v-if="resourceFields.nodes[id].nextTierNodeIds?.length">
          <dt>Next-tier candidates</dt>
          <dd>{{ resourceFields.nodes[id].nextTierNodeIds.map(nodeName).join(', ') }}</dd>
        </template>
      </dl>
    </div>
  </section>
</template>

<style scoped lang="sass">
.gathering
  border: 1px solid #2a2a2a
  border-radius: 8px
  margin-bottom: 14px
  background: #141414
  font-size: 13px

  h3
    margin: 0
    padding: 12px 14px 8px
    font-size: 13px
    font-weight: normal
    letter-spacing: 0.08em
    text-transform: uppercase
    color: #aaa

  p
    margin: 0 0 8px
    color: #aaa

  > p
    padding: 0 14px

.record
  padding: 8px 14px
  border-top: 1px solid #2a2a2a

  h4
    margin: 0 0 4px
    font-size: 13px

  dl
    display: grid
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr)
    gap: 4px 8px
    margin: 0

  dt
    color: #aaa

  dd
    margin: 0
    overflow-wrap: anywhere
</style>
