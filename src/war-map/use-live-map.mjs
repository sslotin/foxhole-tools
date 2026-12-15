import { onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'
import { createWarApi, readJson } from './war-api.mjs'
import { reportInterval } from './casualty-rates.mjs'
import { captureRate } from './model.mjs'

// The first browser batch has counters, not necessarily rates. Carry a recent
// observation for display only, never re-date it or use it as a counter sample.
export function warmRates(map, ...captures) {
  if (map.phase !== 'Conquest' || !map.warId) return map
  const at = Date.parse(map.capturedAt)
  const recentRates = {}
  for (const seed of captures) {
    if (!seed?.regions || seed.source !== map.source || seed.shard !== map.shard || seed.warId !== map.warId || seed.warNumber !== map.warNumber ||
        seed.anchorMs != null && seed.anchorMs !== map.anchorMs || !(Date.parse(seed.capturedAt) <= at)) continue
    for (const [id, row] of Object.entries(map.regions)) {
      if (row.casualtyRate) continue
      const rate = captureRate(seed, id)
      if (!rate || (rate.since ?? rate.at) < map.anchorMs || at - rate.at > 3_600_000 || rate.at <= (recentRates[id]?.at ?? 0)) continue
      const prior = seed.regions[id].casualties
      if (prior.wardens > row.casualties.wardens || prior.colonials > row.casualties.colonials) continue
      recentRates[id] = { ...rate, source:rate.source ?? 'War API' }
    }
  }
  return Object.keys(recentRates).length ? { ...map, recentRates } : map
}

// The optional rewind feed also has dated regional observations for hexes
// missing from the initial seed. Never subtract counters between providers.
export function warmActivity(map, overview) {
  if (!overview || overview.warId !== map.warId || overview.anchorMs !== map.anchorMs || map.phase !== 'Conquest') return map
  const at = Date.parse(map.capturedAt), recentRates = { ...map.recentRates }
  let added = false
  for (const [id, rows] of Object.entries(overview.regions)) {
    const row = rows.at(-1), totals = map.regions[id]?.casualties
    if (!totals || !row || captureRate(map, id)) continue
    const [second,w,c,wardens,colonials] = row
    const time = second * 1000
    if (time < map.anchorMs || time > at || at - time > 3_600_000 || row.includes(null) || w > totals.wardens || c > totals.colonials) continue
    recentRates[id] = { source:'FoxholeStats', at:time, wardens, colonials }
    added = true
  }
  return added ? { ...map, recentRates } : map
}

// A static host may return the SPA document for an unknown function path.
// This optional seed must never block the live map or supply current totals.
export async function fetchCasualtyHistory(signal) {
  const response = await fetch('/.netlify/functions/casualties', {
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]), credentials:'omit', redirect:'error',
  })
  if (response.status === 200 && response.headers.get('content-type')?.startsWith('application/json')) return readJson(response)
}

// Only the visible map follows the War API. One batch at a time, with the
// browser's ordinary HTTP cache handling per-endpoint freshness and ETags.
export function useLiveMap(enabled, seed, loadReference, activity, loadHistory = import.meta.env.PROD ? fetchCasualtyHistory : null) {
  const latest = shallowRef()
  const refresh = createWarApi()
  const visible = shallowRef(!document.hidden)
  const visibility = () => { visible.value = !document.hidden }
  onMounted(() => document.addEventListener('visibilitychange', visibility))
  onBeforeUnmount(() => document.removeEventListener('visibilitychange', visibility))
  let reference, appliedSeed, appliedOverview, casualtyHistory, lastSeedAt = -Infinity, failures = 0
  watch(() => visible.value && enabled(latest.value === undefined), (active, _, cleanup) => {
    if (!active) return
    const controller = new AbortController(), { signal } = controller
    let timer
    cleanup(() => { clearTimeout(timer); controller.abort() })
    if (loadHistory && Date.now() - lastSeedAt >= reportInterval) {
      loadHistory(signal).then(history => {
        if (signal.aborted) return
        casualtyHistory = history
        lastSeedAt = Date.now()
      }).catch(() => {}) // Direct polling can build its own window.
    }
    async function poll() {
      const start = Date.now()
      try {
        reference ??= await loadReference()
        if (signal.aborted) return
        const snapshot = await refresh({ signal, reference, baseline:seed.value, casualtyHistory })
        if (signal.aborted) return
        failures = 0
        // Consume each supplemental capture once: a counter reset must also
        // invalidate its fallback, even if a later poll overtakes the old total.
        const map = warmRates(snapshot, latest.value, seed.value !== appliedSeed ? seed.value : null)
        const overview = activity?.()
        latest.value = overview && overview !== appliedOverview ? warmActivity(map, overview) : map
        appliedSeed = seed.value
        if (overview) appliedOverview = overview
      } catch (error) {
        if (signal.aborted) return
        latest.value ??= null
        if (!failures++) console.warn('Could not refresh the Able map; retaining the last capture.', error)
      }
      if (!signal.aborted) {
        const delay = failures ? Math.min(60_000, 3000 * 2 ** failures) : Math.max(250, start + 3000 - Date.now())
        timer = setTimeout(poll, delay)
      }
    }
    poll()
  }, { immediate:true })
  return latest
}
