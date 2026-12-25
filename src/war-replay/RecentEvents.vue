<script setup>
import { mapSiteIcon } from '../war-map/map-site-icon.mjs'
import { elapsedLabel, teamClass, teams } from '../war-map/model.mjs'
import { timestamp } from './model.mjs'
import { eventKey } from './important-events.mjs'

defineProps({ events: Array, cursor: Number })
const emit = defineEmits(['hover'])
const labels = { 45:'relic base', 56:'town base', 17:'refinery', 33:'storage depot', 52:'seaport', 88:'aircraft depot' }
const ordinals = new Intl.PluralRules('en', { type:'ordinal' })
const suffix = { one:'st', two:'nd', few:'rd', other:'th' }
function description(e) {
  const side = teams[e.team], when = timestamp(e.t)
  if (!e.icon) {
    const warden = e.team === 'WARDENS'
    const other = warden ? 'Colonial' : 'Warden'
    const hours = Math.round(e.seconds / 360) / 10
    return `Suspected ${side} civil war in ${e.area}\n${warden ? e.wardens : e.colonials} ${side} casualties against ${warden ? e.colonials : e.wardens} ${other} during a ~${hours}h window\n${when}`
  }
  // Some native names (Lachesis’ Tally) include trailing whitespace.
  const where = `${e.name.trimEnd()}, ${e.area}`
  if ('taken' in e) {
    const interval = e.taken == null ? '' : `Completed ${elapsedLabel(e.t-e.taken)} after the last base capture.\n`
    return `The ${side}s built the ${labels[e.icon]} at ${where}.\n${interval}${when}`
  }
  const type = e.vp ? 'victory town' : labels[e.icon]
  if (e.lastOwner) return `The ${teams[e.lastOwner]}s lost control of the ${type} at ${where}.\n${when}`
  const from = e.previous === 'NONE' ? 'previously neutral' : `previously held by the ${teams[e.previous]}s`
  const n = e.captureCount
  const repeat = n ? ` for the ${n}${suffix[ordinals.select(n)]} time` : ''
  return `The ${side}s took the ${type}${repeat} at ${where}, ${from}.\n${when}`
}
function scroll(event) {
  if (!event.deltaY || event.deltaX || event.ctrlKey || event.shiftKey) return
  const list = event.currentTarget, before = list.scrollLeft
  list.scrollLeft += event.deltaY * (event.deltaMode ? 16 : 1)
  if (list.scrollLeft !== before) event.preventDefault()
}
</script>

<template>
  <ol v-if="events.length" class="recent-events" aria-label="recent events" tabindex="0" @wheel="scroll">
    <li v-for="e in events" :key="eventKey(e)" :class="teamClass(e.team)" :title="description(e)" :aria-label="description(e)"
      @pointerenter="emit('hover', eventKey(e))" @pointerleave="emit('hover', null)" @pointercancel="emit('hover', null)">
      <span class="symbol" aria-hidden="true">
        <img v-if="e.icon" :src="mapSiteIcon(e.icon, e.team)" :class="{ town:e.icon === 56, depot:e.icon === 33 }" alt="">
        <svg v-else viewBox="0 0 24 24" fill="currentColor">
          <circle cx="5" cy="7" r="3"/><circle cx="19" cy="7" r="3"/>
          <path d="M0 20v-4q0-6 8-4l-1 8zm24 0v-4q0-5-6-4l-3 8zM15 0 8.5 13h3l-2 11L16 10h-3z"/>
        </svg>
        <span v-if="e.captureCount" class="repeat">x{{ e.captureCount }}</span>
        <b v-if="e.vp">★</b>
      </span>
      <span><span v-if="e.lastOwner" class="last-owner" :class="teamClass(e.lastOwner)" aria-hidden="true">*&nbsp;</span>{{ e.icon ? e.name : e.area }}</span>
      <small>{{ elapsedLabel(cursor-e.t) }}</small>
    </li>
  </ol>
</template>

<style scoped>
.recent-events{display:flex;list-style:none;padding:2px 0 4px;margin:0;overflow-x:auto;white-space:nowrap;font-size:13px;line-height:1.15}
.recent-events::-webkit-scrollbar{height:3px}
.recent-events::-webkit-scrollbar-thumb{background:#444;border-radius:2px}
@supports not selector(::-webkit-scrollbar){.recent-events{scrollbar-width:thin;scrollbar-color:#444 transparent}}
.recent-events li{display:grid;grid-template-columns:29px auto;align-items:center;column-gap:4px;padding:0 8px;border-left:1px solid #444;cursor:default}
.recent-events li:first-child{border:0;padding-left:2px}
.recent-events li:hover{background:#303030}
.warden{color:#8abde8}.colonial{color:#abce86}
.neutral{color:#fff}
.last-owner{font-size:15px;font-weight:600;line-height:0}
.last-owner.warden{color:#76b9f4}
.last-owner.colonial{color:#a1ce79}
small{grid-column:2;color:#aaa;font-size:12px}
.symbol{grid-row:1/3;position:relative;display:grid;place-items:center}
img,svg{width:29px;height:29px;object-fit:contain}
/* The 48px textures leave 16px and 4px more transparent space above the artwork than below it. */
.town{translate:0 -16.667%}
.depot{translate:0 -4.167%}
.repeat{position:absolute;top:-2px;left:-2px;color:#ccc;background:#222e;border-radius:2px;padding:0 2px;font:700 11px/1.1 system-ui;pointer-events:none}
b{position:absolute;top:-3px;right:-2px;color:#ffd165;font:13px sans-serif;filter:drop-shadow(0 1px 1px #111)}
</style>
