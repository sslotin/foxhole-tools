import { expect, it } from 'vitest'
import { clearSegment } from './routing-refine.mjs'
import { routeBetween, routeSourceTree, routeThrough, routeTo, snapPoint } from './routing-solver.mjs'
import { readTerrainOverlay, readTerrainTransit, withTerrain } from './routing-terrain.mjs'
import { readRoutingGraph } from './routing-graph.mjs'

const region='TestHex', road=`${region}:road:1`, solid=`${region}:surface:0,1`, bare=`${region}:surface:1,1`
const atlas={ source:{ buildId:'fixture' }, geometry:{ width:400,height:400,hexWidth:200,hexHeight:173.20508076,hexRadius:100 },
  regions:[{ id:region,cx:200,cy:200 }] }
const raw={ schemaVersion:1, atlasBuild:'fixture', region,
  nodes:[{id:solid,x:200,y:200},{id:bare,x:204,y:200}], edges:[{from:road,to:solid,kind:'terrain',metres:33},{from:solid,to:bare,kind:'terrain',metres:43}] }
const world = readRoutingGraph({ schemaVersion:1, atlasBuild:'fixture', source:{ label:'fixture', terms:'fixture', reference:'fixture' },
  coverage:Object.fromEntries(['road','terrain','water','rail'].map(k=>[k,{status:k==='road'?'partial':'missing',note:'fixture'}])),
  nodes:[{id:road,x:197,y:200},{id:`${region}:road:2`,x:196,y:200}], edges:[{from:road,to:`${region}:road:2`,kind:'road',metres:11}], access:[] }, atlas)

it('pins overlay joins to real road IDs, keeps the road graph unchanged, and reads the native dry mask', () => {
  const bytes=Buffer.alloc(Math.ceil(1093*946/8)), bit=472*1093+546
  bytes[bit>>3] |= 1<<(bit&7)
  const overlay = readTerrainOverlay({ ...raw,dryMask:bytes.toString('base64') },region,atlas,world)
  const compiled=withTerrain(world,[overlay])
  expect(compiled.nodes.get(road)).toBe(world.nodes.get(road))
  expect(compiled.incident.get(road).map(e=>e.kind)).toEqual(['road','terrain'])
  expect(world.incident.get(road).map(e=>e.kind)).toEqual(['road'])
  expect(compiled.terrainMasks.get(region)([200,200])).toBe(true)
  expect(compiled.terrainMasks.get(region)([204,200])).toBe(false)
  expect(readTerrainOverlay({ ...raw,edges:[{ ...raw.edges[0], from:'AnotherHex:road:1' }] },region,atlas,world)).toBeNull()
})

it('keeps transit stops and precise quay gaps when the endpoint grid loads', () => {
  const node = `${region}:frontage:0,1`
  const edge = { from:node, to:solid, kind:'terrain', metres:10 }
  const data = { ...raw, nodes:[raw.nodes[0],{id:node,x:200,y:201}], edges:[edge] }
  const transit = readTerrainTransit(data,atlas,world)
  const base = withTerrain(world,[transit],[{ region, x:.5,y:.5, iconType:52, approach:'groundside', node, gapMetres:12.7 }])
  const graph = withTerrain(base,[readTerrainOverlay(raw,region,atlas,world)])
  expect(graph.stopGaps.get(node)).toBe(12.7)
  expect([...graph.groundside.values()]).toEqual([new Set([node])])
  expect([...graph.nodes]).toHaveLength(5)
  expect(graph.incident.get(solid)).toHaveLength(3)
  expect(readTerrainTransit({ ...data, atlasBuild:'stale' },atlas,world)).toBeNull()
  for (const change of [{kind:'road',bridge:true},{borderCrossings:1},{to:'missing'},{oneWay:true}])
    expect(readTerrainTransit({ ...data, edges:[{...edge,...change}] },atlas,world)).toBeNull()
})

it('allows modular bridge links only between the surveyed endpoint types', () => {
  const node = `${region}:deck:span:1`
  const data = { ...raw, nodes:[{id:node,x:195,y:200}] }
  const edge = { from:road, to:`${region}:road:2`, kind:'road', bridge:true, structure:'platform', metres:11 }
  const read = patch => readTerrainTransit({ ...data,edges:[{ ...edge,...patch }] },atlas,world)
  expect(read({})).toBeTruthy()
  expect(read({from:node,structure:'dam'})).toBeTruthy()
  for (const patch of [{structure:'dam'},{from:node},{structure:undefined},{structure:'ruin'},
    {metres:81},{kind:'terrain',bridge:false},{to:`${region}:road:99`}]) expect(read(patch)).toBeNull()
})

it('only adds approximate dry-ground starts on loaded grid node IDs', () => {
  const overlay = readTerrainOverlay(raw,region,atlas,world)
  const access = { region, x:.5,y:.5, iconType:33, approach:'groundside' }
  const combined = withTerrain(world,[overlay],[{ ...access,node:solid }, { ...access,node:road }])
  expect([...combined.access.values()].map(ids => [...ids])).toEqual([[solid]])
  expect([...combined.groundside.values()].map(ids => [...ids])).toEqual([[solid]])
  expect(world.access.size).toBe(0)
})

