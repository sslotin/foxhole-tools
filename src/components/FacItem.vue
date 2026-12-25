<script setup>
// Small inline item chip: icon + "qty× name". Used throughout the calculator
// for recipe inputs/outputs and aggregated totals.
import { computed } from 'vue'
import { displayName, isLiquid, crateItems } from '../facility-calc/recipes.mjs'
import { gameIconUrl } from '../game-icon.mjs'
import { metadata } from '../game-data.mjs'
import { followCatalogLink, itemPath } from './catalog-comparison.mjs'

const props = defineProps({
  codeName: { type: String, required: true },
  qty: { type: [Number, String], default: null },
  plain: { type: Boolean, default: false },
  channel: { type: String, default: null },
  disp: { type: String, default: null },
  link: { type: Boolean, default: false },
  label: { type: String, default: null },
  wrap: { type: Boolean, default: false },
  highlight: Function,
})
const emit = defineEmits(['select'])
const canLink = () => props.link && Object.hasOwn(metadata, props.codeName)

// Let memoized recipe rows update only the chips whose highlight changed.
const highlighted = computed(() => props.highlight?.(props.codeName))

const suffix = computed(() => {
  if (props.plain) return ''
  if (props.channel) return ({ crate: 'c', liquid: 'l', item: '' })[props.channel] ?? ''
  return crateItems.has(props.codeName) ? 'c' : isLiquid(props.codeName) ? 'l' : ''
})

const factionClass = computed(() => metadata[props.codeName]?.warden === true ? 'warden'
  : metadata[props.codeName]?.warden === false ? 'collie' : '')
</script>

<template>
  <component :is="canLink() ? 'a' : 'span'" class="fac-item" :class="{ link: canLink(), wrap, 'hl-input': highlighted }" :data-item-code="codeName"
    :href="canLink() ? itemPath(codeName) : undefined" @click="canLink() && followCatalogLink($event, () => emit('select', codeName))">
    <img :src="gameIconUrl(codeName)" loading="lazy" alt=""
         @error="$event.target.style.visibility = 'hidden'" />
    <span v-if="disp !== null" class="qty">{{ disp }}</span>
    <span v-else-if="qty !== null" class="qty">{{ qty }}<span v-if="suffix" class="suffix">{{ suffix }}</span></span>
    <span class="nm" :class="factionClass">{{ props.label ?? displayName(codeName) }}</span>
  </component>
</template>

<style scoped lang="sass">
.fac-item
  display: inline-flex
  align-items: center
  gap: 4px
  white-space: nowrap
  margin: 2px 6px 2px 0
  min-width: 0
  font-size: 16px

  img
    width: 24px
    height: 24px
    object-fit: contain
    flex-shrink: 0

  .qty
    color: #e8c674
    font-weight: 600
    flex-shrink: 0

  .nm
    color: #ddd
    overflow: hidden
    text-overflow: ellipsis
    white-space: nowrap

  &.wrap .nm
    white-space: normal
    overflow-wrap: anywhere

  .suffix
    color: #b09444
    font-weight: 600
    margin-left: 1px

  .nm.warden::before
    content: '*'
    font-weight: bold
    color: blue
    margin-right: 2px

  .nm.collie::before
    content: '*'
    font-weight: bold
    color: green
    margin-right: 2px

  &.link
    cursor: pointer
    text-decoration: none

    &:hover .nm
      color: #9fb2cf
</style>