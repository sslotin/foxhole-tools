<script setup>
import { computed, ref, watchEffect } from 'vue'

const props = defineProps(['places','icons','view','pixelsPerUnit','time','live'])
const now = ref(0)
// Only the live labels tick between polls. Captures can straddle different
// second offsets, so wake when the first visible age rolls over, not at :00.
watchEffect(cleanup => {
  if (!props.live) return
  const starts = props.places.map(p => p.takenAt).filter(Number.isSafeInteger)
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
function age(takenAt) {
  const seconds = (props.live ? Math.max(now.value, props.time) : props.time) - takenAt
  if (!Number.isSafeInteger(takenAt) || !Number.isFinite(seconds) || seconds < 0) return ''
  const minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60), days = Math.floor(hours / 24)
  return [days && `${days}d`, hours % 24 && `${hours % 24}h`, minutes % 60 && `${minutes % 60}m`]
    .filter(Boolean).join(' ') || '0m'
}
// Lay text out in screen pixels so neighboring subhexes and dense town icons
// don't overwrite each other. As the map zooms in, more names fit.
const labels = computed(() => {
  const scale = props.pixelsPerUnit, [left,top,w,h] = props.view
  const boxes = props.icons.map(s => [s.px*scale,s.py*scale,9,9])
  const result = []
  for (const {px,py,name,takenAt} of props.places) {
    if (!name || px < left || px > left+w || py < top || py > top+h) continue
    const label = name.replace(/ (?:Town Base T[123]|Town Hall|Relic Base)$/i,'').trim()
    const elapsed = age(takenAt)
    // Reserve both lines when testing the label against icons and other names.
    const width = 4 + Math.max(label.length * 3.65, elapsed.length * 3.05)
    const height = elapsed ? 15 : 9, offset = 12 + height, far = offset + 2 * height
    for (const [dx,dy] of [[0,-offset],[0,offset],[width+12,0],[-width-12,0],[0,-far],[0,far],
      [-width,-offset],[width,-offset],[-width,offset],[width,offset]]) {
      const x = px*scale+dx, y = py*scale+dy
      if (x-width < left*scale || x+width > (left+w)*scale || y-height < top*scale || y+height > (top+h)*scale) continue
      if (boxes.some(([a,b,r,t]) => Math.abs(x-a)<r+width && Math.abs(y-b)<t+height)) continue
      boxes.push([x,y,width,height])
      result.push({ label,elapsed,x,y })
      break
    }
  }
  return result
})
</script>

<template>
  <g class="subhex-names" :transform="`scale(${1/pixelsPerUnit})`" pointer-events="none" text-anchor="middle">
    <text v-for="s in labels" :key="`${s.label}-${s.x}`" :x="s.x" :y="s.y + (s.elapsed ? -2 : 4)">{{ s.label }}<tspan v-if="s.elapsed" :x="s.x" dy="12">{{ s.elapsed }}</tspan></text>
  </g>
</template>

<style scoped>
text{font:600 12px 'Open Sans',sans-serif;fill:#fff6e3;paint-order:stroke;stroke:#141a1e;stroke-width:3px;stroke-linejoin:round}
tspan{font-size:10px;stroke-width:2.5px}
</style>
