export const retryDelay = 30_000

// Cache a single in-flight read. An unavailable asset (undefined) gets an
// on-demand retry; a validated absence (null) is a stable result for this atlas.
export function remember(cache, key, read, limit = Infinity) {
  let entry = cache.get(key)
  if (!entry || entry.retryAt <= Date.now()) {
    entry = { retryAt: Infinity }
    entry.task = read().then(value => {
      entry.ready = true
      // Don't evict in-flight work or active cooldowns.
      if (cache.size > limit) {
        const ready = [...cache].filter(([, item]) => item.ready)
        if (ready.length > limit) cache.delete(ready[0][0])
      }
      return value
    }, () => {
      entry.retryAt = Date.now() + retryDelay
      return undefined
    })
  }
  cache.delete(key)
  cache.set(key, entry)
  return entry.task
}
