// Public Able World Conquest data, per https://github.com/clapfoot/warapi#api-endpoints.
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

import {
  base, buildSnapshot, enrichCasualtyRates, readJson, regionRow, validateLayer, validateMaps,
  validateReport, validateWar, warKey, warPhase,
} from '../../src/war-map/war-api.mjs'
export { carrySiteNames } from '../../src/war-map/war-api.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const defaultOutput = resolve(root, 'public/map')
const defaultCache = resolve(root, 'tmp/war-map-cache')
const etagPattern = /^(?:W\/)?"[\x21\x23-\x7e]*"$/
const day = 86_400_000

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const count = value => Number.isSafeInteger(value) && value >= 0

async function readJsonFile(file) {
  try { return JSON.parse(await readFile(file, 'utf8')) }
  catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
    return null
  }
}

async function atomicJson(file, data) {
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.${randomUUID()}.tmp`
  try {
    await writeFile(temp, JSON.stringify(data), { flag: 'wx' })
    await rename(temp, file)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {})
    throw error
  }
}

function validCacheEntry(value, validate) {
  if (!object(value) || !count(value.freshUntil) || !count(value.ttl)) return null
  if (value.etag !== null && !(typeof value.etag === 'string' && etagPattern.test(value.etag))) return null
  try { return { freshUntil: value.freshUntil, ttl: value.ttl, etag: value.etag, data: validate(value.data) } }
  catch { return null }
}

function responsePolicy(headers, previousTtl, now) {
  const control = headers.get('cache-control')
  const directives = (control || '').toLowerCase().split(',').map(directive => directive.trim())
  const maxAge = directives.map(directive => /^max-age\s*=\s*"?(\d+)"?$/.exec(directive)).find(Boolean)
  const expires = Date.parse(headers.get('expires'))
  const date = Date.parse(headers.get('date'))
  const ttl = directives.some(directive => /^no-cache(?:=|$)/.test(directive)) ? 0
    : maxAge ? Math.min(Number(maxAge[1]) * 1000, 7 * day)
      : Number.isFinite(expires) ? Math.min(Math.max(0, expires - (Number.isFinite(date) ? date : now)), 7 * day)
        : previousTtl
  const age = Math.max(0, Number(headers.get('age')) || 0) * 1000
  return { store: !directives.includes('no-store'), ttl, freshUntil: now + Math.max(0, ttl - age) }
}

export async function refreshMap({
  outputDir = defaultOutput, cacheDir = defaultCache, fetchImpl = globalThis.fetch,
  referencePath = resolve(defaultOutput, 'snapshot.json'), includeReports = true,
  now = Date.now, requestTimeoutMs = 8_000, runTimeoutMs = 90_000,
} = {}) {
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(runTimeoutMs)])
  const output = resolve(outputDir, 'live.json')
  const cacheFile = resolve(cacheDir, 'able-v1.json')
  const saved = await readJsonFile(cacheFile)
  const entries = new Map()
  let cached = null

  async function get(path, validate, { ttl = 0, force = false } = {}) {
    signal.throwIfAborted()
    const old = validCacheEntry(entries.get(path) ?? cached?.[path], validate)
    if (!force && old && old.freshUntil > now()) {
      entries.set(path, old)
      return old.data
    }
    try {
      const headers = { Accept: 'application/json' }
      if (old?.etag) headers['If-None-Match'] = old.etag
      if (force) headers['Cache-Control'] = 'no-cache'
      const response = await fetchImpl(base + path, {
        headers, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(requestTimeoutMs)]),
      })
      const unchanged = response.status === 304 && old?.etag
      if (!unchanged && response.status !== 200) {
        void response.body?.cancel().catch(() => {})
        throw new Error(`HTTP ${response.status}`)
      }
      const data = unchanged ? old.data : validate(await readJson(response))
      const policy = responsePolicy(response.headers, unchanged ? old.ttl : ttl, now())
      const etag = response.headers.get('etag') ?? (unchanged ? old.etag : null)
      if (policy.store) entries.set(path, { data, etag: etagPattern.test(etag) ? etag : null, ttl: policy.ttl, freshUntil: policy.freshUntil })
      else entries.delete(path)
      return data
    } catch (error) {
      throw new Error(`${path}: ${error.message}`, { cause: error })
    }
  }

  try {
    // These bookends are always revalidated; the API itself can lag a war transition.
    const war = await get('war', validateWar, { force: true })
    const key = warKey(war, warPhase(war, now()))
    if (saved?.schemaVersion === 1 && saved.war === key && object(saved.entries)) cached = saved.entries
    const maps = await get('maps', validateMaps, { ttl: 60_000 })
    const rows = new Array(maps.length)
    let next = 0
    await Promise.all(Array.from({ length: Math.min(4, maps.length) }, async () => {
      while (next < maps.length) {
        const index = next++
        const name = maps[index]
        // Static data is stable for the war, subject to explicit server cache headers.
        const staticLayer = await get(`maps/${name}/static`, data => validateLayer(data, true), { ttl: day })
        const dynamic = await get(`maps/${name}/dynamic/public`, data => validateLayer(data, false), { ttl: 3_000 })
        const report = includeReports ? await get(`warReport/${name}`, validateReport, { ttl: 3_000 }) : null
        rows[index] = regionRow(name, staticLayer, dynamic, report)
      }
    }))
    const finalWar = await get('war', validateWar, { force: true })
    const captured = now()
    entries.delete('war')
    const previous = await readJsonFile(output)
    const snapshot = buildSnapshot(finalWar, key, captured, rows, previous, await readJsonFile(referencePath))
    if (includeReports) enrichCasualtyRates(previous, snapshot)
    signal.throwIfAborted()
    await atomicJson(cacheFile, { schemaVersion: 1, war: key, entries: Object.fromEntries(entries) })
    signal.throwIfAborted()
    await atomicJson(output, snapshot)
    return snapshot
  } finally {
    controller.abort()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: {
      'output-dir': { type: 'string' }, 'cache-dir': { type: 'string' }, help: { type: 'boolean', short: 'h' },
    } })
    if (values.help) console.log('Usage: node parser/scripts/refresh-map.mjs [--output-dir DIR] [--cache-dir DIR]\nWrites public/map/live.json by default; keep the cache private (default: tmp/war-map-cache/).')
    else {
      const snapshot = await refreshMap({ outputDir: values['output-dir'], cacheDir: values['cache-dir'] })
      console.log(`Captured Able WC${snapshot.warNumber}: ${Object.keys(snapshot.regions).length} regions at ${snapshot.capturedAt}`)
    }
  } catch (error) {
    console.error(`[Able map] ${error.message}`)
    process.exitCode = 1
  }
}
