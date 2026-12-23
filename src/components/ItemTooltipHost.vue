<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { metadata } from '../game-data.mjs'
import ItemTooltipCard from './ItemTooltipCard.vue'

defineProps({ design: { type: String, default: 'compact' } })
const card = ref(null), code = ref(''), left = ref(0), top = ref(0)
const maxHeight = ref(null)
const id = 'catalog-hover-info'
let anchor, pending, timer
const clear = () => { clearTimeout(timer); pending = undefined }
function dismiss() {
  clear()
  if (anchor) {
    const ids = (anchor.getAttribute('aria-describedby') || '').split(/\s+/).filter(x => x && x !== id)
    if (ids.length) anchor.setAttribute('aria-describedby', ids.join(' ')); else anchor.removeAttribute('aria-describedby')
  }
  code.value = ''; anchor = undefined
}
function place() {
  if (!anchor?.isConnected || !card.value) return dismiss()
  const a = anchor.getBoundingClientRect()
  if (a.bottom < 0 || a.top > innerHeight || a.right < 0 || a.left > innerWidth) return dismiss()
  const b = card.value.getBoundingClientRect(), gap = 6
  // Use the natural height even after the previous placement capped it. A long
  // list must not obscure the trigger or pop up under the stationary pointer.
  const height = card.value.scrollHeight
  const below = innerHeight - a.bottom - 2 * gap, above = a.top - 2 * gap
  const rightFits = innerWidth - a.right >= b.width + 2 * gap
  if (height > Math.max(above, below) && (rightFits || a.left >= b.width + 2 * gap)) {
    maxHeight.value = null
    left.value = rightFits ? a.right + gap : a.left - b.width - gap
    top.value = Math.max(gap, Math.min(a.top, innerHeight - height - gap))
  } else {
    const down = height <= below || below >= above
    maxHeight.value = Math.max(0, down ? below : above) + 'px'
    left.value = Math.max(gap, Math.min(a.left, innerWidth - b.width - gap))
    top.value = down ? a.bottom + gap : Math.max(gap, a.top - height - gap)
  }
}
function identify(node) {
  const el = node?.closest?.('[data-item-code], a[href^="/data/"], .item > img[src^="/icons/"], .line > img[src^="/icons/"]')
  if (!el) return []
  const key = el.dataset.itemCode || el.getAttribute('href')?.match(/^\/data\/([^/?#]+)\/?$/)?.[1]
    || el.getAttribute('src')?.match(/^\/icons\/([^/]+)\.png$/)?.[1]
  return Object.hasOwn(metadata, key) ? [el, key] : []
}
function enter(e) {
  if (e.pointerType === 'touch') return
  if (card.value?.contains(e.target)) { clear(); return }
  const [el, key] = identify(e.target)
  if (!el || (el === pending && e.type !== 'focusin')) return
  // A reused result can point to a different item before the leave delay expires.
  if (el === anchor && code.value === key) { clear(); return }
  dismiss(); pending = el
  const show = async () => {
    pending = undefined
    if (!el.isConnected) return
    // A row may be reused while the pointer is stationary during the delay.
    const [current, item] = identify(el)
    if (current !== el) return
    anchor = el; code.value = item
    anchor.setAttribute('aria-describedby', [anchor.getAttribute('aria-describedby'), id].filter(Boolean).join(' '))
    await nextTick(); if (anchor === el) place()
  }
  if (e.type === 'focusin') show(); else timer = setTimeout(show, 200)
}
function leave(e) {
  const current = anchor ?? pending
  if (!current || current.contains(e.relatedTarget) || card.value?.contains(e.relatedTarget)) return
  if (!current.contains(e.target) && !card.value?.contains(e.target)) return
  clear(); timer = setTimeout(dismiss, 160)
}
function keydown(e) {
  if (pending && e.key === 'Escape') clear()
  if (!anchor || e.defaultPrevented) return
  // The card is teleported to the end of the document. Keep its one link
  // next to the trigger in the keyboard sequence, including the return trip.
  if (card.value?.contains(e.target) && ['PageUp', 'PageDown'].includes(e.key)) {
    e.preventDefault()
    card.value.scrollTop += card.value.clientHeight * (e.key === 'PageDown' ? 0.9 : -0.9)
  } else if (e.key === 'Tab' && !e.shiftKey && anchor === e.target && card.value) {
    e.preventDefault()
    card.value.querySelector('a').focus({ preventScroll: true })
  } else if (e.key === 'Escape' || (e.key === 'Tab' && card.value?.contains(e.target))) {
    if (card.value?.contains(e.target)) {
      if (e.shiftKey) e.preventDefault()
      anchor.focus({ preventScroll: true })
    }
    dismiss()
  }
}
function moved(event) {
  if (!anchor) return
  // Scrolling a long ammo list or an adjacent panel doesn't move the trigger.
  if (event.type === 'scroll' && anchor.isConnected && !event.target.contains(anchor)) return
  place()
}
const events = { pointerover: enter, pointerout: leave, focusin: enter, focusout: leave, keydown, click: dismiss }
onMounted(() => {
  for (const [event, fn] of Object.entries(events)) document.addEventListener(event, fn)
  window.addEventListener('resize', moved); document.addEventListener('scroll', moved, true)
})
onBeforeUnmount(() => {
  dismiss()
  for (const [event, fn] of Object.entries(events)) document.removeEventListener(event, fn)
  window.removeEventListener('resize', moved); document.removeEventListener('scroll', moved, true)
})
</script>

<template>
  <Teleport to="body"><div v-if="code" :key="code" ref="card" :id="id" role="tooltip" class="catalog-hover" :style="{ left: left + 'px', top: top + 'px', maxHeight }">
    <ItemTooltipCard :code="code" :design="design" />
  </div></Teleport>
</template>

<style scoped>
.catalog-hover {
  position: fixed; z-index: 1000; width: min(21rem, calc(100vw - 12px)); max-height: calc(100dvh - 12px);
  overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; color-scheme: dark;
  /* Chromium can trap wheel input over a scroll container's box-shadow, even outside the card. */
  filter: drop-shadow(0 .45rem .75rem #0008);
}
.catalog-hover:has(.wide) { width: min(34rem, calc(100vw - 12px)); }
</style>
