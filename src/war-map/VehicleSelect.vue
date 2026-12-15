<script setup>
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'

const props = defineProps({
  label: { type: String, required: true },
  modelValue: { type: String, default: '' },
  options: { type: Array, default: () => [] },
  times: { type: Object, default: () => ({}) },
  comparing: Boolean,
  time: String,
})
const emit = defineEmits(['update:modelValue', 'open'])
const id = useId()
const trigger = ref(null), list = ref(null)
const opened = ref(false), active = ref(''), placement = ref(null)
const selected = computed(() => props.options.find(option => option.id === props.modelValue))
const enabled = computed(() => props.options.filter(option => !option.disabled))
const unavailable = 'Speed unavailable'
const optionId = key => `${id}-option-${key}`
let prefix = '', lastKey = 0, intersection, resize

function place() {
  if (!opened.value || !trigger.value) return
  const rect = trigger.value.getBoundingClientRect()
  const viewport = window.visualViewport
  const leftEdge = (viewport?.offsetLeft ?? 0) + 6
  const topEdge = (viewport?.offsetTop ?? 0) + 6
  const rightEdge = leftEdge + (viewport?.width || document.documentElement.clientWidth || window.innerWidth) - 12
  const bottomEdge = topEdge + (viewport?.height || document.documentElement.clientHeight || window.innerHeight) - 12
  const width = Math.min(Math.max(rect.width, 310), rightEdge - leftEdge)
  const below = bottomEdge - rect.bottom - 4, above = rect.top - topEdge - 4
  const flip = below < Math.min(list.value?.scrollHeight || 256, 256) && above > below
  placement.value = {
    left: `${Math.max(leftEdge, Math.min(rect.right - width, rightEdge - width))}px`, width: `${width}px`,
    top: `${flip ? rect.top - 4 : rect.bottom + 4}px`, transform: flip ? 'translateY(-100%)' : undefined,
    '--vehicle-list-room': `${Math.max(0, flip ? above : below)}px`,
  }
}
function onScroll(event) {
  if (event.target !== list.value) place()
}
function outside(event) {
  if (!trigger.value?.contains(event.target) && !list.value?.contains(event.target)) close()
}
function listen(add) {
  const method = add ? 'addEventListener' : 'removeEventListener'
  for (const event of ['pointerdown', 'click', 'focusin']) document[method](event, outside, true)
  window[method]('scroll', onScroll, true)
  window[method]('resize', place)
  window.visualViewport?.[method]('resize', place)
  window.visualViewport?.[method]('scroll', place)
}
async function open(last = false) {
  if (!props.options.length) return
  trigger.value.focus({ preventScroll: true })
  active.value = enabled.value.find(option => option.id === props.modelValue)?.id
    ?? enabled.value.at(last ? -1 : 0)?.id ?? ''
  opened.value = true
  emit('open', true)
  listen(true)
  await nextTick()
  if (!opened.value || !trigger.value || !list.value || placement.value) return
  place()
  if (typeof IntersectionObserver !== 'undefined') {
    // A teleported popup must not linger when the trigger scrolls out of the sidebar.
    intersection = new IntersectionObserver(([entry]) => { if (!entry.isIntersecting) close() })
    intersection.observe(trigger.value)
  }
  if (typeof ResizeObserver !== 'undefined') {
    resize = new ResizeObserver(place)
    resize.observe(trigger.value)
  }
  await nextTick()
  revealActive()
}
function close() {
  if (!opened.value) return
  opened.value = false
  placement.value = null
  prefix = ''
  listen(false)
  intersection?.disconnect()
  resize?.disconnect()
  emit('open', false)
}
function choose(option) {
  if (!option || option.disabled) return
  trigger.value.focus({ preventScroll: true })
  emit('update:modelValue', option.id)
  close()
}
function revealActive() {
  const popup = list.value, row = active.value && document.getElementById(optionId(active.value))
  if (!popup || !row) return
  if (row.offsetTop < popup.scrollTop) popup.scrollTop = row.offsetTop
  else if (row.offsetTop + row.offsetHeight > popup.scrollTop + popup.clientHeight) {
    popup.scrollTop = row.offsetTop + row.offsetHeight - popup.clientHeight
  }
}
watch(active, revealActive, { flush: 'post' })
watch(enabled, options => {
  if (!opened.value) return
  if (!props.options.length) close()
  else if (!options.some(option => option.id === active.value)) active.value = options[0]?.id ?? ''
})
onBeforeUnmount(close)

