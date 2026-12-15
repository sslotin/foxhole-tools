import { withCasualtyStore, key, recent } from './_shared/casualties.mjs'
import { errorResponse, json } from './_shared/http.mjs'

const cache = {
  'cache-control': 'public, max-age=0, must-revalidate',
  'netlify-cdn-cache-control': 'public, durable, s-maxage=300',
  'netlify-vary': 'query',
}

export default async function casualties(request) {
  if (request.method !== 'GET') return json(405, { error: 'Method not allowed' }, { allow: 'GET' })
  if (new URL(request.url).search) return json(400, { error: 'Unexpected query parameters' })
  try {
    const history = await withCasualtyStore(AbortSignal.timeout(8_000), db => db.get(key, { type: 'json' }))
    const samples = history ? recent(history.samples, Date.now()) : []
    return samples.length ? json(200, { ...history, samples }, cache) : json(204, null, cache)
  } catch (error) {
    return errorResponse(error)
  }
}
