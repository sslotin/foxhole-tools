<script setup>
import RandomTip from '../tips/RandomTip.vue'

defineProps({ live: Boolean })
</script>

<template>
  <!-- The same frame paints while the map chunk, atlas and history load. -->
  <section class="war-replay" aria-label="War map" :aria-busy="!$slots.default || undefined">
    <div class="replay-board">
      <div class="map-slot">
        <slot>
          <div class="loading-map" role="status">Loading map…</div>
          <RandomTip class="map-note" style="visibility:hidden" />
        </slot>
      </div>
      <aside class="replay-side" :class="{ live: live || !$slots.side }">
        <div v-if="live || !$slots.side" class="loading-timeline" aria-hidden="true"></div>
        <slot name="side">
          <div class="loading-filters" aria-hidden="true"></div>
          <div class="loading-graphs" aria-hidden="true"><div></div><div></div></div>
        </slot>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.war-replay{container:replay-view / inline-size;min-width:0;color:#e8eef0;color-scheme:dark;font:1rem/1.45 'Open Sans',sans-serif}
.replay-board{--map-height:calc(100dvh - var(--bar-height, 3rem));display:grid;min-width:0;align-items:start}
.replay-board>*{min-width:0}
.replay-side>:deep(*){min-width:0;flex-shrink:0}
.map-slot{container:map-pane / inline-size;position:relative}
.map-slot :deep(:is(.canvas,.replay-map)){border:0;border-radius:0}
.map-slot :deep(.map-note){box-sizing:border-box;padding:8px 12px 11px;background:rgb(34 34 34 / 85%);border-radius:5px;color:#ccc;font-size:14px;line-height:1.5;pointer-events:none}
.replay-side{display:flex;flex-direction:column;gap:.55rem;box-sizing:border-box;padding:.65rem 6px 6px;container:sidebar / inline-size}
.replay-side :deep(.graphs){flex:1 0 auto;grid-template-columns:minmax(0,1fr);grid-auto-rows:1fr}
@container replay-view (min-width:1000px){
  .replay-board{grid-template-columns:minmax(0,2fr) minmax(0,1fr)}
  .replay-side{height:var(--map-height);overflow:auto;overscroll-behavior:contain}
}
@container replay-view (width < 1000px){
  .replay-board{display:flex;flex-direction:column;align-items:stretch;--map-height:clamp(11.5rem,min(90cqw,100svh - 20rem),51svh)}
  @media (max-height:34rem) and (orientation:landscape){.replay-board{--map-height:65svh}}
  .replay-side{min-height:calc(100svh - var(--bar-height,3rem) - var(--map-height));--control:40px}
}
@container replay-view (width < 676px){.map-slot :deep(.map-note){padding-block:0 5px}}
/* Reserve the live timeline and one event strip independently of network
   order. Longer campaigns can still grow more rows of overlapping tech ticks. */
.live{display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto minmax(38px,auto) minmax(min-content,1fr)}
.live :deep(.filters),.loading-filters{grid-row:1;min-height:var(--control,30px)}
.live :deep(.map-timeline),.loading-timeline{grid-area:2/1}
.live :deep(.map-timeline){display:grid;grid-template-rows:auto 1fr auto 1fr}
.live :deep(.slider-lane){grid-row:3}
.live :deep(.track:not(.iron)){align-self:end}
.live :deep(.track.iron){grid-row:4}
.loading-timeline{min-height:calc(var(--dates,1.45em) + var(--slider,1.125rem) + var(--tracks,4rem) + .25rem + 1px);font-size:clamp(.72rem,1.15vw,.86rem);box-sizing:border-box;pointer-events:none}
.live :deep(.recent-events){grid-row:3}
.live :deep(.graphs),.loading-graphs{grid-row:4}
@container sidebar (width < 34rem){.live :deep(.filters),.loading-filters{min-height:calc(2 * var(--control,30px))}}
/* One to three rows per track at the current forecast spacing; the
   touch targets switch from 40px to 24px at the same width as ReplayTechTicks. */
@container sidebar (width >= 700px){.loading-timeline{--tracks:2rem}}
@container sidebar (width < 332px){
  .loading-timeline{--tracks:6rem;--dates:2.9em}
  .live :deep(.graph > .values){min-height:calc(2lh + .15rem);align-content:center}
}
@media (pointer:coarse){
  .live{--control:42px;--slider:2.5rem}
  .loading-timeline{--tracks:10rem;--dates:2.5rem}
  @container sidebar (width < 603px){.loading-timeline{--tracks:15rem}}
  @container sidebar (width <= 24rem){.loading-timeline{--tracks:96px}}
  @container sidebar (width < 373px){.loading-timeline{--tracks:144px}}
}
.loading-map{display:grid;place-items:center;height:var(--map-height)}
.loading-timeline{border-bottom:1px solid #48505a}
.loading-graphs{display:grid;gap:.6rem;grid-auto-rows:1fr}
.loading-graphs div{min-height:calc(clamp(4rem,12vh,8rem) + 2.5rem);border:1px solid #48505a;border-radius:.45rem;background:#1a2229}
</style>
