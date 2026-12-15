<script setup>
import { computed, shallowRef, watch } from 'vue'
import { kinds } from '../war-dashboard/model.mjs'
import { localMinute as stamp } from '../local-time.mjs'
import { matchingRebuilds, rebuildEstimate, rebuildSource } from './rebuild-estimates.mjs'

const props = defineProps({ snapshot: Object, region: Object, site: Object })
const source = computed(() => rebuildSource(props.snapshot))
const relevant = computed(() => ['base', 'stockpile'].includes(props.site?.category))
const feeds = new Map()
const loaded = shallowRef(null)
const candidates = computed(() => matchingRebuilds(props.snapshot, props.region, props.site, loaded.value?.feed))
const rows = computed(() => candidates.value.map(row => ({ row, predicted: rebuildEstimate(row, props.snapshot.warNumber, loaded.value.bands) })))
watch([source, () => props.snapshot?.capturedAt, relevant], async ([mode, at, show], _, onCleanup) => {
  if (!mode || !show) return
  const key = `${mode}:${at}`
  if (loaded.value?.key === key) return
  if (feeds.has(key)) { loaded.value = feeds.get(key); return }
  const abort = new AbortController()
  onCleanup(() => abort.abort())
  try {
    const response = await fetch(mode === 'archive' ? '/map/rebuilds.json' : '/war/infrastructure.json', {
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)]),
    })
    if (!response.ok) return
    const feed = await response.json()
    if (feed?.status !== 'ok') return
    const { default: bands } = await (mode === 'archive' ? import('../../parser/examples/war-dashboard/forecast-bands.json')
      : import('../war-dashboard/forecast-bands.json'))
    if (abort.signal.aborted) return
    const value = { key, feed, bands }
    if (feeds.size >= 2) feeds.delete(feeds.keys().next().value)
    feeds.set(key, value)
    loaded.value = value
  } catch { /* Missing feed is not evidence that an upgrade is locked. */ }
}, { immediate: true })
const hours = delta => delta < 1 ? `${Math.floor(delta * 60)} min` : `${delta.toFixed(delta >= 10 ? 0 : 1)} h`
</script>

<template>
  <div v-if="rows.length" class="rebuild-estimates">
    <div v-for="{ row, predicted } in rows" :key="row.kind">
      <strong>{{ kinds[row.kind] }} rebuild pending</strong>
      <small>takeover reported {{ hours((Date.parse(row.observedAt) - Date.parse(row.capturedAt)) / 3_600_000) }} before observation</small>
      <small>observed {{ stamp(row.observedAt) }}</small>
      <template v-if="predicted?.eta">
        <small>estimated rebuild in {{ hours((predicted.eta.mid - Date.parse(row.observedAt)) / 3_600_000) }} from observation</small>
        <small>{{ stamp(predicted.eta.mid) }} · historical 95% range {{ stamp(predicted.eta.low) }} – {{ stamp(predicted.eta.high) }} ({{ predicted.n }} comparable completions)</small>
      </template>
      <small v-else>not enough comparable rebuilds for an estimate</small>
    </div>
    <small>estimates assume a rebuild eventually completes. upgrade unlock time is not observed.</small>
  </div>
</template>

<style scoped>
.rebuild-estimates { margin-block: .45rem; padding: .35rem .55rem; background: #262626; border-left: 2px solid #777; }
.rebuild-estimates > div + div { margin-block-start: .45rem; }
small { display: block; color: #bcbcbc; }
</style>
