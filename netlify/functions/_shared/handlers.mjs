import { randomBytes, randomInt } from 'node:crypto'
import { isIP } from 'node:net'
import { EVENT_LIMIT, SHARE_LIMIT, HttpError, errorResponse, json, readJSON, requireSameOrigin } from './http.mjs'
import { validShare, validEvent } from './validation.mjs'
import { isShareId, isShareMode, SHARE_ALPHABET, SHARE_ID_LENGTH } from './share-id.mjs'

const newEventId = () => randomBytes(24).toString('base64url')
const newShareId = () => Array.from({ length: SHARE_ID_LENGTH }, () => SHARE_ALPHABET[randomInt(SHARE_ALPHABET.length)]).join('')

export function shareHandler({ store }) {
  return async request => {
    try {
      if (request.method === 'GET') {
        const params = new URL(request.url).searchParams
        const id = params.get('id'), mode = params.get('mode')
        if (params.size !== 2 || !isShareId(id) || !isShareMode(mode)) throw new HttpError(400, 'Invalid share link')
        const record = await store().get(id, { type: 'json' })
        // Older stored snapshots may carry expiresAt; links no longer expire.
        if (record?.mode !== mode) throw new HttpError(404, 'Share not found')
        return json(200, { mode: record.mode, data: record.data })
      }
      if (request.method !== 'POST') return json(405, { error: 'Method not allowed' }, { allow: 'GET, POST' })
      requireSameOrigin(request)
      if (new URL(request.url).search) throw new HttpError(400, 'Unexpected query parameters')
      const share = await readJSON(request, SHARE_LIMIT)
      if (!validShare(share)) throw new HttpError(422, 'Invalid share data')

      const db = store()
      // Retry collisions without overwriting existing shares, within the request's time budget.
      const deadline = performance.now() + 5000
      while (!request.signal.aborted && performance.now() < deadline) {
        const id = newShareId()
        const { modified } = await db.setJSON(id, share, { onlyIfNew: true })
        if (modified) return json(201, { id })
      }
      throw new HttpError(503, 'Share storage unavailable')
    } catch (error) {
      return errorResponse(error)
    }
  }
}

// Record only browser hints, never arbitrary headers (cookies, credentials, referrers).
const browserHeaders = ['user-agent', 'accept-language', 'sec-ch-ua', 'sec-ch-ua-platform', 'sec-ch-ua-mobile']
function requestHeaders(headers) {
  const values = {}
  for (const name of browserHeaders) {
    const value = headers.get(name)
    if (value) values[name] = value.slice(0, 512)
  }
  return values
}

export function eventsHandler({ store, now = Date.now }) {
  return async (request, context = {}) => {
    try {
      if (request.method !== 'POST') return json(405, { error: 'Method not allowed' }, { allow: 'POST' })
      requireSameOrigin(request)
      if (new URL(request.url).search) throw new HttpError(400, 'Unexpected query parameters')
      const event = await readJSON(request, EVENT_LIMIT)
      if (!validEvent(event)) throw new HttpError(422, 'Invalid event data')
      const timestamp = new Date(now()).toISOString()
      if (typeof context.ip !== 'string' || !isIP(context.ip)) throw new HttpError(503, 'Event IP unavailable')
      const record = { ...event, timestamp, ip: context.ip, headers: requestHeaders(request.headers) }
      const { modified } = await store().setJSON(`${timestamp.slice(0, 10)}/${newEventId()}`, record, { onlyIfNew: true })
      if (!modified) throw new HttpError(503, 'Event storage unavailable')
      return json(204, null)
    } catch (error) {
      return errorResponse(error)
    }
  }
}