const corner = `${region}:surface:1,2`
const dryMask = Buffer.alloc(Math.ceil(1093*946/8),255).toString('base64')
const bend = { ...raw, dryMask, nodes:[...raw.nodes,{ id:corner,x:204,y:204 }], edges:[raw.edges[0],
  { ...raw.edges[1],metres:45 },{ from:bare,to:corner,metres:45,kind:'terrain' }] }
const network = changes => withTerrain(world,[readTerrainOverlay({ ...bend,...changes },region,atlas,world)])
const walk = world.profiles.find(p => p.id === 'walk')
const at = (graph,node) => ({ node,point:graph.nodes.get(node) })

it('tests all closed cells, even near a rounded corner, endpoint, or shared pixel boundary', () => {
  const clear = (a,b) => clearSegment(a,b,(x,y) => x !== 1 || y !== 1)
  for (const [a,b] of [[[0,1],[1,0]],[[1,0],[0,1]],[[0,0],[.49998,.49998]],
    [[.49998,0],[.49998,2]],[[2,1.50002],[0,1.50002]],[[0,1],[1,.999]]]) expect(clear(a,b)).toBe(false)
  expect(clear([0,1.501],[2,1.501])).toBe(true)
  expect(clear([.499,2],[.499,0])).toBe(true)
})

it('refines both partial ends after selecting the graph path, preserving its slope overhead and tree', () => {
  const graph = network(), a = snapPoint(graph,[202,200],walk), b = snapPoint(graph,[204,202],walk)
  const tree = routeSourceTree(graph,walk,[{ position:a,label:'start' }])
  const route = routeBetween(graph,walk,a,b)
  expect(route).toMatchObject({ shape:[a.point,b.point],terrain:true,roadOnly:false,borders:0 })
  const x = 2*2184/atlas.geometry.hexWidth, y = 2*1890/atlas.geometry.hexHeight
  expect(route.metres).toBeCloseTo(45 - x - y + Math.hypot(x,y),9)
  expect(route.seconds).toBeCloseTo(route.metres/5,9)
  expect(routeTo(b,tree)).toEqual({ ...route,label:'start' })
  expect(tree.states.get(corner).seconds).toBeCloseTo(67.5/5)
  expect(routeBetween(graph,walk,b,a).shape).toEqual([b.point,a.point])
  const via = routeThrough(graph,walk,[a,at(graph,bare),b])
  expect(via.shape).toEqual([a.point,[204,200],b.point])
  expect(via.metres).toBe(45)
  const extended = routeThrough(graph,walk,[a,b,at(graph,corner)])
  expect(extended.legs[0]).toEqual(route)
  expect(routeBetween(graph,walk,at(graph,road),at(graph,corner)).shape).toEqual([[197,200],[200,200],[204,204]])
})

it('never cuts across wet, blocked, unavailable or policy-restricted terrain, or an unloaded transit run', () => {
  const bits = Buffer.alloc(Math.ceil(1093*946/8)), bit = 483*1093+557
  bits[bit>>3] |= 1<<(bit&7)
  const blockedMask = bits.toString('base64')
  const transit = withTerrain(world,[readTerrainTransit(bend,atlas,world)])
  const route = (graph,profile = walk) => routeBetween(graph,profile,at(graph,solid),at(graph,corner))
  for (const graph of [transit,network({ dryMask:null }),network({ blockedMask }),network({ blockedMask:'bad' }),
    network({ dryMask:bits.map(b => ~b).toString('base64') }),{ ...network(),assumedRail:true }]) {
    expect(route(graph)).toMatchObject({ shape:[[200,200],[204,200],[204,204]],metres:90 })
  }
  expect(route(network(),{ ...walk,permit:() => true }).metres).toBe(90)
  expect(route(withTerrain(transit,[readTerrainOverlay(bend,region,atlas,world)])).metres).toBeLessThan(90)
})

it('rejects a shorter chord if it would replace two bends with a sharper turn at the join', () => {
  const graph = network({ nodes:[{id:solid,x:197,y:203},{id:bare,x:200,y:203},{id:corner,x:200,y:200}] })
  expect(routeBetween(graph,walk,at(graph,road),at(graph,corner)).shape).toEqual([[197,200],[197,203],[200,203],[200,200]])
})

it('does not reselect a storage source using a speculative shortcut', () => {
  const graph = network({ edges:[...bend.edges,{ from:road,to:corner,metres:75,kind:'terrain' }] })
  const sources = [road,solid].map(node => ({ position:at(graph,node),label:node }))
  const end = at(graph,corner)
  expect(routeTo(end,routeSourceTree(graph,walk,sources))).toMatchObject({ label:road,metres:75 })
  expect(routeTo(end,routeSourceTree(graph,walk,sources.slice(1))).metres).toBeLessThan(75)
})
