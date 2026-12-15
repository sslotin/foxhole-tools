import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ownedDestinations, readRoutingGraph } from './routing-graph.mjs'
import { withTerrain } from './routing-terrain.mjs'
import { formatRouteTime, routeBetween, routeFrom, routeGoals, routeSourceTree, routeTo, routeTree, routeWaypoints, snapPoint } from './routing-solver.mjs'

const atlas = { source: { buildId: 'fixture' }, geometry: { width: 100, height: 100, hexRadius: 100 }, regions: [{id:'hex'}] }
const coverage = Object.fromEntries(['road','terrain','water','rail'].map(kind => [kind, {status:'partial', note:'test only'}]))
const source = { label:'synthetic test fixture', reference:'tests', terms:'original fixture' }
const speed = mps => ({ mps, source:'test only', quality:'measured' })
const speedProfile = {road:speed(10),terrain:speed(2)}
const raw = ({ nodes, edges, access=[], ...overrides }) => ({ schemaVersion:1, atlasBuild:'fixture', source, coverage,
  nodes:nodes.map(([id,x,y])=>({id,x,y})), edges, access, speeds:{'truck-empty':speedProfile}, warNumbers:[142], ...overrides })
const profile = (graph, id='truck-empty') => graph.profiles.find(p=>p.id === id)
const net = data => readRoutingGraph(raw(data), atlas)
const graphEdge = (from,to,metres,extra={}) => ({from,to,metres,kind:'road',...extra})
const plan = (graph, a, b, p=profile(graph)) => routeWaypoints(graph,p,[a,b].map(point=>({point})))
const atNode = (graph, node) => ({ node, point: graph.nodes.get(node) })
const dijkstra = (graph, p, from, to) => routeFrom(from, routeTree(graph, p, [{ position: to }]))
function expectDijkstra(graph, p, from, to) {
  const expected = dijkstra(graph, p, from, to)
  const actual = routeBetween(graph, p, from, to)
  if (!expected) expect(actual).toBeNull()
  else {
    expect(actual.seconds).toBeCloseTo(expected.seconds, 10)
    expect(actual.shape[0]).toEqual(from.point)
    expect(actual.shape.at(-1)).toEqual(to.point)
  }
  return actual
}

describe('routing graph', () => {
  it('rejects unknown builds, data without provenance and invalid edges', () => {
    const data = raw({nodes:[['a',1,1],['b',2,1]],edges:[graphEdge('a','b',10)]})
    const read = overrides => readRoutingGraph({...data,...overrides},atlas)
    expect(()=>read({atlasBuild:'other'})).toThrow('atlas or schema mismatch')
    expect(()=>read({source:{label:'anonymous'}})).toThrow('missing source')
    expect(()=>read({edges:[graphEdge('a','missing',10)]})).toThrow('bad edge')
    expect(()=>read({edges:[graphEdge('a','b',0)]})).toThrow('bad edge')
    expect(()=>read({edges:[graphEdge('a','b',10,{kind:'rail'})]})).toThrow('bad edge')
    expect(()=>read({warNumbers:undefined,edges:[graphEdge('a','b',10,{kind:'rail',vehicles:['small-train-forward']})]})).toThrow('bad edge')
    expect(()=>read({speeds:{'freighter':{road:speed(4)}}})).toThrow('bad sourced speed')
    expect(()=>read({speeds:{'freighter':{water:{mps:6,quality:'guess'}}}})).toThrow('bad sourced speed')
    expect(read({}).profiles.find(p=>p.id==='truck-loaded').speed).toMatchObject({road:{mps:14.22,quality:'estimate'}})
    expect(read({}).profiles.find(p=>p.id==='truck-loaded').speed.terrain).toBeUndefined()
  })

  it('still imports a graph with a legacy loaded-truck speed and edge restrictions', () => {
    const graph = net({nodes:[['a',1,1],['b',2,1]],edges:[graphEdge('a','b',40,{vehicles:['truck-loaded']})],
      speeds:{'truck-loaded':{road:speed(4)}}})
    const loaded = profile(graph,'truck-loaded')
    expect(routeBetween(graph,loaded,atNode(graph,'a'),atNode(graph,'b'))).toMatchObject({seconds:10})
    expect(routeBetween(graph,profile(graph),atNode(graph,'a'),atNode(graph,'b'))).toBeNull()
  })

  it('matches only eligible observed faction targets to declared entrances without a spatial fallback', () => {
    const base = {iconType:33,x:.6,y:.4,teamId:'WARDENS',name:'Known'}
    const graph = net({nodes:[['a',10,20],['b',20,20]],edges:[graphEdge('a','b',100)],access:[{...base,region:'hex',node:'b'}]})
    const obs = [{id:'hex',name:'Mock',sites:[base,{...base,x:.60001},{...base,flags:16},{...base,flags:4},{...base,iconType:52},{...base,teamId:'COLONIALS'}]}]
    expect(ownedDestinations(graph,obs,'WARDENS',[33])).toEqual({count:2,goals:[{node:'b',label:'Known · Mock'}]})
    expect(ownedDestinations(graph,obs,'WARDENS',[52])).toEqual({count:1,goals:[]})
    expect(ownedDestinations(graph,obs,'COLONIALS',[33])).toEqual({count:1,goals:[{node:'b',label:'Known · Mock'}]})
    expect(ownedDestinations(graph,obs,'NONE',[33])).toEqual({count:0,goals:[]})
  })
})

