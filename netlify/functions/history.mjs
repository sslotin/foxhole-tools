import { DAY_MS } from '../../src/war-map/history-codec.mjs'
import { withCasualtyStore } from './_shared/casualties.mjs'
import { errorResponse, json, requireSameOrigin } from './_shared/http.mjs'
import { readHistory } from './_shared/war-history.mjs'

function parse(search) {
  if (search === '?index=1') return { index: true }
  const match = /^\?war=([1-9]\d{0,5})&day=(0|[1-9]\d{0,2})$/.exec(search)
  if (match) return { war: Number(match[1]), day: Number(match[2]) }
}

export default async function history(request) {
  if (request.method !== 'GET') return json(405, { error: 'Method not allowed' }, { allow: 'GET' })
  try {
    requireSameOrigin(request)
    const query = parse(new URL(request.url).search)
    if (!query) return json(400, { error: 'Invalid history query' })
    const data = await withCasualtyStore(AbortSignal.timeout(8_000), db => readHistory(db, query))
    // Give an in-flight poll at the day boundary time to finish committing.
    const closed = data && !query.index && Date.now() >= data.anchorMs + (data.day + 1) * DAY_MS + 60_000
    return json(data ? 200 : 204, data, {
      'cache-control': closed ? 'public, max-age=86400' : 'public, max-age=0, must-revalidate',
      'netlify-cdn-cache-control': `public, durable, s-maxage=${closed ? 31536000 : 300}`,
      'netlify-vary': 'query',
      'cross-origin-resource-policy': 'same-origin',
    })
  } catch (error) {
    return errorResponse(error)
  }
}
