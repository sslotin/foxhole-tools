import { EVENT_LIMIT, SHARE_LIMIT } from '../../netlify/functions/_shared/http.mjs'
import { validEvent, validShare } from '../../netlify/functions/_shared/validation.mjs'
import { isShareId } from '../../netlify/functions/_shared/share-id.mjs'

const BASE = '/.netlify/functions/'

async function call(endpoint, { data, limit, signal }) {
  const body = data === undefined ? undefined : JSON.stringify(data)
  if (limit && new TextEncoder().encode(body).length > limit) throw new Error('Request is too large')
  const timeout = AbortSignal.timeout(12_000)
  const response = await fetch(BASE + endpoint, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    mode: 'same-origin', credentials: 'same-origin', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
    ...(data === undefined ? {} : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body,
    }),
  })
  if (!response.ok) {
    const details = await response.json().catch(() => null)
    throw new Error(typeof details?.error === 'string' ? details.error : `Request failed (${response.status})`)
  }
  if (response.status !== 204) return response.json()
}

export async function createShare(mode, data) {
  const result = await call('share', { data:{ mode, data }, limit:SHARE_LIMIT })
  if (!isShareId(result?.id)) throw new Error('Invalid share link')
  return result
}

export async function getShare(mode, id, signal) {
  const result = await call(`share?${new URLSearchParams({ mode, id })}`, { signal })
  if (result?.mode !== mode || !validShare(result)) throw new Error('Invalid shared view')
  return result
}

export async function sendEvent(event) {
  if (!validEvent(event)) throw new Error('Invalid event data')
  await call('events', { data:event, limit:EVENT_LIMIT })
}