it('formats rounded durations as total minutes and unpadded seconds, keeping missing times unavailable', () => {
  expect([65.6, 8.6, 3899.7, 0].map(formatRouteTime)).toEqual(['1m 6s', '0m 9s', '65m 0s', '0m 0s'])
  expect([undefined, null, NaN, Infinity].map(formatRouteTime)).toEqual(['—', '—', '—', '—'])
})

describe('shortest time', () => {
  it('chooses a longer road until the atomic +10 s crossing makes terrain faster', () => {
    const nodes = [['a',10,20],['b',30,20],['c',20,10]]
    const one = n => net({ nodes,edges:[graphEdge('a','b',40,{kind:'terrain'}),graphEdge('a','c',60,{borderCrossings:n}),graphEdge('c','b',60)] })
    expect(plan(one(0),[10,20],[30,20])).toMatchObject({seconds:12,borders:0,shape:[[10,20],[20,10],[30,20]]})
    expect(plan(one(1),[10,20],[30,20])).toMatchObject({seconds:20,borders:0,shape:[[10,20],[30,20]]})
    const cross = plan(one(1),[20,10],[10,20])
    expect(cross).toMatchObject({seconds:16,borders:1,shape:[[20,10],[10,20]]})
  })

  it('minimizes time over multiple destination entrances instead of Euclidean proximity', () => {
    const graph = net({nodes:[['a',10,20],['b',30,20],['c',20,10]], edges:[graphEdge('a','b',150),graphEdge('a','c',100,{borderCrossings:1})]})
    const p = profile(graph)
    const goals = routeGoals(graph,p,[{node:'b',label:'farther'},{node:'c',label:'closer'}])
    expect(routeFrom(snapPoint(graph,[10,20],p),routeTree(graph,p,goals))).toMatchObject({ label:'farther', seconds:15 })
  })

  it('can cross a standalone deck without capturing clicks on its disconnected banks', () => {
    const nodes = [['A:deck:test:0',10,10], ['A:deck:test:1',20,10], ['a',10,12], ['b',20,12]]
    const graph = net({ nodes, edges:[graphEdge(nodes[0][0],nodes[1][0],100,{bridge:true}),graphEdge('a','b',100)] })
    expect(plan(graph,[11,10],[19,10])).toMatchObject({bridge:true, metres:80})
    expect(snapPoint(graph,[13,10.8],profile(graph)).path.from).toBe('a')
  })

  it('keeps bends and direction when both waypoints snap inside one edge', () => {
    const graph = net({nodes:[['a',10,10],['b',20,20]],edges:[graphEdge('a','b',200,{oneWay:true,via:[[20,10]]})]})
    expect(plan(graph,[15,11],[21,15])).toMatchObject({shape:[[15,10],[20,10],[20,15]], seconds:10, snaps:[[15,10],[20,15]]})
    expect(plan(graph,[21,15],[15,11])).toEqual({issue:'no path in the supplied graph for leg 1'})
    expect(plan(graph,[15,6],[20,20])).toEqual({issue:'waypoint outside covered network'})
  })

  it('snaps exactly to bends and shared terminals without floating-point ties', () => {
    const graph = net({ nodes:[['a',10,10],['b',11.01,12.78],['c',13,10]], edges:[graphEdge('a','b',40),graphEdge('b','c',30,{via:[[12.01,13.78]]})] })
    const p = profile(graph)
    expect(snapPoint(graph,[11.01,12.78],p)).toEqual({ point:[11.01,12.78], node:'b' })
    expect(snapPoint(graph,[12.01,13.78],p)).toMatchObject({ point:[12.01,13.78], path:{ from:'b', to:'c' } })
    expect(plan(graph,[11.01,12.78],[13,10]).seconds).toBe(3)
  })

  it('picks a valid diagonal when the cursor is symmetrically between connected grid edges', () => {
    const graph = net({ nodes:[['left',15,15],['centre',20,10],['right',25,15]], edges:[
      graphEdge('centre','left',60,{kind:'terrain'}), graphEdge('centre','right',60,{kind:'terrain'}),
    ] })
    const p = profile(graph,'walk')
    const snap = snapPoint(graph,[20,10.00001],p)
    expect(snap?.path.from).toBe('centre')
    expect(routeBetween(graph,p,atNode(graph,'left'),snap)).not.toBeNull()
  })

  it('routes ordered waypoints and does not fabricate later disconnected legs or modal transfers', () => {
    const graph = net({nodes:[['a',10,10],['b',20,10],['c',30,10],['d',40,10]],edges:[
      graphEdge('a','b',100),graphEdge('b','c',100),graphEdge('c','d',100,{kind:'water',vehicles:['barge']})],
      speeds:{'truck-empty':speedProfile,barge:{water:speed(5)},freighter:{water:speed(6)}}})
    const points = [10,30,20].map(x=>({point:[x,10]}))
    expect(routeWaypoints(graph,profile(graph),points)).toMatchObject({seconds:30,shape:[[10,10],[20,10],[30,10],[20,10]]})
    expect(routeWaypoints(graph,profile(graph),[...points,{point:[40,10]}])).toEqual({issue:'waypoint outside covered network'})
    expect(plan(graph,[30,10],[40,10],profile(graph,'barge')).seconds).toBe(20)
    expect(plan(graph,[30,10],[40,10],profile(graph,'freighter')).issue).toBe('waypoint outside covered network')
  })

  it('allows coincident border endpoints without making an intermediate shortcut', () => {
    const graph = net({nodes:[['a',10,10],['b',10,10],['c',20,10]],edges:[
      graphEdge('a','b',0,{borderCrossings:1}),graphEdge('b','c',100)]})
    const p=profile(graph), goals=routeGoals(graph,p,[{node:'c',label:'storage'}])
    expect(snapPoint(graph,[10,10],p)).toBeNull()
    expect(routeFrom({node:'a',point:[10,10]},routeTree(graph,p,goals))).toMatchObject({seconds:20,borders:1,shape:[[10,10],[20,10]]})
  })
})

