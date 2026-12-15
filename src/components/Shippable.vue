<script setup>
import { inject } from 'vue'
import { gameIconUrl } from '../game-icon.mjs'
import { metadata } from '../game-data.mjs'
import { shippableUnitsPerCrate } from './crate-size.mjs'
import { rowPreference } from './report-settings.mjs'

const props = defineProps(['name']);
const targetStockpile = inject('targetStockpile');
const sourceStockpile = inject('sourceStockpile');
const settings = inject('settings');

function uncratedTotal(stockpile) {
  const counts = stockpile[props.name];
  return (counts?.countSingular ?? 0) + (counts?.countCrated ?? 0) * shippableUnitsPerCrate(props.name);
}
</script>

<template>
  <div class="line" v-if="rowPreference(settings, 'stockpile', name) !== 'hide'">
    <img :src="gameIconUrl(name)">
    <span class='name' :data-item-code="name" tabindex="0">{{ metadata[name].displayName }}</span>

    <span class="source-count">{{ uncratedTotal(sourceStockpile) }}</span>

    <span class="target-count">{{ uncratedTotal(targetStockpile) }}</span>
  </div>
</template>

<style scoped lang="sass">
.line
  background: #000
  margin-bottom: 3px

  &:nth-child(odd)
    background-color: #111

  &:hover
    background-color: #222

  span
    display: inline-block
    position: relative
    top: -8px
  
  .name
    width: 386px
    margin-left: 8px
  
  .source-count
    width: 84px
    text-align: right
    //background: green

  .target-count
    width: 84px
    margin-left: 80px
    //background: red

  img
    width: 40px

    margin-top: 2px
    margin-left: 4px

    width: 32px
</style>
