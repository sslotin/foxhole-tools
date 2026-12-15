import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { railPath, readRailTransit } from './routing-rail.mjs'
import { routeGoals, routeBetween } from './routing-solver.mjs'

const read = path => JSON.parse(readFileSync(new URL(`../../public${path}`, import.meta.url)))
const atlas = read('/map/atlas.json'), data = read(railPath)

it('prevents small trains from boarding any railway deck, including the ramps', () => {
  const graph = readRailTransit(data,atlas)([])
  const big = graph.profiles.find(p => p.id === 'big-train-forward')
  const small = graph.profiles.filter(p => p.id.startsWith('small-train'))
  expect(small.map(p => p.speed.rail.mps)).toEqual([4,2])
  expect(graph.edges.every(e => e.kind === 'rail')).toBe(true)
  const spans = graph.edges.filter(e => e.bridge)
  expect(spans).toHaveLength(75)
  const approaches = graph.edges.filter(e => !e.bridge && e.from.includes(':rail-deck:'))
  expect(approaches).toHaveLength(126)
  expect(approaches.every(e => e.vehicles.length === 1 && e.vehicles[0] === big.id)).toBe(true)
  for (const {from,to,metres} of spans) {
    const goals = [{ node:from },{ node:to }]
    for (const profile of small) expect(routeGoals(graph,profile,goals)).toEqual([])
    const [a,b] = routeGoals(graph,big,goals)
    expect(routeBetween(graph,big,a.position,b.position)).toMatchObject({bridge:true,metres,seconds:metres/8})
  }
})

it('rejects stale indexes, road decks and small-train permissions on any bridge approach', () => {
  expect(readRailTransit({...data,atlasBuild:'other'},atlas)).toBeNull()
  expect(readRailTransit({...data,regions:{}},atlas)).toBeNull()
  const span = data.edges.find(e => e.bridge)
  for (const change of [{kind:'road'},{vehicles:['small-train-forward']},{borderCrossings:1}])
    expect(readRailTransit({...data,edges:[{...span,...change}]},atlas)).toBeNull()
})
