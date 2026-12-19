import { once } from 'node:events'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { afterEach, expect, it, vi } from 'vitest'
import { createServer, preview } from 'vite'
import { localSiteServices } from './dev-services.mjs'

const calcShare = { mode: 'calc', data: { version: 1, desired: [{ codeName:'Bandages', qty: 1 }], selectedRecipes: {}, imported: [], skipAutoImport: [], energyImported: true } }
const userId = 'c2bc0d77-e8a7-4a6b-aab5-6d3bc8909b3b'
const base = '/.netlify/functions/'
const clean = []

async function testDirectory() {
  await mkdir('tmp', { recursive: true })
  const directory = await mkdtemp('tmp/site-services-test-')
  clean.push(() => rm(directory, { recursive: true, force: true }))
  return directory
}

afterEach(async () => {
  while (clean.length) await clean.pop()()
})

async function start(isPreview, directory) {
  const common = { configFile: false, logLevel: 'silent', plugins: [localSiteServices({ directory })],
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { host: '127.0.0.1', port: 0, watch: null, hmr: false, preTransformRequests: false },
    preview: { host: '127.0.0.1', port: 0 },
    build: { outDir: `${directory}/dist` } }
  const instance = isPreview ? await preview(common) : await createServer(common)
  const http = instance.httpServer
  clean.push(async () => {
    http.closeAllConnections()
    if (http.listening || !isPreview) await instance.close()
  })
  if (!isPreview) {
    // Vite 6's instance.listen() treats port 0 as the default port. Let Node
    // pick an ephemeral port so a later server can't inherit a pooled socket.
    const ready = once(http, 'listening')
    http.listen(0, '127.0.0.1')
    await ready
  }
  return { origin: `http://127.0.0.1:${http.address().port}`, instance }
}

async function post(origin, path, body, headers = {}) {
  return fetch(origin + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body), signal: AbortSignal.timeout(2000) })
}

it('proxies only the deployed public casualty history, without any local request data', async () => {
  const { origin } = await start(false, await testDirectory())
  const url = origin + base + 'casualties'
  const client = globalThis.fetch
  const history = { warNumber:143, samples:[] }
  const upstream = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(history))
    .mockResolvedValueOnce(new Response(null, { status:204 }))
  clean.push(() => upstream.mockRestore())
  expect((await client(url, { method:'POST' })).status).toBe(405)
  expect((await client(url + '?region=DeadLandsHex')).status).toBe(400)
  const result = await client(url, { headers:{ 'x-local-only':'test' } })
  expect(await result.json()).toEqual(history)
  expect(upstream).toHaveBeenCalledOnce()
  expect(upstream).toHaveBeenCalledWith('https://foxhole-tools.netlify.app/.netlify/functions/casualties', {
    credentials:'omit', redirect:'error', signal:expect.any(AbortSignal),
  })
  expect((await client(url)).status).toBe(204)
})

it('proxies only the explicit public history index and canonical war days, without local headers', async () => {
  const { origin } = await start(false, await testDirectory())
  const url = origin + base + 'history'
  const client = globalThis.fetch
  const upstream = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ days:[0] }))
  clean.push(() => upstream.mockRestore())
  for (const method of ['POST', 'HEAD']) expect((await client(url + '?index=1', { method })).status).toBe(405)
  for (const query of ['', '?index=0', '?index=1&index=1', '?index=1&region=DeadLandsHex', '?index=%31',
    '?war=143', '?day=0&war=143', '?war=0&day=0', '?war=01&day=0', '?war=1000000&day=0',
    '?war=143&day=00', '?war=143&day=-1', '?war=143&day=1000', '?war=143&day=1&day=2', '?war=143&day=1&x=2']) {
    expect((await client(url + query)).status, query).toBe(400)
  }
  expect(upstream).not.toHaveBeenCalled()
  const queries = ['?index=1', '?war=1&day=0', '?war=999999&day=999']
  for (const query of queries) {
    const result = await client(url + query, { headers:{ cookie:'private=1', authorization:'local' } })
    expect(await result.json()).toEqual({ days:[0] })
  }
  expect(upstream.mock.calls).toEqual(queries.map(query => ['https://foxhole-tools.netlify.app' + base + 'history' + query,
    { credentials:'omit', redirect:'error', signal:expect.any(AbortSignal) }]))
  for (const status of [400, 204]) {
    upstream.mockResolvedValueOnce(new Response(null, { status }))
    expect((await client(url + '?index=1')).status).toBe(204)
  }
})

