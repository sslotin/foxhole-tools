import { onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'
import { createWarApi, readJson } from './war-api.mjs'
import { casualtyPreview, reportInterval } from './casualty-rates.mjs'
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
export function useLiveMap(enabled, seed, loadReference, loadHistory = fetchCasualtyHistory, preview) {
  const latest = shallowRef()
  const refresh = createWarApi()
  const visible = shallowRef(!document.hidden)
  const visibility = () => { visible.value = !document.hidden }
  onMounted(() => document.addEventListener('visibilitychange', visibility))
  onBeforeUnmount(() => document.removeEventListener('visibilitychange', visibility))
  let reference, referenceRequest, appliedSeed, casualtyHistory, lastSeedAt = -Infinity, failures = 0
  watch(() => visible.value && enabled(latest.value === undefined), (active, _, cleanup) => {
    if (!active) return
    const controller = new AbortController(), { signal } = controller
    let timer, roster
    function updatePreview() {
      if (preview && !signal.aborted && latest.value === undefined) {
        preview.value = casualtyPreview(casualtyHistory, roster, Date.now())
      }
    }
    cleanup(() => { clearTimeout(timer); controller.abort(); if (preview) preview.value = null })
    if (loadHistory && Date.now() - lastSeedAt >= reportInterval) {
      loadHistory(signal).then(history => {
        if (signal.aborted) return
        casualtyHistory = history
        lastSeedAt = Date.now()
        updatePreview()
      }).catch(() => {}) // Direct polling can build its own window.
    }
    async function poll() {
      const start = Date.now()
      try {
        if (!reference && !referenceRequest) {
          referenceRequest = loadReference().then(value => { reference = value })
            .catch(() => {}).finally(() => { referenceRequest = null })
        }
        const options = {
          signal,
          get reference() { return reference },
          get baseline() { return seed?.value },
          get casualtyHistory() { return casualtyHistory },
          onRoster(value) { roster = value; updatePreview() },
        }
        const snapshot = await refresh(options)
        if (signal.aborted) return
        const baseline = options.baseline
        failures = 0
        // Consume each supplemental capture once: a counter reset must also
        // invalidate its fallback, even if a later poll overtakes the old total.
        latest.value = warmRates(snapshot, latest.value, baseline !== appliedSeed ? baseline : null)
        appliedSeed = baseline
      } catch (error) {
        if (signal.aborted) return
        latest.value ??= null
        if (!failures++) console.warn('Could not refresh the Able map; retaining the last capture.', error)
      }
      if (!signal.aborted) {
        if (preview) preview.value = null
        const delay = failures ? Math.min(60_000, 3000 * 2 ** failures) : Math.max(250, start + 3000 - Date.now())
        timer = setTimeout(poll, delay)
      }
    }
    poll()
  }, { immediate:true })
  return latest
}