describe('A* between snapped positions', () => {
  it('finds a geometrically long, cheap directed detour even through a zero-metre crossing', () => {
    const graph = net({ nodes:[['a',10,10],['b',14,10],['c',90,90],['d',90,90]], edges:[
      graphEdge('a','b',200), graphEdge('a','c',1,{oneWay:true}),
      graphEdge('c','d',0,{oneWay:true,borderCrossings:1}), graphEdge('d','b',1,{oneWay:true}),
    ] })
    const p = profile(graph), a = atNode(graph,'a'), b = atNode(graph,'b')
    expect(expectDijkstra(graph,p,a,b)).toMatchObject({ seconds:10.2,borders:1,shape:[[10,10],[90,90],[14,10]] })
    expect(expectDijkstra(graph,p,b,a)).toMatchObject({ seconds:20,borders:0,shape:[[14,10],[10,10]] })
    expect(expectDijkstra(graph,p,b,atNode(graph,'d'))).toMatchObject({seconds:30.1,borders:1,shape:[[14,10],[10,10],[90,90]]})
  })

  it('uses the exact directed partial finish through a bend and checks a bypass of the same edge', () => {
    const graph = net({ nodes:[['a',10,10],['b',30,10],['c',10,5],['d',90,5],['e',90,10]], edges:[
      graphEdge('a','b',600,{via:[[10,30],[30,30]]}),graphEdge('b','a',10),
      graphEdge('c','a',50,{oneWay:true}),graphEdge('d','e',10),
    ] })
    const p = profile(graph), snap = point => snapPoint(graph, point, p)
    const points = [snap([9,12]),snap([31,12]),snap([14,30]),snap([10,5]),snap([90,7])]
    for (const from of points) for (const to of points) expectDijkstra(graph,p,from,to)
    expect(routeBetween(graph,p,points[0],points[1])).toMatchObject({shape:[[10,12],[10,10],[30,10],[30,12]],seconds:5})
    expect(routeBetween(graph,p,points[1],points[0])).toMatchObject({shape:[[30,12],[30,10],[10,10],[10,12]],seconds:5})
    expect(routeBetween(graph,p,points[3],points[2])).toMatchObject({shape:[[10,5],[10,10],[10,30],[14,30]],seconds:29})
    expect(plan(graph,[1,1],[9,12])).toEqual({issue:'waypoint outside covered network'})
  })

  it('prunes a traversable lattice instead of flooding it for a single leg', () => {
    const nodes = [], edges = [], side = 20
    const id = (x,y) => y * side + x
    for (let x = 0; x < side; x++) for (let y = 0; y < side; y++) {
      nodes.push([id(x,y),x,y])
      if (x) edges.push(graphEdge(id(x-1,y),id(x,y),10))
      if (y) edges.push(graphEdge(id(x,y-1),id(x,y),10))
    }
    const graph = net({nodes,edges}), p = profile(graph)
    const from = atNode(graph,id(1,10)), to = atNode(graph,id(18,10))
    let expanded = 0
    const traced = { ...graph, incident: { get: node => (expanded++, graph.incident.get(node)) } }
    expect(expectDijkstra(traced,p,from,to).seconds).toBe(17)
    expect(expanded).toBeLessThan(side * 2)
    const diagonal = atNode(graph,id(18,18))
    const first = expectDijkstra(graph,p,from,diagonal)
    expect(routeBetween(graph,p,from,diagonal)).toEqual(first)
  })
})

