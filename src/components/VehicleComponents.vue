<script setup>
import { metadata } from '../game-data.mjs'

defineProps({
  shipRooms: { type: Array, default: () => [] },
  aircraftComponents: { type: Object, default: null },
})
const emit = defineEmits(['select'])

const number = value => Number.isFinite(value) ? value.toLocaleString('en-US') : '—'
const percent = value => Number.isFinite(value) ? `${number(value * 100)}%` : '—'
const readableName = value => value?.replace(/_GEN_VARIABLE$/, '').replace(/([a-z])([A-Z0-9])/g, '$1 $2')
const roomStats = { repairCost: 'Repair cost', largeRepairCost: 'Large repair cost', leakChance: 'Base leak chance' }
const partStats = { health: 'HP', damagedThreshold: 'Damage threshold', repairCost: 'Repair cost' }
</script>

<template>
  <section v-if="shipRooms.length" class="components-panel" aria-label="Ship rooms">
    <h3>Ship rooms</h3>
    <table role="table" aria-label="Ship rooms">
      <thead role="rowgroup">
        <tr role="row"><th scope="col" role="columnheader">Room</th><th v-for="label in roomStats" :key="label" scope="col" role="columnheader">{{ label }}</th></tr>
      </thead>
      <tbody role="rowgroup">
        <tr v-for="room in shipRooms" :key="room.componentName" role="row">
          <th scope="row" role="rowheader">{{ readableName(room.componentName) ?? room.codeName }}</th>
          <td v-for="(label, stat) in roomStats" :key="stat" role="cell">
            <span class="mobile-label" aria-hidden="true">{{ label }}</span>
            {{ (stat === 'leakChance' ? percent : number)(room.dynamic?.[stat]) }}
          </td>
        </tr>
      </tbody>
    </table>
    <p>These are base game values, not a prediction of flooding.</p>
  </section>

  <section v-if="aircraftComponents?.slots?.length || aircraftComponents?.surfaces?.length" class="components-panel" aria-label="Aircraft parts">
    <h3>Aircraft parts</h3>
    <table v-if="aircraftComponents?.slots?.length" role="table" aria-label="Aircraft part slots">
      <thead role="rowgroup">
        <tr role="row"><th scope="col" role="columnheader">Slot</th><th scope="col" role="columnheader">Part required</th><th v-for="label in partStats" :key="label" scope="col" role="columnheader">{{ label }}</th></tr>
      </thead>
      <tbody role="rowgroup">
        <tr v-for="slot in aircraftComponents.slots" :key="slot.componentName" role="row">
          <th scope="row" role="rowheader">
            {{ slot.displayName ?? readableName(slot.componentName) }}
            <small v-if="slot.dynamic?.destructionDestroysAircraft">Aircraft is lost if destroyed</small>
          </th>
          <td class="part-required" role="cell">
            <span class="mobile-label" aria-hidden="true">Part required</span>
            <button v-if="metadata[slot.basePartCodeName]" type="button" @click="emit('select', slot.basePartCodeName)">{{ metadata[slot.basePartCodeName].displayName }}</button>
            <template v-else>{{ slot.basePartCodeName ?? '—' }}</template>
          </td>
          <td v-for="(label, stat) in partStats" :key="stat" role="cell">
            <span class="mobile-label" aria-hidden="true">{{ label }}</span>
            {{ (stat === 'damagedThreshold' ? percent : number)(slot.dynamic?.[stat]) }}
          </td>
        </tr>
      </tbody>
    </table>
    <p v-else>No replaceable part slots are documented for this aircraft.</p>
    <p v-if="aircraftComponents?.surfaces?.length">Aerodynamic surfaces use simulation inputs, not flight performance estimates.</p>
  </section>
</template>

<style scoped lang="sass">
.components-panel
  border: 1px solid #2a2a2a
  border-radius: 8px
  margin-bottom: 14px
  background: #141414
  overflow-wrap: anywhere

h3, p
  margin: 0
  padding: 8px 14px
  font-size: 13px

h3
  letter-spacing: 0.08em
  text-transform: uppercase
  font-weight: normal

p, thead, small
  color: #aaa

small
  display: block

table
  width: 100%
  font-size: 13px
  border-collapse: collapse

th, td
  padding: 6px 10px
  text-align: left
  border-top: 1px solid #2a2a2a

th[scope='row']
  font-weight: 500

button
  border: 0
  padding: 0
  background: none
  font: inherit
  text-align: left
  color: #a7c7e9
  cursor: pointer

  &:hover
    text-decoration: underline

.mobile-label
  display: none

@container item-article (max-width: 560px)
  // Keep the header available to assistive technology while each row reflows.
  thead
    position: absolute
    width: 1px
    height: 1px
    padding: 0
    overflow: hidden
    clip-path: inset(50%)

  table, tbody
    display: block

  tbody tr
    display: grid
    grid-template-columns: repeat(3, minmax(0, 1fr))
    border-top: 1px solid #2a2a2a
    padding: 8px 10px
    gap: 5px 8px
    align-items: end

  th, td
    padding: 0
    border: 0

  th[scope='row'], .part-required
    grid-column: 1 / -1

  th[scope='row']
    font-weight: 600
    font-size: 14px

  .mobile-label
    display: block
    color: #aaa
    font-size: 12px

  button
    min-height: 32px
    text-decoration: underline
    text-underline-offset: .15em
</style>
