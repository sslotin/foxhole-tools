import { onMounted, ref, shallowRef, watch } from 'vue'

// Optional archive files fail independently. A timeout also aborts the fetch;
// only watcher cleanup means a result (including a failure) is obsolete.
export function useReplayFile(json, path, read, { delay = 0, cacheSize = 0, pollWhilePending = 0 } = {}) {
  const data = shallowRef(null), loading = ref(false), error = ref(false)
  const cache = new Map(), attempt = ref(0)
  function retry() { attempt.value++ }
  onMounted(retry)
  watch([path, attempt], ([url, started], _old, onCleanup) => {
    data.value = null; loading.value = false; error.value = false
    if (!url || !started) return
    if (cache.has(url)) { data.value = cache.get(url); return }
    const controller = new AbortController()
    let obsolete = false, timer
    onCleanup(() => { obsolete = true; clearTimeout(timer); controller.abort() })
    async function load() {
      try {
        const raw = await json(url, controller)
        if (obsolete) return
        const result = read(raw)
        // Keep partial regional coverage visible until the next batch arrives.
        if (pollWhilePending && result.pending) timer = setTimeout(load, pollWhilePending)
        else if (cacheSize) {
          if (cache.size >= cacheSize) cache.delete(cache.keys().next().value)
          cache.set(url, result)
        }
        data.value = result
      } catch { if (!obsolete) error.value = true }
      finally { if (!obsolete) loading.value = false }
    }
    loading.value = true
    if (delay) timer = setTimeout(load, delay)
    else load()
  })
  return { data, loading, error, retry }
}

export function useReplayManifest(json, path) {
  return useReplayFile(json, () => path, raw => {
    if (raw?.schemaVersion !== 1 || !raw.wars || typeof raw.wars !== 'object' || Array.isArray(raw.wars)) {
      throw new Error('Invalid archive manifest')
    }
    return raw.wars
  })
}