it('serves the same API through Vite dev and preview with durable private local storage', async () => {
  const directory = await testDirectory()
  await mkdir(`${directory}/dist`)
  await writeFile(`${directory}/dist/index.html`, '<!doctype html><title>test</title>')
  const dev = await start(false, directory)
  const created = await post(dev.origin, base + 'share', calcShare, { origin: dev.origin })
  expect(created.status).toBe(201)
  const { id } = await created.json()
  expect(JSON.parse(await readFile(`${directory}/shares/${id}.json`, 'utf8'))).toEqual(calcShare)
  expect((await fetch(`${dev.origin}/${directory}/shares/${id}.json`)).status).toBe(403)
  const workspace = { mode:'midline', data:{
    targets:[], sources:[{ hex:'Kalokai', subhex:'Baccae Ridge', stockpileType:'Seaport', stockpileName:'Public',
      coords:null, savedAt:2, exportedAt:null, items:{ 'Bandages-crated':12 } }],
    profileName:'default', editing:false, shoppingList:{}, autofillCount:310, transfer:false,
    profile:{ warden:true, order:['Bandages'], targetShirts:200, targetShirtCrates:0,
      hiddenCrates:[], hideZero:false, hideFiltered:false, filters:[], targets:{} },
  } }
  const saved = await post(dev.origin, base + 'share', workspace)
  expect(saved.status).toBe(201)
  const { id: stockId } = await saved.json()
  await dev.instance.close()

  const prod = await start(true, directory)
  const restored = await fetch(prod.origin + base + 'share?mode=midline&id=' + stockId)
  expect(await restored.json()).toEqual(workspace)
  const loaded = await fetch(prod.origin + base + 'share?mode=calc&id=' + id)
  expect(await loaded.json()).toEqual(calcShare)
  expect((await fetch(prod.origin + base + 'share?mode=frontline&id=' + id)).status).toBe(404)
  expect((await post(prod.origin, base + 'events', { type: 'page', userId, path: '/' })).status).toBe(204)
  expect((await fetch(prod.origin + base + 'events')).status).toBe(405)
  expect((await post(prod.origin, base + 'share', calcShare, { origin: 'https://other.invalid' })).status).toBe(403)
})

it('enforces local OCR method, Host, origin, forwarded-header, format and upload constraints', async () => {
  const directory = await testDirectory()
  const { origin } = await start(false, directory)
  const path = '/__local/ocr'
  expect((await fetch(origin + path)).status).toBe(405)
  const send = options => fetch(origin + path, { method: 'POST', signal: AbortSignal.timeout(2000), ...options })
  expect((await send({ headers: { 'content-type': 'image/png', origin: 'https://other.invalid' }, body: 'x' })).status).toBe(403)
  expect((await send({ headers: { 'content-type': 'image/png', 'x-forwarded-for': '127.0.0.1' }, body: 'x' })).status).toBe(403)
  expect((await send({ headers: { 'content-type': 'image/svg+xml' }, body: 'x' })).status).toBe(415)
  expect((await send({ headers: { 'content-type': 'image/png' }, body: 'not an image' })).status).toBe(415)

  const tooLarge = 4 * 1024 * 1024 + 1
  async function upload(headers, chunk) {
    const req = httpRequest(origin + path, { method:'POST', headers:{ 'content-type':'image/png', ...headers },
      signal:AbortSignal.timeout(2000) })
    try {
      const response = once(req, 'response')
      if (chunk) {
        req.write(chunk)
        req.end()
      } else req.flushHeaders()
      const [res] = await response
      res.resume()
      await once(res, 'end')
      return res.statusCode
    } finally { req.destroy() }
  }
  expect(await upload({ host:'localhost' }, 'x')).toBe(403)
  // The declared size must be rejected before the first byte. Sending 4 MiB
  // after the 413 closes the socket races the response with ECONNRESET.
  expect(await upload({ 'content-length':tooLarge })).toBe(413)
  expect(await upload({}, Buffer.alloc(tooLarge))).toBe(413)
})
