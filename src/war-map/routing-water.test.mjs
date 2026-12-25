import { describe, expect, it, vi } from 'vitest'
import { sourceKey } from './routing-graph.mjs'
import { routeBetween, routeThrough, snapPoint } from './routing-solver.mjs'
import { createWaterRouting } from './routing-water.mjs'

const dir = '/map/water-routing/'
const atlas = { source: { buildId: 'fixture' }, geometry: { width: 100, height: 100, hexRadius: 100, hexWidth: 200, hexHeight: 173.20508076 },
  regions: ['A','B','C'].map(id => ({ id, cx: 50, cy: 50 })) }
const pixels = Math.ceil(1093 * 946 / 8)
const wetMask = Buffer.alloc(pixels, 255).toString('base64')
function wetExcept(x, y) {
  const bits = Buffer.alloc(pixels, 255)
  const col = Math.round(((x - 50) * 2184 / 200 + 1092) / 2)
  const row = Math.round(((y - 50) * 1890 / atlas.geometry.hexHeight + 945) / 2)
  const i = row * 1093 + col
  bits[i >> 3] &= ~(1 << (i & 7))
  return bits.toString('base64')
}
const version = { schemaVersion: 1, atlasBuild: 'fixture' }
const coverage = Object.fromEntries(['road','terrain','water','rail'].map(kind => [kind,
  { status: kind === 'water' ? 'partial' : 'missing', note: 'test coverage' }]))
const speed = mps => ({ water: { mps, source: 'tests', quality: 'cap' } })
const point = (region,x,y,storage) => ({ region, point: [x,y], storage })
const a = point('A',10,20), b = point('A',10,45), c = point('C',55,20)
const upper = point('B',30,20), lower = point('B',30,45), slip = point('A',10,70)
const link = (from,to,metres,borderCrossings) => ({ from,to,metres,borderCrossings })
const voyages = (result, points, vessel = 'freighter') => {
  const { graph } = result
  const profile = graph.profiles.find(p => p.id === vessel)
  const snaps = points.map(p => graph.waterRegions.get(p.region).snapWater(p.point, profile))
  return routeThrough(graph, profile, snaps)
}
function shard(region, nodes, edges) {
  return { ...version, region, source: { label: 'fictional hex', reference: 'tests', terms: 'fixture' }, coverage, wetMask,
    speeds: { freighter: speed(8), barge: speed(4) }, access: [],
    nodes: nodes.map(([id,x,y]) => ({ id: `${region}:${id}`, x,y })),
    edges: edges.map(([from,to,metres]) => ({ from: `${region}:${from}`, to: `${region}:${to}`, metres,
      kind: 'water', vehicles: ['freighter', 'barge'] })) }
}
function fixture(localMetres = 70) {
  const A = shard('A', [['start',10,20],['end',10,45],['upper',20,20],['lower',20,45],['slip',10,70],['slipend',20,70]],
    [['start','upper',20],['end','lower',20],['start','end',localMetres],['slip','slipend',20]])
  const B = shard('B', [['upper',22,20],['lower',22,45],['east',40,20]], [['upper','east',10],['upper','lower',10]])
  const C = shard('C', [['west',42,20],['end',55,20]], [['west','end',30]])
  const ports = (graph, ...ids) => graph.nodes.filter(n => ids.includes(n.id)).map(n => ({ ...n, region: graph.region }))
  const manifest = { ...version, regions: { A: 'A.json', B: 'B.json', C: 'C.json' },
    portals: [...ports(A,'A:upper','A:lower'), ...ports(B,'B:upper','B:lower','B:east'), ...ports(C,'C:west')], links: [
      link('A:upper','B:upper',2,1), link('A:lower','B:lower',2,1), link('B:east','C:west',2,1),
      link('A:upper','A:lower',localMetres+40), link('B:upper','B:lower',10), link('B:upper','B:east',10), link('B:lower','B:east',20),
    ] }
  const data = { 'manifest.json': manifest, 'A.json': A, 'B.json': B, 'C.json': C }
  const json = vi.fn(async path => {
    if (!path.startsWith(dir) || !Object.hasOwn(data,path.slice(dir.length))) throw Error('unavailable fixture')
    return data[path.slice(dir.length)]
  })
  const calls = () => json.mock.calls.map(([path]) => path.slice(dir.length))
  return { data, calls, ...createWaterRouting(atlas, json) }
}

