import { getStore } from '@netlify/blobs'

export const key = 'able'

export function withCasualtyStore(signal, run) {
  signal.throwIfAborted()
  const db = getStore({
    name: 'site-casualties-v1', consistency: 'strong',
    fetch: (url, options) => fetch(url, { ...options, signal }),
  })
  // The SDK may sleep between retries even after its fetch was aborted.
  const timeout = new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
  return Promise.race([run(db), timeout])
}

export function condition(record) {
  if (!record) return { onlyIfNew: true }
  if (!record.etag) throw new Error('Missing storage version')
  return { onlyIfMatch: record.etag }
}

export function recent(samples, now) {
  return samples.filter(({ at }) => at >= now - 7_200_000 && at <= now).slice(-26)
}
