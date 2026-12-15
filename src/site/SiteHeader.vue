<script setup>
import { computed, onMounted, onBeforeUnmount, ref, useId, watch } from 'vue'
import { navigation, pagePath } from './navigation.mjs'
import { useDisclosure } from './use-disclosure.mjs'

const buildTime = new Date(__BUILD_TIME__)
const buildLabel = buildTime.toDateString().split(' ')[1].toLowerCase() + buildTime.getDate()
const props = defineProps({ page: String })
const emit = defineEmits(['navigate'])
const active = computed(() => pagePath(props.page))
const current = computed(() => navigation.find(([, href]) => href === active.value)?.[0] ?? 'menu')
const bar = ref(null)
const { panel:nav, toggle, open, escape } = useDisclosure()
const linksId = useId()
watch(active, () => { open.value = false })
let observer
// Teleported controls, wrapping and font loading can each change the sticky
// offset. The bar's own minimum height must not depend on this measurement.
function measure() {
  const height = bar.value?.getBoundingClientRect().height
  if (height) document.documentElement.style.setProperty('--bar-height', `${height}px`)
}
onMounted(() => {
  measure()
  if (!globalThis.ResizeObserver) return
  observer = new ResizeObserver(measure)
  observer.observe(bar.value, { box:'border-box' })
})
onBeforeUnmount(() => {
  observer?.disconnect()
  document.documentElement.style.removeProperty('--bar-height')
})
function follow(event, href) {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  event.preventDefault()
  open.value = false
  emit('navigate', href)
}
</script>

<template>
  <header class="topbar" ref="bar">
    <span class="site-brand"><span>s6's foxhole tools</span><span class="build-tag">u68-<time :datetime="buildTime.toISOString()">{{ buildLabel }}</time></span></span>
    <nav ref="nav" class="site-nav" aria-label="main navigation" @keydown.esc="escape">
      <button ref="toggle" type="button" class="nav-toggle" :aria-label="`navigation: ${current}`" :aria-controls="linksId" :aria-expanded="open" @click="open = !open">
        <span>{{ current }}</span>
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path :d="open ? 'M3 3L15 15M3 15L15 3' : 'M1 3H17M1 9H17M1 15H17'" stroke="currentColor" stroke-width="1.6" /></svg>
      </button>
      <div :id="linksId" class="site-links">
        <a v-for="[name, href] in navigation" :key="href" :href="href"
          :aria-current="active === href ? 'page' : null" @click="follow($event, href)">{{ name }}</a>
      </div>
    </nav>
    <div class="topbar-controls"><div id="report-toolbar"></div><slot /><div id="report-faction"></div></div>
    <slot name="notice" />
  </header>
</template>

<style scoped lang="sass">
.topbar
  position: sticky
  top: 0
  z-index: 20
  min-height: 3.15rem
  background: #222
  border-bottom: 1px solid #3c3c3c
  display: grid
  grid-template-columns: minmax(max-content, 1fr) minmax(0, 3fr) minmax(max-content, 1fr)
  align-items: center
  padding: 0 .8rem
  gap: .55rem
.site-brand
  display: inline-flex
  align-items: center
  gap: .5em
  width: fit-content
  white-space: nowrap
  color: #bbb
  font-size: 1.15rem
  font-weight: 300
  line-height: 1.2
.build-tag
  color: #999
  font-size: .66em
  // Align the smaller glyphs optically, not just their line boxes.
  transform: translateY(1px)
.site-nav
  min-width: 0
.nav-toggle
  display: none
.site-links
  min-height: 2rem
  display: flex
  align-items: center
  flex-wrap: wrap
  justify-content: center
  gap: .16rem
  font-size: .86rem
  a
    display: block
    padding: .3em .53em
    color: #aaa
    text-decoration: none
    border-radius: .25rem
    &:hover, &[aria-current="page"]
      background: #333
      color: #ddd
#report-faction
  display: contents
.topbar-controls, #report-toolbar
  min-width: 0
  max-width: 100%
  display: flex
  align-items: center
  justify-content: flex-end
  flex-wrap: wrap
  gap: .35rem
// Keep all links on one line beside a named profile, including with a scrollbar.
@media (941px <= width <= 1024px)
  .topbar:has(.report-toolbar) .site-links a
    padding-inline: .31em
@media (max-width: 940px)
  .topbar
    grid-template-columns: max-content minmax(0, 1fr)
    padding-block: .23rem
    row-gap: .15rem
  .site-nav
    grid-row: 2
    grid-column: 1 / -1
  .topbar-controls
    grid-column: 2
    grid-row: 1
  .site-links a
    padding-block: .62rem
@media (max-width: 675px)
  .topbar
    grid-template-columns: 1fr auto auto
    min-height: 3rem
    gap: .22rem
    padding: .12rem .6rem
  .site-brand
    font-size: clamp(1rem, 4.65vw, 1.15rem)
  .site-nav
    grid-column: 2
    grid-row: 1
  .nav-toggle
    display: flex
    gap: .5rem
    align-items: center
    justify-content: center
    background: none
    border: 0
    min-width: 44px
    min-height: 44px
    color: #ddd
    font: inherit
    font-size: .95rem
    cursor: pointer
    &[aria-expanded=false] + .site-links
      display: none
  .site-links
    position: absolute
    inset: 100% .45rem auto auto
    width: min(22rem, 100% - .9rem)
    box-sizing: border-box
    max-height: calc(100dvh - var(--bar-height) - .5rem)
    overflow: auto
    overscroll-behavior: contain
    display: grid
    grid-template-columns: 1fr 1fr
    border: 1px solid #494949
    border-radius: .4rem
    padding: .35rem
    background: #222
    box-shadow: 0 .45rem 1rem #0008
    font-size: 1rem
    a
      display: flex
      align-items: center
      min-height: 44px
      padding: 0 .75rem
      &:focus-visible
        outline-offset: -2px
  .topbar-controls
    grid-column: 3
    &:not(:has(button, select, input, a, .share-badge))
      display: none
  .topbar:has(#report-toolbar:not(:empty))
    grid-template-columns: 1fr auto
    padding-bottom: .35rem
    .topbar-controls
      grid-column: 1 / -1
      grid-row: 2
    #report-toolbar
      flex: 1
      justify-content: flex-start
@media (max-width: 415px)
  .topbar:has(#report-toolbar:empty):has(.topbar-controls .share-badge) .nav-toggle span
    display: none
@media (max-width: 389px)
  .topbar:has(#report-toolbar:empty):has(.topbar-controls button) .nav-toggle span
    display: none
</style>
