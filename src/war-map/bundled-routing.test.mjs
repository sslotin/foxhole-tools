import { afterEach, expect, it, vi } from 'vitest'
import { bundledRouting } from './bundled-routing.mjs'

const A = 'AlphaHex', B = 'BetaHex', C = 'GammaHex', war = 143
const atlas = { source:{ buildId:'fixture' }, regions:[A,B,C].map(id => ({ id })),
  geometry:{ hexRadius:40, width:100, height:100 } }
const version = { schemaVersion:1, atlasBuild:atlas.source.buildId }
const road = { ...version, source:{ label:'fixture', reference:'fixture', terms:'fixture' },
  coverage:Object.fromEntries(['road','terrain','water','rail'].map(kind => [kind,
    { status:kind === 'road' ? 'partial' : 'missing', note:'fixture' }])),
  nodes:[A,B].flatMap((id,i) => [0,1].map(n => ({ id:`${id}:road:${n}`, x:10*i+n+1, y:5 }))),
  edges:[A,B].map(id => ({ from:`${id}:road:0`, to:`${id}:road:1`, kind:'road', metres:10 })), access:[],
}
const grid = id => `${id}:surface:0,0`
const shards = [A,B].map((id,i) => ({ ...version, region:id,
  nodes:[{ id:grid(id), x:10*i+1, y:6 }],
  edges:[{ from:grid(id), to:`${id}:road:0`, kind:'terrain', metres:10 }],
}))
const worldManifest = '/map/road-world/manifest.json', worldPath = '/map/road-world/graph.json'
const travelManifest = '/map/travel/manifest.json', pilot = '/map/travel/pilot.json'
const terrainManifest = '/map/terrain-routing/manifest.json', transit = '/map/terrain-routing/transit.json'
const ground = id => `/map/terrain-routing/${id}.json`
const roads = id => `/map/roads/${id}.json`
const files = {
  [worldManifest]:{ ...version, regions:[A,B] }, [worldPath]:road,
  [travelManifest]:{ ...version, regions:{ [A]:{ land:'pilot.json' } } }, [pilot]:road,
  '/map/roads/manifest.json':{ [A]:2 }, [roads(A)]:road,
  [terrainManifest]:{ ...version, regions:{ [A]:`${A}.json`, [B]:`${B}.json`, [C]:'not-verified.json' } },
  [ground(A)]:shards[0], [ground(B)]:shards[1],
  [transit]:{ ...version, nodes:shards.flatMap(s => s.nodes), edges:shards.flatMap(s => s.edges) },
}
const response = data => ({ ok:true, json:async () => data })
const unavailable = { ok:false, status:503 }
function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}
let loader
function fixture(overrides = {}) {
  const fetcher = vi.fn(async (path,options) => Object.hasOwn(overrides,path) ? overrides[path](options) : response(files[path] ?? null))
  loader = bundledRouting(atlas,fetcher)
  const calls = path => fetcher.mock.calls.filter(([url]) => url === path).length
  return { fetcher, calls, pathList:() => fetcher.mock.calls.map(([url]) => url) }
}
function clock() {
  let now = 0
  vi.spyOn(Date,'now').mockImplementation(() => now)
  return ms => { now += ms }
}
const worldOf = networks => networks.find(network => network.path === worldPath)?.graph

afterEach(() => { loader?.dispose(); vi.restoreAllMocks() })

it('starts the verified world branch without waiting for the local pilot or guessing shard paths', async () => {
  const local = deferred(), world = deferred(), terrain = deferred()
  const { fetcher, calls, pathList } = fixture({
    [pilot]:() => local.promise, [worldManifest]:() => world.promise, [terrainManifest]:() => terrain.promise,
  })
  expect(fetcher).not.toHaveBeenCalled()
  const result = loader.forMapRegion(A,war,[A,A,C,'UnknownHex'])
  let finished = false
  void result.then(() => { finished = true })
  await vi.waitFor(() => expect(pathList()).toEqual(expect.arrayContaining([pilot,worldManifest,terrainManifest])))
  expect(calls(worldPath)).toBe(0)

  world.resolve(response(files[worldManifest]))
  await vi.waitFor(() => expect(calls(worldPath)).toBe(1))
  expect(calls(ground(A))).toBe(0)

  terrain.resolve(response(files[terrainManifest]))
  await vi.waitFor(() => expect(calls(ground(A))).toBe(1))
  expect(finished).toBe(false)
  expect(pathList()).not.toContain(ground(B))
  expect(pathList()).not.toContain(ground(C))
  expect(pathList()).not.toContain('/map/terrain-routing/not-verified.json')
  expect(pathList()).not.toContain(roads(A))

  local.resolve(response(files[pilot]))
  expect((await result).map(n => n.path)).toEqual([pilot,worldPath])
})

