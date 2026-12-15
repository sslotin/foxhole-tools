<script setup>
import { inject, nextTick } from 'vue'
import { calc as sharedCalc, calculatorKey } from '../facility-calc/store.mjs'
import { MAX_TARGET_QTY } from '../facility-calc/state.mjs'
import { displayName } from '../facility-calc/recipes.mjs'
import FacItem from './FacItem.vue'
import WholeQuantityInput from './WholeQuantityInput.vue'

const calc = inject(calculatorKey, sharedCalc)
async function removeItem (event, i) {
  const row = event.currentTarget.parentElement
  const neighbor = row.nextElementSibling ?? row.previousElementSibling
  const restoreFocus = event.detail === 0 && document.activeElement === event.currentTarget
  calc.desired.splice(i, 1)
  // Stay in the editor after a keyboard removal, away from another remove button.
  if (restoreFocus && neighbor) {
    await nextTick()
    neighbor.querySelector('.qty-input')?.focus()
  }
}
</script>

<template>
  <div class="fac-pinned" v-if="calc.desired.length">
    <div v-for="(d, i) in calc.desired" :key="d.codeName" class="pin-row">
      <FacItem :codeName="d.codeName" :title="displayName(d.codeName)" />
      <WholeQuantityInput v-model="d.qty" class="qty-input" :class="{ wide: d.qty >= 100000 }" :max="MAX_TARGET_QTY"
                          :aria-label="`Quantity of ${displayName(d.codeName)}`" />
      <button class="rm" title="remove" @click="removeItem($event, i)" type="button" :aria-label="`Remove ${displayName(d.codeName)}`">×</button>
    </div>
  </div>
</template>

<style scoped lang="sass">
.fac-pinned
  flex-shrink: 0

.pin-row
  display: flex
  align-items: center
  gap: 8px
  padding: 6px 10px
  background: var(--green-active)

  // Match the icon and name sizing of the sidebar's search results.
  :deep(.fac-item)
    flex: 1
    min-width: 0
    margin: 0
    gap: 8px

    img
      width: 32px
      height: 32px

    .nm
      min-width: 0
      font-size: 16px

  .qty-input
    flex-shrink: 0
    width: 46px
    box-sizing: content-box
    text-align: left
    padding: 3px 4px 3px 5px
    font-size: 14px
    background: #141414
    color: #ddd
    border: 1px solid #333
    border-radius: 4px
    outline: none

    -moz-appearance: textfield
    appearance: textfield
    &::-webkit-inner-spin-button,
    &::-webkit-outer-spin-button
      -webkit-appearance: none
      margin: 0

    &.wide, &:focus
      width: 7ch
    &:focus
      border-color: #bbb

  .rm
    flex-shrink: 0
    width: 20px
    height: 20px
    border: none
    border-radius: 4px
    background: #4a2222
    color: #e6bfbf
    font-size: 14px
    line-height: 1
    cursor: pointer
    &:hover
      background: #6a2a2a

@media (pointer: coarse), (max-width: 600px)
  .pin-row
    :deep(.fac-item .nm)
      white-space: normal
      overflow-wrap: anywhere
    .qty-input
      font-size: 16px
      min-height: 44px
    .rm
      width: 44px
      height: 44px
</style>