import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { regionalHistory } from './live-overview.mjs'
import { liveEvents } from './live-events.mjs'
import { refreshMap } from '../parser/scripts/refresh-map.mjs'

// Refresh the optional local chart seed independently of the browser's five-minute counters.
const cadence = 16 * 60_000
const retry = 2 * 60_000

const statsUrl = region => `https://foxholestats.com/index.php?map=${region ?? 'Conquest_Total'}&days=999`
const hour = 3_600_000
const counter = value => typeof value === 'string' && /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null

// The War API only serves counters. During warm-up, accept the public map's
// own reported rates, never a delta between providers. Fail closed on markup
// changes, conflicting identities, newer totals, or a stale regional report.
export function reportedRates(page, snapshot, now) {
  const at = Date.parse(snapshot.capturedAt)
  const wars = [...page.matchAll(/World Conquest\s+(\d+)\b/g)]
  if (!(at > 0 && at <= now) || snapshot.shard !== 'Able' || snapshot.phase !== 'Conquest' || !wars.length ||
      wars.some(match => Number(match[1]) !== snapshot.warNumber)) return
  const states = JSON.parse(/\bvar jsStates\s*=\s*(\[.*?\]);\s*\n/.exec(page)?.[1] ?? 'null')
  if (!Array.isArray(states) || states.some(row => typeof row?.mapName !== 'string') ||
      new Set(states.map(row => row.mapName)).size !== states.length) return
  const aggregate = counter(states.find(row => row.mapName === 'Conquest_Total')?.time) * 1000
  if (!(aggregate > 0 && aggregate <= now && now - aggregate <= hour)) return
  const rates = {}
  for (const row of states) {
    const totals = snapshot.regions[row.mapName]?.casualties
    const time = counter(row.time) * 1000
    const wardens = counter(row.wardenRate), colonials = counter(row.colonialRate)
    if (!totals || time <= 0 || time > aggregate || time > at || now - time > hour || wardens == null || colonials == null ||
        counter(row.wardenCasualties) !== totals.wardens || counter(row.colonialCasualties) !== totals.colonials) continue
    rates[row.mapName] = { source: 'FoxholeStats', at: time, wardens, colonials }
  }
  if (Object.keys(rates).length) return rates
}

function nativeRegion(map, region) {
  return /^[A-Za-z][A-Za-z0-9]{0,62}$/.test(region) && Object.hasOwn(map.regions ?? {}, region)
}

// Both live Able chart types have this prefix. The tooltip columns separate
// the reported hourly rates; counters are not rates.
const columns = ['Time', 'Warden Players', 'Collie Players', 'Warden Captures', 'Collie Captures',
  'Warden Casualties', 'Collie Casualties', 'Warden Casualty Rate', 'tooltip', 'Collie Casualty Rate', 'tooltip']
export function reportedCharts(page, snapshot, cache, region = null) {
  const identity = chartIdentity(snapshot, cache)
  return identity && parsePage(page, snapshot, identity, region)?.charts
}

function chartIdentity(snapshot, cache) {
  const { warId, warNumber, shard, capturedAt, phase } = snapshot
  const key = JSON.parse(cache?.war ?? 'null')
  if (!warId || shard !== 'Able' || phase !== 'Conquest' || cache?.schemaVersion !== 1 || !Array.isArray(key) ||
      key[0] !== warId || key[1] !== warNumber || key[5] !== phase || !Number.isSafeInteger(key[2]) ||
      key[2] <= 0 || !(Date.parse(capturedAt) >= key[2])) return
  return { source: 'FoxholeStats', warId, warNumber, shard, capturedAt, start: Math.ceil(key[2] / 1000), anchorMs: key[2] }
}

