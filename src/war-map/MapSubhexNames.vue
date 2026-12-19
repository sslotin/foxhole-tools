<script setup>
import { computed, ref, watchEffect } from 'vue'
import { elapsedLabel, teamClass, teams } from './model.mjs'

const props = defineProps(['places','icons','view','pixelsPerUnit','time','live'])
const now = ref(0)
const ageStart = place => place.takenAt ?? place.lostAt
// Only the live labels tick between polls. Captures can straddle different
// second offsets, so wake when the first visible age rolls over, not at :00.
watchEffect(cleanup => {
  if (!props.live) return
  const starts = props.places.map(ageStart).filter(Number.isSafeInteger)
  if (!starts.length) return
  let timer
  function update() {
    const ms = Date.now()
    now.value = Math.floor(ms / 1000)
    const delay = Math.min(...starts.map(t => 60000 - (ms - t * 1000) % 60000))
    timer = setTimeout(update, delay)
  }
  update()
  cleanup(() => clearTimeout(timer))
})
function age(start) {
  const seconds = (props.live ? Math.max(now.value, props.time) : props.time) - start
  if (!Number.isSafeInteger(start) || !Number.isFinite(seconds) || seconds < 0) return ''
  return elapsedLabel(seconds)
}
// Lay text out in screen pixels so neighboring subhexes and dense town icons
// don't overwrite each other. As the map zooms in, more names fit.
const labels = computed(() => {
  const scale = props.pixelsPerUnit, [left,top,w,h] = props.view
  // Index occupied screen rows; even a long name only has to check the
  // icons and earlier labels sharing its vertical span. Keep exact overlap
  // tests and placement order so touching edges still fit.
  const rows = new Map()
  const row = y => Math.floor(y / 32)
  function reserve(x, y, w, h) {
    const box = { x, y, w, h }
    for (let i = row(y-h); i <= row(y+h); i++) {
      if (!rows.has(i)) rows.set(i, [])
      rows.get(i).push(box)
    }
  }
  function overlaps(x, y, w, h) {
    for (let i = row(y-h); i <= row(y+h); i++) {
      if (rows.get(i)?.some(b => Math.abs(x-b.x) < w+b.w && Math.abs(y-b.y) < h+b.h)) return true
    }
    return false
  }
  for (const s of props.icons) reserve(s.px*scale,s.py*scale,9,9)
  const result = []
  for (const place of props.places) {
    const {px,py,name,lastOwner} = place
    if (!name || px < left || px > left+w || py < top || py > top+h) continue
    const label = name.replace(/ (?:Town Base T[123]|Town Hall|Relic Base)$/i,'').trim()
    const elapsed = age(ageStart(place))
    const star = lastOwner === 'WARDENS' || lastOwner === 'COLONIALS'
    // Reserve both lines and the prefix against icons and other names.
    const width = 4 + Math.max((label.length + (star ? 2 : 0)) * 3.65, elapsed.length * 3.05)
    const height = elapsed ? 15 : 9, offset = 12 + height, far = offset + 2 * height
    for (const [dx,dy] of [[0,-offset],[0,offset],[width+12,0],[-width-12,0],[0,-far],[0,far],
      [-width,-offset],[width,-offset],[-width,offset],[width,offset]]) {
      const x = px*scale+dx, y = py*scale+dy
      if (x-width < left*scale || x+width > (left+w)*scale || y-height < top*scale || y+height > (top+h)*scale) continue
      if (overlaps(x,y,width,height)) continue
      reserve(x,y,width,height)
      result.push({ label, elapsed, x, y, star:star ? teamClass(lastOwner) : null,
        description:star ? `${label}, last controlled by the ${teams[lastOwner]}s` : undefined })
      break
    }
  }
  return result
})
</script>

<template>
  <g class="subhex-names" :transform="`scale(${1/pixelsPerUnit})`" pointer-events="none" text-anchor="middle">
    <text v-for="s in labels" :key="`${s.label}-${s.x}`" :x="s.x" :y="s.y + (s.elapsed ? -2 : 4)"
      :role="s.star ? 'img' : undefined" :aria-label="s.description"><tspan v-if="s.star" class="last-owner" :class="s.star" aria-hidden="true">*&nbsp;</tspan>{{ s.label }}<tspan v-if="s.elapsed" class="capture-age" :x="s.x" dy="12">{{ s.elapsed }}</tspan></text>
  </g>
</template>

<style scoped>
text{font:600 12px 'Open Sans',sans-serif;fill:#fff6e3;paint-order:stroke;stroke:#141a1e;stroke-width:3px;stroke-linejoin:round}
.capture-age{font-size:10px;stroke-width:2.5px}
.last-owner{font-size:15px;stroke-width:2.5px}
.last-owner.warden{fill:#76b9f4}
.last-owner.colonial{fill:#a1ce79}
</style>
