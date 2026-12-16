<script setup>
import { inject, computed } from 'vue'
import { gameIconUrl } from '../game-icon.mjs'
import { relevantItems, getTarget, isDisplayed } from './items.js'
import { metadata } from '../game-data.mjs'

const props = defineProps({ name: String, shortName: String, workspace: Boolean, editing: Boolean, displayAtZero: Boolean, formulaTarget: Number });
const name = props.name;

const activeReport = inject('activeReport');
const referenceReport = inject('referenceReport');
const settings = inject('settings');

// InventoryReport remounts on a scan change. A missing row in a sparse
// shared scan is a zero, even when the comparison still has that item.
const data = metadata[name]
const short = data.short ?? relevantItems[name]?.short
const count = activeReport.items[name]?.count ?? 0
const countChange = referenceReport ? count - (referenceReport.items[name]?.count ?? 0) : 0
const delta = (countChange > 0 ? '+' : '−') + Math.abs(countChange)

function interpolate(a, b, t) {
  function f(x, y) {
    return Math.round(x + (y - x) * t)
  }
  return `rgb(${f(a[0], b[0])}, ${f(a[1], b[1])}, ${f(a[2], b[2])})`;
}

const red = [255, 0, 0];
const gold = [255, 221, 0];
const grey = [221, 221, 221];

const color = computed(() => {
  const target = props.workspace ? props.formulaTarget : getTarget(name, settings)
  const percentage = target === 0 ? 1 : count === 0 ? 0 : Math.min(count / target + 0.2, 1)
  return percentage < 0.5 ? interpolate(red, gold, percentage * 2) : interpolate(gold, grey, percentage * 2 - 1)
})

if (!props.workspace && name === 'SoldierSupplies' && count > settings.targetShirts) {
  settings.targetShirts = count
}

// A reference annotates visible tiles; it must not override display-at-zero.
const shown = computed(() => props.workspace
  ? props.displayAtZero || count > 0
  : isDisplayed(name, count, settings));

const configurable = computed(() => {
  if (props.editing) return false;
  // this mostly can be replaced with return !!metadata[name]?.requiresTech
  // but it wouldn't cover ammo which can be produced from day 1 but is useless until guns are unlocked
  const nonConfigurable = [
    'SoldierSupplies', 'Cloth', 'Bandages', 'BloodPlasma', 'FirstAidKit', 'TraumaKit',
    'WorkWrench', 'Radio', 'Shovel',
    'RifleAmmo', 'RifleW', 'RifleC',
    'HEGrenade', 'GrenadeW', 'GrenadeC', 'StickyBomb',
    'SandbagMaterials', 'BarbedWireMaterials', 'MetalBeamMaterials',
    'RareMetal', 'Wood', 'Wreckage', 'Components', 'Sulfur', 'HeavyExplosive', 'Explosive'
  ]
  return !nonConfigurable.includes(name)
})

function processClick() {
  if (!configurable.value) return
  if (settings.hiddenItems.includes(name)) settings.hiddenItems = settings.hiddenItems.filter(x => x !== name)
  else settings.hiddenItems.push(name)
}
</script>

<template>
  <div class="item" v-if="shown" :class='{ dimmed: settings.hiddenItems.includes(name), configurable }' @click="processClick()">
    <img :src="gameIconUrl(name)" :class="{ grip: editing }" :draggable="editing ? false : undefined">
    <span class='change' v-if="countChange != 0" :class="{ negative: countChange < 0 }">{{ delta }}</span>
    <span class='name' :class='{ long: !!shortName || !short, tight: (shortName || short)?.length > 10, warden: (data.warden !== undefined) && data.warden && (!settings.warden || settings.configure), collie: (data.warden !== undefined) && !data.warden && (settings.warden || settings.configure) }'
      :data-item-code="editing ? undefined : name" :tabindex="editing ? undefined : 0" :role="configurable ? 'button' : undefined"
      @keydown.enter.prevent="processClick()" @keydown.space.prevent="processClick()">{{ shortName || short || data.displayName }}</span>
    <span class='count' :style="{ color: color }">
      {{ count }}
      <slot name="target">
        <span class="target" v-if="name == 'SoldierSupplies'"> / {{ settings.targetShirts == 1000 ? '1k' : settings.targetShirts }}</span>
        <span class="target" v-else-if="workspace && formulaTarget > 0"> / {{ formulaTarget }}</span>
      </slot>
    </span>
    <template v-if="name == 'SoldierSupplies'">
      <div class="bar" :style="{ width: (Math.min(count / 10, 100) * 1.12 - 4) + 'px' }"></div>
      <input v-if="!editing" type="range" min="50" max="1000" step="50" aria-label="Shirt target" v-model.number="settings.targetShirts" />
    </template>
  </div>
</template>

<style scoped lang="sass">
@use './shirt-slider'

.item
  margin: 6px auto
  background: black
  width: 108px
  height: 46px
  //border-radius: 4px
  padding: 2px
  //border-left: 2px solid black

  *
    display: inline-block
  
  &:hover:not([draggable])
    .target
      display: inline-block

    input
      opacity: 0.3

.target
  display: none

// Keep the current count centered whether or not its target is visible.
.target, :slotted(.computed-target)
  font-size: 10px
  color: #999
  margin-top: 8px
  margin-left: 1px
  text-align: left
  position: absolute
  white-space: nowrap

input
  @include shirt-slider.fill
  background: black
  width: 112px
  height: 50px
  margin-top: -2px
  margin-left: -42px

.bar
  position: absolute
  height: 50px
  margin-left: -42px
  margin-top: -2px
  background: rgba(255, 255, 255, 0.2)
  //border-right: 1px solid rgba(255, 255, 255, 0.2)

img
  width: 40px

.count
  position: absolute
  margin-left: 4px
  margin-top: 4px
  font-size: 18px
  text-align: center
  width: 50px

.change
  position: absolute
  text-align: right
  width: 66px
  margin-top: -2px
  font-size: 10px
  color: #6d6

  &.negative
    color: #d66

.name
  position: absolute
  margin-left: -6px
  margin-top: 27px
  font-size: 12px
  text-align: center
  width: 70px

  &.long
    overflow: hidden
    white-space: nowrap
    text-overflow: ellipsis

// Keep “medic armor” on one line even when the compact grid enlarges labels.
.item .name.tight
  font-size: 11px
  letter-spacing: -.3px
  white-space: nowrap

.warden
  &::before
    content: '*'
    font-weight: bold
    color: blue
    //color: #235683

.collie
  &::before
    content: '*'
    font-weight: bold
    //position: absolute
    //font-size: 14px
    //margin-left: -8px
    color: green
    //color: #516c4b

.configurable
  cursor: pointer
  user-select: none

  &:hover
    opacity: 0.6

.dimmed
  opacity: 0.2

  &:hover
    opacity: 0.4
</style>