describe('forward depot tree', () => {
  it('reuses unchanged paths but propagates a local shortcut back onto the shared network', () => {
    const nodes = Array.from({length:80}, (_,i) => [i,i,5])
    const world = net({nodes,edges:nodes.slice(1).map(([i]) => graphEdge(i-1,i,10))})
    const shard = net({nodes:[nodes[65],nodes[73],[80,69,6]],edges:[graphEdge(65,80,10),graphEdge(80,73,10)]})
    const graph = withTerrain(world,[{...shard,region:'hex',newIds:new Set([80])}])
    const p = profile(graph), sources = routeGoals(graph,p,[{node:0,label:'origin'}])
    const base = routeSourceTree(world,p,sources), full = routeSourceTree(graph,p,sources)
    const expanded = []
    const traced = { ...graph, incident:{get:node => (expanded.push(node),graph.incident.get(node))} }
    const reused = routeSourceTree(traced,p,sources,{base})
    expect(expanded.length).toBeLessThan(20)
    for (const id of [1,65,68,73,80,79]) {
      const point = atNode(graph,id)
      expect(routeTo(point,reused)).toEqual(routeTo(point,full))
    }
    expect(routeTo(atNode(graph,79),reused).metres).toBe(730)
    expect(routeTo(atNode(world,79),base).metres).toBe(790)
    const restricted = {...p,permit:edge => edge.from !== 1}
    expect(routeTo(atNode(graph,79),routeSourceTree(graph,restricted,sources,{base}))).toBeNull()
    const extra = [...sources,{position:atNode(graph,80),label:'local'}]
    expect(routeTo(atNode(graph,79),routeSourceTree(graph,p,extra,{base}))).toMatchObject({label:'local',metres:70})
  })

  it('chooses the reachable, quickest origin for each vehicle and reuses the tree for interior destinations', () => {
    const graph = net({ nodes:[['terrain',10,10],['road',20,10],['junction',50,10],['too-late',60,10]], edges:[
      graphEdge('terrain','junction',40,{kind:'terrain',oneWay:true,via:[[10,20],[50,20]]}),
      graphEdge('road','junction',150,{oneWay:true}),graphEdge('junction','too-late',10,{oneWay:true}),
    ], speeds:{'truck-empty':speedProfile,flatbed:{road:speed(5),terrain:speed(5)}} })
    const depots = ['too-late','terrain','road'].map(node => ({ node, label: node }))
    for (const [vehicle, label, seconds] of [['truck-empty','road',15],['flatbed','terrain',8]]) {
      const p = profile(graph, vehicle)
      const origins = routeGoals(graph,p,depots)
      const tree = routeSourceTree(graph,p,origins)
      const junction = atNode(graph,'junction')
      const pointer = snapPoint(graph,[55,11],p)
      expect(routeTo(junction,tree)).toMatchObject({seconds,label})
      const actual = routeTo(pointer,tree)
      expect(actual).toMatchObject({label})
      expect(actual.shape[0]).toEqual(graph.nodes.get(label))
      expect(actual.shape.at(-1)).toEqual([55,10])
      expect(actual.seconds).toBeCloseTo(Math.min(...origins.map(({position}) => dijkstra(graph,p,position,pointer)?.seconds ?? Infinity)),10)
      expect(routeTo(atNode(graph,'terrain'),routeSourceTree(graph,p,origins.filter(origin => origin.label !== 'terrain')))).toBeNull()
    }
  })

  it('considers a directed same-edge partial path from an interior origin', () => {
    const graph = net({ nodes:[['a',10,10],['b',20,20]],edges:[graphEdge('a','b',200,{oneWay:true,via:[[20,10]]})] })
    const p = profile(graph), snap = point => snapPoint(graph, point, p)
    const tree = routeSourceTree(graph,p,[{position:snap([15,10]),label:'origin'}])
    expect(routeTo(snap([20,15]),tree)).toMatchObject({ seconds:10,label:'origin',shape:[[15,10],[20,10],[20,15]] })
    expect(routeTo(snap([12,10]),tree)).toBeNull()
  })
})