it('does not start a world or endpoint shard for an unindexed region', async () => {
  const { calls } = fixture()
  expect(await loader.forMapRegion(C,war)).toEqual([])
  expect(calls(worldPath)).toBe(0)
  expect(calls(ground(C))).toBe(0)
  expect(calls(transit)).toBe(0)
})

it('does not request endpoint shards for an out-of-scope world graph', async () => {
  const { calls } = fixture({ [worldPath]:() => response({ ...road, warNumbers:[war-1] }) })
  expect((await loader.forMapRegion(A,war)).map(n => n.path)).toEqual([pilot])
  expect(calls(worldPath)).toBe(1)
  expect(calls(ground(A))).toBe(0)
  expect(calls(transit)).toBe(0)
})

it.each([worldManifest,worldPath])('retries %s on demand after backoff and shares the retry', async path => {
  const advance = clock(), retry = deferred()
  const request = vi.fn().mockResolvedValueOnce(unavailable).mockImplementation(() => retry.promise)
  const { calls } = fixture({ [path]:request })
  const look = () => loader.forMapRegion(A,war)
  const first = await look()
  expect(first.map(n => n.path)).toEqual([pilot])
  expect(calls(ground(A))).toBe(0)
  advance(29_999)
  expect((await look())[0].graph).toBe(first[0].graph)
  expect(calls(path)).toBe(1)

  advance(1)
  expect(calls(path)).toBe(1) // no timer-driven request
  const recovering = [look(),look()]
  await vi.waitFor(() => expect(calls(path)).toBe(2))
  retry.resolve(response(files[path]))
  const [a,b] = await Promise.all(recovering)
  expect(worldOf(a)?.nodes.get(grid(A))).toEqual([1,6])
  expect(worldOf(a)).toBe(worldOf(b))
  expect(a[0].graph).toBe(first[0].graph)
  expect(worldOf(await look())).toBe(worldOf(a))
  expect(calls(path)).toBe(2)
})

it('retries a travel index failure without discarding the indexed native-road fallback', async () => {
  const advance = clock()
  const { calls } = fixture({ [travelManifest]:vi.fn().mockRejectedValueOnce(Error('offline'))
    .mockResolvedValue(response(files[travelManifest])) })
  const first = await loader.forRegion(A,war)
  expect(first.map(n => n.path)).toEqual([roads(A)])
  expect((await loader.forRegion(A,war))[0].graph).toBe(first[0].graph)
  expect(calls(pilot)).toBe(0)
  expect(calls(travelManifest)).toBe(1)

  advance(30_000)
  expect((await loader.forRegion(A,war)).map(n => n.path)).toEqual([pilot])
  expect(calls(travelManifest)).toBe(2)
  expect(calls(roads(A))).toBe(1)
  expect(calls('/map/roads/manifest.json')).toBe(1)
  expect(calls(worldManifest)).toBe(0)
})

it.each([false,true])('recovers terrain metadata without reloading road data (exclusion: %s)', async exclude => {
  const advance = clock()
  const recovered = { ...files[terrainManifest], roadExclusions:exclude ? [road.edges[0]] : [] }
  const { calls } = fixture({ [terrainManifest]:vi.fn().mockResolvedValueOnce(unavailable).mockResolvedValue(response(recovered)) })
  const look = () => loader.forMapRegion(A,war)
  const first = worldOf(await look())
  expect(first.edges).toHaveLength(2)
  expect(worldOf(await look())).toBe(first)
  expect(calls(ground(A))).toBe(0)

  advance(30_000)
  const next = worldOf(await look()), base = (await loader.forRoadWorld([A],war)).graph
  expect(next.nodes.get(grid(A))).toEqual([1,6])
  expect(base.edges).toHaveLength(exclude ? 1 : 2)
  expect(base === first).toBe(!exclude)
  expect(calls(worldPath)).toBe(1)
  expect(calls(pilot)).toBe(1)
  expect(calls(terrainManifest)).toBe(2)
})

