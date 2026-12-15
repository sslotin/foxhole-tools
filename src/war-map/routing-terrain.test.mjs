import { expect, it } from 'vitest'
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
