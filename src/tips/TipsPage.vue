<script setup>
import { onBeforeUnmount, onMounted, ref, useId } from 'vue'
import { useDisclosure } from '../site/use-disclosure.mjs'
import { sections } from './logi-tips.mjs'

const { panel, toggle, open, escape } = useDisclosure()
const listId = useId()
const article = ref(null)
const current = ref(sections.find(s => `#${s.id}` === location.hash) ?? sections[0])
let headings
function highlight() {
  const top = panel.value.getBoundingClientRect().top + toggle.value.offsetHeight
  const linked = headings.findIndex(el => `#${el.id}` === location.hash)
  // The final few categories can be too short to align with the sticky bar.
  // Keep the requested heading selected while it's visible at the bottom.
  const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 1
  if (atEnd) {
    current.value = linked >= 0 && headings[linked].getBoundingClientRect().top >= top - 1 ? sections[linked] : sections.at(-1)
  } else {
    const index = headings.findLastIndex(el => el.getBoundingClientRect().top <= top + 20)
    current.value = sections[Math.max(0, index)]
  }
}
const events = ['scroll', 'resize', 'hashchange']
onMounted(() => {
  headings = Array.from(article.value.querySelectorAll('section'))
  headings.find(el => `#${el.id}` === location.hash)?.scrollIntoView?.()
  for (const type of events) window.addEventListener(type, highlight)
})
onBeforeUnmount(() => { for (const type of events) window.removeEventListener(type, highlight) })
</script>

<template>
  <div class="tips-workspace">
    <nav ref="panel" class="topics workspace-sidebar" aria-label="Tip categories" @keydown.esc="escape">
      <button ref="toggle" type="button" :aria-controls="listId" :aria-expanded="open" @click="open = !open">
        categories <strong>{{ current.title }}</strong> <span aria-hidden="true">{{ open ? '▴' : '▾' }}</span>
      </button>
      <div :id="listId">
        <a v-for="s in sections" :key="s.id" :href="`#${s.id}`" :aria-current="current.id === s.id ? 'location' : null"
          @click="open = false">{{ s.title }}</a>
      </div>
    </nav>
    <article ref="article" class="text-page">
      <h1>logistics tips</h1>
      <a href="/guide/index.html">legacy logi guide (August 2025)</a>
      <section v-for="s in sections" :id="s.id" :key="s.id" tabindex="-1">
        <h2>{{ s.title }}</h2>
        <ol><li v-for="tip in s.tips" :key="tip">{{ tip }}</li></ol>
      </section>
    </article>
  </div>
</template>

<style scoped lang="sass">
.tips-workspace
  max-width: calc(700px + 12rem)
  margin: 0 auto
  padding: 16px clamp(10px, 3vw, 2rem) 4rem
  display: grid
  grid-template-columns: minmax(0, 1fr) 10rem
  gap: 2rem
  line-height: 1.6
section
  scroll-margin-top: 1rem
ol
  padding-inline-start: 1.6rem
  margin: .4rem 0
li + li
  margin-block-start: .65rem
.topics
  grid-column: 2
  grid-row: 1
  border-right: 0
  position: sticky
  top: calc(var(--bar-height) + 1rem)
  align-self: start
  font-size: .86rem
  button
    display: none
  div
    display: grid
    gap: .35rem
    max-height: calc(100dvh - var(--bar-height) - 3.2rem)
    overflow-y: auto
    padding: .6rem .8rem
  [aria-current]
    color: #eee
  a
    text-decoration: none
    color: #aaa
    &:hover
      color: #ddd
@media (max-width: 560px)
  .tips-workspace
    grid-template-columns: minmax(0, 1fr)
    padding-top: 0
    gap: .75rem
  section
    scroll-margin-top: calc(44px + .8rem)
  .topics
    grid-column: 1
    top: var(--bar-height)
    border: 0
    border-bottom: 1px solid #444
    button
      display: flex
      align-items: center
      gap: .6rem
      min-height: 44px
      width: 100%
      padding: 0
      border: 0
      background: none
      color: #aaa
      font: inherit
      strong
        margin-left: auto
        color: #ddd
      &[aria-expanded=false] + div
        display: none
    div
      position: absolute
      inset: 100% 0 auto
      grid-template-columns: repeat(2, minmax(0, 1fr))
      gap: 0 .6rem
      padding: .35rem .65rem
      background: #222
      border: 1px solid #494949
      box-shadow: 0 .45rem 1rem #0008
      max-height: calc(100dvh - var(--bar-height) - 4rem)
    a
      display: flex
      align-items: center
      min-height: 44px
</style>