it('recovers a failed endpoint grid without rebuilding the shared base or refetching healthy grids', async () => {
  const advance = clock(), path = ground(A)
  const { calls } = fixture({ [path]:vi.fn().mockResolvedValueOnce(unavailable).mockResolvedValue(response(files[path])) })
  const look = () => loader.forMapRegion(A,war,[B,A])
  const partial = worldOf(await look())
  expect(partial.nodes.get(grid(A))).toBeUndefined()
  expect(partial.nodes.get(grid(B))).toEqual([11,6])
  expect(worldOf(await look())).toBe(partial)
  expect(calls(path)).toBe(1)
  const healthy = worldOf(await loader.forMapRegion(B,war))

  advance(30_000)
  const restored = worldOf(await look())
  expect(restored.nodes.get(grid(A))).toEqual([1,6])
  expect(restored.overlay.base).toBe(healthy.overlay.base)
  expect(worldOf(await look())).toBe(restored)
  expect(calls(path)).toBe(2)
  expect(calls(ground(B))).toBe(1)
  expect(calls(transit)).toBe(1)
  expect(calls(worldPath)).toBe(1)
})

it('restores a missing bridge overlay on demand without refetching the world', async () => {
  const advance = clock(), bridges = '/map/bridges/manifest.json'
  const { calls } = fixture({ [bridges]:() => calls(bridges) === 1 ? unavailable : response({ ...version,
    edges:[{ from:`${A}:road:0`, to:`${B}:road:0`, metres:90, kind:'road' }] }) })
  const world = async () => (await loader.forRoadWorld([A], war)).graph
  const first = await world()
  expect(first.edges).toHaveLength(2)
  advance(29_999)
  expect(await world()).toBe(first)
  advance(1)
  const recovered = await world()
  expect(recovered.edges).toHaveLength(3)
  expect(await world()).toBe(recovered)
  expect(calls(bridges)).toBe(2)
  expect(calls(worldPath)).toBe(1)
})

it('recovers shared terrain transit without reloading the endpoints', async () => {
  const advance = clock()
  const { calls } = fixture({ [transit]:vi.fn().mockResolvedValueOnce(unavailable).mockResolvedValue(response(files[transit])) })
  const look = () => loader.forMapRegion(A,war)
  const partial = worldOf(await look())
  expect(partial.nodes.get(grid(B))).toBeUndefined()
  expect(worldOf(await look())).toBe(partial)

  advance(30_000)
  const restored = worldOf(await look())
  expect(restored.nodes.get(grid(B))).toEqual([11,6])
  expect(worldOf(await look())).toBe(restored)
  expect(calls(ground(A))).toBe(1)
  expect(calls(transit)).toBe(2)
})

it('does not request new shards or publish bundles after disposal', async () => {
  const world = deferred(), travel = deferred()
  const { fetcher, pathList } = fixture({ [worldManifest]:() => world.promise, [travelManifest]:() => travel.promise })
  const result = loader.forMapRegion(A,war)
  await vi.waitFor(() => expect(pathList()).toContain(worldManifest))
  loader.dispose()
  expect(fetcher.mock.calls.every(([, options]) => options.signal.aborted)).toBe(true)
  world.resolve(response(files[worldManifest]))
  travel.resolve(response(files[travelManifest]))
  expect(await result).toEqual([])
  expect(await loader.forRoadWorld([],war)).toBeNull()
  expect(await loader.forMapRegion(A,war)).toEqual([])
  expect(pathList().sort()).toEqual([worldManifest,travelManifest,terrainManifest,'/map/roads/manifest.json'].sort())
})