function keys(event) {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
  const { key } = event
  if (key === 'Tab') return close()
  if (key === 'Escape' && opened.value) { event.preventDefault(); close(); return }
  const options = enabled.value, index = options.findIndex(option => option.id === active.value)
  if (['Enter', ' ', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) {
    event.preventDefault()
    prefix = ''
    if (!opened.value) {
      open(key === 'ArrowUp' || key === 'End')
      if (key === 'Home' || key === 'End') active.value = options.at(key === 'End' ? -1 : 0)?.id ?? ''
    } else if (key === 'Enter' || key === ' ') choose(options[index])
    else {
      const target = key === 'Home' ? 0 : key === 'End' ? options.length - 1
        : Math.max(0, Math.min(options.length - 1, index + (key === 'ArrowUp' ? -1 : 1)))
      active.value = options[target]?.id ?? ''
    }
    return
  }
  if (key.length !== 1 || !/\S/.test(key)) return
  event.preventDefault()
  if (!opened.value) open()
  const char = key.toLocaleLowerCase(), now = Date.now()
  prefix = now - lastKey < 600 ? prefix + char : char
  lastKey = now
  const repeated = [...prefix].every(letter => letter === char)
  const query = repeated ? char : prefix
  const start = options.findIndex(option => option.id === active.value) + (repeated ? 1 : 0)
  for (let step = 0; step < options.length; step++) {
    const option = options[(start + step + options.length) % options.length]
    if (option.label.toLocaleLowerCase().startsWith(query)) { active.value = option.id; break }
  }
}
const eta = option => props.times[option.id] ?? (option.id === props.modelValue ? props.time : null)
function optionLabel(option) {
  const time = eta(option)
  return time ? `${option.label}, ${time === '—' ? 'no route' : time}` : option.label
}
</script>

<template>
  <div class="vehicle-select">
    <span :id="`${id}-label`" class="vehicle-label">{{ label }}</span>
    <button ref="trigger" class="vehicle-trigger" type="button" role="combobox" :aria-labelledby="`${id}-label`"
      aria-haspopup="listbox" :aria-expanded="opened" :aria-controls="opened ? `${id}-list` : undefined"
      :aria-activedescendant="opened && active ? optionId(active) : undefined" :disabled="!options.length"
      :title="selected?.label" @click="opened ? close() : open()" @keydown.stop="keys" @keyup.stop>
      <img v-if="selected?.icon" class="vehicle-icon" :src="selected.icon" alt="" />
      <span class="vehicle-name">{{ selected?.label ?? 'Choose vehicle' }}</span>
      <svg aria-hidden="true" width="10" height="6" viewBox="0 0 10 6"><path d="M1 1l4 4 4-4" stroke="currentColor" stroke-width="1.5" fill="none" /></svg>
    </button>
    <span class="vehicle-status" role="status">{{ opened && comparing ? 'Calculating travel times…' : '' }}</span>
    <Teleport to="body">
      <ul v-if="opened" :id="`${id}-list`" ref="list" class="vehicle-list" :style="placement ?? { visibility: 'hidden' }"
        role="listbox" :aria-labelledby="`${id}-label`">
        <li v-for="option in options" :id="optionId(option.id)" :key="option.id" role="option" :aria-label="optionLabel(option)"
          :aria-selected="option.id === modelValue" :aria-disabled="option.disabled || undefined"
          :aria-describedby="option.disabled ? `${id}-unavailable` : undefined"
          :title="option.disabled ? `${option.label} — ${unavailable}` : option.label"
          :class="{ active: option.id === active }" @mousedown.prevent @click="choose(option)">
          <img v-if="option.icon" class="vehicle-icon" :src="option.icon" alt="" />
          <span class="vehicle-name">{{ option.label }}</span><span class="vehicle-time" aria-hidden="true">{{ eta(option) ?? (comparing && !option.disabled ? '…' : '') }}</span>
        </li>
      </ul>
      <span v-if="opened" :id="`${id}-unavailable`" hidden>{{ unavailable }}</span>
    </Teleport>
  </div>
</template>

<style scoped>
.vehicle-select{min-width:0;max-width:100%}
.vehicle-select .vehicle-trigger{display:flex;align-items:center;justify-content:flex-end;gap:.25rem;max-width:100%;padding:calc(.25rem + 1px) 0;border:0;background:transparent;color:#aaa;font:inherit;line-height:normal;text-align:right;cursor:pointer}
.vehicle-trigger:is(:hover,:focus-visible,[aria-expanded=true]){color:#eee}
.vehicle-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.vehicle-trigger :is(svg,.vehicle-icon){flex:none}
.vehicle-icon{width:1.25rem;height:1.25rem;object-fit:contain}
.vehicle-trigger:focus-visible{outline:2px solid #bdc9ce;outline-offset:1px}
.vehicle-trigger:disabled{opacity:.55;cursor:default}
.vehicle-list{position:fixed;z-index:30;box-sizing:border-box;max-height:min(16rem,var(--vehicle-list-room,16rem));margin:0;padding:.15rem;overflow:auto;overscroll-behavior:contain;color-scheme:dark;list-style:none;background:#222;color:#ddd;border:1px solid #555;font:inherit;font-size:.9rem;line-height:1.28}
.vehicle-list li{display:grid;grid-template-columns:1.6rem minmax(0,1fr) auto;align-items:center;column-gap:.5rem;padding:.28rem .4rem;border-radius:.17rem;cursor:pointer}
.vehicle-list :is(.vehicle-icon,.vehicle-name,.vehicle-time){grid-row:1}
.vehicle-list .vehicle-icon{grid-column:1;width:1.6rem;height:1.6rem}
.vehicle-list .vehicle-name{grid-column:2}
.vehicle-list .vehicle-time{grid-column:3;text-align:right}
.vehicle-list li[aria-selected=true]{font-weight:600;background:#2c3539}
.vehicle-list li.active,.vehicle-list li:not([aria-disabled=true]):hover{background:#3a454a}
.vehicle-list li[aria-disabled=true]{color:#a2a9ab;cursor:default}
.vehicle-time{color:#c1cbce;font-variant-numeric:tabular-nums;white-space:nowrap}
.vehicle-label,.vehicle-status{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@container replay-view (width < 1000px){.vehicle-select .vehicle-trigger{min-height:40px}}
@media (pointer:coarse){.vehicle-select .vehicle-trigger,.vehicle-list li{box-sizing:border-box;min-height:42px}}
</style>
