import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { regionalHistory } from './live-overview.mjs'
import { chartIdentity, nativeRegion, parsePage, statsPage } from './live-charts.mjs'
import { refreshMap } from '../parser/scripts/refresh-map.mjs'

// Refresh the optional local chart seed independently of the browser's five-minute counters.
const cadence = 16 * 60_000
const retry = 2 * 60_000

export function reportedCharts(page, snapshot, cache, region = null) {
  const identity = cachedIdentity(snapshot, cache)
  return identity && parsePage(page, snapshot, identity, region)?.charts
}

function cachedIdentity(snapshot, cache) {
  const key = JSON.parse(cache?.war ?? 'null')
  if (cache?.schemaVersion !== 1 || !Array.isArray(key) || key[0] !== snapshot.warId ||
      key[1] !== snapshot.warNumber || key[5] !== snapshot.phase) return
  return chartIdentity(snapshot, key[2])
}

export function localMap() {
  return {
    name: 'local-able-map',
    configureServer(server) {
      const outputDir = resolve(server.config.root, 'tmp/war-map-dev')
      const cacheDir = resolve(outputDir, 'cache')
      const referencePath = resolve(server.config.publicDir, 'map/snapshot.json')
      // Third-party HD tiles stay outside public/ so a build cannot ship them.
      const terrainDir = resolve(server.config.root, 'tmp/tsekho-u68/terrain')
      server.middlewares.use('/map/terrain-hd', async (req, res, next) => {
        const filename = /^\/(manifest\.json|[A-Za-z][A-Za-z0-9]{0,62}\.webp)(?:\?.*)?$/.exec(req.url)?.[1]
        if (!filename || !['GET', 'HEAD'].includes(req.method)) return next()
        if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
          res.statusCode = 404; res.end(); return
        }
        try {
          const bytes = await readFile(resolve(terrainDir, filename))
          const json = filename === 'manifest.json'
          res.setHeader('Content-Type', json ? 'application/json' : 'image/webp')
          res.setHeader('Content-Length', bytes.length)
          res.setHeader('Cache-Control', json ? 'no-store' : 'private, max-age=3600')
          res.end(req.method === 'HEAD' ? undefined : bytes)
        } catch { res.statusCode = 404; res.end() }
      })
      let snapshot, pending, retryAt = 0
      const restored = readFile(resolve(outputDir, 'live.json'), 'utf8').then(text => {
        const value = JSON.parse(text)
        if (value?.schemaVersion === 1 && value.shard === 'Able' && value.regions && Number.isFinite(Date.parse(value.capturedAt))) snapshot = value
      }).catch(() => {})
      // Regional requests retain parsed numbers only, not entire pages.
      let world, history, historyMap, historyAnchor
      function pageFor(map) {
        if (world?.map !== map || Date.now() >= world.until) {
          const task = { map, until: Date.now() + retry, promise: statsPage(null) }
          task.promise.then(page => { if (!page) task.until = 0 }, () => { task.until = 0 })
          world = task
        }
        return world.promise
      }
      function regionsFor(map, identity) {
        if (historyMap !== map || historyAnchor !== identity.anchorMs) {
          history?.stop()
          const names = Object.keys(map.regions).filter(name => nativeRegion(map, name))
          history = regionalHistory(identity, names, async (region, signal) => {
            const page = await statsPage(region, AbortSignal.any([signal, AbortSignal.timeout(6000)]))
            return page && parsePage(page, map, identity, region)
          }, history?.reports)
          historyMap = map
          historyAnchor = identity.anchorMs
        }
        return history
      }
      server.httpServer?.once('close', () => history?.stop())
      const charts = overview => async (req, res, next) => {
        if (req.method !== 'GET' || !/^\/?(?:\?|$)/.test(req.url)) return next()
        await restored
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        const map = snapshot, query = new URLSearchParams(req.url.replace(/^\//, ''))
        const region = query.get('region')
        if (map?.phase === 'Conquest' && map.warId === query.get('war') && map.capturedAt === query.get('at') &&
            query.getAll('war').length === 1 && query.getAll('at').length === 1 &&
            (region === null || (!overview && query.getAll('region').length === 1 && nativeRegion(map, region)))) {
          try {
            const saved = await readFile(resolve(cacheDir, 'able-v1.json'), 'utf8')
            const identity = cachedIdentity(map, JSON.parse(saved))
            if (identity && snapshot === map) {
              let result
              if (overview) result = regionsFor(map, identity).overview()
              else if (region) result = await regionsFor(map, identity).chart(region)
              else {
                const page = await pageFor(map)
                if (page) result = parsePage(page, map, identity, null)?.charts
              }
              if (result && snapshot === map) return res.end(JSON.stringify(result))
            }
          } catch (error) { server.config.logger.warn(`[able charts] ${error.message}`) }
        }
        res.statusCode = 503
        res.end(JSON.stringify({ available: false }))
      }
      server.middlewares.use('/map/live-charts.json', charts(false))
      server.middlewares.use('/map/live-overview.json', charts(true))
      server.middlewares.use('/map/live.json', async (req, res, next) => {
        if (req.method !== 'GET' || !/^\/?(?:\?|$)/.test(req.url)) return next()
        await restored
        const now = Date.now()
        if (!pending && now >= retryAt && (!snapshot || now - Date.parse(snapshot.capturedAt) >= cadence)) {
          // Vite only needs marker history and the Conquest clock. Netlify
          // supplies the rolling counter history to the browser on both hosts.
          pending = refreshMap({ outputDir, cacheDir, referencePath, includeReports:false, requestTimeoutMs: 5_000, runTimeoutMs: 45_000 })
            .then(result => { history?.stop(); snapshot = result; retryAt = 0 })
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
