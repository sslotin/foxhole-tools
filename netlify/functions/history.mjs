import { chartIdentity, parsePage, statsPage, validRegionName } from '../../build/live-charts.mjs'
import { base, readJson, validateMaps, validateWar, warPhase } from '../../src/war-map/war-api.mjs'
import { errorResponse, json, requireSameOrigin } from './_shared/http.mjs'

const cache = {
  'cache-control': 'public, max-age=60',
  'netlify-cdn-cache-control': 'public, durable, s-maxage=900',
  // Include all parameters so unknown keys cannot hit a cached success.
  'netlify-vary': 'query',
  'cross-origin-resource-policy': 'same-origin',
}

async function official(path, signal) {
  const response = await fetch(base + path, { signal, credentials: 'omit', redirect: 'error' })
  if (!response.ok) {
    await response.body?.cancel()
    throw Error('War API unavailable')
  }
  return readJson(response)
}

export default async function history(request) {
  if (request.method !== 'GET') return json(405, { available: false }, { allow: 'GET' })
  try {
    requireSameOrigin(request)
    const query = new URL(request.url).searchParams
    const region = query.get('region')
    if (query.size && (query.size !== 1 || region === null || !validRegionName(region))) return json(400, { available: false })

    const signal = AbortSignal.timeout(14_000)
    const [war, names] = await Promise.all([
      official('war', signal).then(validateWar), official('maps', signal).then(validateMaps),
    ])
    if (region !== null && !names.includes(region)) return json(400, { available: false })
    const now = Date.now()
    const snapshot = { warId: war.warId, warNumber: war.warNumber, shard: 'Able', phase: warPhase(war, now),
      capturedAt: new Date(now).toISOString(), regions: Object.fromEntries(names.map(name => [name, true])) }
    const identity = chartIdentity(snapshot, war.conquestStartTime)
    const page = identity && await statsPage(region, signal)
    const charts = page && parsePage(page, snapshot, identity, region, { requireHistory: true })?.charts
    return charts ? json(200, charts, cache) : json(503, { available: false })
  } catch (error) {
    return errorResponse(error)
  }
}
