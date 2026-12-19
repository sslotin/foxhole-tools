import { randomBytes } from 'node:crypto'
import { link, mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { eventsHandler, shareHandler } from '../netlify/functions/_shared/handlers.mjs'
import { isShareId } from '../netlify/functions/_shared/share-id.mjs'
import { errorResponse, json } from '../netlify/functions/_shared/http.mjs'
import { localOCR } from './local-ocr.mjs'

const ENDPOINT = '/.netlify/functions/'
const isEventKey = key => /^\d{4}-\d{2}-\d{2}\/[A-Za-z0-9_-]{32}$/.test(key)
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const LOCAL_HOST = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i
const OCR_HOST = /^127\.0\.0\.1(?::\d{1,5})?$/

function fileStore(directory, validKey) {
  const path = key => {
    if (!validKey(key)) throw new Error('Invalid local key')
    return resolve(directory, key + '.json')
  }
  return {
    async get(key) {
      try { return JSON.parse(await readFile(path(key), 'utf8')) }
      catch (error) {
        if (error.code === 'ENOENT') return null
        throw error
      }
    },
    async setJSON(key, data) {
      const target = path(key)
      await mkdir(dirname(target), { recursive: true, mode: 0o700 })
      const temp = `${target}.${randomBytes(8).toString('hex')}.tmp`
      await writeFile(temp, JSON.stringify(data), { flag: 'wx', mode: 0o600 })
      try {
        await link(temp, target) // Atomic create; never replace an existing capability.
        return { modified: true }
      } catch (error) {
        if (error.code === 'EEXIST') return { modified: false }
        throw error
      } finally {
        await unlink(temp)
      }
    },
  }
}

function requestAllowed(req, ocr) {
  return (ocr ? OCR_HOST : LOCAL_HOST).test(req.headers.host ?? '')
    && LOOPBACK.has(req.socket.remoteAddress) && LOOPBACK.has(req.socket.localAddress)
    && !(ocr && req.socket.encrypted)
    && !Object.keys(req.headers).some(key => /^(?:forwarded|via|x-real-ip|x-forwarded(?:-.*)?)$/.test(key))
}

function toRequestBody(req) {
  const iterator = req.iterator({ destroyOnReturn: false })
  return new ReadableStream({
    async pull(controller) {
      const { done, value } = await iterator.next()
      if (done) controller.close()
      else controller.enqueue(value)
    },
    cancel: () => iterator.return(),
  }, { highWaterMark: 0 })
}

async function writeResponse(res, result) {
  const headers = Object.fromEntries(result.headers)
  if (result.status >= 400) headers.connection = 'close'
  res.writeHead(result.status, headers)
  res.end(result.body ? Buffer.from(await result.arrayBuffer()) : undefined)
}

// Only these public reads need a same-origin proxy. Do not send local headers,
// cookies or bodies, or request the legacy queryless history endpoint.
async function publicHistory(request) {
  if (request.method !== 'GET') return json(405, null, { allow: 'GET' })
  const { pathname, search } = new URL(request.url)
  if (pathname === `${ENDPOINT}history`) {
    if (search !== '?index=1' && !/^\?war=[1-9]\d{0,5}&day=(?:0|[1-9]\d{0,2})$/.test(search)) return json(400, null)
  } else if (search) return json(400, null)
  const response = await fetch(`https://foxhole-tools.netlify.app${pathname}${search}`, {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(7500),
  })
  if (response.status === 200 && response.headers.get('content-type')?.startsWith('application/json')) {
    return json(200, await response.json())
  }
  await response.body?.cancel()
  return json(204, null)
}

export function localSiteServices({ directory = 'tmp/site-services', now = Date.now, ocr = true, ocrTimeoutMs = 8_000 } = {}) {
  if (!/^tmp\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(directory)) throw new Error('Local service directory must be under tmp/')
  function configure(server) {
    const root = resolve(server.config.root, directory)
    const shares = fileStore(resolve(root, 'shares'), isShareId)
    const events = fileStore(resolve(root, 'events'), isEventKey)
    const handlers = new Map([
      [`${ENDPOINT}casualties`, publicHistory],
      [`${ENDPOINT}history`, publicHistory],
      [`${ENDPOINT}share`, shareHandler({ store: () => shares })],
      [`${ENDPOINT}events`, eventsHandler({ store: () => events, now })],
    ])
    const ocrPath = '/__local/ocr'
    if (ocr) handlers.set(ocrPath, localOCR({ timeout: Math.max(1, Math.min(8_000, ocrTimeoutMs)) }))
    server.middlewares.use((req, res, next) => {
      const pathname = req.url?.split('?', 1)[0]
      const handler = handlers.get(pathname)
      if (!handler) return next()
      if (!requestAllowed(req, pathname === ocrPath)) return void writeResponse(res, json(403, { error: 'Local requests only' }))
      void (async () => {
        let response
        try {
          const url = `${req.socket.encrypted ? 'https' : 'http'}://${req.headers.host}${req.url}`
          const hasBody = req.method !== 'GET' && req.method !== 'HEAD'
          const request = new Request(url, { method: req.method, headers: req.headers,
            ...(hasBody ? { body: toRequestBody(req), duplex: 'half' } : {}),
          })
          response = await handler(request, { ip: req.socket.remoteAddress })
        } catch (error) { response = errorResponse(error) }
        await writeResponse(res, response)
      })().catch(() => res.destroy())
    })
  }
  return {
    name: 'foxhole-local-site-services',
    config: () => ({ server: { fs: { strict: true, deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', `**/${directory}/**`] } } }),
    configureServer: configure,
    configurePreviewServer: configure,
  }
}
