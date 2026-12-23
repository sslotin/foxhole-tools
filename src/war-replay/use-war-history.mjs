import { computed, shallowRef, watch } from 'vue'
import { decodeDay, validateHistoryIndex } from '../war-map/history-codec.mjs'
import { useReplayFile } from './use-replay-file.mjs'
import { sameConquest, upperBound } from './model.mjs'
import { liveChartUrl, liveOverviewUrl, readLiveCharts, readLiveOverview } from './live-charts.mjs'
import { sampledHistory } from './sampled-history.mjs'

export const historyIndex = '/.netlify/functions/history?index=1'
export const frozenIndex = '/replay/frozen/manifest.json'
const dayUrl = (war, day) => `/.netlify/functions/history?war=${war.warNumber}&day=${day}`
const idOf = war => `able-${war.warNumber}`

// A frozen prefix and a series of independent War API days can both describe
// the same war. The complete numbered archives take precedence after import.
function catalog(frozen, sampled) {
  const wars = new Map()
  for (const w of frozen?.wars ?? []) {
    if (!Number.isSafeInteger(w?.war) || w.war < 1 || w.shard !== 'able' || w.id !== `able-${w.war}` ||
      !w.warId || !Number.isSafeInteger(w.anchorMs) || !Array.isArray(w.regions)) continue
    wars.set(w.id, { ...w, warNumber:w.war, frozen:true })
  }
  for (const w of sampled?.wars ?? []) {
    const id = idOf(w), prior = wars.get(id)
    wars.set(id, { ...(sameConquest(prior,w) ? prior : {}), ...w, id, shard:'able', war:w.warNumber, startAt:Math.ceil(w.anchorMs / 1000) })
  }
  return wars
}

// Keep closed days across refreshes. The last partition can still change;
// never replace a good day with a stale CDN response or a failed refresh.
export async function readDays(json, war, cache, signal) {
  const pending = war.days.filter(day => day === war.days.at(-1) || !cache.get(day)?.closed)
  async function worker() {
    while (pending.length && !signal.aborted) {
      const day = pending.pop()
      const controller = new AbortController()
      const cancel = () => controller.abort()
      signal.addEventListener('abort',cancel,{once:true})
      try {
        const raw = await json(dayUrl(war,day),controller)
        if (signal.aborted || !sameConquest(raw,war) || raw.day !== day) continue
        const rows = decodeDay(raw)
        const prior = cache.get(day)?.rows
        if (!prior || rows.at(-1).at >= prior.at(-1).at) cache.set(day,{ rows, closed:day !== war.days.at(-1) })
      } catch { /* Leave a gap, and retry missing partitions on the next poll. */ }
      finally { signal.removeEventListener('abort',cancel) }
    }
  }
  await Promise.all(Array.from({ length:Math.min(4,pending.length) },worker))
  return [...cache.keys()].sort((a,b) => a-b).flatMap(day => cache.get(day).rows)
}

function join(prefix = [], tail = []) {
  const cutoff = prefix.at(-1)?.[0] ?? 0
  return tail.length ? [...prefix,...tail.filter(row => row[0] > cutoff)] : prefix
}