function channel() {
  const water = fixture()
  const nodes = [[-40,0],[-20,20],[0,0],[10,40],[20,0]]
  const points = nodes.map(([x,y]) => point('A',50+x*200/2184,50+y*atlas.geometry.hexHeight/1890))
  const ids = nodes.map(xy => `surface:${xy}`)
  water.data['A.json'] = shard('A',points.map(({point},i) => [ids[i],...point]),
    ids.slice(1).map((id,i) => [ids[i],id,i < 2 ? Math.sqrt(800) : Math.sqrt(1700)]))
  return { ...water, points, ids }
}

describe('bundled water routing', () => {
  it('pulls clear water only after selection and preserves intermediate snaps', async () => {
    const { forTrip, points:[start,bend,end] } = channel()
    const trip = await forTrip([start,end])
    const { graph } = trip, profile = graph.profiles.find(p => p.id === 'freighter')
    const snaps = [start,end].map(p => graph.snapWater(p.point,profile))
    expect(routeBetween(graph,profile,...snaps).metres).toBeCloseTo(Math.sqrt(800)*2)
    const pulled = voyages(trip,[start,end])
    expect(pulled.shape).toEqual([start.point,end.point])
    expect(pulled.metres).toBeCloseTo(40)
    expect(pulled.seconds).toBeCloseTo(5)
    expect(voyages(trip,[start,bend,end]).shape).toEqual([start.point,bend.point,end.point])
  })

  it('rejects shortcuts touching a dry pixel or an ocean portal approach', async () => {
    for (const portal of [false,true]) {
      const { data, forTrip, points:[start,bend,end] } = channel()
      if (portal) data['manifest.json'].portals.push({ ...data['A.json'].nodes[0], region:'A' })
      else data['A.json'].wetMask = wetExcept(bend.point[0],50)
      const trip = await forTrip([start,end])
      expect(voyages(trip,[start,end]).shape).toEqual([start.point,bend.point,end.point])
    }
  })

  it('does not repurpose crossing-strip pixels as local shortcuts', async () => {
    const { data, points:[start,bend,end] } = channel()
    const cy = 50 + 927*atlas.geometry.hexHeight/1890 // 18 m from the north edge
    const edge = createWaterRouting({ ...atlas, regions:atlas.regions.map(r => ({ ...r, cy })) }, path => data[path.slice(dir.length)])
    const trip = await edge.forTrip([start,end])
    expect(voyages(trip,[start,end]).shape).toEqual([start.point,bend.point,end.point])
  })

  it('chooses by the original seaport time even when the loser would refine to a shorter chord', async () => {
    const { data, fromSeaports, ids, points } = channel()
    const sites = [0,4].map(i => ({ iconType:52, region:'A', node:`A:${ids[i]}`, approach:'waterside',
      name:`Port ${i}`, teamId:'WARDENS', x:.5+i/100, y:.5 }))
    data['approaches.json'] = { ...version, access:sites }
    const [{ route }] = await fromSeaports(points[2],[{ id:'A', name:'A', sites }],['WARDENS'])
    expect(route.label).toBe('Port 0 (waterside stop) · A')
    expect(route.shape).toEqual([points[0].point,points[2].point])
    expect(route.seconds).toBeCloseTo(5)
  })

  it('loads one shard for a start, then only endpoint and winning corridor shards', async () => {
    const { forTrip, calls, data } = fixture()
    const start = await forTrip([a])
    expect(start).toMatchObject({ path: `${dir}manifest.json`, mode: 'water' })
    expect(calls()).toEqual(['manifest.json','A.json'])
    expect(await forTrip([a,b])).toBe(start)
    expect(voyages(start,[a,b],'motorboat')).toMatchObject({ borders: 0, metres: 70, seconds: 70/8 })
    expect(data['A.json'].edges.every(e => !e.vehicles.includes('motorboat'))).toBe(true)
    expect(calls()).toEqual(['manifest.json','A.json'])
    const adjacent = await forTrip([a,upper])
    expect(calls()).toEqual(['manifest.json','A.json','B.json'])
    const hop = voyages(adjacent,[a,upper])
    expect(hop.borders).toBe(1)
    expect(hop.metres).toBeCloseTo(22+40/9)
    expect(hop.seconds).toBeCloseTo(10+hop.metres/8)
    const far = await forTrip([a,c])
    expect(calls()).toEqual(['manifest.json','A.json','B.json','C.json'])
    expect([...far.graph.waterRegions.keys()]).toEqual(['A','B','C'])
    expect(voyages(far,[a,c])).toMatchObject({ borders: 2, metres: 64, seconds: 28,
      shape: [[10,20],[20,20],[22,20],[40,20],[42,20],[55,20]] })
    expect(await forTrip([c,a])).toBe(far)
    expect(await forTrip([a,upper,c])).toBe(far)
    expect(voyages(far,[a,upper,c])).toMatchObject({ borders: 2, metres: 64, seconds: 28 })
    expect(voyages(far,[a,c],'motorboat')).toEqual(voyages(far,[a,c]))

    const cold = fixture()
    await cold.forTrip([a,c])
    expect(cold.calls()).toEqual(['manifest.json','A.json','C.json','B.json'])
  })

  it('honors +10 seconds in both corridor selection and A* for each vessel', async () => {
    // The neighbouring detour is shorter in metres; only the slower vessel gains enough time to use it.
    const { forTrip, calls } = fixture(145)
    const result = await forTrip([a,b])
    expect(calls()).toEqual(['manifest.json','A.json','B.json'])
    expect(voyages(result,[a,b])).toMatchObject({ borders: 0, metres: 145, seconds: 145/8 })
    expect(voyages(result,[a,b],'barge')).toMatchObject({ borders: 2, metres: 54, seconds: 33.5 })
    expect(voyages(result,[a,b],'motorboat')).toMatchObject({ borders: 0, metres: 145, seconds: 145/8 })
    const earlier = await forTrip([a,point('A',10,25)])
    expect([...earlier.graph.waterRegions.keys()]).toEqual(['A'])
    expect(voyages(earlier,[a,point('A',10,25)]).metres).toBeCloseTo(29)
  })

  it('does not join disconnected slips or try unrelated coverage for unsupported points', async () => {
    const { forTrip, calls } = fixture()
    const result = await forTrip([a,slip])
    expect(voyages(result,[a,slip])).toEqual({ issue: 'no path in the supplied graph for leg 1' })
    expect(voyages(result,[a,slip],'motorboat')).toEqual({ issue: 'no path in the supplied graph for leg 1' })
    expect(await forTrip([a,point('A',80,70)])).toBeNull()
    expect(await forTrip([point('missing',80,70)])).toBeNull()
    expect(calls()).toEqual(['manifest.json','A.json'])
  })

  it('keeps local water when a promising remote shard or transit is stale', async () => {
    const missing = fixture(145)
    missing.data['B.json'].atlasBuild = 'old'
    const result = await missing.forTrip([a,b])
    expect(missing.calls()).toEqual(['manifest.json','A.json','B.json'])
    expect(voyages(result,[a,b],'barge')).toMatchObject({ borders: 0, metres: 145 })

    const badLink = fixture(145)
    badLink.data['manifest.json'].links.find(l => l.from === 'B:upper' && l.to === 'B:lower').metres = 5
    const fallback = await badLink.forTrip([a,b])
    expect([...fallback.graph.waterRegions.keys()]).toEqual(['A'])
    expect(voyages(fallback,[a,b],'barge')).toMatchObject({ borders: 0, metres: 145 })
  })

  it('validates paths, region identities and exact seam anchors', async () => {
    const { data, calls, forTrip } = fixture()
    data['manifest.json'].regions.C = '../C.json'
    data['manifest.json'].portals.find(p => p.id === 'B:upper').x += .001
    expect(await forTrip([c])).toBeNull()
    const result = await forTrip([a,upper])
    expect(calls()).toEqual(['manifest.json','A.json','B.json'])
    expect(result.graph.edges.filter(e => e.borderCrossings)).toMatchObject([{ from: 'A:lower', to: 'B:lower' }])
    const bad = fixture()
    bad.data['B.json'].nodes[0].id = 'A:upper'
    expect(await bad.forTrip([upper,lower])).toBeNull()
  })

  it('rejects dry or obstructed pixels even when water geometry is within snapping distance', async () => {
    const near = point('A',10.75,25)
    const dry = fixture()
    dry.data['A.json'].wetMask = wetExcept(...near.point)
    const { graph } = await dry.forTrip([a])
    const local = graph.waterRegions.get('A')
    for (const profile of graph.profiles) {
      expect(snapPoint(local, near.point, profile)).not.toBeNull()
      expect(local.snapWater(near.point, profile)).toBeNull()
    }
    expect(await dry.forTrip([a,near])).toBeNull()
    expect(await dry.forTrip([a,point('A',10,25)])).not.toBeNull()

    const blockedGap = fixture()
    blockedGap.data['A.json'].wetMask = wetExcept(10.4,25)
    expect(await blockedGap.forTrip([a,near])).toBeNull()
    const unknown = fixture()
    delete unknown.data['A.json'].wetMask
    expect(await unknown.forTrip([a])).toBeNull()
  })

  it('finds the quickest reachable seaport across borders without loading slower bounds', async () => {
    const { data, calls, fromSeaports } = fixture()
    const port = (region, node, name, teamId, x = .5) => ({
      region, node:`${region}:${node}`, approach:'waterside', iconType:52, name, teamId, x, y:.5,
    })
    const disconnected = port('A','slip','Isolated Seaport','WARDENS')
    const nearby = port('B','upper','Near Seaport','COLONIALS')
    const far = port('C','end','Far Seaport','WARDENS')
    const wreck = port('A','start','Scorched Seaport','WARDENS',.8)
    wreck.flags = 16
    data['approaches.json'] = { ...version, access:[disconnected,nearby,far,wreck] }
    const rows = [disconnected,nearby,far].map(site => ({ id:site.region, name:site.region,
      sites:site === disconnected ? [site,wreck] : [site] }))
    const both = await fromSeaports(a,rows,['WARDENS','COLONIALS'])
    expect(both.map(r => r.profile.id)).toEqual(['freighter'])
    expect(both[0].route).toMatchObject({ label:'Near Seaport (waterside stop) · B', borders:1,
      shape:[[22,20],[20,20],[10,20]], seconds:12.75 })
    expect((await fromSeaports(a,rows,['WARDENS','COLONIALS'],undefined,'motorboat'))[0].route).toEqual(both[0].route)
    expect(calls()).toEqual(['manifest.json','A.json','approaches.json','B.json'])
    const friendly = await fromSeaports(a,rows,['WARDENS'])
    expect(friendly[0].route).toMatchObject({ label:'Far Seaport (waterside stop) · C', borders:2, seconds:28 })
    expect((await fromSeaports(a,rows,['WARDENS'],undefined,'motorboat'))[0].route).toEqual(friendly[0].route)
    expect(await fromSeaports(slip,rows,['COLONIALS'])).toEqual([])
    expect(await fromSeaports(point('A',80,70),rows,['WARDENS'])).toBeNull()
  })

  it('lets the faster motorboat prefer a longer route that avoids a border', async () => {
    const { data, fromSeaports } = fixture(85)
    for (const file of ['A.json', 'B.json', 'C.json']) data[file].speeds.freighter = speed(6)
    const local = { region: 'A', node: 'A:end', approach: 'waterside', iconType: 52, name: 'Local', teamId: 'WARDENS', x: .5, y: .5 }
    const cross = { ...local, region: 'B', node: 'B:upper', name: 'Across' }
    data['approaches.json'] = { ...version, access: [local,cross] }
    const rows = [local,cross].map(site => ({ id: site.region, name: site.region, sites: [site] }))
    const best = new Map()
    for (const id of ['freighter','barge','motorboat','water:LandingCraftW']) {
      const results = await fromSeaports(a,rows,['WARDENS'],undefined,id)
      expect(results).toHaveLength(1)
      best.set(id,results[0].route)
    }
    expect(best.get('water:LandingCraftW')).toEqual(best.get('freighter'))
    expect(best.get('motorboat')).toMatchObject({ label: 'Local (waterside stop) · A', borders: 0, metres: 85, seconds: 85/8 })
    expect(best.get('freighter')).toMatchObject({ label: 'Across (waterside stop) · B', borders: 1, metres: 22 })
    expect(best.get('freighter').seconds).toBeCloseTo(10+22/6)
    expect(best.get('barge')).toMatchObject({ label: 'Across (waterside stop) · B', borders: 1, metres: 22, seconds: 15.5 })
  })

  it('shares ocean retries and upgrades the same fallback corridor without reloading shards', async () => {
    const { data } = fixture()
    const cy = 20 + atlas.geometry.hexHeight / 4
    const regions = [{ id:'A', name:'West', cx:84.5, cy }, { id:'B', name:'East', cx:-34.5, cy },
      atlas.regions[2], { id:'OarbreakerHex' }]
    const ocean = { ...version, links:[], portals:[{ id:'A:start', region:'A', x:10, y:20 },
      { id:'B:landing', region:'B', x:40, y:20 }], groups:[{
      west:[['A','NorthWest']], east:[['B','NorthEast']], lanes:[{
        fromNode:'A:start', toNode:'B:landing', depart:[9.5,20], arrive:[40.5,20], metres:10.92,
      }],
    }] }
    data['B.json'] = shard('B', [['upper',22,20],['landing',40,20]], [['upper','landing',10]])
    const calls = []
    let available = false
    const { forTrip } = createWaterRouting({ ...atlas, regions }, path => {
      calls.push(path)
      if (path !== '/map/ocean.json') return data[path.slice(dir.length)]
      if (!available) throw Error('offline')
      return ocean
    })
    const points = [a, point('B',40,20)]
    const clock = vi.spyOn(Date, 'now').mockReturnValue(0)
    try {
      const fallback = await forTrip(points)
      expect(voyages(fallback, points)).toMatchObject({ metres:32, borders:1 })
      const first = [`${dir}manifest.json`, '/map/ocean.json', `${dir}A.json`, `${dir}B.json`]
      clock.mockReturnValue(29_999)
      expect(await forTrip(points)).toBe(fallback)
      expect(calls).toEqual(first)
      clock.mockReturnValue(30_000)
      expect(await forTrip(points)).toBe(fallback)
      available = true
      clock.mockReturnValue(59_999)
      expect(await forTrip(points)).toBe(fallback)
      expect(calls).toEqual([...first, '/map/ocean.json'])
      clock.mockReturnValue(60_000)
      const [trip, concurrent] = await Promise.all([forTrip(points), forTrip(points)])
      expect(concurrent).toBe(trip)
      expect(voyages(trip, points)).toMatchObject({ metres:10.92, ocean:[{ names:['West','East'] }] })
      clock.mockReturnValue(90_000)
      expect(await forTrip(points)).toBe(trip)
      expect(calls).toEqual([...first, '/map/ocean.json', '/map/ocean.json'])
    } finally { clock.mockRestore() }
  })

  it('retries unavailable water indexes independently without reloading valid regions', async () => {
    const { data, calls, forTrip, stopKeys } = fixture()
    const manifest = data['manifest.json']
    const clock = vi.spyOn(Date, 'now').mockReturnValue(0)
    try {
      delete data['manifest.json']
      expect(await forTrip([a])).toBeNull()
      data['manifest.json'] = manifest
      expect(await forTrip([a])).toBeNull()
      clock.mockReturnValue(30_000)
      const local = await forTrip([a])
      expect(local?.mode).toBe('water')
      expect((await stopKeys()).size).toBe(0)
      const stop = { iconType:52, region:'A', x:.28, y:.37, approach:'waterside', node:'A:upper' }
      data['approaches.json'] = { ...version, access:[stop] }
      expect((await stopKeys()).size).toBe(0)
      clock.mockReturnValue(60_000)
      expect(await stopKeys()).toEqual(new Set([sourceKey(stop)]))
      expect(await forTrip([a])).toBe(local)
      expect(calls()).toEqual(['manifest.json','manifest.json','A.json','approaches.json','approaches.json'])
    } finally { clock.mockRestore() }
  })

  it('only loads checked waterside access for exact seaport marks', async () => {
    const { data, calls, forTrip } = fixture()
    const seaport = { iconType: 52, x: .28, y: .37 }
    const row = { ...seaport, region: 'A', approach: 'waterside' }
    data['approaches.json'] = { ...version, access: [
      { ...row, node: 'A:upper' }, { ...row, node: 'A:absent' }, { ...row, node: 'B:upper' },
      { ...row, x: .5, node: 'A:end', approach: 'roadside' },
    ] }
    expect((await forTrip([a])).graph.access.size).toBe(0)
    expect(calls()).toEqual(['manifest.json','A.json'])
    const berth = point('A',60,50,seaport)
    const result = await forTrip([berth,upper])
    expect(result.graph.access.get(sourceKey(row))).toEqual(new Set(['A:upper']))
    expect(result.graph.access.size).toBe(1)
    expect(calls()).toEqual(['manifest.json','A.json','B.json','approaches.json'])
    expect(await forTrip([point('A',20,20,{ ...seaport, x: .28001 })])).toBeNull()
    expect(await forTrip([point('A',20,20,{ ...seaport, flags: 4 })])).toBeNull()
    expect(await forTrip([point('A',20,20,{ ...seaport, iconType: 33 })])).toBeNull()
    expect((await forTrip([a])).graph.access.size).toBe(0)
  })
})
