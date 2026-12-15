<script setup>
import { useId } from 'vue'
import FactionLogo from './FactionLogo.vue'

const sizes = [32, 40, 48]
const logos = { warden: 'Warden', colonial: 'Colonial', all: 'component' }
const uid = useId()
const filterId = (id, faction) => `${uid}-${id}-${faction}`
// Use separate luminance ramps: the eagle is naturally dark, the helmet has
// brighter details, and the large white component is mostly an alpha mask.
const variants = [
  { id: 'graphite', name: 'graphite', note: 'neutral gray, with the original shading',
    colors: ['525252 a0a0a0 c6c6c6', '454545 898989 bfbfbf', '858585'] },
  { id: 'faction', name: 'slate & olive', note: 'muted faction colors, neutral component',
    colors: ['354654 829cb2 b6c9d8', '333d32 75866d b7c2a8', '85847e'] },
  { id: 'pewter', name: 'warm pewter', note: 'a single warm tint across all three',
    colors: ['564d41 a79c87 cec3ae', '443e35 8a8172 c7bca9', '8b8274'] },
  { id: 'ink', name: 'two-tone ink', note: 'hard-edged shadow and highlight', discrete: true,
    colors: ['686c70 bdc1c4', '606367 b6babc', '818385'] },
  { id: 'stamp', name: 'flat stamp', note: 'one gray per icon, original transparency',
    colors: ['a4a4a4', 'a4a4a4', '808080'] },
].map(variant => ({ ...variant, ramps: variant.colors.map(colors => {
  const stops = colors.split(' ')
  if (stops.length === 1) stops.push(stops[0])
  return [0, 2, 4].map(i => stops.map(hex => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4)).join(' '))
}) }))
</script>

<template>
  <main class="text-page logo-review">
    <h1>faction icon styles</h1>
    <div class="component-comparison" aria-label="component icon before and after">
      <span><FactionLogo faction="all" /> original · current</span>
      <span><img :src="'/component-flat.svg'" width="40" height="40" alt=""> flat draft</span>
    </div>
    <p>Five recolors of the original icons at 40 px.</p>
    <svg class="filter-defs" aria-hidden="true" width="0" height="0">
      <defs v-for="variant in variants" :key="variant.id">
        <filter v-for="(_, faction, i) in logos" :id="filterId(variant.id, faction)" :key="faction"
          color-interpolation-filters="sRGB">
          <feColorMatrix type="saturate" values="0" />
          <feComponentTransfer>
            <feFuncR :type="variant.discrete ? 'discrete' : 'table'" :tableValues="variant.ramps[i][0]" />
            <feFuncG :type="variant.discrete ? 'discrete' : 'table'" :tableValues="variant.ramps[i][1]" />
            <feFuncB :type="variant.discrete ? 'discrete' : 'table'" :tableValues="variant.ramps[i][2]" />
          </feComponentTransfer>
        </filter>
      </defs>
    </svg>
    <table class="style-table" aria-label="faction icon styles">
      <thead><tr><th scope="col">style</th><th v-for="name in logos" :key="name" scope="col">{{ name }}</th></tr></thead>
      <tbody>
        <tr><th scope="row">original <small>game art</small></th>
          <td v-for="(_, faction) in logos" :key="faction"><FactionLogo :faction="faction" unscaled /></td></tr>
        <tr v-for="(variant, i) in variants" :key="variant.id" :data-style="variant.id">
          <th scope="row">{{ i + 1 }}. {{ variant.name }} <small>{{ variant.note }}</small></th>
          <td v-for="(_, faction) in logos" :key="faction">
            <FactionLogo :faction="faction" unscaled :style="{ filter: `url(#${filterId(variant.id, faction)})` }" />
          </td>
        </tr>
      </tbody>
    </table>
    <details>
      <summary>original icons at other sizes</summary>
      <table class="size-table" aria-label="original icon sizes">
        <thead><tr><th scope="col">icon</th><th v-for="size in sizes" :key="size" scope="col">{{ size }} px</th></tr></thead>
        <tbody><tr v-for="(name, faction) in logos" :key="faction">
          <th scope="row">{{ name }}</th>
          <td v-for="size in sizes" :key="size"><FactionLogo :faction="faction" :size="size" unscaled /></td>
        </tr></tbody>
      </table>
    </details>
    <p><a href="/">back to map</a></p>
  </main>
</template>

<style scoped>
.component-comparison, .component-comparison > span { display: flex; align-items: center; gap: .45rem; }
.component-comparison { flex-wrap: wrap; column-gap: 1.15rem; color: #aaa; font-size: .9rem; }
.filter-defs { position: absolute; }
table { width: min(100%, 36rem); border-collapse: collapse; }
.size-table { width: min(100%, 28rem); }
th, td { padding: .4rem; text-align: center; border-bottom: 1px solid #444; }
th:first-child { text-align: left; font-weight: normal; }
th[scope='col'] { font-size: .82rem; }
td > img { margin-inline: auto; }
small { display: block; color: #aaa; font-weight: normal; line-height: 1.3; }
summary { cursor: pointer; margin-top: .8rem; color: #bbb; }
@media (max-width: 425px) {
  th, td { padding-inline: .18rem; }
  th[scope='row'] { font-size: .86rem; }
}
</style>