describe('baked navigation lattice pilots', () => {
  const read = name => JSON.parse(readFileSync(new URL(`../../public/map/${name}`, import.meta.url), 'utf8'))
  it.each([
    ['land', 'truck-loaded', [718.31502,899.47506], [728.20518,819.07997]],
    ['coast', 'freighter', [277.47253,670.82603], [328.57143,652.03923]],
  ])('matches reverse Dijkstra over %s across a declared border', (file, vehicle, start, end) => {
    const raw = read(`travel/${file}.json`), graph = readRoutingGraph(raw, read('atlas.json'))
    const p = profile(graph,vehicle), from = snapPoint(graph,start,p), to = snapPoint(graph,end,p)
    expect(expectDijkstra(graph,p,from,to).borders).toBe(1)
    expect(expectDijkstra(graph,p,to,from).borders).toBe(1)
    if (raw.access.length) {
      const origins = routeGoals(graph,p,raw.access.map(({ node }) => ({ node, label: 'depot' })))
      const actual = routeTo(from,routeSourceTree(graph,p,origins))
      expect(actual).toMatchObject({ label:'depot' })
      expect(actual.seconds).toBeCloseTo(Math.min(...origins.map(({position}) => dijkstra(graph,p,position,from)?.seconds ?? Infinity)),10)
      const across = routeTo(from,routeSourceTree(graph,p,origins.slice(0,1))) // Barronhome is across the border.
      expect(across.borders).toBe(1)
    }
  })
})
