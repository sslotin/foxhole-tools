import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import history from '../netlify/functions/history.mjs'
import { base } from '../src/war-map/war-api.mjs'

const now = 1_800_000_000_000, t = now / 1000
const war = { warId: 'able', warNumber: 143, conquestStartTime: now - 3_600_000 + 123 }
const hex = 'DeadLandsHex'
const roster = [hex, 'HomeRegionW', 'HomeRegionC']
const columns = ['Time', 'Warden Players', 'Collie Players', 'Warden Captures', 'Collie Captures', 'Warden Casualties',
  'Collie Casualties', 'Warden Casualty Rate', null, 'Collie Casualty Rate', null].map((name, i) =>
  name ? `data1.addColumn('${i ? 'number' : 'datetime'}', '${name}');` : "data1.addColumn({type: 'string', role: 'tooltip'});")
const row = ms => `data1.addRow([new Date(${ms}),0,0,5,6,18,16,2,'tip',3,'tip']);`
const event = `<a class="mapLink" href="./?map=${hex}&days=999">Deadlands</a>
<li data-iconType='56' class='' title='[1]'><span class='WARDENS'><img src='images/MapIcons/cache/MapIconTownBaseTier1Warden.png' /> Deadlands - The Plaza Town Base T1 was Taken by Wardens</span><span class='WARDENS'> Game Day 1, <span style='font-weight:normal;' class='time'>${t - 50}</span> </span></li>`
const page = `World Conquest 143
<a class='active' href="https://foxholestats.com/">ABLE</a>
window.location.href = "/index.php?map=Conquest_Total&days="+this.value;
<option selected='selected' value='999'>WC143</option>
${columns.join('\n')}
${[now - 3_600_000, now - 1800_000, now, now + 1000].map(row).join('\n')}
${event}`
const request = (query = '', options) => history(new Request('https://example.org/.netlify/functions/history' + query, options))
function upstream(html = page, current = war, names = roster) {
  vi.stubGlobal('fetch', vi.fn(async url => {
    if (url === base + 'war') return Response.json(current)
    if (url === base + 'maps') return Response.json(names)
    return new Response(html)
  }))
}

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(now)
  upstream()
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it.each([null, hex])('serves only dated Able observations for %s with a shared deadline and query-specific cache', async region => {
  const scope = region ?? 'Conquest_Total'
  if (region) upstream(page.replace('Conquest_Total', region).replace(event, ''))
  const response = await request(region ? `?region=${region}` : '')
  expect(response.status).toBe(200)
  expect(response.headers.get('netlify-cdn-cache-control')).toMatch(/durable.*s-maxage=900/)
  expect(response.headers.get('netlify-vary')).toBe('query')
  expect(response.headers.get('cache-control')).toBe('public, max-age=60')
  expect(await response.json()).toEqual({ source: 'FoxholeStats', warId: 'able', warNumber: 143, shard: 'Able',
    capturedAt: new Date(now).toISOString(), start: t - 3599, anchorMs: war.conquestStartTime,
    graph: [[t - 1800, 5, 6, 2, 3, 18, 16], [t, 5, 6, 2, 3, 18, 16]],
    ...(region ? { region } : { regions: [{ id: hex, name: 'Deadlands' }], sites: [{ region: 0, name: 'The Plaza', kind: 'town' }],
      map: [[t - 50, 0, 'WARDENS']], storage: [] }) })
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([base + 'war', base + 'maps', `https://foxholestats.com/index.php?map=${scope}&days=999`])
  for (const [, options] of fetch.mock.calls) {
    expect(options).toMatchObject({ credentials: 'omit', redirect: 'error' })
    expect(options.signal).toBe(fetch.mock.calls[0][1].signal)
  }
})

async function rejected(promise, status = 503) {
  const result = await promise
  expect(result.status).toBe(status)
  expect(result.headers.get('cache-control')).toBe('no-store')
  expect(result.headers.has('netlify-cdn-cache-control')).toBe(false)
}

it('rejects foreign origins, unsupported methods and arbitrary parameters before fetching', async () => {
  await rejected(request('', { method: 'POST' }), 405)
  await rejected(request('', { headers: { origin: 'https://other.example' } }), 403)
  for (const query of ['?war=143', '?region=', '?source=https://example.org', `?region=${hex}&region=${hex}`, `?region=${hex}&at=1`]) {
    await rejected(request(query), 400)
  }
  expect(fetch).not.toHaveBeenCalled()
})

it('never loads stats for unknown or home regions or unverified campaigns', async () => {
  for (const region of ['AbsentHex', 'HomeRegionC', 'HomeRegionW', 'Conquest_Total', '../war']) {
    await rejected(request(`?region=${region}`), 400)
  }
  expect(fetch.mock.calls.every(([url]) => url.startsWith(base))).toBe(true)
  for (const patch of [{ conquestStartTime: now + 1 }, { conquestEndTime: now }, { resistanceStartTime: now }, { warId: '' }]) {
    upstream(page, { ...war, ...patch })
    await rejected(request())
    expect(fetch).toHaveBeenCalledTimes(2)
  }
  upstream(page, war, [hex, hex])
  await rejected(request())
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('retains older reports from a quiet hex at their actual times', async () => {
  upstream(page.replace('Conquest_Total', hex))
  vi.mocked(Date.now).mockReturnValue(now + 4_000_000)
  const response = await request(`?region=${hex}`)
  expect(response.status).toBe(200)
  expect((await response.json()).graph.at(-1)[0]).toBe(t + 1)
})

it('rejects foreign, chart-only, oversized and unavailable responses', async () => {
  for (const html of [page.replace('ABLE', 'BAKER'), page.replace('WC143', 'WC142'), page + ' World Conquest 142',
    page.replace('Conquest_Total', hex), page.replace(event, ''), page.replace('Game Day 1', 'Game Day 2'),
    page + ' '.repeat(16 * 1024 * 1024)]) {
    upstream(html)
    await rejected(request())
  }
  fetch.mockRejectedValue(Error('offline'))
  await rejected(request())
})