function parsePage(page, snapshot, identity, region) {
  const { warNumber, anchorMs, capturedAt } = identity
  const end = Date.parse(capturedAt)
  const wars = [...page.matchAll(/World Conquest\s+(\d+)\b/g)]
  if (!wars.length || wars.some(m => Number(m[1]) !== warNumber)) return
  if (region !== null) {
    const maps = [...page.matchAll(/window\.location\.href = "\/index\.php\?map=([^&"]+)&days=/g)]
    const selections = [...page.matchAll(/<option selected='selected' value='([^']+)'>([^<]+)<\/option>/g)]
    if (!nativeRegion(snapshot, region) || maps.length !== 1 || maps[0][1] !== region ||
        !page.includes(`<a class='active' href="https://foxholestats.com/">ABLE</a>`) ||
        selections.length !== 1 || selections[0][1] !== '999' || selections[0][2] !== `WC${warNumber}`) return
  }
  const labels = [...page.matchAll(/data1\.addColumn\(([^\n]*?)\);/g)].map(([, spec]) =>
    spec === "{type: 'string', role: 'tooltip'}" ? 'tooltip' : /^(?:'datetime'|'number'), '([^']+)'$/.exec(spec)?.[1])
  if (columns.some((name, i) => labels[i] !== name)) return
  const graph = [], activity = []
  for (const match of page.matchAll(/data1\.addRow\(\[new Date\((\d+)\),([^\r\n]{1,2048}?)\]\);/g)) {
    const millis = counter(match[1])
    if (millis == null || millis % 1000 !== 0) return
    if (millis < anchorMs || millis > end) continue
    const fields = match[2].split(',').map(s => s.trim())
    const t = millis / 1000
    if (fields.length < 10 || graph.length >= 10_000 || t <= graph.at(-1)?.[0]) return
    const [w, c, wt, ct, wr, cr] = [2, 3, 4, 5, 6, 8].map(i =>
      fields[i] === '' || fields[i] === 'null' ? null : counter(fields[i]) ?? NaN)
    if ([w, c, wr, cr].some(Number.isNaN)) return
    const totals = [Number.isNaN(wt) ? null : wt, Number.isNaN(ct) ? null : ct]
    graph.push([t, w, c, wr, cr, ...totals])
    if (region !== null) activity.push([t, ...totals, wr, cr])
  }
  if (graph.length < 2) return
  if (region !== null) return { charts: { ...identity, graph, region }, activity }
  return { charts: { ...identity, graph, ...liveEvents(page, snapshot.regions, anchorMs, end) } }
}

async function statsPage(region, cancel) {
  const timeout = AbortSignal.timeout(6000)
  const signal = cancel ? AbortSignal.any([cancel, timeout]) : timeout
  const response = await fetch(statsUrl(region), { redirect: 'error', signal })
  if (!response.ok) { await response.body?.cancel(); return }
  let bytes = 0
  const chunks = []
  for await (const chunk of response.body) {
    bytes += chunk.length
    // The full event feed grows throughout conquest; match the archive parser cap.
    if (bytes > 16 * 1024 * 1024) return
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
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
      let snapshot, pending, supplement, retryAt = 0
      const restored = readFile(resolve(outputDir, 'live.json'), 'utf8').then(text => {
        const value = JSON.parse(text)
        if (value?.schemaVersion === 1 && value.shard === 'Able' && value.regions && Number.isFinite(Date.parse(value.capturedAt))) snapshot = value
      }).catch(() => {})
      // Share the world page with the cold-start rate supplement. Regional
      // requests retain parsed numbers only, never a cache of entire pages.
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
            const page = await statsPage(region, signal)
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
            const identity = chartIdentity(map, JSON.parse(saved))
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
          pending = refreshMap({ outputDir, cacheDir, referencePath, requestTimeoutMs: 5_000, runTimeoutMs: 45_000 })
            .then(result => { history?.stop(); snapshot = result; supplement = undefined; retryAt = 0 })
            .catch(error => { retryAt = Date.now() + retry; server.config.logger.warn(`[able map] ${error.message}`) })
            .finally(() => { pending = null })
        }
        const nextRefreshAt = Math.max(retryAt, snapshot ? Date.parse(snapshot.capturedAt) + cadence : 0)
        // Never block a native capture or write third-party data into its baseline.
        if (!pending && !supplement && !retryAt && snapshot?.phase === 'Conquest' &&
            !Object.values(snapshot.regions).some(row => row.casualtyRate)) {
          const task = { pending: true }
          supplement = task
          const map = snapshot
          pageFor(map).then(page => { if (page) task.rates = reportedRates(page, map, Date.now()) })
            .catch(error => server.config.logger.warn(`[able map rates] ${error.message}`))
            .finally(() => { task.pending = false })
        }
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.end(JSON.stringify({ ...(snapshot ?? { schemaVersion: 1, available: false }),
          reportedRates: supplement?.rates, updating: !!pending || !!supplement?.pending, nextRefreshAt }))
      })
    },
  }
}
