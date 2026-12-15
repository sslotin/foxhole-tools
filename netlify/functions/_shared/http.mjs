export const SHARE_LIMIT = 512 * 1024
export const EVENT_LIMIT = 64 * 1024

export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export function json(status, data, extra = {}) {
  return new Response(data === null ? null : JSON.stringify(data), {
    status,
    headers: {
      ...(data === null ? {} : { 'content-type': 'application/json; charset=utf-8' }),
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      ...extra,
    },
  })
}

export function errorResponse(error) {
  if (error instanceof HttpError) return json(error.status, { error: error.message })
  // Storage/transport errors can contain credentials, request details, or data.
  return json(503, { error: 'Service unavailable' })
}

export function requireSameOrigin(request) {
  const origin = request.headers.get('origin')
  const site = request.headers.get('sec-fetch-site')
  if ((origin !== null && origin !== new URL(request.url).origin) || (site && site !== 'same-origin' && site !== 'none')) {
    throw new HttpError(403, 'Cross-origin requests are not allowed')
  }
}

export async function readBody(request, limit, timeoutMs = 0) {
  const contentLength = request.headers.get('content-length')
  if (contentLength !== null && !/^\d+$/.test(contentLength)) throw new HttpError(400, 'Invalid content length')
  if (Number(contentLength) > limit) throw new HttpError(413, 'Request is too large')
  if (!request.body) throw new HttpError(400, 'A request body is required')

  const reader = request.body.getReader()
  const bytes = Buffer.allocUnsafe(limit)
  let length = 0, timedOut = false
  const timer = timeoutMs > 0 && setTimeout(() => {
    timedOut = true
    void reader.cancel().catch(() => {})
  }, timeoutMs)
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (timedOut) throw new HttpError(408, 'Upload timed out')
      if (done) break
      if (length + value.byteLength > limit) {
        void reader.cancel().catch(() => {})
        throw new HttpError(413, 'Request is too large')
      }
      bytes.set(value, length)
      length += value.byteLength
    }
  } finally {
    if (timer) clearTimeout(timer)
    reader.releaseLock()
  }
  return bytes.subarray(0, length)
}

export async function readJSON(request, limit) {
  if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    throw new HttpError(415, 'Expected application/json')
  }
  const bytes = await readBody(request, limit)
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
  catch { throw new HttpError(400, 'Invalid JSON body') }
}
