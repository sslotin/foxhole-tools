import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { refreshMap } from '../parser/scripts/refresh-map.mjs'

// Refresh the official marker snapshot independently of the browser's five-minute counters.
const cadence = 16 * 60_000
const retry = 2 * 60_000

export function localMap() {
  return {
    name: 'local-able-map',
    configureServer(server) {
      const outputDir = resolve(server.config.root, 'tmp/war-map-dev')
      const cacheDir = resolve(outputDir, 'cache')
      const referencePath = resolve(server.config.publicDir, 'map/snapshot.json')
      let snapshot, pending, retryAt = 0
      const restored = readFile(resolve(outputDir, 'live.json'), 'utf8').then(text => {
        const value = JSON.parse(text)
        if (value?.schemaVersion === 1 && value.shard === 'Able' && value.regions && Number.isFinite(Date.parse(value.capturedAt))) snapshot = value
      }).catch(() => {})
      server.middlewares.use('/map/live.json', async (req, res, next) => {
        if (req.method !== 'GET' || !/^\/?(?:\?|$)/.test(req.url)) return next()
        await restored
        const now = Date.now()
        if (!pending && now >= retryAt && (!snapshot || now - Date.parse(snapshot.capturedAt) >= cadence)) {
          // Vite only needs marker history and the Conquest clock. Netlify
          // supplies the rolling counter history to the browser on both hosts.
          pending = refreshMap({ outputDir, cacheDir, referencePath, includeReports:false, requestTimeoutMs: 5_000, runTimeoutMs: 45_000 })
            .then(result => { snapshot = result; retryAt = 0 })
            .catch(error => { retryAt = Date.now() + retry; server.config.logger.warn(`[able map] ${error.message}`) })
            .finally(() => { pending = null })
        }
        const nextRefreshAt = Math.max(retryAt, snapshot ? Date.parse(snapshot.capturedAt) + cadence : 0)
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.end(JSON.stringify({ ...(snapshot ?? { schemaVersion: 1, available: false }),
          updating: !!pending, nextRefreshAt }))
      })
    },
  }
}