export function useWarHistory(json, { snapshot, capture, warId, matching, index, atlas, hex, rewind }) {
  const frozen = useReplayFile(json, () => frozenIndex, raw => {
    if (raw?.schemaVersion !== 1 || !Array.isArray(raw.wars)) throw Error('Invalid frozen manifest')
    return raw
  })
  const remote = useReplayFile(json, () => historyIndex, validateHistoryIndex)
  // Refresh only as the live capture advances, never while an old war is open.
  const tick = computed(() => matching.value && snapshot.value?.anchorMs && snapshot.value.phase === 'Conquest'
    ? Math.floor(Date.parse(snapshot.value.capturedAt) / 300_000) : null)
  watch(tick, (now,before) => { if (now != null && before != null && now !== before) remote.retry() })
  const lastIndex = computed(previous => remote.data.value ?? previous)
  const wars = computed(() => catalog(frozen.data.value,lastIndex.value))
  const extra = computed(() => [...wars.value.values()].filter(w => !index.value?.wars.some(entry => entry.id === w.id))
    .sort((a,b) => b.war-a.war))
  const war = computed(() => {
    const entry = wars.value.get(warId.value)
    if (!entry || !matching.value && !extra.value.includes(entry)) return null
    if (!matching.value) return entry
    const map = capture.value?.snapshot
    // A marker-only Vite seed can arrive before the direct conquest clock.
    // Do not cache a failed read for the same URL the live capture will use.
    return map?.phase === 'Conquest' && sameConquest(map,entry) ? entry : null
  })
  const bound = computed(() => {
    const w = war.value
    if (!w) return null
    if (matching.value) return capture.value
    // Previously sampled wars remain selectable after the official API advances.
    const ids = w.regions ?? atlas.value?.regions.map(r => r.id)
    if (!ids) return null
    return { war:`WC${w.war}`, snapshot:{ ...w, shard:'Able', phase:'Conquest', capturedAt:new Date().toISOString(),
      regions:Object.fromEntries(ids.map(id => [id,{}])) } }
  })
  // Cache the validated file, not just what the browser could see on the
  // first request. The live clock can advance or retreat without a URL change.
  function frozenCharts(region, options) {
    const file = useReplayFile(json, () => war.value?.frozen && (!region || region.value) &&
      liveChartUrl(bound.value, region?.value), raw => {
      const frame = bound.value
      const full = readLiveCharts(raw, { ...frame, snapshot:{ ...frame.snapshot, capturedAt:raw.capturedAt } }, region?.value)
      return { raw, full }
    }, options)
    // Only a clipped file needs an index. Captures and storage completions
    // can fall between graph reports, so include all three kinds of evidence.
    const times = computed(() => {
      const { full } = file.data.value
      const moments = full.entry?.rewind.moments ?? full.graph.map(row => row[0])
      return full.storage?.length ? moments.concat(full.storage.map(row => row[0])).sort((a,b) => a-b) : moments
    })
    const feed = computed(previous => {
      const item = file.data.value, frame = bound.value
      if (!item || !sameConquest(item.raw, frame?.snapshot) || item.raw.region !== region?.value) return
      const { raw, full } = item, at = Math.floor(Date.parse(frame.snapshot.capturedAt) / 1000)
      if (at >= full.end) return full
      if (!Number.isFinite(at) || at < full.graph[raw.source === 'War API' ? 0 : 1][0]) return
      const through = times.value[upperBound(times.value, at, t => t) - 1]
      // A projection retains the file's row identities. Don't rebuild it on
      // each three-second poll when no new evidence has become visible.
      if (previous?.graph[0] === full.graph[0] && previous.end <= at && previous.end >= through) return previous
      return readLiveCharts(raw, frame, region?.value)
    })
    return { ...file, feed }
  }
  const prefix = frozenCharts(null, {cacheSize:2})
  const stored = shallowRef(null), unavailable = shallowRef(false)
  let cache, owner
  watch(war, async (w,_,cleanup) => {
    if (!sameConquest(w,owner)) { stored.value = null; unavailable.value = false; cache = new Map(); owner = w }
    if (!w?.days) return
    const controller = new AbortController()
    cleanup(() => controller.abort())
    const samples = await readDays(json,w,cache,controller.signal)
    if (controller.signal.aborted) return
    unavailable.value = !samples.length
    if (samples.length) stored.value = { war:w, samples }
  })
  // Rebuild only when another sample becomes visible, not on every marker poll.
  const visible = computed(() => stored.value && bound.value
    ? upperBound(stored.value.samples,Date.parse(bound.value.snapshot.capturedAt),s => s.at) : 0)
  const native = shallowRef(null), invalid = shallowRef(false)
  watch([stored,prefix.data,visible], () => {
    const previous = native.value
    native.value = null
    invalid.value = false
    if (!visible.value || !sameConquest(stored.value.war,war.value)) return
    const samples = stored.value.samples.slice(0,visible.value), frozen = prefix.data.value?.raw
    if (samples.at(-1).at <= Date.parse(frozen?.capturedAt)) return
    try {
      const { world, ...projection } = sampledHistory(stored.value.war,samples,frozen,previous)
      if (world.regions.some(r => !Object.hasOwn(bound.value.snapshot.regions,r.id))) throw Error('Unexpected region')
      native.value = { ...projection, feed:readLiveCharts(world,bound.value) }
    } catch { invalid.value = true }
  })
  const feed = computed(() => native.value?.feed ?? prefix.feed.value)
  const region = frozenCharts(hex, {delay:100,cacheSize:6})
  const hexFeed = computed(() => {
    const tail = native.value?.graphs[hex.value]
    return tail ? { graph:join(region.feed.value?.graph,tail) } : region.feed.value
  })
  const overview = useReplayFile(json, () => prefix.feed.value?.entry && rewind() && liveOverviewUrl(bound.value),
    raw => readLiveOverview(raw,bound.value,prefix.data.value.full.entry), {delay:150,cacheSize:1,pollWhilePending:2000})
  const frozenOverview = computed(() => {
    const raw = overview.data.value, end = prefix.feed.value?.end
    if (!raw || end == null) return
    if (end === prefix.data.value.full.end) return raw
    const regions = Object.fromEntries(Object.entries(raw.regions).map(([id,rows]) => [id,rows.slice(0,upperBound(rows,end))]))
    return { ...raw, regions }
  })
  return { extra, feed, hexFeed, native, conquest:war, frozenOverview, frozenRegion:region.feed,
    recovery:computed(() => prefix.data.value?.raw.recovery),
    feedError:computed(() => invalid.value || unavailable.value || prefix.error.value),
    retryFeed:() => { prefix.retry(); remote.retry() } }
}
