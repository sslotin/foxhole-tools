<script setup>
import { inject, computed } from 'vue'
import { gameIconUrl } from '../game-icon.mjs'
import CrateCount from './CrateCount.vue'
import { metadata } from '../game-data.mjs'
import { isCrateDisplayed } from './items.js'
import { MAX_CRATES, clampCrates, readCrateInput } from '../reports/quantities.mjs'

const props = defineProps({ name: String, type: String, editing: Boolean });
const emit = defineEmits(['editing'])
const name = props.name;
const shirtSlider = computed(() => !props.editing && name === 'SoldierSupplies')

const sourceStockpile = inject('sourceStockpile');
const targetStockpile = inject('targetStockpile');
const settings = inject('settings');
const shoppingList = inject('shoppingList');
const crateTarget = inject('crateTarget');

const target = computed(() => crateTarget(name));

if (!props.editing) shoppingList[name] ??= 0;
const planned = computed(() => shoppingList[name] ?? 0);

const sourceTotal = sourceStockpile[name]?.countTotal || 0;
const targetTotal = targetStockpile[name]?.countTotal || 0;

function processChange({ shiftKey, ctrlKey }, sign) {
  const next = shiftKey ? (sign > 0 ? sourceTotal : 0) : shoppingList[name] + sign * (ctrlKey ? 10 : 1);
  shoppingList[name] = clampCrates(next);
}

function setQuantity({ target: input }) {
  shoppingList[name] = readCrateInput(input, shoppingList[name]);
}

function processClick() {
  if (settings.hiddenCrates.includes(name)) {
    settings.hiddenCrates = settings.hiddenCrates.filter(x => x != name);
  } else {
    settings.hiddenCrates.push(name);
    shoppingList[name] = 0;
  }
}

function resourceCount(crates) {
  return ['Explosive', 'HeavyExplosive', 'GroundMaterials'].includes(name) ? metadata[name].quantityPerCrate * crates : 0;
}
</script>

<template>
  <div class='line' :class="[type, { dimmed: !editing && settings.hiddenCrates.includes(name) }]" v-if="editing || isCrateDisplayed(name, settings)">
    <!-- Reserve icon space before decoding: even 1 px per row shifts a restored scroll position. -->
    <img :src="gameIconUrl(name)" width="32" height="32" alt="" :class="{ grip: editing }" :draggable="editing ? false : undefined"
      :title="shirtSlider ? 'toggle Soldier Supplies filter' : undefined" @click="shirtSlider && processClick()">
    <span v-if="editing" class="name">{{ metadata[name].displayName }}</span>
    <span v-else class='name' :data-item-code="name" tabindex="0" role="button" :aria-pressed="!settings.hiddenCrates.includes(name)"
      @click="processClick()" @keydown.enter.prevent="processClick()" @keydown.space.prevent="processClick()">{{ metadata[name].displayName }}</span>

    <label v-if="shirtSlider" class="shirt-target">
      <input type="range" min="0" max="1000" step="10" aria-label="Shirt crate target" v-model.number="settings.targetShirtCrates">
    </label>

    <CrateCount :total='sourceTotal' :target='0' :needed='planned' class='source-count' :resources="resourceCount(sourceTotal)" />

    <button type="button" class="decrease" :disabled="editing || !planned" :class="{ hidden: editing || !planned }"
      :aria-label="`Decrease ${metadata[name].displayName} crates`" title="−1 · Ctrl: −10 · Shift: clear" @click="processChange($event, -1)">&lt;</button>
    <input type="number" inputmode="numeric" min="0" :max="MAX_CRATES" step="1" :aria-label="`Planned crates of ${metadata[name].displayName}`"
      :disabled="editing" :value="planned" @wheel.passive="$event.currentTarget.blur()"
      @focus="emit('editing', name)" @blur="emit('editing', null)" @input="!editing && setQuantity($event)"
      :class='{ full: planned >= sourceTotal }'>
    <button type="button" class="increase" :disabled="editing" :class="{ hidden: editing }" :aria-label="`Increase ${metadata[name].displayName} crates`"
      title="+1 · Ctrl: +10 · Shift: all from source" @click="processChange($event, 1)">&gt;</button>

    <CrateCount :total='targetTotal' :target='target' :needed='0' class='target-count' :resources="resourceCount(targetTotal)">
      <slot name="target" :target="target" />
    </CrateCount>
  </div>
</template>

<style scoped lang="sass">
@use './shirt-slider'

.hidden
  visibility: hidden

.dimmed
  opacity: 0.25
  user-select: none

  > input, .decrease, .increase
    visibility: hidden

.line
  background-color: #000
  margin-bottom: 3px

  &:nth-child(odd)
    background-color: #111

  &:hover
    background-color: #222
  
  span, > input
    display: inline-block
    position: relative
    top: -8px
  
  .name
    width: 402px
    margin-left: 10px
    //background: blue
    cursor: pointer

  .source-count
    width: 70px
    margin-right: 0px
    //background: green

  button.increase, button.decrease
    width: 17px
    min-height: 28px
    background: none
    border: 0
    padding: 0
    font: inherit
    color: #666
    cursor: pointer
    &:hover, &:focus-visible
      font-weight: bold
      color: #aaa
  
  .target-count
    width: 70px
    margin-left: 15px
    //background: red

  // Fill the whole row behind the independently editable transfer controls.
  &:has(.shirt-target)
    position: relative
    isolation: isolate
    // The slider covers the name. Keep a pointer target for its filter action.
    > img
      cursor: pointer
    > img, > button, > input
      z-index: 2
    // Keep the only target readout legible even when the fill reaches it.
    .target-count :deep(.target)
      color: #ccc
    &.dimmed .shirt-target
      pointer-events: none

  .shirt-target
    position: absolute
    inset: 0
    z-index: 1
    input
      @include shirt-slider.fill
      inset: 0
      width: 100%
      height: 100%
      margin: 0
      background: none
      &:hover, &:focus-visible
        opacity: .3
    &:focus-within
      outline: 1px solid #bf9e5e
      outline-offset: -1px

  > input
    background: none
    color: #ddd
    border: none
    border-bottom: 1px solid #000
    text-align: center
    width: 4ch
    padding-inline: 0
    border-radius: 0
    font-size: 1em
    -moz-appearance: textfield
    
    &::-webkit-outer-spin-button,
    &::-webkit-inner-spin-button
      -webkit-appearance: none
    
    &:focus
      outline: 1px solid #bf9e5e
      outline-offset: -1px
    
    &.full
      color: #999
      font-weight: bold

  img
    margin-top: 2px
    margin-left: 4px
    object-fit: contain
  
.meds img
  filter: sepia(0.5) saturate(3) hue-rotate(50deg)

.small img
  filter: sepia(0.5) saturate(3) hue-rotate(10deg)

.heavy img
  filter: sepia(0.5) saturate(3) hue-rotate(-25deg)

.tools img
  filter: sepia(0.5) saturate(3) hue-rotate(170deg)

.arty img
  filter: sepia(0.5) saturate(3) hue-rotate(310deg)
</style>
