<script setup>
import { computed, inject } from 'vue'
import { matchesFaction } from './items.js'

const props = defineProps(['text', 'items', 'editing'])
const settings = inject('settings')
const shoppingList = inject('shoppingList')
const target = inject('targetStockpile')
const source = inject('sourceStockpile')
const both = Object.keys(source).length > 0 && Object.keys(target).length > 0
const crates = computed(() => props.items.filter(name => matchesFaction(name, settings)))
const count = stock => crates.value.reduce((sum, code) => sum + (stock[code]?.countTotal ?? 0), 0)
const status = computed(() => {
  const hidden = crates.value.filter(code => settings.hiddenCrates.includes(code)).length
  if (!hidden) return true
  return hidden === crates.value.length ? false : 'mixed'
})

function toggle() {
  const hide = status.value === true
  const hidden = settings.hiddenCrates.filter(code => !crates.value.includes(code))
  settings.hiddenCrates = hide ? hidden.concat(crates.value) : hidden
  if (hide) for (const code of crates.value) shoppingList[code] = 0
}
</script>

<template>
  <button type="button" :aria-pressed="editing ? undefined : status" :disabled="!editing && !crates.length" @click="!editing && toggle()">
    <span aria-hidden="true">{{ status === 'mixed' ? '~' : status ? '+' : '−' }}</span>
    {{ text }}
    <i v-if="both">{{ count(source) }}+{{ count(target) }}</i>
    <i v-else>{{ count(source) + count(target) }}</i>
  </button>
</template>

<style scoped lang="sass">
button.stockpile-filter
  display: block
  max-width: 100%
  background: none
  border: none
  padding: 0
  cursor: pointer
  opacity: .75
  color: inherit
  font: inherit
  font-style: italic
  text-align: left
  white-space: normal
  overflow-wrap: anywhere
  span
    color: #090
    font-weight: bold
    font-size: 20px
    margin-right: 2px
    position: relative
    top: 2px
  &[aria-pressed='false'] span
    color: #900
  &[aria-pressed='mixed'] span
    color: orange
  i
    color: #999
    font-size: 10px
    position: relative
    top: -1px
  &:hover, &:focus-visible
    opacity: 1
</style>
